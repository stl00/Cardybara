// One card whose sources show a different number of digits is one row, and stays one (stl00/Cardybara#1614). The page's
// connector step, the card merge and the wallet sync run here as the page runs them, against an in-memory server with the
// gateway's wallet contract. Every card, digit and amount is synthetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import {cardProducts} from '../src/productCatalog.js';
import {joinCards,planCardMerges} from '../src/cardMerge.js';
import {answerMerge,readDeclined,readMergeState,runCardMerges,undoMerge} from '../src/cardMergeFlow.js';
import {WALLET_CARDS_KEY,WALLET_REMOVED_KEY,editManualCard,liftRemoval,mergeWalletCards,newWalletCard,pendingRemovals,removeWalletCard,withFoldedRows,withoutRemoved,withoutRemovedCards} from '../src/walletRegistry.js';
import {CARD_EDITS_KEY,readCardEdits} from '../src/cardEdits.js';
import {CARD_PRODUCT_KEY} from '../src/cardProductChoice.js';
import {PAYMENT_MARKS_KEY} from '../src/paymentStates.js';
import {LIVE_KEY,applyLive} from '../src/live.js';
import {applyPlaid,matchPlaidCards,plaidCardKey,readPlaidLinks,savePlaidLinks} from '../src/plaidCards.js';
import {readBankReadings} from '../src/bankReadings.js';
import {readManualBalances,setManualBalance} from '../src/manualBalances.js';
import {preselectedMerges} from '../src/frictionDefaults.js';
import {readWalletDocument,replaceWalletDocument,writeWalletDocument} from '../src/walletDocument.js';
import {createWalletSync,setSyncOn,stableJson} from '../src/walletSync.js';

const FAVORITES='cardybara-favorites';
const memory=()=>{const m=new Map();return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)};};
// Two products of each issuer, from the catalogue: the rule must hold for any issuer, so none is written into it.
const ISSUERS=[['Amex US','American Express'],['Chase','Chase']].map(([bank,institution])=>{
 const [A,B]=cardProducts.filter(p=>p.bank===bank&&p.region==='US');return {bank,institution,A,B};
});
const manual=(p,id,tail,name=p.name)=>newWalletCard({bank:p.bank,name,tail,currency:'USD'},id);
const page=(p,tail,name=p.name)=>({...manual(p,`discovered-${p.bank.toLowerCase().replaceAll(' ','-')}-${tail}`,tail,name),identitySource:'bank-page'});
const plaid=(i,mask,over={})=>({itemId:'item',accountId:'acc-'+mask,institution:i.institution,name:i.A.name,mask,subtype:'credit card',currency:'USD',balance:410.5,statementBalance:390.25,minimumPayment:35,dueDate:'2026-12-26',readAt:Math.floor(Date.parse('2026-12-01T12:00:00Z')/1000),...over});
const ids=cards=>cards.map(c=>c.id).sort();

function server(){
 const s={revision:0,document:null,updatedAt:null,clock:1_700_000_000};
 s.transport={
  get:async()=>structuredClone({revision:s.revision,document:s.document,formatVersion:s.formatVersion,updatedAt:s.updatedAt}),
  put:async b=>{if(b.baseRevision!==s.revision)return {ok:false,status:409};s.revision++;s.document=structuredClone(b.document);s.formatVersion=b.formatVersion;s.updatedAt=++s.clock;return {ok:true,revision:s.revision};},
 };
 return s;
}
/** One device: the wallet's stores, the connector step of the page (main.jsx) and its sync engine. */
function device(srv,registry=[]){
 const storage=memory(),ledger={cost:[],benefit:[]};
 const put=list=>async(b,{moves=false}={})=>{for(const e of b.events){const i=ledger[list].findIndex(x=>x.id===e.id);if(i<0)ledger[list].push(e);else if(moves)ledger[list][i]=e;}};
 const rewrite=list=>async rows=>{for(const r of rows)ledger[list][ledger[list].findIndex(x=>x.id===r.id)]=r;};
 const io={readCostEvents:async()=>structuredClone(ledger.cost),readBenefitEvents:async()=>structuredClone(ledger.benefit),rewriteCostEvents:rewrite('cost'),rewriteBenefitEvents:rewrite('benefit')};
 const get=(k,f=[])=>JSON.parse(storage.getItem(k))??f,set=(k,v)=>storage.setItem(k,JSON.stringify(v));
 const read=()=>readWalletDocument({storage,readBenefitEvents:io.readBenefitEvents,readCostEvents:io.readCostEvents});
 const write={storage,importBenefitEvents:put('benefit'),importCostEvents:put('cost'),knownCard:()=>true};
 const rules=()=>({choices:get(CARD_PRODUCT_KEY),declined:readDeclined(storage)});
 set(WALLET_CARDS_KEY,registry);
 if(srv)setSyncOn(storage,true);
 const engine=srv&&createWalletSync({transport:srv.transport,readLocal:read,applyLocal:(d,from)=>replaceWalletDocument(d,{...write,from}),storage,isOn:()=>true,timers:{set:()=>0,clear(){}}});
 const d={storage,io,ledger,get,set,read,write,registry:()=>get(WALLET_CARDS_KEY),
  shown:()=>mergeWalletCards({cards:[]},d.registry(),rules()).cards,
  async connector(found){
   set(WALLET_CARDS_KEY,joinCards(d.registry(),withoutRemovedCards(found,get(WALLET_REMOVED_KEY),d.registry()),rules()).registry);
   return runCardMerges({storage,io});
  },
  async sync(){assert.equal(await engine.sync(),'synced');}};
 return d;
}

