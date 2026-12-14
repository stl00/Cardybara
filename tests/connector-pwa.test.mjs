// #1114: the PWA's side of the connector bridge. `collection` exists on the web only after the connector answered hello;
// the connector's id comes from build config (release.json's public key), with a loopback-only dev override; and the CSP
// needs no change for it (extension messaging is not a network request). Fake runtimes only; the real browser path is
// tests/connector-bridge-chrome.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {CONNECTOR_PORT,DEV_CONNECTOR_KEY,connectorId,createConnector,findConnector,bridgeCollection} from '../src/platform/connector.js';
import {web,dev} from '../src/platform/web.js';
import {PORT_NAME} from '../extension-next/bridge.js';
import {idFromKey,connectorId as buildId} from '../scripts/connector-id.mjs';
import {webHeaders} from '../scripts/web-build.mjs';

const ID='abcdefghijklmnopabcdefghijklmnop',OTHER='ponmlkjihgfedcbaponmlkjihgfedcba';
const storage=values=>({getItem:k=>values[k]??null});
// A fake chrome.runtime: `answer(message, port)` decides what the extension sends back, if anything.
function runtime({answer=()=>null,refuse=false}={}){
 const opened=[];
 return {opened,lastError:undefined,connect(id,{name}){
  const on={message:[],disconnect:[]},port={id,name,sent:[],disconnected:false,
   onMessage:{addListener:f=>on.message.push(f)},onDisconnect:{addListener:f=>on.disconnect.push(f)},
   postMessage(m){port.sent.push(m);const r=answer(m,port);if(r)queueMicrotask(()=>on.message.forEach(f=>f(r)));},
   disconnect(){port.disconnected=true;},push:m=>on.message.forEach(f=>f(m)),drop:()=>on.disconnect.forEach(f=>f())};
  opened.push(port);
  if(refuse)queueMicrotask(()=>port.drop());
  return port;
 }};
}
const ready=m=>m.type==='hello'?{type:'ready',ok:true,requestId:m.requestId,version:'1.1.0',state:{schema:2}}:{type:'ack',ok:true,requestId:m.requestId,version:'1.1.0',state:{schema:2}};

test('the PWA and the worker use one port name',()=>assert.equal(CONNECTOR_PORT,PORT_NAME));

test('the connector id is the build one; the dev override counts on a loopback page only',()=>{
 assert.equal(connectorId({built:ID,location:{protocol:'https:',hostname:'cardybara.dev'},storage:storage({[DEV_CONNECTOR_KEY]:OTHER})}),ID);
 assert.equal(connectorId({built:ID,location:{protocol:'http:',hostname:'127.0.0.1'},storage:storage({[DEV_CONNECTOR_KEY]:OTHER})}),OTHER);
 assert.equal(connectorId({built:ID,location:{protocol:'http:',hostname:'localhost'},storage:storage({[DEV_CONNECTOR_KEY]:'not-an-id'})}),ID);
 assert.equal(connectorId({built:'',location:{protocol:'https:',hostname:'cardybara.dev'},storage:storage({})}),null);
 assert.equal(connectorId({built:'ABC',location:undefined,storage:undefined}),null);
 // Outside a web build there is no build id at all.
 assert.equal(connectorId({location:{protocol:'https:',hostname:'cardybara.dev'},storage:storage({})}),null);
});

test('nothing is tried without an id or without chrome.runtime.connect',()=>{
 assert.equal(findConnector({id:null,runtime:runtime()}),null);
 assert.equal(findConnector({id:ID,runtime:undefined}),null);
 assert.equal(findConnector({id:ID,runtime:{}}),null);
 // web.connect() then answers undefined at once, so the wallet renders without waiting, and has no collection.
 const before=web.collection;
 assert.equal(web.connect({id:null}),undefined);
 assert.equal(web.collection,before);
 assert.equal(dev.connect,undefined,'the dev server keeps its own collector bridge');
});

