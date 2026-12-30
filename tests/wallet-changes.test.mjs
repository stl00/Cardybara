// Change sets: validate, preview, apply and undo (stl00/Cardybara#1393). Every card, date and id here is synthetic; the
// products and credits are the public catalogue's.
import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readChangeSet,previewChangeSet,applyChangeSet,undoChanges} from '../src/walletChanges.js';
import {CHANGE_LOG_EVENT,CHANGE_LOG_KEY,MAX_LOGGED,readChangeLog,cleanChangeLog,mergeChangeLogs,emptyChangeLog} from '../src/changeLog.js';
import {CARD_EDITS_KEY,applyCardEdits,readCardEdits} from '../src/cardEdits.js';
import {CARD_PRODUCT_KEY,applyCardProductChoices,readCardProductChoices} from '../src/cardProductChoice.js';
import {WALLET_CARDS_KEY,newWalletCard} from '../src/walletRegistry.js';
import {creditTasks,offCycleRows,offCycleStatus,taskStatus,validatePersonalEvent} from '../src/personalBenefits.js';
import {readWalletDocument,writeWalletDocument,replaceWalletDocument,migrateWalletDocument,WALLET_FORMAT_VERSION} from '../src/walletDocument.js';
import {CHANGE_EVENTS,mergeWalletDocuments,createWalletSync,setSyncOn,readSyncState} from '../src/walletSync.js';
import {FAVORITES_KEY} from '../src/walletDocument.js';
import {WALLET_REMOVED_KEY,withoutRemovedCards} from '../src/walletRegistry.js';
import {runCardMerges,undoMerge} from '../src/cardMergeFlow.js';
import {validWalletDocument} from '../gateway/src/walletSchema.js';
import {checkAccountBody} from '../scripts/check-web.mjs';

const TODAY='2026-12-20',DAY='2026-12-20',CSR='chase-us-sapphire-reserve',CFU='chase-us-freedom-unlimited',GOLD='amex-us-us-american-express-gold-card';
const RULES={lyft:`rule.${CSR}.lyft`,entry:`rule.${CSR}.global-entry`,travel:`rule.${CSR}.travel`};
const clone=v=>JSON.parse(JSON.stringify(v));
const manual=(bank,name,tail,id)=>newWalletCard({bank,name,tail},id);

function wallet(cards,{edits=[]}={}){
 const m=new Map(),events=[],costs=[];let failSet=null,failMarks=false,clock=Date.parse('2026-12-20T12:00:00Z');
 const storage={getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>{if(failSet===k)throw Error('quota');m.set(k,String(v));},removeItem:k=>{m.delete(k);}};
 storage.setItem(WALLET_CARDS_KEY,JSON.stringify(cards));if(edits.length)storage.setItem(CARD_EDITS_KEY,JSON.stringify(edits));
 const io={
  readBenefitEvents:async()=>clone(events),readCostEvents:async()=>clone(costs),
  appendBenefitEvents:async marks=>{if(failMarks)throw Error('storage_failed');events.push(...marks.map(({id,key,status,revisionId,details})=>validatePersonalEvent({schema:1,id,key,status,revisionId,at:new Date(clock++).toISOString(),...details})));},
  importBenefitEvents:async b=>{for(const e of b.events){const i=events.findIndex(x=>x.id===e.id);if(i<0)events.push(e);else events[i]=e;}},importCostEvents:async()=>{},
  rewriteCostEvents:async()=>{},rewriteBenefitEvents:async rows=>{for(const e of rows)events[events.findIndex(x=>x.id===e.id)]=e;},
 };
 // As main.jsx shows them: the registry with the user's edits and card types on top.
 const shown=()=>applyCardProductChoices(applyCardEdits(JSON.parse(storage.getItem(WALLET_CARDS_KEY)),readCardEdits(storage)),readCardProductChoices(storage));
 const state=async()=>({cards:shown(),registry:JSON.parse(storage.getItem(WALLET_CARDS_KEY)),edits:readCardEdits(storage),choices:readCardProductChoices(storage),events:clone(events)});
 let ids=0;const newId=()=>`00000000-0000-4000-8000-${String(++ids).padStart(12,'0')}`;
 const w={storage,io,events,costs,shown,newId,
  preview:async(set,o={})=>previewChangeSet(set,await state(),{today:TODAY,day:DAY,...o}),
  apply:async(set,o={})=>{const seen=o.seen||await w.preview(set,o);return applyChangeSet(set,{storage,io,cards:shown(),today:TODAY,day:DAY,newId,now:()=>new Date(clock++),seen,selected:seen.filter(r=>['new','conflict'].includes(r.status)).map(r=>r.index),...o});},
  undo:(id,o={})=>undoChanges(id,{storage,io,cards:shown(),today:TODAY,now:()=>new Date(clock++),...o}),
  // Everything a user can see, apart from the log; row order carries no meaning.
  snapshot:()=>({registry:JSON.parse(storage.getItem(WALLET_CARDS_KEY)),edits:readCardEdits(storage).sort((a,b)=>a.cardId<b.cardId?-1:1),choices:readCardProductChoices(storage).sort((a,b)=>a.cardId<b.cardId?-1:1)}),
  raw:()=>Object.fromEntries(m),fail:o=>{failSet=o.set??null;failMarks=!!o.marks;}};
 return w;
}
const setOf=(changes,source={type:'assistant'})=>readChangeSet({id:'set-1',source,createdAt:'2026-12-20T12:00:00.000Z',changes});
const opened=(card,on)=>({kind:'opened_on',card,on});
const three=()=>[manual('Chase','Sapphire Reserve','1111','csr'),manual('Chase','Freedom Unlimited','2222','cfu'),manual('Amex US','American Express Gold Card','3333','gold')];
const statuses=rows=>rows.map(r=>r.code?`${r.status}:${r.code}`:r.status);

