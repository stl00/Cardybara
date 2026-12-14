// #1100: when sync folds two cards, their fee and benefit records move to the card that stayed. Two device profiles,
// each with its own IndexedDB and the real ledger stores. Every wallet, card and amount below is synthetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import {IDBFactory} from 'fake-indexeddb';
import {readWalletDocument,replaceWalletDocument,writeWalletDocument} from '../src/walletDocument.js';
import {appendCostEvent,readCostEvents,importCostEvents} from '../src/costStore.js';
import {appendBenefitEvent,readBenefitEvents,importBenefitEvents} from '../src/personalStore.js';
import {createAccountTransport,createWalletSync,setSyncOn} from '../src/walletSync.js';
import {cardProducts} from '../src/productCatalog.js';

globalThis.window=new EventTarget();
const PRODUCT=cardProducts[0];
const card=(id,identitySource)=>({id,bank:PRODUCT.bank,region:PRODUCT.region,name:PRODUCT.name,currency:'USD',tail:'1111',identitySource});
const BANK=card('bank-1','bank-page'),MANUAL=card('manual-1','manual');
const KEY='cardybara-wallet-cards-v1';
const fee=(start='2026-01-01',end='2026-12-31')=>({start,end,currency:'USD',listedFee:95,charged:95,refund:0,waiver:'none',note:''});
const memory=()=>{const m=new Map();return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)};};
const ledgers={readBenefitEvents,readCostEvents,importBenefitEvents,importCostEvents};

function fakeServer(){
 const s={revision:0,document:null,formatVersion:null,updatedAt:null};
 s.fetch=async(url,init)=>{
  const reply=(status,body)=>({ok:status<300,status,json:async()=>body});
  if(init.method==='GET')return reply(200,JSON.parse(JSON.stringify(s)));
  const b=JSON.parse(init.body);
  if(b.baseRevision!==s.revision)return reply(409,{});
  s.revision++;s.document=b.document;s.formatVersion=b.formatVersion;s.updatedAt=s.revision;
  return reply(200,{revision:s.revision});
 };
 return s;
}
// One browser profile: its own storage and IndexedDB. `run` makes it the current one.
function device(server,cards,extra={}){
 const storage=memory(),idb=new IDBFactory();
 setSyncOn(storage,true);storage.setItem(KEY,JSON.stringify(cards));
 for(const [k,v] of Object.entries(extra))storage.setItem(k,JSON.stringify(v));
 const run=f=>{globalThis.indexedDB=idb;return f();};
 const engine=createWalletSync({transport:createAccountTransport({gateway:'https://gateway.example.test',token:()=>'t',fetchFn:server.fetch}),
  readLocal:()=>readWalletDocument({storage,...ledgers}),applyLocal:doc=>replaceWalletDocument(doc,{storage,...ledgers}),
  storage,isOn:()=>true,timers:{set:()=>0,clear:()=>{}}});
 return {storage,run,sync:()=>run(async()=>assert.equal(await engine.sync(),'synced')),
  ids:()=>JSON.parse(storage.getItem(KEY)).map(c=>c.id).sort(),
  cost:()=>run(readCostEvents),benefit:()=>run(readBenefitEvents),
  record:(id,cycle=fee())=>run(async()=>{await appendCostEvent('fee',id,cycle);await appendBenefitEvent(JSON.stringify([id,'rule.synthetic']),'dismissed',null);})};
}
const costCards=async d=>(await d.cost()).map(e=>[e.cardId,JSON.parse(e.key)[1]]);
const benefitCards=async d=>(await d.benefit()).map(e=>JSON.parse(e.key)[0]);

test('a fee record and a benefit record made on the bank-read card follow the folded card on both devices',async()=>{
 const server=fakeServer(),desktop=device(server,[BANK]),phone=device(server,[MANUAL]);
 await desktop.record('bank-1');
 await desktop.sync();await phone.sync();await desktop.sync();await phone.sync();
 for(const d of [desktop,phone]){
  assert.deepEqual(d.ids(),['manual-1']);
  assert.deepEqual(await costCards(d),[['manual-1','manual-1']]);
  assert.deepEqual(await benefitCards(d),['manual-1']);
 }
});

test('records an earlier sync left on the dropped id move once the bank-read card shows up again',async()=>{
 const server=fakeServer(),desktop=device(server,[MANUAL]),phone=device(server,[MANUAL]);
 await desktop.record('bank-1');
 await desktop.sync();await phone.sync();
 // The collector puts the bank-read row back into the desktop's registry, so the pairing is known.
 desktop.storage.setItem(KEY,JSON.stringify([MANUAL,BANK]));
 await desktop.sync();await phone.sync();await desktop.sync();
 for(const d of [desktop,phone]){
  assert.deepEqual(await costCards(d),[['manual-1','manual-1']]);
  assert.deepEqual(await benefitCards(d),['manual-1']);
 }
});

test('a declined pair keeps each card\'s own records',async()=>{
 const server=fakeServer(),declined={schema:1,declined:[{manualId:'manual-1',bankId:'bank-1'}]};
 const desktop=device(server,[BANK],{'cardybara-card-merges-v1':declined}),phone=device(server,[MANUAL]);
 await desktop.record('bank-1');await phone.record('manual-1');
 await desktop.sync();await phone.sync();await desktop.sync();
 for(const d of [desktop,phone]){
  assert.deepEqual(d.ids(),['bank-1','manual-1']);
  assert.deepEqual((await costCards(d)).map(x=>x[0]).sort(),['bank-1','manual-1']);
  assert.deepEqual((await benefitCards(d)).sort(),['bank-1','manual-1']);
 }
});

test('overlapping fee years on the two folded cards do not stop sync or lose a record',async()=>{
 const server=fakeServer(),desktop=device(server,[BANK]),phone=device(server,[MANUAL]);
 await desktop.record('bank-1',fee('2026-03-01','2027-02-28'));await phone.record('manual-1');
 await desktop.sync();await phone.sync();await desktop.sync();await phone.sync();
 for(const d of [desktop,phone]){
  assert.deepEqual((await costCards(d)).map(x=>x[0]).sort(),['bank-1','manual-1']);
  assert.deepEqual(await benefitCards(d),['manual-1','manual-1']);
 }
});

test('a backup made before the fold still imports and leaves the moved records where they are',async()=>{
 const server=fakeServer(),desktop=device(server,[BANK]),phone=device(server,[MANUAL]);
 await desktop.record('bank-1');
 const backup=await desktop.run(()=>readWalletDocument({storage:desktop.storage,...ledgers}));
 await desktop.sync();await phone.sync();await desktop.sync();
 await desktop.run(()=>writeWalletDocument(backup,{storage:desktop.storage,...ledgers}));
 assert.deepEqual(await costCards(desktop),[['manual-1','manual-1']]);
 assert.deepEqual(await benefitCards(desktop),['manual-1']);
});
