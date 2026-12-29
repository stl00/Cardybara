// The review sheet and the change history (stl00/Cardybara#1394). The logic runs against the real change-set code on a
// synthetic wallet; the screens are rendered to markup in each state, in three languages. Every card and date is synthetic.
import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
import {readChangeSet} from '../src/walletChanges.js';
import {CARD_EDITS_KEY,applyCardEdits,readCardEdits} from '../src/cardEdits.js';
import {applyCardProductChoices,readCardProductChoices} from '../src/cardProductChoice.js';
import {WALLET_CARDS_KEY,newWalletCard} from '../src/walletRegistry.js';
import {validatePersonalEvent} from '../src/personalBenefits.js';
import {readChangeLog} from '../src/changeLog.js';
import {canSelect,chosenRows,confirmChanges,initialSelection,nothingToApply,plainAgentText,previewSet,toggleRow,undoChanges,valueSource} from '../src/changeReview.js';
import {translate} from '../src/i18n-core.js';
import {catalogFiles} from '../src/i18n/index.js';

const root=new URL('..',import.meta.url).pathname,TODAY='2026-12-20',DAY='2026-12-20';
const CSR='chase-us-sapphire-reserve',CFU='chase-us-freedom-unlimited',GOLD='amex-us-us-american-express-gold-card';
const clone=v=>JSON.parse(JSON.stringify(v));
const manual=(bank,name,tail,id)=>newWalletCard({bank,name,tail},id);
function wallet(cards){
 const m=new Map(),events=[];let clock=Date.parse('2026-12-20T12:00:00Z'),ids=0;
 const storage={getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>{m.set(k,String(v));},removeItem:k=>{m.delete(k);}};
 storage.setItem(WALLET_CARDS_KEY,JSON.stringify(cards));
 const io={readBenefitEvents:async()=>clone(events),readCostEvents:async()=>[],appendBenefitEvents:async marks=>{events.push(...marks.map(({id,key,status,revisionId,details})=>validatePersonalEvent({schema:1,id,key,status,revisionId,at:new Date(clock++).toISOString(),...details})));}};
 const shown=()=>applyCardProductChoices(applyCardEdits(JSON.parse(storage.getItem(WALLET_CARDS_KEY)),readCardEdits(storage)),readCardProductChoices(storage));
 const common=()=>({storage,io,cards:shown(),today:TODAY,day:DAY,newId:()=>`00000000-0000-4000-8000-${String(++ids).padStart(12,'0')}`,now:()=>new Date(clock++)});
 return {storage,io,shown,common,snapshot:()=>({registry:JSON.parse(storage.getItem(WALLET_CARDS_KEY)),edits:readCardEdits(storage).sort((a,b)=>a.cardId<b.cardId?-1:1),choices:readCardProductChoices(storage).sort((a,b)=>a.cardId<b.cardId?-1:1)}),raw:()=>Object.fromEntries(m)};
}
const setOf=(changes,source={type:'assistant'})=>readChangeSet({id:'set-1',source,createdAt:'2026-12-20T12:00:00.000Z',changes});
const three=()=>[manual('Chase','Sapphire Reserve','1111','csr'),manual('Chase','Freedom Unlimited','2222','cfu'),manual('Amex US','American Express Gold Card','3333','gold')];
const withFlex=()=>[...three(),manual('Chase','Freedom Flex','5555','flex')];
const dozen=()=>setOf([
 {kind:'opened_on',card:{productId:CSR},on:'2024-02-02'},{kind:'fee_date',card:{name:'Sapphire Reserve'},feeDate:{month:3,day:1}},{kind:'bonus_on',card:{tail:'1111'},on:'2024-05-01'},
 {kind:'opened_on',card:{name:'Freedom Unlimited'},on:'2023-08-23'},{kind:'closed',card:{name:'Freedom Unlimited'},on:'2026-01-31'},{kind:'bonus_on',card:{productId:CFU},on:'2023-11-01'},
 {kind:'opened_on',card:{name:'Amex Gold'},on:'2023-07-13'},{kind:'fee_date',card:{name:'Gold'},feeDate:{month:8,day:13,year:2023}},{kind:'bonus_on',card:{productId:GOLD},on:'2023-10-01'},
 {kind:'credit_used',card:{productId:CSR},credit:{ruleId:`rule.${CSR}.lyft`}},{kind:'credit_used',card:{productId:CSR},credit:{ruleId:`rule.${CSR}.global-entry`},on:'2026-02-03'},
 {kind:'add_card',productId:CFU,tail:'4444',openedOn:'2026-12-01',feeDate:{month:1,day:5}},
]);
const ctx=w=>w.common();
// What the user sees, then answers: every row's state, and the first selection.
const open=async(w,set)=>{const rows=await previewSet(set,ctx(w));return {rows,selected:initialSelection(rows)};};