test('the connector is found only when the extension answers hello',async()=>{
 const yes=runtime({answer:ready});
 const found=await findConnector({id:ID,runtime:yes,uuid:()=>'req-1'});
 assert.ok(found);assert.equal(yes.opened[0].id,ID);assert.equal(yes.opened[0].name,CONNECTOR_PORT);
 assert.deepEqual(yes.opened[0].sent,[{type:'hello',requestId:'req-1'}]);
 // Silence, a refused connection (no such extension), a wrong answer or a failed answer: none.
 assert.equal(await findConnector({id:ID,runtime:runtime(),timeoutMs:50}),null);
 assert.equal(await findConnector({id:ID,runtime:runtime({refuse:true}),timeoutMs:5000}),null);
 assert.equal(await findConnector({id:ID,runtime:runtime({answer:m=>({type:'ready',ok:true,requestId:'other'})}),timeoutMs:50}),null);
 assert.equal(await findConnector({id:ID,runtime:runtime({answer:m=>({type:'error',ok:false,requestId:m.requestId})}),timeoutMs:50}),null);
 assert.equal(await findConnector({id:ID,runtime:runtime({answer:m=>({type:'ready',ok:true,requestId:m.requestId,state:{schema:1}})}),timeoutMs:50}),null);
 const silent=runtime();await findConnector({id:ID,runtime:silent,timeoutMs:20});assert.equal(silent.opened[0].disconnected,true,'a port that got no hello is closed');
});

test('web.connect adds collection only after hello, and never a stub',async()=>{
 const saved=web.collection;
 try{
  delete web.collection;
  await web.connect({id:ID,runtime:runtime(),timeoutMs:20},{retries:[]});
  assert.equal('collection' in web,false);
  await web.connect({id:ID,runtime:runtime({answer:ready})});
  assert.equal(typeof web.collection.start,'function');
 }finally{if(saved===undefined)delete web.collection;else web.collection=saved;}
});

test('a connector that answers only after start-up is added later, once, and asking stops after the last retry',async()=>{
 const saved=web.collection;
 try{
  delete web.collection;
  // Silent at first, then it answers: the second retry finds it and `later` runs once.
  let answering=false;const rt=runtime({answer:m=>answering?ready(m):null}),timers=[];let later=0;
  await web.connect({id:ID,runtime:rt,timeoutMs:10},{later:()=>later++,retries:[1,2,3],wait:(fn,ms)=>timers.push([fn,ms])});
  assert.equal('collection' in web,false);assert.deepEqual(timers.map(t=>t[1]),[1]);
  await timers.shift()[0]();assert.equal('collection' in web,false);assert.deepEqual(timers.map(t=>t[1]),[2]);
  answering=true;await timers.shift()[0]();
  assert.equal(typeof web.collection.start,'function');assert.equal(later,1);assert.deepEqual(timers,[],'no more asking once found');
  // Never answering: three retries, then nothing more.
  delete web.collection;const never=[];
  await web.connect({id:ID,runtime:runtime(),timeoutMs:10},{retries:[1,2,3],wait:(fn,ms)=>never.push(fn)});
  for(let i=0;i<3;i++)await never.shift()();
  assert.deepEqual(never,[]);assert.equal('collection' in web,false);
 }finally{if(saved===undefined)delete web.collection;else web.collection=saved;}
});