for(const i of ISSUERS){
 const M='m1',CASES=[
  ['4/4 same',['9001'],['9001'],1,1],
  ['4/5 same card',['9001'],['39001'],1,1],
  ['5/4 same card',['39001'],['9001'],1,1],
  ['5/5 same',['39001'],['39001'],1,1],
  ['5/5 that share the last four',['19001'],['29001'],2,0],
  ['4/5 other digits',['9002'],['39001'],2,1],
  ['one four-digit row, two page cards that share the last four',['9001'],['19001','29001'],3,0,true],
 ];
 for(const [label,own,found,rows,paired,asked=false] of CASES)test(`${i.bank}, ${label}: ${rows} row(s), ${paired} Plaid pair(s)`,async()=>{
  const d=device(null,own.map((t,n)=>manual(i.A,M+n,t))),r=await d.connector(found.map(t=>page(i.A,t)));
  assert.equal(d.registry().length,rows,JSON.stringify(d.registry()));
  assert.equal(d.shown().length,rows,'the page shows the same rows');
  assert.equal(r.open.length>0,asked,'asked, never guessed');
  const cards=d.shown(),pairs=matchPlaidCards(cards,[plaid(i,'9001')]);
  assert.equal(pairs.length,paired);
  if(paired){
   const filled=applyPlaid({cards},[plaid(i,'9001')]).cards.find(c=>c.id===pairs[0][0]);
   assert.deepEqual([filled.balance,filled.statement,filled.minimum,filled.due],[410.5,390.25,35,'2026-12-26']);
  }
  // The same connector state again changes nothing.
  const before=stableJson(d.registry());await d.connector(found.map(t=>page(i.A,t)));assert.equal(stableJson(d.registry()),before);
 });

 for(const name of [i.A.name,'Synthetic Unnamed Card'])for(const digits of [['9001','9001'],['9001','39001'],['39001','9001']])for(const order of ['Plaid first','connector first'])
  test(`${i.bank}, ${digits.join('/')}, ${order}, ${name===i.A.name?'known':'unknown'} product: connector, merge and sync settle after one round on two devices`,async()=>{
   const srv=server(),found=[page(i.A,digits[1])],own=manual(i.A,'plaid-row',digits[0],name);
   const desktop=device(srv,order==='Plaid first'?[own]:[]),phone=device(srv,[manual(i.A,'phone-row',digits[0],name)]);
   const steps=order==='Plaid first'?[()=>desktop.sync(),()=>phone.sync(),()=>desktop.connector(found),()=>desktop.sync()]:[()=>desktop.connector(found),()=>desktop.sync(),()=>phone.sync()];
   for(const s of steps)await s();
   let held=null;
   // A page load: the connector's state joins a settled wallet without adding a row for sync to take away again.
   const round=async()=>{await desktop.connector(found);if(held)assert.equal(stableJson(desktop.registry()),held,'the connector state changes nothing');await desktop.sync();held=stableJson(desktop.registry());await phone.sync();await desktop.sync();return stableJson([desktop.registry(),phone.registry(),srv.document.walletCards]);};
   const first=await round();
   assert.equal(desktop.registry().length,1,JSON.stringify(desktop.registry()));
   await round();const revision=srv.revision;
   assert.equal(await round(),first,'round three equals round one');
   assert.equal(srv.revision,revision,'and nothing is pushed any more');
   assert.deepEqual(ids(phone.registry()),ids(desktop.registry()));
  });
}