test('a set of a dozen changes is previewed, saved together, logged with its source, and undone to the exact state before',async()=>{
 const w=wallet(three(),{edits:[{cardId:'gold',feeDate:{month:8,day:12},feeDateConflict:['08-12','08-14'],name:'My Gold'}]}),before=w.snapshot();
 const set=setOf([
  opened({productId:CSR},'2024-02-02'),{kind:'fee_date',card:{name:'Sapphire Reserve'},feeDate:{month:3,day:1}},{kind:'bonus_on',card:{tail:'1111'},on:'2024-05-01'},
  opened({name:'Freedom Unlimited'},'2023-08-23'),{kind:'closed',card:{name:'Freedom Unlimited'},on:'2026-01-31'},{kind:'bonus_on',card:{productId:CFU},on:'2023-11-01'},
  opened({name:'Amex Gold'},'2023-07-13'),{kind:'fee_date',card:{name:'Gold'},feeDate:{month:8,day:13,year:2023}},{kind:'bonus_on',card:{productId:GOLD},on:'2023-10-01'},
  {kind:'credit_used',card:{productId:CSR},credit:{ruleId:RULES.lyft}},{kind:'credit_used',card:{productId:CSR},credit:{ruleId:RULES.entry},on:'2026-02-03'},
  {kind:'add_card',productId:CFU,tail:'4444',openedOn:'2026-12-01',feeDate:{month:1,day:5}},
 ]);
 const rows=await w.preview(set);
 assert.deepEqual(statuses(rows),['new','new','new','new','new','new','new','conflict','new','new','new','new']);
 assert.deepEqual([rows[7].now,rows[7].next],[{month:8,day:12},{month:8,day:13,year:2023}]);
 assert.equal(rows[11].alsoHeld,true);
 const r=await w.apply(set);
 assert.equal(r.ok,true);assert.equal(r.applied.length,12);assert.equal(r.addedCards.length,1);
 const card=id=>w.shown().find(c=>c.id===id);
 assert.deepEqual([card('csr').openedOn,card('csr').feeDate,card('csr').bonusOn],['2024-02-02',{month:3,day:1},'2024-05-01']);
 assert.deepEqual(card('cfu').closed,{on:'2026-01-31'});
 assert.equal(card('gold').name,'My Gold','a field the set did not name is left alone');
 assert.equal(card(r.addedCards[0].id).productId,CFU);assert.equal(card(r.addedCards[0].id).openedOn,'2026-12-01');
 const csr=[{...card('csr')}];
 const lyft=()=>taskStatus(creditTasks(csr,DAY).find(t=>t.ruleId===RULES.lyft),w.events,DAY),entry=()=>offCycleStatus(offCycleRows(csr,DAY).find(t=>t.ruleId===RULES.entry),w.events);
 assert.equal(lyft(),'used');assert.equal(entry().usedOn,'2026-02-03');
 const [logged]=readChangeLog(w.storage).sets;
 assert.equal(logged.source,'assistant');assert.equal(logged.changes.length,12);assert.ok(Date.parse(logged.at));
 assert.deepEqual(logged.changes[7],{n:7,card:'gold',kind:'fee_date',from:{month:8,day:12},to:{month:8,day:13,year:2023},conflict:['08-12','08-14']});
 const u=await w.undo(r.setId);
 assert.deepEqual([u.ok,u.undone.length,u.refused],[true,12,[]]);
 assert.deepEqual(w.snapshot(),before);
 assert.equal(lyft(),'unknown');assert.equal(entry().status,'available');
 assert.ok(readChangeLog(w.storage).sets[0].changes.every(c=>c.undone));
 assert.deepEqual(await w.undo(r.setId),{ok:false,code:'not_found'},'an undone set cannot be undone again');
});

test('the same set again finds everything already saved and has nothing to apply',async()=>{
 const w=wallet(three()),set=setOf([opened({productId:CSR},'2024-02-02'),{kind:'fee_date',card:{productId:CSR},feeDate:{month:3,day:1,year:2024}},{kind:'credit_used',card:{productId:CSR},credit:{ruleId:RULES.lyft}},{kind:'credit_used',card:{productId:CSR},credit:{ruleId:RULES.entry},on:'2026-02-03'},{kind:'add_card',productId:CFU,tail:'4444'},{kind:'closed',card:{productId:GOLD},on:null}]);
 assert.equal((await w.apply(set)).ok,true);
 const state=w.raw();
 const again=await w.preview(set);
 // The gold card is closed now, and still found; its unknown closing day adds nothing.
 assert.deepEqual(statuses(again),Array(6).fill('same'));
 assert.deepEqual((await w.apply(set,{selected:[]})).code,'not_applicable');
 assert.equal((await w.apply(set,{selected:[0]})).code,'not_applicable');
 assert.deepEqual(w.raw(),state);
 // Knowing less than the wallet is no conflict; knowing more is.
 assert.deepEqual(statuses(await w.preview(setOf([{kind:'fee_date',card:{productId:CSR},feeDate:{month:3,day:1}},{kind:'closed',card:{productId:GOLD},on:'2026-10-01'}]))),['same','conflict']);
});