test('new rows are selected; conflicts and rows that cannot be saved are not; a row that cannot be saved cannot be ticked',async()=>{
 const w=wallet(three()),first=setOf([{kind:'fee_date',card:{name:'Gold'},feeDate:{month:8,day:12}}],{type:'user'});
 const a=await open(w,first);assert.equal((await confirmChanges(first,{...ctx(w),...a})).ok,true);
 const set=setOf([{kind:'fee_date',card:{name:'Gold'},feeDate:{month:8,day:13,year:2023}},{kind:'opened_on',card:{productId:CSR},on:'2024-02-02'},{kind:'opened_on',card:{name:'No Such Card'},on:'2024-02-02'},{kind:'opened_on',card:{productId:CFU},on:'2999-01-01'}]);
 const {rows,selected}=await open(w,set);
 assert.deepEqual(rows.map(r=>r.status),['conflict','new','not_found','invalid']);
 assert.deepEqual([...selected],[1],'only the new row starts selected');
 assert.equal(canSelect(rows[2]),false);assert.equal(toggleRow(rows,selected,2,true).size,1);
 assert.equal(chosenRows(rows,toggleRow(rows,selected,0,true)).length,2,'picking the conflict adds it to the count');
});

test('two rows that fit only together are ticked and cleared together',async()=>{
 const w=wallet(three());
 // An opening day saved later than the closing day proposed: each is fine alone against nothing, not against the other.
 const set=setOf([{kind:'opened_on',card:{productId:CSR},on:'2026-06-02'},{kind:'closed',card:{productId:CSR},on:'2026-07-02'}]);
 const rows=await previewSet(set,ctx(w));
 assert.deepEqual(rows.map(r=>r.status),['new','new']);
 rows[0].needs=1;rows[1].needs=0; // as previewChangeSet marks rows that only fit together
 const sel=initialSelection(rows),off=toggleRow(rows,sel,0,false);
 assert.deepEqual([...off],[],'clearing one clears the one it needs');
 assert.deepEqual([...toggleRow(rows,off,1,true)].sort(),[0,1]);
});

test('a dozen changes are confirmed with one call, written once, logged, then undone to exactly the state before',async()=>{
 const w=wallet(three()),before=w.snapshot(),set=dozen(),{rows,selected}=await open(w,set);
 assert.equal(chosenRows(rows,selected).length,12);
 const r=await confirmChanges(set,{...ctx(w),rows,selected});
 assert.equal(r.ok,true);assert.equal(r.applied.length,12);assert.equal(r.addedCards.length,1);
 const log=readChangeLog(w.storage);
 assert.equal(log.sets.length,1);assert.equal(log.sets[0].source,'assistant');assert.equal(log.sets[0].changes.length,12);
 assert.equal(w.shown().find(c=>c.id==='csr').openedOn,'2024-02-02');
 const u=await undoChanges(log.sets[0].id,ctx(w));
 assert.equal(u.ok,true);assert.equal(u.undone.length,12);assert.deepEqual(u.refused,[]);
 const after=w.snapshot();
 assert.deepEqual(after.edits,before.edits);assert.deepEqual(after.choices,before.choices);assert.deepEqual(after.registry,before.registry);
 assert.ok(readChangeLog(w.storage).sets[0].changes.every(c=>c.undone),'the log keeps the set and marks every change undone');
});