const {A,B}=ISSUERS[0],I=ISSUERS[0];
const mark=(id,day)=>({key:JSON.stringify([id,'date',day]),at:'2026-12-01T10:00:00.000Z'});
const fee=id=>({schema:1,id:'e1',kind:'fee',cardId:id,key:JSON.stringify(['fee',id,'2026-01-01']),value:{start:'2026-01-01',end:'2026-12-31',currency:'USD',listedFee:95,charged:95,refund:0,waiver:'none',note:'',deleted:false},at:'2026-02-01T00:00:00.000Z'});
const used=id=>({schema:1,id:'b1',key:JSON.stringify([id,'rule','2026-01-01','2026-12-31']),status:'used',revisionId:'r',at:'2026-02-02T00:00:00.000Z'});
const live=id=>({[A.bank]:{attemptedAt:'2026-11-20T10:00:00Z',status:'updated',patches:[{id,capturedAt:'2026-11-20T10:00:00Z',fields:{balance:12.5},fieldCapturedAt:{balance:'2026-11-20T10:00:00Z'}}]}});
/** Every record the user can have on the manual row. */
function withRecords(d,id){
 d.set(CARD_EDITS_KEY,[{cardId:id,feeDate:{month:3,day:15}}]);d.set(CARD_PRODUCT_KEY,[{cardId:id,productId:A.id}]);
 d.set(PAYMENT_MARKS_KEY,[mark(id,'2026-12-05')]);d.set(FAVORITES,[id]);d.set(LIVE_KEY,live(id));
 savePlaidLinks(d.storage,[{key:plaidCardKey(plaid(I,'9001')),cardId:id}],null);
 setManualBalance(d.storage,{cardIds:[id],programmeId:'programme.amex-membership-rewards-us',amount:5000},Date.parse('2026-12-01T00:00:00Z'));
 d.ledger.cost.push(fee(id));d.ledger.benefit.push(used(id));
}
function assertRecords(d,id){
 assert.deepEqual(readCardEdits(d.storage).find(e=>e.cardId===id)?.feeDate,{month:3,day:15},'edit');
 assert.equal(d.get(CARD_PRODUCT_KEY).find(c=>c.cardId===id)?.productId,A.id,'product choice');
 assert.deepEqual(d.get(PAYMENT_MARKS_KEY).map(m=>m.key),[mark(id,'2026-12-05').key],'payment mark');
 assert.deepEqual(d.get(FAVORITES),[id],'favourite');
 assert.deepEqual(readPlaidLinks(d.storage).map(l=>l.cardId),[id],'Plaid link');
 assert.equal(readBankReadings(d.storage).banks[A.bank].patches.find(p=>p.id===id)?.fields.balance,12.5,'reading');
 assert.equal(readManualBalances(d.storage).rows.find(r=>r.card===id)?.amount,5000,'typed balance');
 assert.equal(d.ledger.cost[0].cardId,id,'cost');assert.equal(JSON.parse(d.ledger.benefit[0].key)[0],id,'benefit');
}

test('records on the manual row follow the merge; undo brings them back, and sync does not merge the pair again',async()=>{
 const srv=server(),d=device(srv,[manual(A,'m1','9001')]),found=[page(A,'39001')],P=found[0].id;
 withRecords(d,'m1');await d.sync();
 const r=await d.connector(found);
 assert.equal(r.applied.length,1);assert.deepEqual(ids(d.registry()),[P]);assertRecords(d,P);
 await d.sync();assertRecords(d,P);
 await undoMerge({storage:d.storage,io:d.io,bankId:P,manualId:'m1'});
 assert.deepEqual(ids(d.registry()),[P,'m1'].sort());assertRecords(d,'m1');
 const phone=device(srv);
 for(let n=0;n<2;n++){await d.sync();await d.connector(found);await phone.sync();}
 assert.deepEqual(ids(d.registry()),[P,'m1'].sort());assert.deepEqual(ids(phone.registry()),[P,'m1'].sort());
 assert.equal(d.shown().length,2,'the user said they are two cards');assert.equal(readMergeState(d.storage).undos.length,0);
});

test('a sync that folds the two rows itself keeps the same row and moves the same records',async()=>{
 const srv=server(),desktop=device(srv),phone=device(srv,[manual(A,'m1','9001')]),found=[page(A,'39001')],P=found[0].id;
 withRecords(phone,'m1');
 await desktop.connector(found);desktop.set(CARD_EDITS_KEY,[{cardId:P,openedOn:'2020-01-02'}]);await desktop.sync();
 await phone.sync();
 assert.deepEqual(ids(phone.registry()),[P]);assertRecords(phone,P);
 assert.equal(readCardEdits(phone.storage).find(e=>e.cardId===P).openedOn,'2020-01-02','the bank row keeps its own edit too');
 await desktop.sync();assertRecords(desktop,P);
});

test('what another device recorded offline on the manual row follows once it learns of the merge',async()=>{
 const srv=server(),desktop=device(srv,[manual(A,'m1','9001')]),phone=device(srv),found=[page(A,'39001')],P=found[0].id;
 await desktop.sync();await phone.sync();
 phone.set(CARD_EDITS_KEY,[{cardId:'m1',feeDate:{month:3,day:15}}]);phone.set(PAYMENT_MARKS_KEY,[mark('m1','2026-12-05')]);
 await desktop.connector(found);await desktop.sync();await phone.sync();
 assert.deepEqual(ids(phone.registry()),[P]);
 assert.deepEqual(readCardEdits(phone.storage),[{cardId:P,feeDate:{month:3,day:15}}]);
 assert.deepEqual(phone.get(PAYMENT_MARKS_KEY).map(m=>m.key),[mark(P,'2026-12-05').key]);
});

