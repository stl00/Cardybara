// #1062: a wallet the server refuses (413 too_large, 422 invalid_document) is not sent again by itself. Engine part with a
// stub server; every card is synthetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readWalletDocument,replaceWalletDocument} from '../src/walletDocument.js';
import {newWalletCard,WALLET_CARDS_KEY} from '../src/walletRegistry.js';
import {cardProducts} from '../src/productCatalog.js';
import {startWalletSync,setSyncOn,readSyncState,ACCOUNT_SESSION_KEY,SYNC_NOW_EVENT} from '../src/walletSync.js';
import {syncLine,canSyncNow,syncWarns} from '../src/syncStatus.js';

const memory=()=>{const m=new Map();return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k),dump:()=>JSON.stringify([...m].filter(([k])=>!['cardybara-sync-v1','cardybara-sync-empty-v1'].includes(k)).sort())};};
const quiet=()=>new Promise(r=>setTimeout(r,50));
const until=async(ok)=>{const end=Date.now()+10000;while(!ok()&&Date.now()<end)await new Promise(r=>setTimeout(r,5));assert.ok(ok(),'timed out');await quiet();};

function device(putStatus){
 const storage=memory(),win=new EventTarget(),requests=[],statuses=[],retries=[];
 setSyncOn(storage,true);
 storage.setItem(ACCOUNT_SESSION_KEY,JSON.stringify({token:'cbs_'+'A'.repeat(43)}));
 storage.setItem(WALLET_CARDS_KEY,JSON.stringify([newWalletCard({bank:cardProducts[0].bank,name:'Synthetic One',tail:'1111'},'card-1')]));
 const server={put:putStatus,document:null,revision:0};
 const fetchFn=async(url,init)=>{
  requests.push(init.method);
  const reply=(status,body)=>({ok:status<300,status,json:async()=>body});
  if(init.method==='GET')return reply(200,{revision:server.revision,formatVersion:server.document?1:null,document:server.document,updatedAt:null});
  if(server.put!==200)return reply(server.put,{error:{code:server.put===413?'too_large':'invalid_document'}});
  server.document=JSON.parse(init.body).document;return reply(200,{revision:++server.revision});
 };
 const ledgers={readBenefitEvents:async()=>[],readCostEvents:async()=>[],importBenefitEvents:async()=>{},importCostEvents:async()=>{}};
 // The retry and debounce timers are held, so the test sees what was scheduled and can fire it.
 let checks=null;
 const stop=startWalletSync({gateway:'https://gateway.test',storage,win,doc:null,fetchFn,onStatus:s=>statuses.push(s),
  readLocal:()=>readWalletDocument({storage,...ledgers}),applyLocal:doc=>replaceWalletDocument(doc,{storage,...ledgers}),
  interval:{set:f=>{checks=f;return 1;},clear:()=>{}},timers:{set:(f,ms)=>{const t={f,ms,live:true};retries.push(t);return t;},clear:t=>{t.live=false;}}});
 const fire=()=>{for(const t of retries.splice(0))if(t.live)t.f();};
 return {storage,win,requests,statuses,retries,server,stop,fire,check:()=>checks(),last:()=>statuses.at(-1),
  pending:()=>retries.filter(t=>t.live).length,ask:()=>win.dispatchEvent(new Event(SYNC_NOW_EVENT))};
}

for(const [status,code] of [[413,'too_large'],[422,'invalid_document']]){
 test(`${status} ends automatic sync as ${code} and keeps the wallet as it is`,async()=>{
  const d=device(status);const before=d.storage.dump();
  await until(()=>d.last()===code);
  assert.deepEqual(d.requests,['GET','PUT']);
  assert.equal(d.pending(),0,'no retry and no periodic pull is scheduled');
  assert.equal(d.storage.dump(),before,'local stores are unchanged');
  assert.equal(d.server.document,null,'no server copy');
  assert.equal(readSyncState(d.storage).base,null);
  // Focus, coming online, a local change and the periodic check send nothing again.
  d.win.dispatchEvent(new Event('focus'));d.win.dispatchEvent(new Event('online'));
  d.win.dispatchEvent(new Event('cardybara-card-edits-change'));d.check();d.fire();await quiet();
  assert.deepEqual(d.requests,['GET','PUT']);
  assert.deepEqual(d.statuses,['syncing',code],'the sentence stays');
  assert.ok(Number.isFinite(readSyncState(d.storage).changedAt),'the local edit is still counted');
  d.stop();
 });
}
test('Sync now asks again after invalid_document, once, and sync resumes when the gateway accepts',async()=>{
 const d=device(422);await until(()=>d.last()==='invalid_document');
 d.ask();await until(()=>d.statuses.length===4);
 assert.equal(d.last(),'invalid_document');
 assert.deepEqual(d.requests,['GET','PUT','GET','PUT']);
 assert.equal(d.pending(),0);
 d.server.put=200;d.ask();await until(()=>d.last()==='synced');
 assert.equal(d.pending(),1,'the periodic pull is back');
 d.stop();
});
test('Sync now sends nothing after too_large',async()=>{
 const d=device(413);await until(()=>d.last()==='too_large');
 d.ask();await quiet();
 assert.deepEqual(d.requests,['GET','PUT']);
 d.stop();
});
test('each refusal has its own sync line; only invalid_document keeps Sync now',()=>{
 for(const status of ['too_large','invalid_document']){
  assert.equal(syncLine({on:true,status,syncedAt:null}).kind,status);
  assert.equal(syncWarns(status),true);
 }
 assert.equal(canSyncNow({kind:'invalid_document'}),true);
 assert.equal(canSyncNow({kind:'too_large'}),false);
});