test('closing the sheet writes nothing: previewing and answering questions leave every store as it was',async()=>{
 const w=wallet(withFlex()),before=w.raw();
 await previewSet(dozen(),ctx(w));
 await previewSet(setOf([{kind:'opened_on',card:{name:'Freedom'},on:'2024-01-01'}]),{...ctx(w),picks:{0:{cardId:'cfu'}}});
 assert.deepEqual(w.raw(),before);assert.equal(readChangeLog(w.storage).sets.length,0);
});

test('an ambiguous row waits for the user\'s pick and then saves to that card only',async()=>{
 const w=wallet(withFlex()),set=setOf([{kind:'opened_on',card:{name:'Freedom'},on:'2024-01-01'}]);
 const a=await open(w,set);assert.equal(a.rows[0].status,'ambiguous');assert.equal(a.rows[0].candidates.length,2);
 const picks={0:{cardId:'cfu'}},rows=await previewSet(set,{...ctx(w),picks}),selected=initialSelection(rows);
 assert.equal(rows[0].status,'new');
 assert.equal((await confirmChanges(set,{...ctx(w),rows,selected,picks})).ok,true);
 assert.equal(w.shown().find(c=>c.id==='cfu').openedOn,'2024-01-01');assert.equal(w.shown().find(c=>c.id==='flex').openedOn,undefined);
});

test('a row that depends on a declined one is looked at again instead of saved on the old preview',async()=>{
 const w=wallet(three());
 const set=setOf([{kind:'fee_date',card:{productId:CSR},feeDate:{month:3,day:1}},{kind:'credit_used',card:{productId:CSR},credit:{ruleId:`rule.${CSR}.travel`}}]);
 const {rows,selected}=await open(w,set);
 assert.equal(rows[1].status,'invalid');assert.equal(rows[1].code,'needs_fee_date');
 selected.delete(0);
 const r=await confirmChanges(set,{...ctx(w),rows,selected});
 assert.equal(r.ok,false,'nothing is left to save');assert.equal(readCardEdits(w.storage).some(e=>e.feeDate),false);
});

test('when the wallet changed after the sheet opened, nothing is saved and the changed rows come back',async()=>{
 const w=wallet(three()),set=setOf([{kind:'opened_on',card:{productId:CSR},on:'2024-02-02'}]),{rows,selected}=await open(w,set);
 w.storage.setItem(CARD_EDITS_KEY,JSON.stringify([{cardId:'csr',openedOn:'2020-01-01'}]));
 const r=await confirmChanges(set,{...ctx(w),rows,selected});
 assert.equal(r.ok,false);assert.equal(r.code,'wallet_changed');assert.equal(r.rows[0].status,'conflict');
 assert.equal(readChangeLog(w.storage).sets.length,0);assert.equal(readCardEdits(w.storage)[0].openedOn,'2020-01-01');
});

test('nothing selected saves nothing; a set where nothing can be applied is recognised',async()=>{
 const w=wallet(three()),set=setOf([{kind:'opened_on',card:{name:'No Such Card'},on:'2024-02-02'},{kind:'opened_on',card:{productId:CSR},on:'2999-01-01'}]);
 const {rows}=await open(w,set);
 assert.equal(nothingToApply(rows),true);
 assert.equal((await confirmChanges(set,{...ctx(w),rows,selected:new Set()})).ok,false);
 assert.equal(readChangeLog(w.storage).sets.length,0);
});

test('Edit card names who wrote a value, only while it is still the saved value, and never for the user\'s own',async()=>{
 const w=wallet(three()),set=setOf([{kind:'opened_on',card:{productId:CSR},on:'2024-02-02'}],{type:'agent',name:'Muse'}),a=await open(w,set);
 await confirmChanges(set,{...ctx(w),...a});
 const log=readChangeLog(w.storage);
 assert.deepEqual(valueSource(log,'csr','opened_on','2024-02-02'),{source:'agent',agent:'Muse',at:log.sets[0].at});
 assert.equal(valueSource(log,'csr','opened_on','2020-01-01'),null,'the user changed it since');
 assert.equal(valueSource(log,'cfu','opened_on','2024-02-02'),null);
 await undoChanges(log.sets[0].id,ctx(w));
 assert.equal(valueSource(readChangeLog(w.storage),'csr','opened_on','2024-02-02'),null,'an undone change names nobody');
 const mine=setOf([{kind:'opened_on',card:{productId:CFU},on:'2024-02-02'}],{type:'user'});await confirmChanges(mine,{...ctx(w),...await open(w,mine)});
 assert.equal(valueSource(readChangeLog(w.storage),'cfu','opened_on','2024-02-02'),null,'a value the user wrote names nobody');
});