test('a wallet that already holds both rows is repaired on load, by the merge or by sync alone',async()=>{
 const both=[manual(A,'m1','9001'),page(A,'39001')],P=both[1].id;
 const d=device(null,both);assert.equal(d.shown().length,1);
 await runCardMerges({storage:d.storage,io:d.io});assert.deepEqual(ids(d.registry()),[P]);
 const srv=server(),one=device(srv,both),two=device(srv,both);await one.sync();await two.sync();await one.sync();
 assert.deepEqual(ids(one.registry()),[P]);assert.deepEqual(ids(two.registry()),[P]);
});

test('two page cards that share the last four: asked, kept apart by sync, and the answer holds',async()=>{
 const srv=server(),d=device(srv,[manual(A,'m1','9001')]),found=[page(A,'19001'),page(A,'29001')];
 await d.sync();let r=await d.connector(found);
 assert.equal(r.applied.length,0);assert.equal(r.open.length,2);assert.deepEqual(preselectedMerges(r.open),{});
 await d.sync();assert.equal(d.registry().length,3,'sync does not guess either');
 await answerMerge({storage:d.storage,io:d.io,bankId:found[1].id,manualId:null,candidates:['m1']});
 r=await d.connector(found);assert.deepEqual(r.applied.map(u=>u.bankId),[found[0].id]);
 await d.sync();await d.connector(found);assert.deepEqual(ids(d.registry()),ids(found));
});

test('four digits against five with two different known products: two cards and a question, nothing chosen',async()=>{
 const srv=server(),d=device(srv,[manual(B,'m1','9001')]),found=[page(A,'39001')];
 for(let n=0;n<2;n++){
  const r=await d.connector(found);await d.sync();
  assert.equal(r.applied.length,0);assert.equal(d.registry().length,2);assert.equal(d.shown().length,2);
  assert.equal(r.open.length,1);assert.deepEqual(preselectedMerges(r.open),{});
 }
 // A page card of the same product is the better pair, so the other one is not asked about.
 assert.deepEqual(planCardMerges({manual:[manual(A,'m1','9001')],bank:[page(A,'19001'),page(B,'29001')]}),{merges:[{manualId:'m1',bankId:page(A,'19001').id}],ambiguous:[]});
});

test('removing a card also stops its row with the other number of digits, in both directions',()=>{
 for(const [gone,back] of [['9001','39001'],['39001','9001'],['9001','9001']]){
  const card=manual(A,'m1',gone),found=page(A,back),{registry,removed}=removeWalletCard([card,found],[],card);
  assert.deepEqual(registry,[]);
  assert.deepEqual(withoutRemovedCards([found],removed),[]);assert.deepEqual(withoutRemoved({cards:[found]},removed).cards,[]);
  // The connector is asked for the digits it holds, and once it dropped them it is not asked again.
  assert.deepEqual(pendingRemovals({records:{},discoveredCards:[found]},removed).map(r=>[r.id,r.bank,r.tail]),[[found.id,A.bank,back]]);
  assert.deepEqual(pendingRemovals({records:{},discoveredCards:[]},removed),[]);
  assert.deepEqual(liftRemoval(removed,[found]),[],'importing the card asks for it back');
 }
 const other=page(A,'29001'),{removed}=removeWalletCard([],[],manual(A,'m1','19001'));
 assert.deepEqual(withoutRemovedCards([other],removed),[other],'two five-digit tails that differ are two cards');
});

test('removing one of two rows the wallet keeps apart leaves the other',()=>{
 const card=manual(B,'m1','9001'),kept=page(A,'39001'),{registry,removed}=removeWalletCard([card,kept],[],card);
 assert.deepEqual(registry,[kept]);
 assert.deepEqual(withoutRemovedCards([kept],removed,registry),[kept]);assert.deepEqual(withoutRemoved({cards:[kept]},removed,registry).cards,[kept]);
 assert.deepEqual(pendingRemovals({records:{},discoveredCards:[kept]},removed,registry),[]);
});

test('a manual edit cannot take digits another card has in either form, and a rename is never refused for them',()=>{
 const card=manual(A,'m1','1111'),other=page(A,'39001');
 for(const tail of ['9001','39001'])assert.throws(()=>editManualCard([card,other],card,{tail}),/duplicate_card/);
 assert.equal(editManualCard([card,other],card,{tail:'29001'})[0].tail,'29001');
 const apart=manual(B,'m2','9001');assert.equal(editManualCard([apart,other],apart,{name:'Renamed'})[0].name,'Renamed');
});

