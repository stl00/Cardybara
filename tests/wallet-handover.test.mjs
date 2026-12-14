// #1118: a wallet kept in the extension moves into the PWA without loss. The old extension's wallet page offers its
// wallet; the real worker (extension-next/background.js, on a fake chrome) answers the PWA over the bridge; the PWA
// imports it with the backup's merge rules and confirms. Every wallet here is synthetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readWalletDocument,writeWalletDocument,WALLET_FORMAT_VERSION} from '../src/walletDocument.js';
import {newWalletCard} from '../src/walletRegistry.js';
import {cardProducts} from '../src/productCatalog.js';
import {valuationTable} from '../src/pointValues.js';
import {handoverOffer,handoverNotice,handoverId,handoverUrl,receivedHandover,importHandover,walletCardIds,ask,HANDOVER_ROUTE} from '../src/walletHandover.js';
import {HANDOVER_KEY as PAGE_KEY} from '../src/platform/extension.js';
import {APP_ORIGIN,PORT_NAME,HANDOVER_KEY,bridgeRequest,bridgeProblems,bridgeHandover,confirmHandover,openAfterUpdate} from '../extension-next/bridge.js';
import {heavyWalletDocument} from './heavy-wallet.mjs';

const manifest=JSON.parse(readFileSync(new URL('../extension-next/manifest.json',import.meta.url),'utf8'));
const OLD_ID='abcdefghijklmnopabcdefghijklmnop';
const AT='2026-12-14T09:00:00.000Z';

const memory=()=>{const m=new Map();return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),keys:()=>[...m.keys()]};};
const ledgers=()=>{const personal=[],cost=[];return {personal,cost,
 readBenefitEvents:async()=>structuredClone(personal),readCostEvents:async()=>structuredClone(cost),
 importBenefitEvents:async b=>{for(const e of b.events)if(!personal.some(x=>x.id===e.id))personal.push(structuredClone(e));},
 importCostEvents:async b=>{for(const e of b.events)if(!cost.some(x=>x.id===e.id))cost.push(structuredClone(e));}};};
const device=()=>{const storage=memory(),l=ledgers();return {storage,l,deps:{storage,...l}};};

// The fixture wallets: an empty one, a small one with every section (a snapshot card, a manual card, a removed card,
// a product choice, a paid mark, a point value, reminder settings, favourites) and the heavy-use wallet (#1063) with
// edits and fee dates, benefit and cost records, readings and balances on 30 cards.
const product=cardProducts[0],programme=valuationTable.programmes[0];
const fixtures={
 empty:async()=>({formatVersion:WALLET_FORMAT_VERSION}),
 small:async()=>({
  cards:[{id:'snap-1',name:'Synthetic Snapshot Card',bank:product.bank,region:product.region}],rewards:[],transactions:[],offers:[],benefits:[],connections:[],
  formatVersion:WALLET_FORMAT_VERSION,
  walletCards:{cards:[newWalletCard({bank:product.bank,name:'Synthetic Manual',tail:'1111'},'manual-1')],removed:[{id:'gone-1',bank:product.bank,tail:'2222'}]},
  cardEdits:{schema:1,edits:[{cardId:'manual-1',name:'Synthetic nickname',feeDate:{month:4,day:15,year:2026}}]},
  cardProducts:{schema:1,choices:[{cardId:'manual-1',productId:product.id}]},
  paymentMarks:{schema:1,marks:[{key:'["manual-1","date","2026-12-01"]',at:'2026-11-01T00:00:00.000Z'}]},
  pointValues:{schema:1,values:[{id:programme.id,cents:1.5,at:'2026-11-02T00:00:00.000Z'}]},
  reminderSettings:{enabled:true,bills:true,credits:false,fees:true,billDays:7,creditDays:3,feeDays:1,showAmounts:false},
  favorites:['manual-1','snap-1'],personalBenefits:{schema:1,events:[]},costLedger:{schema:1,events:[]},
 }),
 heavy:heavyWalletDocument,
};
// The old extension's storage, holding the fixture as its wallet page would have stored it.
async function oldExtension(name){
 const old=device();await writeWalletDocument(await fixtures[name](),old.deps);
 return {...old,doc:await readWalletDocument(old.deps)};
}