test('a card is never picked: two of one product are listed, digits or the user settle it, a hidden card is not found',async()=>{
 const cards=[...three(),manual('Chase','Freedom Unlimited','5555','cfu2')],w=wallet(cards,{edits:[{cardId:'gold',hidden:true}]});
 const set=setOf([opened({productId:CFU},'2023-08-23'),opened({productId:CFU,tail:'5555'},'2023-08-23'),opened({productId:CFU,tail:'9999'},'2023-08-23'),opened({name:'Gold'},'2023-08-23'),opened({name:'Venture X'},'2023-08-23')]);
 const rows=await w.preview(set);
 assert.deepEqual(statuses(rows),['ambiguous:which_card','new','not_found:card_not_found','not_found:card_not_found','not_found:card_not_found']);
 assert.deepEqual(rows[0].candidates.map(c=>c.cardId),['cfu','cfu2']);
 assert.equal(rows[1].cardId,'cfu2');
 assert.equal((await w.apply(set,{selected:[0]})).code,'not_applicable');
 const picked=await w.preview(set,{picks:{0:{cardId:'cfu'}}});
 assert.deepEqual([picked[0].status,picked[0].cardId],['new','cfu']);
 assert.equal((await w.preview(set,{picks:{0:{cardId:'csr'}}}))[0].status,'not_found','only a candidate can be picked');
 // A short name that fits several cards is a question too, and a full name is not.
 const two=wallet([manual('Amex US','American Express Gold Card','3333','gold'),manual('Amex US','Delta SkyMiles Gold American Express Card','3334','delta')]);
 assert.deepEqual(statuses(await two.preview(setOf([opened({name:'Gold'},'2023-08-23'),opened({name:'American Express Gold Card'},'2023-08-23')]))),['ambiguous:which_card','new']);
 // Four digits against the five an Amex page shows.
 assert.equal((await wallet([manual('Amex US','American Express Gold Card','13333','gold')]).preview(setOf([opened({tail:'3333'},'2023-08-23')])))[0].cardId,'gold');
});

test('impossible and future dates, closing before opening and contradictions are refused with a reason',async()=>{
 const w=wallet(three(),{edits:[{cardId:'csr',openedOn:'2024-02-02'},{cardId:'gold',closed:{on:'2025-05-05'}}]}),at=async(...changes)=>statuses(await w.preview(setOf(changes)));
 assert.deepEqual(await at(opened({productId:CFU},'2025-02-30'),opened({productId:CFU},'2026-12-21'),{kind:'bonus_on',card:{productId:CFU},on:'around January'},{kind:'fee_date',card:{productId:CFU},feeDate:{month:2,day:30}},{kind:'closed',card:{productId:CFU},on:'2027-01-01'}),
  ['invalid:invalid_date','invalid:future_date','invalid:invalid_date','invalid:invalid_fee_date','invalid:future_date']);
 assert.deepEqual(await at({kind:'closed',card:{productId:CSR},on:'2024-01-01'}),['invalid:closed_before_opened']);
 assert.deepEqual(await at(opened({productId:CFU},'2024-06-01'),{kind:'closed',card:{productId:CFU},on:'2024-01-01'}),['invalid:closed_before_opened','invalid:closed_before_opened'],'each is possible alone, not together');
 const pair=setOf([opened({productId:CFU},'2024-06-01'),{kind:'closed',card:{productId:CFU},on:'2024-01-01'}]),state=w.raw();
 assert.equal((await w.apply(pair)).code,'not_applicable');assert.deepEqual(w.raw(),state);
 assert.deepEqual(await at(opened({productId:CFU},'2024-06-01'),opened({name:'Freedom Unlimited'},'2024-06-02')),['invalid:contradictory','invalid:contradictory']);
 assert.deepEqual(await at(opened({productId:CFU},'2024-06-01'),opened({name:'Freedom Unlimited'},'2024-06-01')),['new','same:repeated']);
 // The saved closing day is wrong too: the two new days only fit together, and say so.
 const move=setOf([opened({productId:GOLD},'2026-01-01'),{kind:'closed',card:{productId:GOLD},on:'2026-06-01'}]),rows=await w.preview(move);
 assert.deepEqual(rows.map(r=>[r.status,r.needs]),[['new',1],['conflict',undefined]]);
 assert.equal((await w.apply(move,{selected:[0]})).code,'not_applicable');
 const r=await w.apply(move);assert.equal(r.ok,true);assert.equal((await w.undo(r.setId)).undone.length,2);assert.deepEqual(readCardEdits(w.storage).find(e=>e.cardId==='gold'),{cardId:'gold',closed:{on:'2025-05-05'}});
});