test('a backup with the other number of digits joins the card, and its records follow at the next merge',async()=>{
 const from=device(null,[manual(A,'m1','9001')]);withRecords(from,'m1');
 const to=device(null,[page(A,'39001')]),P=page(A,'39001').id;
 await writeWalletDocument(await from.read(),to.write);
 assert.equal(to.shown().length,1);await runCardMerges({storage:to.storage,io:to.io});
 assert.deepEqual(ids(to.registry()),[P]);assertRecords(to,P);
});

test('a stored snapshot row of a folded card shows as that card, with the connector\'s readings',()=>{
 const old={...manual(A,'m1','9001'),balance:1,updated:'2026-01-01'},P=page(A,'39001');
 const base=withFoldedRows({cards:[old],connections:[],transactions:[{card:'m1',name:'x'},{card:'z',name:'y'}]},[P]),shown=mergeWalletCards(base,[P]);
 assert.deepEqual(ids(shown.cards),[P.id]);assert.deepEqual(shown.transactions.map(r=>r.card),[P.id,'z']);
 assert.equal(applyLive(shown,live(P.id)).cards[0].balance,12.5);
});

const twoSynced=async(own='m1')=>{const srv=server(),desktop=device(srv,[manual(A,own,'9001')]),phone=device(srv),found=[page(A,'39001')];await desktop.sync();await phone.sync();return {srv,desktop,phone,found,P:found[0].id};};

test('an offline edit made before the merge carries only what it changed, never an older value over a newer one',async()=>{
 const srv=server(),desktop=device(srv,[manual(A,'m1','9001')]),phone=device(srv),found=[page(A,'39001')],P=found[0].id;
 desktop.set(CARD_EDITS_KEY,[{cardId:'m1',feeDate:{month:1,day:1}}]);await desktop.sync();await phone.sync();
 phone.set(CARD_EDITS_KEY,[{cardId:'m1',feeDate:{month:1,day:1},openedOn:'2020-01-02'}]);
 await desktop.connector(found);desktop.set(CARD_EDITS_KEY,[{cardId:P,feeDate:{month:7,day:7}}]);
 await desktop.sync();await phone.sync();await desktop.sync();
 for(const d of [desktop,phone])assert.deepEqual(readCardEdits(d.storage),[{cardId:P,feeDate:{month:7,day:7},openedOn:'2020-01-02'}]);
});

test('undo takes the manual card\'s reading off the bank card, and keeps a reading the bank card got since',async()=>{
 for(const later of [false,true]){
  const d=device(null,[manual(A,'m1','9001')]),found=[page(A,'39001')],P=found[0].id;d.set(LIVE_KEY,live('m1'));
  await d.connector(found);
  if(later){const l=d.get(LIVE_KEY),p=l[A.bank].patches.find(x=>x.id===P);p.fields.balance=99;p.fieldCapturedAt.balance=p.capturedAt='2026-12-10T10:00:00.000Z';d.set(LIVE_KEY,l);}
  await undoMerge({storage:d.storage,io:d.io,bankId:P,manualId:'m1'});
  const of=id=>readBankReadings(d.storage).banks[A.bank].patches.find(p=>p.id===id)?.fields.balance;
  assert.equal(of('m1'),12.5);assert.equal(of(P),later?99:undefined);
 }
});

test('an undo after both devices synced the merge settles: records go back once and nothing is pushed any more',async()=>{
 const {srv,desktop,phone,found,P}=await twoSynced();desktop.ledger.cost.push(fee('m1'));desktop.ledger.benefit.push(used('m1'));
 await desktop.sync();await phone.sync();await desktop.connector(found);await desktop.sync();await phone.sync();
 await undoMerge({storage:desktop.storage,io:desktop.io,bankId:P,manualId:'m1'});
 for(let n=0;n<2;n++){await desktop.sync();await phone.sync();}
 const revision=srv.revision;await desktop.sync();await phone.sync();assert.equal(srv.revision,revision);
 for(const d of [desktop,phone]){assert.equal(d.ledger.cost[0].cardId,'m1');assert.equal(JSON.parse(d.ledger.benefit[0].key)[0],'m1');}
});

test('two devices that each start with their own card settle on one order',async()=>{
 const srv=server(),a=device(srv,[manual(A,'a','1111')]),b=device(srv,[manual(A,'b','2222')]);
 for(let n=0;n<2;n++){await a.sync();await b.sync();}
 const revision=srv.revision;await a.sync();await b.sync();assert.equal(srv.revision,revision);assert.deepEqual(a.registry(),b.registry());
});