// A fake chrome with what the worker touches, one storage per install. `install` swaps in another install's storage.
function fakeChrome(id){
 let store={};const on={},created=[];
 const listener=name=>({addListener:f=>(on[name]??=[]).push(f)});
 const runtime={id,getURL:p=>`chrome-extension://${runtime.id}/${p}`,getManifest:()=>manifest,onMessage:listener('message'),onConnectExternal:listener('connect'),onMessageExternal:listener('external'),onInstalled:listener('installed'),sendMessage:async()=>{}};
 const chrome={runtime,permissions:{contains:async()=>false},
  storage:{local:{get:async k=>({[k]:structuredClone(store[k])}),set:async s=>Object.assign(store,structuredClone(s)),remove:async k=>{delete store[k];},setAccessLevel:async()=>{}},onChanged:listener('storage')},
  alarms:{onAlarm:listener('alarm'),create:async()=>{},clear:async()=>{}},notifications:{onClicked:listener('click'),create:async()=>{}},
  tabs:{onUpdated:listener('updated'),onRemoved:listener('removed'),query:async()=>[],get:async t=>({id:t,url:APP_ORIGIN+'/',status:'complete'}),update:async()=>({}),reload:async()=>{},sendMessage:async()=>{},create:async o=>{created.push(o);return {id:created.length};}},
  scripting:{executeScript:async()=>[]}};
 chrome.storage.session=chrome.storage.local;
 return {chrome,on,created,get store(){return store;},install(newId,storage={}){runtime.id=newId;store=storage;}};
}
const fake=fakeChrome(OLD_ID);globalThis.chrome=fake.chrome;
await import('../extension-next/background.js?handover');
const settle=()=>new Promise(r=>setTimeout(r,20));
const pwaSender={origin:APP_ORIGIN,url:`${APP_ORIGIN}/#${HANDOVER_ROUTE}=${OLD_ID}`,frameId:0,tab:{id:7},documentLifecycle:'active'};
// The PWA's connector (src/platform/connector.js's shape) over a port to the worker, as the hand-over address opens it.
function pwaConnector(sender=pwaSender){
 const listeners=new Set(),inbox=[];let disconnected=false;const port={name:PORT_NAME,sender,
  postMessage:m=>{inbox.push(structuredClone(m));for(const l of [...listeners])l(structuredClone(m));},disconnect:()=>{disconnected=true;},
  onMessage:{addListener:f=>(port.handlers??=[]).push(f)},onDisconnect:{addListener:()=>{}}};
 fake.on.connect.forEach(f=>f(port));
 let n=0;
 return {inbox,get disconnected(){return disconnected;},on:fn=>{listeners.add(fn);return()=>listeners.delete(fn);},post:m=>{if(disconnected)return false;port.handlers.forEach(f=>f(m));return true;},uuid:()=>`req-${++n}`};
}
const pwaAsk=(c,m)=>ask(c,m,{uuid:c.uuid,timeoutMs:2000});
// The extension's wallet page pressing the hand-over button (src/platform/extension.js handover.offer).
async function offer(old){const o=await handoverOffer({...old.deps,now:()=>AT});await fake.chrome.storage.local.set({[PAGE_KEY]:o});return o;}

test('the wallet page and the worker use one storage key, and the hand-over address names the old install',()=>{
 assert.equal(PAGE_KEY,HANDOVER_KEY);
 assert.equal(handoverUrl(APP_ORIGIN,OLD_ID),`${APP_ORIGIN}/#wallet-handover=${OLD_ID}`);
 assert.equal(handoverId(`#wallet-handover=${OLD_ID}`),OLD_ID);
 for(const bad of ['',`#wallet-handover=${OLD_ID}x`,'#wallet-handover=ABCDEFGHIJKLMNOPABCDEFGHIJKLMNOP','#wallet-handover=qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq','#overview',`#x&wallet-handover=${OLD_ID}`])assert.equal(handoverId(bad),null,bad);
 assert.equal(handoverUrl(APP_ORIGIN,'not-an-id'),null);
});