test('text from an agent is one short plain line: no markup, no links',()=>{
 assert.equal(plainAgentText('<b>Muse</b> see https://evil.example/x now'),'b Muse /b see now');
 assert.equal(plainAgentText('a'.repeat(200)).length,60);
 assert.equal(plainAgentText(null),'');
 assert.equal(plainAgentText('www.evil.example hi'),'hi');
});

// ---- screens -----------------------------------------------------------------------------------------------------
let mod;
async function load(){
 if(mod)return mod;
 const {outputFiles:[bundle]}=await build({stdin:{contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {App} from 'antd';import {ReviewBody,WrittenBy} from './src/ChangeReview.jsx';import ChangeHistory from './src/ChangeHistory.jsx';import {activateLanguage} from './src/i18n-core.js';
const wrap=(lang,el)=>{activateLanguage(lang);return renderToStaticMarkup(React.createElement(App,null,el));};
export const review=(props,lang='zh-CN')=>wrap(lang,React.createElement(ReviewBody,props));
export const by=(props,lang='zh-CN')=>wrap(lang,React.createElement(WrittenBy,props));
export const history=(props,lang='zh-CN')=>wrap(lang,React.createElement(ChangeHistory,props));`,resolveDir:root,loader:'jsx'},bundle:true,write:false,format:'cjs',platform:'node',jsx:'automatic',loader:{'.css':'empty','.png':'empty','.svg':'empty'},logLevel:'silent',external:['react','react-dom','react-dom/server','antd']});
 const module={exports:{}};new Function('module','exports','require',bundle.text)(module,module.exports,createRequire(new URL('../package.json',import.meta.url)));
 return mod=module.exports;
}
const text=html=>html.replace(/<[^>]+>/g,' ').replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/\s+/g,' ');
const count=(html,s)=>(html.match(new RegExp(`data-status="${s}"`,'g'))||[]).length;
const rowHtml=(html,s)=>{const i=html.indexOf(`data-status="${s}"`);return html.slice(i,html.indexOf('change-body',i));};

async function everyState(){
 const w=wallet(withFlex()),seed=setOf([{kind:'fee_date',card:{productId:GOLD},feeDate:{month:8,day:12}},{kind:'opened_on',card:{productId:CFU},on:'2023-08-23'}],{type:'user'});
 await confirmChanges(seed,{...ctx(w),...await open(w,seed)});
 const set=setOf([
  {kind:'opened_on',card:{productId:CSR},on:'2024-02-02'},                          // new
  {kind:'fee_date',card:{productId:GOLD},feeDate:{month:8,day:13}},                  // conflict
  {kind:'opened_on',card:{productId:CFU},on:'2023-08-23'},                           // same
  {kind:'bonus_on',card:{name:'Freedom'},on:'2024-01-01'},                           // ambiguous: two Freedom cards
  {kind:'opened_on',card:{name:'No Such Card'},on:'2024-02-02'},                     // not found
  {kind:'closed',card:{productId:CSR},on:'2999-01-01'},                              // invalid
  {kind:'add_card',productId:CFU},                                                   // needs the last digits
 ],{type:'agent',name:'Muse'});
 return {set,cards:w.shown(),rows:await previewSet(set,ctx(w))};
}

test('the review sheet draws every row state; conflicts show old and new, invalid rows say why and cannot be ticked',async()=>{
 const {review}=await load(),{set,cards,rows}=await everyState();
 assert.deepEqual(rows.map(r=>r.status),['new','conflict','same','ambiguous','not_found','invalid','needs_tail']);
 const html=review({rows,set,cards,selected:initialSelection(rows)}),plain=text(html);
 for(const s of ['new','conflict','same','ambiguous','not_found','invalid','needs_tail'])assert.equal(count(html,s),1,`one ${s} row`);
 assert.match(plain,/08-12/);assert.match(plain,/08-13/);assert.match(html,/change-conflict/,'a conflict shows old and new');
 assert.match(html,/change-pick/,'an ambiguous row asks which card');assert.match(html,/change-tail/,'a row without digits asks for them');
 for(const s of ['invalid','not_found','same'])assert.match(rowHtml(html,s),/ant-checkbox-wrapper-disabled/,`a ${s} row cannot be ticked`);
 assert.match(html,/change-why/);
 assert.match(html,/change-source-agent/);assert.match(html,/change-agent-note/);
 assert.doesNotMatch(html,/<a |<script|<img[^>]*src="http/i,'no links or markup from the agent');
});

test('new rows start ticked and a conflict starts unticked',async()=>{
 const {review}=await load(),{set,cards,rows}=await everyState(),html=review({rows,set,cards,selected:initialSelection(rows)});
 assert.match(rowHtml(html,'new'),/ant-checkbox-checked/);
 assert.doesNotMatch(rowHtml(html,'conflict'),/ant-checkbox-checked/);
});

test('a set where nothing can be applied shows one warning and nothing ticked',async()=>{
 const {review}=await load(),w=wallet(three()),set=setOf([{kind:'opened_on',card:{name:'No Such Card'},on:'2024-02-02'},{kind:'opened_on',card:{productId:CSR},on:'2999-01-01'}]);
 const {rows,selected}=await open(w,set),html=review({rows,set,cards:w.shown(),selected});
 assert.match(html,/change-none/);assert.equal(count(html,'invalid')+count(html,'not_found'),2);assert.doesNotMatch(html,/ant-checkbox-checked/);
});

test('the history lists source, time, what changed and Undo; Edit card shows who wrote a value',async()=>{
 const {history,by}=await load(),w=wallet(three()),set=dozen();
 await confirmChanges(set,{...ctx(w),...await open(w,set)});
 const html=history({cards:w.shown(),storage:w.storage});
 assert.match(html,/change-source-assistant/);assert.match(html,/change-undo/);assert.match(html,/2024-02-02/);
 assert.equal((html.match(/class="change-line"/g)||[]).length,12);
 const log=readChangeLog(w.storage);
 assert.match(text(by({from:{source:'assistant',agent:null,at:log.sets[0].at}})),/卡疲扒拉助手 写入/);
 assert.match(text(by({from:{source:'agent',agent:'Muse',at:log.sets[0].at}},'en-US')),/Written by Muse/);
 assert.doesNotMatch(by({from:null}),/written-by/);
 await undoChanges(log.sets[0].id,ctx(w));
 const done=history({cards:w.shown(),storage:w.storage});
 assert.match(done,/change-line-undone/);assert.doesNotMatch(done,/<button[^>]*change-undo/);
 assert.match(history({cards:[],storage:wallet([]).storage}),/change-history-empty/);
});

test('every sentence in the logic file is in zh-TW and en-US, and the screens switch language',async()=>{
 const {review}=await load(),{set,cards,rows}=await everyState(),props={rows,set,cards,selected:initialSelection(rows)};
 assert.match(text(review(props,'en-US')),/proposed 7 changes/);assert.match(text(review(props,'zh-TW')),/提出了 7 項修改/);
 const src=readFileSync(new URL('../src/changeReview.js',import.meta.url),'utf8');
 const keys=[...src.matchAll(/\b\w+:'([^']*)'/g)].map(m=>m[1]).filter(k=>/[\u4e00-\u9fff]/.test(k));
 const all=Object.values(catalogFiles).reduce((a,f)=>({en:{...a.en,...f['en-US']},tw:{...a.tw,...f['zh-TW']}}),{en:{},tw:{}});
 assert.ok(keys.length>25);
 for(const k of keys){assert.ok(all.en[k],`en-US has ${k}`);assert.ok(all.tw[k],`zh-TW has ${k}`);}
 assert.equal(translate('保存 {0} 项修改',[3],'en-US'),'Save 3 changes');
});