test('credits: one that fits, several, none, a card-year credit without its fee date, and a four-year credit without a day',async()=>{
 const w=wallet(three()),credit=(c,on)=>({kind:'credit_used',card:{productId:CSR},credit:c,...(on?{on}:{})});
 const rows=await w.preview(setOf([credit({title:'DoorDash'}),credit({title:'Lyft'}),credit({title:'no such credit'}),credit({ruleId:RULES.travel}),credit({ruleId:RULES.entry}),credit({ruleId:RULES.lyft},'2026-12-21'),credit({ruleId:RULES.lyft},'2026-11-03')]));
 assert.deepEqual(statuses(rows),['ambiguous:which_credit','new','not_found:credit_not_found','invalid:needs_fee_date','invalid:needs_date','invalid:future_date','new']);
 assert.equal(rows[0].credits.length,2);assert.equal(rows[6].cycle.start,'2026-11-01','the day decides the cycle');
 assert.equal((await w.preview(setOf([credit({title:'DoorDash'})]),{picks:{0:{ruleId:rows[0].credits[1].ruleId}}}))[0].ruleId,rows[0].credits[1].ruleId);
 // The fee date in the same set would move the cycle, so the credit waits for it.
 assert.deepEqual(statuses(await w.preview(setOf([{kind:'fee_date',card:{productId:CSR},feeDate:{month:3,day:1}},credit({ruleId:RULES.travel})]))),['new','invalid:needs_fee_date']);
 assert.equal(statuses(await w.preview(setOf([{kind:'credit_used',card:{productId:CSR},credit:{ruleId:RULES.lyft}},{kind:'closed',card:{productId:CSR},on:null}])))[0],'new');
 const task=creditTasks(w.shown(),DAY).find(t=>t.ruleId===RULES.lyft);
 await w.io.appendBenefitEvents([{id:'mark-1',key:task.key,status:'partial',revisionId:task.revisionId,details:{usage:{amount:1,value:null,limit:task.limit,currency:'USD',title:'Synthetic',date:'2026-12-02'}}}]);
 const set=setOf([credit({ruleId:RULES.lyft})]);
 assert.equal((await w.preview(set))[0].status,'conflict');
 const r=await w.apply(set);assert.equal((await w.undo(r.setId)).ok,true);
 const last=w.events.at(-1);assert.deepEqual([last.status,last.usage.amount,last.revisionId],['partial',1,task.revisionId],'the earlier mark is back with its amount');
});

test('adding a card needs a known product and free digits; without digits it waits for them',async()=>{
 const w=wallet(three()),add=o=>({kind:'add_card',productId:CFU,...o});
 const rows=await w.preview(setOf([add({}),add({tail:'12'}),{...add({tail:'7777'}),productId:'no-such-product'},add({tail:'2222'}),{...add({tail:'2222'}),productId:CSR},add({tail:'8888',openedOn:'2027-01-01'}),add({tail:'8889',feeDate:{month:13,day:1}})]));
 assert.deepEqual(statuses(rows),['needs_tail:needs_tail','invalid:invalid_tail','invalid:unknown_product','same','invalid:digits_taken','invalid:future_date','invalid:invalid_fee_date']);
 const set=setOf([add({})]),picks={0:{tail:'6666'}},r=await w.apply(set,{picks});
 assert.equal(r.ok,true);assert.equal(r.addedCards[0].tail,'6666');
 // Once the card is used, undoing it would leave its records without a card.
 w.costs.push({id:'c1',cardId:r.addedCards[0].id});
 const u=await w.undo(r.setId);assert.deepEqual([u.ok,u.refused],[false,[{n:0,code:'changed_since'}]]);
 w.costs.length=0;assert.equal((await w.undo(r.setId)).ok,true);assert.equal(w.shown().length,3);
});

test('a refused save, in either store, leaves the wallet as it was',async()=>{
 const set=setOf([opened({productId:CSR},'2024-02-02'),{kind:'credit_used',card:{productId:CSR},credit:{ruleId:RULES.lyft}},{kind:'add_card',productId:CFU,tail:'4444'}]);
 for(const why of [{marks:true},{set:CHANGE_LOG_KEY},{set:CARD_EDITS_KEY},{set:CARD_PRODUCT_KEY},{set:WALLET_CARDS_KEY}]){
  const w=wallet(three()),before=w.raw();w.fail(why);
  assert.deepEqual(await w.apply(set),{ok:false,code:'not_saved'},JSON.stringify(why));
  assert.deepEqual(w.raw(),before);assert.equal(w.events.length,0);
  w.fail({});const r=await w.apply(set);assert.equal(r.ok,true);
  const saved=w.raw(),marks=w.events.length;w.fail(why);
  assert.deepEqual(await w.undo(r.setId),{ok:false,code:'not_saved'});assert.deepEqual(w.raw(),saved);assert.equal(w.events.length,marks);
 }
});

test('a wallet that changed after the preview is not written; undo leaves a value that was changed again',async()=>{
 const w=wallet(three()),set=setOf([opened({productId:CSR},'2024-02-02'),{kind:'fee_date',card:{productId:CSR},feeDate:{month:3,day:1}},opened({productId:GOLD},'2023-07-13')]),seen=await w.preview(set);
 w.storage.setItem(CARD_EDITS_KEY,JSON.stringify([{cardId:'csr',openedOn:'2020-01-01'}]));
 const r=await w.apply(set,{seen,selected:[0,1,2]});
 assert.deepEqual([r.ok,r.code,r.rows[0].status,r.rows[0].now],[false,'wallet_changed','conflict','2020-01-01']);
 assert.deepEqual(readCardEdits(w.storage),[{cardId:'csr',openedOn:'2020-01-01'}]);
 const ok=await w.apply(set);
 w.storage.setItem(CARD_EDITS_KEY,JSON.stringify(readCardEdits(w.storage).map(e=>e.cardId==='csr'?{...e,openedOn:'2024-02-03'}:e)));
 const u=await w.undo(ok.setId);
 assert.deepEqual([u.undone,u.refused],[[1,2],[{n:0,code:'changed_since'}]]);
 assert.deepEqual(readCardEdits(w.storage),[{cardId:'csr',openedOn:'2024-02-03'}]);
 // One change of a set.
 const one=await w.apply(setOf([opened({productId:CFU},'2023-08-23'),{kind:'bonus_on',card:{productId:CFU},on:'2023-11-01'}]));
 assert.deepEqual((await w.undo(one.setId,{only:[1]})).undone,[1]);
 assert.deepEqual(readCardEdits(w.storage).find(e=>e.cardId==='cfu'),{cardId:'cfu',openedOn:'2023-08-23'});
});