for(const name of Object.keys(fixtures))test(`round trip: the ${name} wallet in the old extension equals the wallet the PWA imported`,async()=>{
 fake.install(OLD_ID,{});
 const old=await oldExtension(name);
 const offered=await offer(old);
 assert.equal(offered.cards,walletCardIds(old.doc).length);
 const pwa=device(),c=pwaConnector();
 const answer=await pwaAsk(c,{type:'wallet-handover'});
 assert.deepEqual(bridgeProblems(answer),[],'the answer passes the bridge boundary as sent');
 const received=receivedHandover(answer);
 assert.ok(received,'the PWA received the wallet');
 const r=await importHandover(received,{...pwa.deps});
 assert.deepEqual(r.missing,[]);assert.equal(r.cards,offered.cards);
 // Cards, edits and fee dates, benefit and cost records, point values, reminders and every other section: equal.
 const got=await readWalletDocument(pwa.deps);
 assert.deepEqual(got,old.doc);
 assert.deepEqual(pwa.l.personal,old.l.personal);assert.deepEqual(pwa.l.cost,old.l.cost);
 if(name==='heavy'){assert.ok(old.l.personal.length&&old.l.cost.length&&old.doc.cardEdits.edits.length&&old.doc.pointValues.values.length&&old.doc.reminderSettings.enabled,'the heavy fixture carries every kind of record');}
 if(name==='small')assert.deepEqual(got.cardEdits.edits[0].feeDate,{month:4,day:15,year:2026},'the fee date came across');
 // Importing the same hand-over again changes nothing (the backup's merge is idempotent).
 await importHandover(received,{...pwa.deps});assert.deepEqual(await readWalletDocument(pwa.deps),old.doc);
 // The confirmation marks it moved; the old wallet and the offered document stay where they were.
 const done=await pwaAsk(c,{type:'wallet-handover-done',cards:r.cards});
 assert.equal(done.confirmed,true);
 const kept=fake.store[HANDOVER_KEY];
 assert.deepEqual(kept.document,offered.document);assert.equal(kept.confirmedCards,r.cards);
 assert.deepEqual(await readWalletDocument(old.deps),old.doc,'the old storage is untouched');
 assert.equal(handoverNotice({cards:offered.cards,stored:kept}).state,offered.cards?'moved':'none');
});

test('negative control: without the hand-over the PWA gets nothing, imports nothing, and the old wallet page keeps the notice',async()=>{
 fake.install(OLD_ID,{});
 const old=await oldExtension('small');
 const pwa=device(),c=pwaConnector();
 const answer=await pwaAsk(c,{type:'wallet-handover'});
 assert.equal(answer.handover,null);assert.equal(receivedHandover(answer),null);
 await assert.rejects(importHandover(receivedHandover(answer),pwa.deps),/no_handover/);
 assert.deepEqual(pwa.storage.keys(),[],'nothing was written to the PWA');
 assert.deepEqual(handoverNotice({cards:walletCardIds(old.doc).length,stored:null}),{state:'pending',cards:2,offered:false});
 // A confirmation without an offer changes nothing.
 const done=await pwaAsk(c,{type:'wallet-handover-done',cards:2});
 assert.equal(done.confirmed,false);assert.equal(fake.store[HANDOVER_KEY],undefined);
});