test('the collection relays the wallet page messages over the port, and reopens it after the worker went away',async()=>{
 const rt=runtime({answer:ready}),listeners=[],posted=[];
 const w={postMessage:(m,origin)=>posted.push([m,origin]),addEventListener:(type,f)=>type==='message'&&listeners.push(f)};
 const connector=createConnector({id:ID,runtime:rt,uuid:()=>'h'});
 assert.equal(await connector.hello(),true);
 bridgeCollection(connector,{window:w,origin:'https://cardybara.dev'}).start();
 const fire=(data,{source=w,origin='https://cardybara.dev'}={})=>listeners.forEach(f=>f({data,source,origin}));
 fire({channel:'cardybara-dashboard',type:'refresh',requestId:'r1',banks:['Chase'],cards:[]});
 // Other channels, other windows and other origins are not relayed.
 fire({channel:'cardybara-legacy-dashboard',type:'hello'});
 fire({channel:'cardybara-dashboard',type:'hello',requestId:'x'},{source:{}});
 fire({channel:'cardybara-dashboard',type:'hello',requestId:'y'},{origin:'https://evil.example'});
 await new Promise(r=>setTimeout(r,0));
 assert.deepEqual(rt.opened[0].sent.map(m=>m.requestId),['h','r1']);
 assert.deepEqual(posted.map(([m,o])=>[m.channel,m.type,m.requestId,o]),[['cardybara-extension','ack','r1','https://cardybara.dev']]);
 // A state push reaches the page with the extension's channel, whatever the message says its channel is.
 rt.opened[0].push({type:'state',channel:'cardybara-dashboard',version:'1.1.0',state:{schema:2}});
 assert.equal(posted.at(-1)[0].channel,'cardybara-extension');assert.equal(posted.at(-1)[0].type,'state');
 // Not an object, or too large: dropped.
 rt.opened[0].push('text');rt.opened[0].push({type:'state',state:{blob:'x'.repeat(4000001)}});
 assert.equal(posted.length,2);
 // The worker went away: the next request opens a new port.
 rt.opened[0].drop();
 fire({channel:'cardybara-dashboard',type:'hello',requestId:'r2'});
 await new Promise(r=>setTimeout(r,0));
 assert.equal(rt.opened.length,2);assert.deepEqual(rt.opened[1].sent.map(m=>m.requestId),['r2']);
});

test('the connector id derives from release.json\'s public key; overrides are validated; no key means no id',()=>{
 const key=generateKeyPairSync('rsa',{modulusLength:2048}).publicKey.export({type:'spki',format:'der'}).toString('base64');
 const id=idFromKey(key);
 assert.match(id,/^[a-p]{32}$/);assert.equal(idFromKey(key),id);
 assert.equal(buildId({},{connectorKey:key}),id);
 assert.equal(buildId({CARDYBARA_CONNECTOR_KEY:key},{}),id);
 assert.equal(buildId({CARDYBARA_CONNECTOR_ID:ID},{connectorKey:key}),ID);
 assert.equal(buildId({},{}),null);
 assert.throws(()=>buildId({CARDYBARA_CONNECTOR_ID:'Z'.repeat(32)},{}));
 assert.throws(()=>idFromKey('not base64!'));
 assert.throws(()=>idFromKey(Buffer.from('not a key').toString('base64')));
 // The committed config: with no key a production web build offers no bridge; with one (set 2026-12-13) the id derives from it.
 const release=JSON.parse(readFileSync(new URL('../release.json',import.meta.url),'utf8'));
 if(release.connectorKey===undefined)assert.equal(buildId({},release),null);else assert.match(buildId({},release),/^[a-p]{32}$/);
});

test('the bridge needs no CSP change: connect-src stays self plus the gateway, and the bridge sends no network request',()=>{
 const csp=/Content-Security-Policy: (.+)/.exec(webHeaders('https://gateway.example'))[1];
 assert.equal(/connect-src ([^;]+)/.exec(csp)[1],"'self' https://gateway.example");
 assert.equal(/connect-src ([^;]+)/.exec(/Content-Security-Policy: (.+)/.exec(webHeaders(null))[1])[1],"'self'");
 const source=readFileSync(new URL('../src/platform/connector.js',import.meta.url),'utf8');
 assert.doesNotMatch(source,/\bfetch\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon/);
 assert.deepEqual([...new Set([...source.matchAll(/chrome\??\.(\w+)/g)].map(m=>m[1]))],['runtime'],'chrome.runtime only');
 assert.deepEqual([...source.matchAll(/runtime\.(\w+)\(/g)].map(m=>m[1]),['connect']);
});