test('an unknown kind, an extra field, a card named only by its bank and an unnamed agent refuse the whole set',()=>{
 const good={id:'s',source:{type:'agent',name:' Synthetic  Agent '},createdAt:'2026-12-20T12:00:00Z',changes:[opened({productId:CSR},'2024-02-02')]};
 assert.equal(readChangeSet(good).source.name,'Synthetic Agent');
 const change=c=>({...good,changes:[c]}),c0=good.changes[0];
 for(const bad of [null,{...good,extra:1},{...good,changes:[]},{...good,changes:Array(51).fill(c0)},{...good,source:{type:'agent'}},{...good,source:{type:'agent',name:'<b>x</b>'}},{...good,source:{type:'assistant',name:'x'}},{...good,source:{type:'bank'}},{...good,id:'../x'},
  change({kind:'delete_card',card:{productId:CSR}}),change({...c0,note:'x'}),change(opened({bank:'Chase'},'2024-02-02')),change(opened({productId:CSR,cardId:'csr'},'2024-02-02')),change(opened({name:'<img>'},'2024-02-02')),change({...c0,on:null}),change({kind:'fee_date',card:{productId:CSR},feeDate:'03-01'}),change({kind:'credit_used',card:{productId:CSR},credit:{}})])
  assert.throws(()=>readChangeSet(bad),/invalid_change_set/);
});

test('the log keeps the newest sets within its budget, drops what does not fit its shape, and an undo on either side holds',()=>{
 const change=n=>({n,card:'c',kind:'opened_on',from:null,to:'2024-01-01'}),set=(i,count=30)=>({id:`s${i}`,source:'assistant',at:`2026-12-${String(i).padStart(2,'0')}T12:00:00.000Z`,changes:Array.from({length:count},(_,n)=>change(n))});
 const log=sets=>({schema:1,sets}),all=cleanChangeLog(log([1,2,3,4,5].map(i=>set(i))));
 assert.deepEqual(all.sets.map(s=>s.id),['s5','s4','s3']);assert.ok(all.sets.length*30<=MAX_LOGGED);
 const a=log([set(1,2)]),b=clone(a);b.sets[0].changes[1].undone='2026-12-02T12:00:00.000Z';
 assert.deepEqual(mergeChangeLogs(a,b),mergeChangeLogs(b,a));assert.equal(mergeChangeLogs(a,b).sets[0].changes[1].undone,'2026-12-02T12:00:00.000Z');
 const dirty=log([{...set(1,1),pageText:'x',changes:[{...change(0),note:'x'},{...change(1),to:'soon'},{...change(2),kind:'other'}]},{...set(2),source:'agent'},{...set(3),id:'<x>'}]);
 assert.deepEqual(cleanChangeLog(dirty),log([set(1,1)]));
 for(const bad of [null,{schema:2,sets:[]},{schema:1,sets:'x'}])assert.deepEqual(cleanChangeLog(bad),emptyChangeLog());
 assert.deepEqual(checkAccountBody({document:{changeLog:a}}),[]);assert.ok(checkAccountBody({document:{changeLog:dirty}}).some(p=>p.includes('change log')));
});