test('a card removed on one device while another merged it stays removed, whichever syncs first',async()=>{
 for(const order of ['removal','merge']){
  const {desktop,phone,found}=await twoSynced(),next=removeWalletCard(phone.registry(),[],phone.registry()[0]);
  phone.set(WALLET_CARDS_KEY,next.registry);phone.set(WALLET_REMOVED_KEY,next.removed);await desktop.connector(found);
  for(const d of order==='removal'?[phone,desktop,phone]:[desktop,phone,desktop])await d.sync();
  await desktop.connector(found);
  assert.deepEqual(desktop.registry(),[],order);assert.deepEqual(phone.registry(),[],order);
  assert.equal(pendingRemovals({records:{},discoveredCards:found},desktop.get(WALLET_REMOVED_KEY),desktop.registry()).length,1);
 }
});

test('a removal of a known product does not hide another product whose digits end the same',()=>{
 const {removed}=removeWalletCard([],[],manual(B,'m1','9001')),other=page(A,'39001');
 assert.deepEqual(withoutRemovedCards([other],removed),[other]);assert.deepEqual(pendingRemovals({records:{},discoveredCards:[other]},removed),[]);
});

test('a bank page that starts to show five digits replaces its own four-digit row, records included',async()=>{
 const srv=server(),old=page(A,'9001'),now=page(A,'39001'),d=device(srv,[old]);d.set(CARD_EDITS_KEY,[{cardId:old.id,feeDate:{month:3,day:15}}]);
 await d.sync();
 for(let n=0;n<2;n++){await d.connector([old,now]);await d.sync();assert.deepEqual(ids(d.registry()),[now.id]);}
 assert.deepEqual(readCardEdits(d.storage),[{cardId:now.id,feeDate:{month:3,day:15}}]);
});

const takeOff=(d,id)=>{const n=removeWalletCard(d.registry(),d.get(WALLET_REMOVED_KEY),d.registry().find(c=>c.id===id),{choices:d.get(CARD_PRODUCT_KEY),declined:readDeclined(d.storage)});d.set(WALLET_CARDS_KEY,n.registry);d.set(WALLET_REMOVED_KEY,n.removed);};
for(const tail of ['39001','9001'])test(`a bank card the user said is another card stays when the manual one is removed (${tail})`,async()=>{
 for(const where of ['same device','other device']){
  const srv=server(),desktop=device(srv,[manual(A,'m1','9001')]),phone=device(srv),found=[page(A,tail)],P=found[0].id;
  await desktop.sync();await phone.sync();await desktop.connector(found);
  await undoMerge({storage:desktop.storage,io:desktop.io,bankId:P,manualId:'m1'});
  takeOff(where==='same device'?desktop:phone,'m1');
  for(let n=0;n<2;n++){await phone.sync();await desktop.sync();}
  await phone.sync();
  for(const d of [desktop,phone])assert.deepEqual(ids(d.registry()),[P],where);
 }
});

test('removing a card on one device keeps a new bank card the user gave another product',async()=>{
 const {desktop,phone}=await twoSynced(),P=page(A,'39001','Synthetic unknown name');
 desktop.set(CARD_PRODUCT_KEY,[{cardId:P.id,productId:B.id}]);desktop.set(WALLET_CARDS_KEY,[...desktop.registry(),P]);
 takeOff(phone,'m1');
 for(const d of [phone,desktop,phone,desktop])await d.sync();
 for(const d of [desktop,phone])assert.deepEqual(ids(d.registry()),[P.id]);
});

test('a four-digit page row between two five-digit rows joins neither, and sync goes on',async()=>{
 const five=manual(A,'m1','29001'),short=page(A,'9001'),long=page(A,'39001');
 for(const rows of [[five,short,long],[long,short,five],[short,long,five]])
  assert.deepEqual(planCardMerges({manual:rows,bank:rows.filter(c=>c.identitySource==='bank-page')}).merges,[]);
 // With only its own five-digit row, every row that is this card joins that one row.
 const own=manual(A,'m2','9001'),plan=planCardMerges({manual:[own,short,long],bank:[short,long]});
 assert.ok(plan.merges.every(m=>m.bankId===long.id));assert.ok(plan.ambiguous.every(a=>a.bankId===long.id));
 for(const [l,r] of [[[five,long],[short]],[[short],[five,long]]]){
  const srv=server(),a=device(srv,l),b=device(srv,r);
  for(let n=0;n<3;n++){await a.sync();await b.sync();}
  assert.deepEqual(ids(a.registry()),ids(b.registry()));
  for(const id of ['m1',long.id])assert.ok(ids(a.registry()).includes(id));
 }
});