test('upgrade: in place it opens the PWA once; the tagged package with its fixed id starts empty, so only the old install can hand over',async()=>{
 fake.install(OLD_ID,{});
 const old=await oldExtension('small');
 const offered=await offer(old);
 const installed=details=>{fake.on.installed.forEach(f=>f(details));return settle();};
 // An update in place (same id, same storage) with an unconfirmed offer opens the PWA at the old install's address, once.
 fake.created.length=0;
 await installed({reason:'update',previousVersion:'0.2.0'});
 assert.deepEqual(fake.created,[{url:`${APP_ORIGIN}/#wallet-handover=${OLD_ID}`}]);
 await installed({reason:'update',previousVersion:'0.2.0'});
 assert.equal(fake.created.length,1,'only once per version');
 await installed({reason:'chrome_update'});assert.equal(fake.created.length,1);
 // Replacing the old package with the tagged one: a different id and an empty storage. It has no wallet to hand over and opens nothing.
 const oldStore=fake.store;
 fake.install('jbbnbkapgbaipkaekaaplficcjopjagj',{});
 await installed({reason:'install'});await installed({reason:'update'});
 assert.equal(fake.created.length,1);
 const fresh=await pwaAsk(pwaConnector({...pwaSender,url:APP_ORIGIN+'/'}),{type:'wallet-handover'});
 assert.equal(fresh.handover,null,'the new install has nothing: the hand-over must happen before the old one is replaced');
 assert.equal(handoverNotice({cards:offered.cards,stored:oldStore[HANDOVER_KEY]}).state,'pending','the old page still shows the notice');
 // Back on the old install (it was kept), the hand-over completes and the update opens nothing more.
 fake.install(OLD_ID,oldStore);
 const pwa=device(),c=pwaConnector();
 const r=await importHandover(receivedHandover(await pwaAsk(c,{type:'wallet-handover'})),pwa.deps);
 assert.equal((await pwaAsk(c,{type:'wallet-handover-done',cards:r.cards})).confirmed,true);
 assert.deepEqual(await readWalletDocument(pwa.deps),old.doc);
 fake.store[HANDOVER_KEY].openedFor=undefined;
 await installed({reason:'update'});assert.equal(fake.created.length,1,'a confirmed hand-over opens nothing');
});

test('a confirmation for fewer cards than offered does not mark the wallet moved',()=>{
 const stored={schema:1,document:{formatVersion:WALLET_FORMAT_VERSION},cards:3,offeredAt:AT};
 assert.equal(confirmHandover(stored,2,AT),stored);
 assert.equal(confirmHandover(stored,'3',AT),stored);
 assert.equal(confirmHandover(null,3,AT),null);
 assert.deepEqual(confirmHandover(stored,3,AT),{...stored,confirmedAt:AT,confirmedCards:3});
 assert.equal(handoverNotice({cards:4,stored:confirmHandover(stored,3,AT)}).state,'pending','a card added after the hand-over brings the notice back');
 assert.equal(bridgeHandover({...stored,cards:-1}),null);assert.equal(bridgeHandover({schema:2,document:{},cards:1}),null);
 assert.equal(openAfterUpdate(stored,{reason:'install'},'1.1.0'),false);assert.equal(openAfterUpdate(stored,{reason:'update'},'1.1.0'),true);
 assert.equal(openAfterUpdate({...stored,openedFor:'1.1.0'},{reason:'update'},'1.1.0'),false);
});

test('the hand-over requests are validated like every bridge request, and another origin gets nothing',async()=>{
 assert.equal(bridgeRequest({type:'wallet-handover',requestId:'r',channel:'cardybara-dashboard'}).type,'wallet-handover');
 assert.equal(bridgeRequest({type:'wallet-handover-done',requestId:'r',cards:2}).cards,2);
 for(const bad of [{type:'wallet-handover',requestId:'r',document:{}},{type:'wallet-handover-done',requestId:'r'},{type:'wallet-handover-done',requestId:'r',cards:-1},{type:'wallet-handover-done',requestId:'r',cards:1.5},{type:'wallet-handover-done',requestId:'r',cards:2,confirmedAt:AT}])
  assert.throws(()=>bridgeRequest(bad),undefined,JSON.stringify(bad));
 fake.install(OLD_ID,{});await offer(await oldExtension('small'));
 const evil=pwaConnector({...pwaSender,origin:'https://evil.example',url:'https://evil.example/'});
 assert.equal(evil.disconnected,true);assert.deepEqual(evil.inbox,[]);
});

test('a wallet from a newer build is not imported and nothing is written',async()=>{
 const pwa=device();
 await assert.rejects(importHandover({document:{formatVersion:WALLET_FORMAT_VERSION+1},cards:0},pwa.deps),/wallet_format_newer/);
 assert.deepEqual(pwa.storage.keys(),[]);
});