function devices(){
 const server={puts:0,revision:0,document:null,formatVersion:null,clock:1};
 const transport={get:async()=>({revision:server.revision,formatVersion:server.formatVersion,document:clone(server.document),updatedAt:server.clock}),
  put:async b=>{if(b.baseRevision!==server.revision)return {ok:false,status:409};assert.equal(validWalletDocument(b.document),true);assert.deepEqual(checkAccountBody(b),[]);Object.assign(server,{revision:server.revision+1,document:clone(b.document),formatVersion:b.formatVersion,clock:server.clock+1,puts:server.puts+1});return {ok:true,revision:server.revision};}};
 const device=cards=>{const w=wallet(cards);setSyncOn(w.storage,true);
  w.engine=createWalletSync({transport,storage:w.storage,isOn:()=>readSyncState(w.storage).on,readLocal:()=>readWalletDocument({storage:w.storage,...w.io}),applyLocal:d=>replaceWalletDocument(d,{storage:w.storage,...w.io}),timers:{set:()=>0,clear:()=>{}}});return w;};
 return {server,device};
}
// Rounds of both devices until neither sends anything; fails when they never settle.
async function settled(server,...all){
 for(let i=0;i<4;i++){const before=server.puts;for(const w of all)assert.equal(await w.engine.sync(true),'synced');if(server.puts===before)return;}
 assert.fail('the devices keep sending their own copy');
}
test('sync: a saved set and its log reach a second device, merge with an edit made there, and can be undone there',async()=>{
 const {server,device}=devices();
 const A=device(three()),B=device([]);
 assert.equal(await A.engine.sync(true),'synced');assert.equal(await B.engine.sync(true),'synced');
 const r=await A.apply(setOf([opened({productId:CSR},'2024-02-02'),{kind:'credit_used',card:{productId:CSR},credit:{ruleId:RULES.lyft}}],{type:'agent',name:'Synthetic Agent'}));
 B.storage.setItem(CARD_EDITS_KEY,JSON.stringify([{cardId:'csr',bonusOn:'2024-05-01'}]));
 assert.equal(await A.engine.sync(true),'synced');assert.equal(await B.engine.sync(true),'synced');assert.equal(await A.engine.sync(true),'synced');
 for(const w of [A,B]){assert.deepEqual(readCardEdits(w.storage),[{cardId:'csr',openedOn:'2024-02-02',bonusOn:'2024-05-01'}]);assert.equal(readChangeLog(w.storage).sets[0].agent,'Synthetic Agent');assert.equal(w.events.length,1);}
 assert.equal(server.formatVersion,WALLET_FORMAT_VERSION);
 assert.equal((await B.undo(r.setId)).undone.length,2);
 assert.equal(await B.engine.sync(true),'synced');assert.equal(await A.engine.sync(true),'synced');
 assert.deepEqual(readCardEdits(A.storage),[{cardId:'csr',bonusOn:'2024-05-01'}]);assert.ok(readChangeLog(A.storage).sets[0].changes.every(c=>c.undone));
 assert.equal(await A.engine.check(),false,'nothing is left to send');
});

test('a backup carries the log; a version 11 document upgrades with an empty one; a removed card keeps its history',async()=>{
 const A=wallet(three()),B=wallet([]),r=await A.apply(setOf([opened({productId:CSR},'2024-02-02')]));
 const doc=clone(await readWalletDocument({storage:A.storage,...A.io,snapshot:{}}));
 await writeWalletDocument(doc,{storage:B.storage,...B.io});
 assert.deepEqual(readChangeLog(B.storage),readChangeLog(A.storage));assert.equal((await B.undo(r.setId)).ok,true);
 const {changeLog,...old}=doc;assert.deepEqual(migrateWalletDocument({...old,formatVersion:11}).changeLog,emptyChangeLog());
 const local=migrateWalletDocument(doc),gone=mergeWalletDocuments({base:local,local,remote:{...local,walletCards:{cards:local.walletCards.cards.filter(c=>c.id!=='csr'),removed:[{id:'csr',bank:'Chase',tail:'1111'}]}},localNewer:true});
 assert.equal(gone.changeLog.sets[0].changes[0].card,'csr');
});

test('when a bank-read card takes over a manual one, its logged changes follow and come back with the merge undo',async()=>{
 const w=wallet(three()),r=await w.apply(setOf([opened({productId:CSR},'2024-02-02'),{kind:'credit_used',card:{productId:CSR},credit:{ruleId:RULES.lyft}}]));
 w.storage.setItem(WALLET_CARDS_KEY,JSON.stringify([...JSON.parse(w.storage.getItem(WALLET_CARDS_KEY)),{...manual('Chase','Sapphire Reserve','1111','bank-csr'),identitySource:'bank-page'}]));
 const merged=await runCardMerges({storage:w.storage,io:w.io});assert.equal(merged.applied.length,1);
 const cardsOf=()=>readChangeLog(w.storage).sets[0].changes.map(c=>c.card);
 assert.deepEqual(cardsOf(),['bank-csr','bank-csr']);
 await undoMerge({storage:w.storage,io:w.io,bankId:'bank-csr',manualId:'csr'});assert.deepEqual(cardsOf(),['csr','csr']);
 assert.deepEqual((await w.undo(r.setId)).undone,[0,1]);
});

test('the browser store appends the marks of a set in one transaction, or none of them',async()=>{
 globalThis.window??={dispatchEvent:()=>true};
 const {appendBenefitEvents,appendBenefitEvent,readBenefitEvents}=await import('../src/personalStore.js');
 const [task]=creditTasks([{...three()[0]}],DAY),mark=(id,o={})=>({id,key:task.key,status:'used',revisionId:task.revisionId,...o});
 const saved=await appendBenefitEvents([mark('m-1'),mark('m-2',{status:'unknown'})]);
 assert.ok(saved[0].at<saved[1].at);
 await assert.rejects(appendBenefitEvents([mark('m-3'),mark('m-4',{status:'nonsense'})]));
 await assert.rejects(appendBenefitEvents([mark('m-5'),mark('m-1')]),undefined,'an id that is taken');
 const one=await appendBenefitEvent(task.key,'used',task.revisionId);assert.ok(one.id&&one.at>saved[1].at);
 assert.deepEqual((await readBenefitEvents()).map(e=>e.id),['m-1','m-2',one.id]);
});

// The bank's id sorts after the manual one, so only knowing which card is held gives the right answer.
const bankRead=w=>w.storage.setItem(WALLET_CARDS_KEY,JSON.stringify([...JSON.parse(w.storage.getItem(WALLET_CARDS_KEY)),{...manual('Chase','Sapphire Reserve','1111','z-bank'),identitySource:'bank-page'}]));
const used=(id,on)=>({kind:'credit_used',card:{productId:CSR},credit:{ruleId:id},...(on?{on}:{})});