test('an offline change wins over a value the merge only carried along',async()=>{
 for(const tail of ['39001','9001']){
  const srv=server(),desktop=device(srv,[manual(A,'m1','9001')]),phone=device(srv),found=[page(A,tail)],P=found[0].id;
  desktop.set(CARD_EDITS_KEY,[{cardId:'m1',feeDate:{month:1,day:1}}]);await desktop.sync();await phone.sync();
  phone.set(CARD_EDITS_KEY,[{cardId:'m1',feeDate:{month:3,day:3}}]);
  await desktop.connector(found);await desktop.sync();await phone.sync();await desktop.sync();
  for(const d of [desktop,phone])assert.deepEqual(readCardEdits(d.storage),[{cardId:P,feeDate:{month:3,day:3}}],tail);
 }
});

test('readings an undo took off the bank card do not come back from the server or another device',async()=>{
 const {srv,desktop,phone,found,P}=await twoSynced();desktop.set(LIVE_KEY,live('m1'));setManualBalance(desktop.storage,{cardIds:['m1'],programmeId:'programme.amex-membership-rewards-us',amount:700},Date.parse('2026-12-01T00:00:00Z'));
 await desktop.sync();await phone.sync();await desktop.connector(found);await desktop.sync();await phone.sync();
 await undoMerge({storage:desktop.storage,io:desktop.io,bankId:P,manualId:'m1'});
 for(let n=0;n<2;n++){await desktop.sync();await phone.sync();}
 for(const d of [desktop,phone]){
  assert.deepEqual((readBankReadings(d.storage).banks[A.bank]?.patches||[]).filter(p=>Object.keys(p.fields).length).map(p=>p.id),['m1']);
  assert.ok(readManualBalances(d.storage).rows.every(r=>r.card!==P||r.amount===null));
 }
 const revision=srv.revision;await desktop.sync();await phone.sync();assert.equal(srv.revision,revision);
});

test('two devices that each add an edit, a favourite and a card type settle on one order',async()=>{
 const srv=server(),rows=[manual(A,'a','1111'),manual(A,'b','2222')],one=device(srv,rows),two=device(srv);await one.sync();await two.sync();
 for(const [d,id] of [[one,'a'],[two,'b']]){d.set(CARD_EDITS_KEY,[{cardId:id,openedOn:'2020-01-02'}]);d.set(FAVORITES,[id]);d.set(CARD_PRODUCT_KEY,[{cardId:id,productId:B.id}]);}
 for(let n=0;n<2;n++){await one.sync();await two.sync();}
 const revision=srv.revision;await one.sync();await two.sync();assert.equal(srv.revision,revision);
});

test('undo leaves the bank card\'s own readings, and only those, on every device',async()=>{
 const {desktop,phone,found,P}=await twoSynced();desktop.set(LIVE_KEY,live('m1'));
 await desktop.sync();await phone.sync();
 const l=desktop.get(LIVE_KEY),at='2026-12-05T10:00:00.000Z';l[A.bank].patches.push({id:P,capturedAt:at,fields:{statement:77},fieldCapturedAt:{statement:at}});desktop.set(LIVE_KEY,l);
 await desktop.connector(found);await desktop.sync();await phone.sync();
 await undoMerge({storage:desktop.storage,io:desktop.io,bankId:P,manualId:'m1'});
 for(let n=0;n<2;n++){await desktop.sync();await phone.sync();}
 for(const d of [desktop,phone]){const of=id=>readBankReadings(d.storage).banks[A.bank].patches.find(p=>p.id===id).fields;assert.deepEqual(of(P),{statement:77});assert.equal(of('m1').balance,12.5);}
});

test('a manual card and the page\'s older four-digit row both join the five-digit row, with no question',async()=>{
 const srv=server(),d=device(srv,[manual(A,'m1','9001')]),found=[page(A,'9001'),page(A,'39001')];await d.sync();
 for(let n=0;n<2;n++){const r=await d.connector(found);assert.deepEqual(r.open,[]);await d.sync();assert.deepEqual(ids(d.registry()),[found[1].id]);}
});

test('a removed card that went into an older bank row takes no newer one with it',async()=>{
 const srv=server(),old=page(B,'19001'),desktop=device(srv,[manual(A,'m1','9001'),old]),phone=device(srv);await desktop.sync();await phone.sync();
 await answerMerge({storage:desktop.storage,io:desktop.io,bankId:old.id,manualId:'m1',candidates:['m1']});
 const next=page(A,'29001');desktop.set(WALLET_CARDS_KEY,[...desktop.registry(),next]);takeOff(phone,'m1');
 for(const d of [phone,desktop,phone,desktop])await d.sync();
 for(const d of [desktop,phone])assert.ok(ids(d.registry()).includes(next.id));
});

test('two devices that each remove a card settle on one order',async()=>{
 const srv=server(),one=device(srv,[manual(A,'a','1111'),manual(A,'b','2222'),manual(A,'c','3333')]),two=device(srv);await one.sync();await two.sync();
 takeOff(one,'a');takeOff(two,'b');for(let n=0;n<2;n++){await one.sync();await two.sync();}
 const revision=srv.revision;await one.sync();await two.sync();assert.equal(srv.revision,revision);assert.deepEqual(ids(one.registry()),['c']);
});

