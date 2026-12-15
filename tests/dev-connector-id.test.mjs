// #1165: the dev build has a fixed id of its own (release.json devConnectorKey), so the PWA on cardybara.dev finds it. The
// web build derives both ids; the PWA asks the release id first, then the dev id, and nothing else.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {connectorId,devConnectorId,idFromKey} from '../scripts/connector-id.mjs';
import {webAppPlugin} from '../scripts/web-build.mjs';
import {connectorIds,findConnector,bridgeCollection,DEV_CONNECTOR_KEY} from '../src/platform/connector.js';

const root=fileURLToPath(new URL('..',import.meta.url));
const release=JSON.parse(readFileSync(new URL('../release.json',import.meta.url),'utf8'));
const PWA={protocol:'https:',hostname:'cardybara.dev'};
const STRANGER='abcdefghijklmnopabcdefghijklmnop';
// Chrome as a page sees it: only the `installed` extension answers; a connection to any other id is dropped.
function chrome(installed){
 const asked=[],sent=[];
 return {asked,sent,runtime:{connect(id){
  asked.push(id);
  const on={message:[],disconnect:[]};
  if(id!==installed)queueMicrotask(()=>on.disconnect.forEach(f=>f()));
  return {onMessage:{addListener:f=>on.message.push(f)},onDisconnect:{addListener:f=>on.disconnect.push(f)},disconnect(){},
   postMessage(m){if(id!==installed)return;sent.push(m);queueMicrotask(()=>on.message.forEach(f=>f({type:m.type==='hello'?'ready':'ack',ok:true,requestId:m.requestId,state:{schema:2}})));}};
 }}};
}
function webIds(){
 const {define}=webAppPlugin({root,env:{}}).config();
 return {built:JSON.parse(define.__CONNECTOR_ID__),builtDev:JSON.parse(define.__DEV_CONNECTOR_ID__)};
}

test('the dev build and the web build agree on the dev id, which is not the release id',()=>{
 const dir=mkdtempSync(join(tmpdir(),'cardybara-dev-id-'));
 try{
  const r=spawnSync(process.execPath,['scripts/build-dev-extension.mjs','--no-wallet'],{cwd:root,encoding:'utf8',env:{...process.env,CARDYBARA_DEV_EXTENSION_DIR:join(dir,'ext')}});assert.equal(r.status,0,r.stderr);
  const {key}=JSON.parse(readFileSync(join(dir,'ext/manifest.json'),'utf8'));
  assert.equal(key,release.devConnectorKey);assert.notEqual(key,release.connectorKey);
  const {built,builtDev}=webIds();
  assert.equal(builtDev,idFromKey(key));
  assert.equal(built,connectorId({},release));assert.notEqual(builtDev,built);
  assert.deepEqual(connectorIds({built,builtDev,location:PWA}),[built,builtDev]);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

// The owner's loaded keyless build must not self-reload under the new id and leave its storage behind: the keyed build goes
// to its own folder, and a folder holding a build with another id (or none) is never replaced.
test('the keyed dev build never replaces a build with a different id',()=>{
 const dir=mkdtempSync(join(tmpdir(),'cardybara-dev-id-'));
 try{
  const build=()=>spawnSync(process.execPath,['scripts/build-dev-extension.mjs','--no-wallet'],{cwd:root,encoding:'utf8',env:{...process.env,CARDYBARA_DEV_EXTENSION_DIR:join(dir,'ext')}});
  assert.equal(build().status,0);assert.equal(build().status,0,'its own keyed build is replaced');
  const manifest=join(dir,'ext/manifest.json'),m=JSON.parse(readFileSync(manifest,'utf8'));
  for(const key of [undefined,release.connectorKey]){
   const old={...m,key};if(key===undefined)delete old.key;const text=JSON.stringify(old);writeFileSync(manifest,text);
   const r=build();assert.notEqual(r.status,0,'a build with another id is left alone');assert.match(r.stderr,/different extension id/);
   assert.equal(readFileSync(manifest,'utf8'),text);
  }
  const source=readFileSync(join(root,'scripts/build-dev-extension.mjs'),'utf8');
  assert.match(source,/join\(homedir\(\),'\.cardybara','dev-connector'\)/,'the default folder is not the old keyless one');
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('the dev key must be its own; without one there is no dev id',()=>{
 assert.equal(devConnectorId({}),null);
 assert.throws(()=>devConnectorId({connectorKey:release.connectorKey,devConnectorKey:release.connectorKey}));
});

test('on cardybara.dev the dev connector is found after the release id, and a refresh reaches it',async()=>{
 const ids=connectorIds({...webIds(),location:PWA,storage:{getItem:k=>k===DEV_CONNECTOR_KEY?STRANGER:null}});
 assert.equal(ids.length,2,'the PWA origin ignores a stored override');
 const c=chrome(ids[1]),found=await findConnector({ids,runtime:c.runtime});
 assert.ok(found);assert.deepEqual(c.asked,ids);
 const listeners=[],w={postMessage(){},addEventListener:(type,f)=>listeners.push(f)};
 bridgeCollection(found,{window:w,origin:'https://cardybara.dev'}).start();
 listeners.forEach(f=>f({source:w,origin:'https://cardybara.dev',data:{channel:'cardybara-dashboard',type:'refresh',requestId:'r1'}}));
 assert.deepEqual(c.sent.map(m=>m.type),['hello','refresh']);
});

test('the release package wins, and an extension with any other id is never asked',async()=>{
 const ids=connectorIds({...webIds(),location:PWA});
 const first=chrome(ids[0]);assert.ok(await findConnector({ids,runtime:first.runtime}));assert.deepEqual(first.asked,[ids[0]]);
 const other=chrome(STRANGER);assert.equal(await findConnector({ids,runtime:other.runtime}),null);assert.deepEqual(other.asked,ids);
 // A named id (the wallet hand-over) is the only one asked.
 const named=chrome(ids[1]);assert.equal(await findConnector({id:STRANGER,runtime:named.runtime}),null);assert.deepEqual(named.asked,[STRANGER]);
});