test('sync: after one device folds a card, both logs name the card the wallet holds, nothing more is sent, and either can undo',async()=>{
 const {server,device}=devices(),A=device(three()),B=device([]);
 const r=await A.apply(setOf([opened({productId:CSR},'2024-02-02')]));await settled(server,A,B);
 bankRead(A);assert.equal((await runCardMerges({storage:A.storage,io:A.io})).applied.length,1);
 await settled(server,A,B);
 for(const w of [A,B])assert.equal(readChangeLog(w.storage).sets[0].changes[0].card,'z-bank');
 assert.deepEqual((await B.undo(r.setId)).undone,[0]);await settled(server,A,B);
 // The fold happens in the sync merge itself, which keeps the bank's card as the page does (#1614): a change logged on the manual card follows it.
 const C=wallet(three()),D=wallet([]);bankRead(D);await C.apply(setOf([opened({productId:CSR},'2024-02-02')]));
 const read=async w=>migrateWalletDocument(clone(await readWalletDocument({storage:w.storage,...w.io})));
 const both=mergeWalletDocuments({base:null,local:await read(C),remote:await read(D),localNewer:true});
 assert.deepEqual(both.walletCards.cards.filter(c=>c.tail==='1111').map(c=>c.id),['z-bank']);assert.equal(both.changeLog.sets[0].changes[0].card,'z-bank');
 const log=card=>({schema:1,sets:[{id:'s',source:'user',at:'2026-12-01T12:00:00.000Z',changes:[{n:0,card,kind:'opened_on',from:null,to:'2024-01-01'}]}]}),cardIn=l=>l.sets[0].changes[0].card;
 assert.equal(cardIn(mergeChangeLogs(log('old'),log('old'),{mapId:()=>'new'})),'new');
 for(const [x,y] of [['a','b'],['b','a']]){assert.equal(cardIn(mergeChangeLogs(log(x),log(y),{held:new Set(['b'])})),'b');assert.equal(cardIn(mergeChangeLogs(log(x),log(y))),'a');}
});

test('a saved set tells sync there is something to send',()=>assert.ok(CHANGE_EVENTS.includes(CHANGE_LOG_EVENT)));

test('sync: the same credit undone on two devices before they meet settles, and stays undone',async()=>{
 const {server,device}=devices(),A=device(three()),B=device([]),r=await A.apply(setOf([used(RULES.lyft)]));await settled(server,A,B);
 let n=0;const own=x=>()=>`undo-${x}-${++n}`;
 assert.equal((await A.undo(r.setId,{newId:own('a')})).ok,true);assert.equal((await B.undo(r.setId,{newId:own('b')})).ok,true);
 await settled(server,A,B);
 const task=creditTasks(three(),DAY).find(t=>t.ruleId===RULES.lyft);
 for(const w of [A,B]){assert.equal(w.events.length,3);assert.equal(taskStatus(task,w.events,DAY),'unknown');}
});

test('sync: an added card undone while sync was off does not come back from the server',async()=>{
 const {server,device}=devices(),A=device(three()),B=device([]),r=await A.apply(setOf([{kind:'add_card',productId:CFU,tail:'4444'}]));await settled(server,A,B);
 assert.equal(B.shown().length,4);
 setSyncOn(A.storage,false);assert.equal((await A.undo(r.setId)).ok,true);
 assert.equal(JSON.parse(A.storage.getItem(WALLET_REMOVED_KEY)).length,1);
 setSyncOn(A.storage,true);await settled(server,A,B);
 // The bank's own card with those digits still shows when it is read later, on both devices.
 const real={...manual('Chase','Freedom Unlimited','4444','bank-cfu'),identitySource:'bank-page'};
 for(const w of [A,B]){assert.equal(w.shown().length,3);assert.deepEqual(withoutRemovedCards([real],JSON.parse(w.storage.getItem(WALLET_REMOVED_KEY))),[real]);}
});

test('a full product name is that product only, and part of a name asks even when one card fits',async()=>{
 const only=(...cards)=>wallet(cards),row=async(w,target)=>{const [r]=await w.preview(setOf([opened(target,'2023-08-23')]));return [r.status,r.cardId??r.candidates?.map(c=>c.cardId)];};
 const cfu=manual('Chase','Freedom Unlimited','2222','cfu'),delta=manual('Amex US','Delta SkyMiles Gold American Express Card','3334','delta'),gold=manual('Amex US','American Express Gold Card','3333','gold');
 assert.deepEqual(await row(only(delta),{name:'American Express Gold Card'}),['not_found',undefined]);
 assert.deepEqual(await row(wallet([gold,delta],{edits:[{cardId:'gold',hidden:true}]}),{name:'American Express Gold Card'}),['not_found',undefined]);
 assert.notEqual((await row(only(cfu),{name:'Chase Freedom'}))[0],'new');
 assert.deepEqual(await row(only(delta),{name:'Gold'}),['ambiguous',['delta']]);
 assert.deepEqual(await row(only(delta),{name:'Gold',tail:'3334'}),['new','delta']);
 assert.deepEqual(await row(only(gold),{name:'Amex Gold'}),['new','gold']);
 assert.equal((await only(delta).preview(setOf([opened({name:'Gold'},'2023-08-23')]),{picks:{0:{cardId:'delta'}}}))[0].status,'new');
});