test('a reading that arrives while a sync runs stays, whatever was read before or after it',async()=>{
 const srv=server(),d=device(srv,[manual(A,'x','1111'),manual(A,'y','2222')]),other=device(srv),at=s=>`2026-12-05T10:00:${s}.000Z`;
 const patch=(id,s,fields)=>({id,capturedAt:at(s),fields,fieldCapturedAt:Object.fromEntries(Object.keys(fields).map(k=>[k,at(s)]))});
 d.set(LIVE_KEY,{[A.bank]:{status:'complete',attemptedAt:at('00'),patches:[patch('x','01',{balance:1}),patch('y','12',{balance:2})]}});
 await d.sync();await other.sync();other.set(FAVORITES,['y']);await other.sync();
 const get=srv.transport.get;
 srv.transport.get=async()=>{srv.transport.get=get;const l=d.get(LIVE_KEY),p=l[A.bank].patches.find(x=>x.id==='x');p.fields.statement=77;p.fieldCapturedAt.statement=at('05');d.set(LIVE_KEY,l);return get();};
 await d.sync();assert.deepEqual(d.get(FAVORITES),['y']);
 for(let n=0;n<2;n++){await d.sync();await other.sync();}
 for(const dev of [d,other])assert.deepEqual(readBankReadings(dev.storage).banks[A.bank].patches.find(p=>p.id==='x').fields,{balance:1,statement:77});
});

// A page row that took in a five-digit manual card keeps that card's digits as evidence (stl00/Cardybara#1624).
for(const i of ISSUERS)for(const withSync of [false,true])test(`${i.bank}, 29001 joins 9001, then the page shows ${withSync?'39001 across two devices':'39001'}: the records stay on the first card`,async()=>{
 const srv=withSync?server():null,d=device(srv,[manual(i.A,'m1','29001')]),other=withSync?device(srv,[]):null;
 const full=i===ISSUERS[0];// the record helpers are written for the first issuer's product
 if(full)withRecords(d,'m1');
 if(withSync)await other.sync();
 await d.connector([page(i.A,'9001')]);
 const pageId=d.registry().find(c=>c.identitySource==='bank-page').id;
 assert.deepEqual(ids(d.registry()),[pageId],'step one: one row');
 if(full)assertRecords(d,pageId);
 if(withSync){await d.sync();await other.sync();}
 for(const dev of [d,other].filter(Boolean)){
  await dev.connector([page(i.A,'9001'),page(i.A,'39001')]);
  if(withSync){await d.sync();await other.sync();}
 }
 if(full)assertRecords(d,pageId);
 const rows=d.registry();
 assert.ok(rows.some(c=>c.id===pageId&&c.tail==='9001'),'the first card is still its row');
 assert.ok(!rows.some(c=>c.tail==='39001'&&c.id===pageId));
 const again=stableJson(rows);await d.connector([page(i.A,'9001'),page(i.A,'39001')]);assert.equal(stableJson(d.registry()),again,'a second read changes nothing');
 // The same digits as the manual card's are the same card.
 const e=device(null,[manual(i.A,'m1','29001')]);await e.connector([page(i.A,'9001')]);await e.connector([page(i.A,'29001')]);
 assert.equal(e.registry().length,1,JSON.stringify(e.registry()));
});

test('undo, then removing the manual card before a sync: the bank card keeps only its own readings on every device (#1625)',async()=>{
 {
  const where='the device that undid it',{desktop,phone,found,P}=await twoSynced();desktop.set(LIVE_KEY,live('m1'));setManualBalance(desktop.storage,{cardIds:['m1'],programmeId:'programme.amex-membership-rewards-us',amount:700},Date.parse('2026-12-01T00:00:00Z'));
  await desktop.sync();await phone.sync();
  const l=desktop.get(LIVE_KEY),at='2026-12-05T10:00:00.000Z';l[A.bank].patches.push({id:P,capturedAt:at,fields:{statement:77},fieldCapturedAt:{statement:at}});desktop.set(LIVE_KEY,l);
  await desktop.connector(found);await desktop.sync();await phone.sync();
  await undoMerge({storage:desktop.storage,io:desktop.io,bankId:P,manualId:'m1'});
  takeOff(desktop,'m1');
  for(let n=0;n<3;n++){await desktop.sync();await phone.sync();}
  for(const d of [desktop,phone]){
   const patch=(readBankReadings(d.storage).banks[A.bank]?.patches||[]).find(p=>p.id===P);
   assert.deepEqual(patch?.fields,{statement:77},where);
   assert.ok(readManualBalances(d.storage).rows.every(r=>r.card!==P||r.amount===null),where);
  }
 }
});