test('a card-year credit waits only for a fee date still to be saved',async()=>{
 const w=wallet(three()),set=setOf([{kind:'fee_date',card:{productId:CSR},feeDate:{month:3,day:1}},used(RULES.travel)]);
 assert.equal((await w.apply(set,{selected:[0]})).ok,true);
 assert.deepEqual(statuses(await w.preview(set)),['same','new']);
 assert.equal((await w.apply(set)).ok,true);
});

test('a credit shows and logs everything the mark before it said; undo is refused after a later mark, and works newest first',async()=>{
 const w=wallet(three()),task=creditTasks(w.shown(),DAY).find(t=>t.ruleId===RULES.lyft);
 await w.io.appendBenefitEvents([{id:'mark-1',key:task.key,status:'partial',revisionId:task.revisionId,details:{usage:{amount:1.5,value:null,limit:task.limit,currency:'USD',title:'Synthetic',date:'2026-12-02'}}}]);
 const set=setOf([used(RULES.lyft)]),[row]=await w.preview(set);
 assert.deepEqual([row.now.status,row.now.amount,row.now.currency],['partial',1.5,'USD']);
 const r=await w.apply(set),logged=id=>readChangeLog(w.storage).sets.find(s=>s.id===id).changes[0];
 assert.deepEqual([logged(r.setId).from,logged(r.setId).was],['partial',{amount:1.5,currency:'USD'}]);
 await w.io.appendBenefitEvents([{id:'mark-2',key:task.key,status:'unused',revisionId:task.revisionId}]);
 assert.deepEqual((await w.undo(r.setId)).refused,[{n:0,code:'changed_since'}]);assert.equal(w.events.at(-1).id,'mark-2');
 const one=await w.apply(setOf([used(RULES.entry,'2026-02-03')])),two=await w.apply(setOf([used(RULES.entry,'2026-03-04')]));
 assert.deepEqual([logged(two.setId).was,logged(two.setId).usedOn],[{usedOn:'2026-02-03'},'2026-03-04']);
 assert.deepEqual((await w.undo(one.setId)).code,'nothing_undone');
 assert.equal((await w.undo(two.setId)).ok,true);assert.equal(w.events.at(-1).usedOn,'2026-02-03');
 assert.equal((await w.undo(one.setId)).ok,true);assert.equal(w.events.at(-1).status,'unknown');
});

test('a double tap saves once; one refused day does not keep the other values; a log dated ahead does not block',async()=>{
 const w=wallet(three()),set=setOf([used(RULES.lyft)]),seen=await w.preview(set);
 const both=await Promise.all([w.apply(set,{seen}),w.apply(set,{seen,selected:[0]})]);
 assert.deepEqual(both.map(r=>r.code??r.ok),[true,'wallet_changed']);assert.equal(w.events.length,1);
 w.storage.setItem(CARD_EDITS_KEY,JSON.stringify([{cardId:'gold',openedOn:'2024-05-05'}]));
 const r=await w.apply(setOf([opened({productId:GOLD},'2023-01-01'),{kind:'fee_date',card:{productId:GOLD},feeDate:{month:3,day:1}}]));
 w.storage.setItem(CARD_EDITS_KEY,JSON.stringify(readCardEdits(w.storage).map(e=>({...e,closed:{on:'2023-06-01'}}))));
 const u=await w.undo(r.setId);assert.deepEqual([u.undone,u.refused],[[1],[{n:0,code:'closed_before_opened'}]]);
 const ahead=[0,1].map(i=>({id:`ahead-${i}`,source:'user',at:`2027-06-0${i+1}T00:00:00.000Z`,changes:Array.from({length:50},(_,n)=>({n,card:'x',kind:'opened_on',from:null,to:'2024-01-01'}))}));
 w.storage.setItem(CHANGE_LOG_KEY,JSON.stringify({schema:1,sets:ahead}));
 const late=await w.apply(setOf([opened({productId:CFU},'2023-08-23')]));assert.equal(late.ok,true);assert.equal(readChangeLog(w.storage).sets[0].id,late.setId);
});

test('an added card in use is not undone; the card limit, 4 and 5 digit twins and a closed card are refused in the preview',async()=>{
 const add=tail=>({kind:'add_card',productId:CFU,tail}),w=wallet(three()),r=await w.apply(setOf([add('4444')])),id=r.addedCards[0].id;
 w.storage.setItem(FAVORITES_KEY,JSON.stringify([id]));assert.deepEqual((await w.undo(r.setId)).refused,[{n:0,code:'changed_since'}]);
 w.storage.setItem(FAVORITES_KEY,'[]');w.events.push({id:'e',key:JSON.stringify([id,RULES.lyft,'2026-12-01','2026-12-31'])});assert.deepEqual((await w.undo(r.setId)).refused,[{n:0,code:'changed_since'}]);
 w.events.length=0;assert.equal((await w.undo(r.setId)).ok,true);
 const many=wallet(Array.from({length:39},(_,i)=>manual('Chase','Freedom Unlimited',String(1000+i),`c${i}`)));
 assert.deepEqual(statuses(await many.preview(setOf([add('7001'),add('7002')]))),['new','invalid:card_limit']);
 assert.deepEqual(statuses(await w.preview(setOf([add('7001'),add('17001')]))),['invalid:contradictory','invalid:contradictory']);
 const closed=wallet(three(),{edits:[{cardId:'csr',closed:{on:null}}]});assert.deepEqual(statuses(await closed.preview(setOf([used(RULES.lyft)]))),['invalid:card_closed']);
});
