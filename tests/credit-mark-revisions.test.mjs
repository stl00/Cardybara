// A credit mark survives a new revision of its rule (stl00/Cardybara#771). Synthetic cards and marks only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {cardProducts} from '../src/productCatalog.js';
import {newWalletCard} from '../src/walletRegistry.js';
import {ruleRevisions} from '../src/knowledge.js';
import {creditTasks,taskMark,taskStatus,reminderTasks,offCycleRows,offCycleStatus,fourYearReuse,markRevision} from '../src/personalBenefits.js';
import {creditLedger} from '../src/creditLedger.js';
import {queryCredits} from '../src/creditQuery.js';
import {creditView} from '../src/creditView.js';

const card=(productId,i,extra={})=>{const product=cardProducts.find(p=>p.id===productId);return {...newWalletCard({bank:product.bank,name:'Synthetic '+i,tail:String(2000+i)},'syn-'+i),productId,...extra};};
let n=0;
const ev=(key,status,revisionId,extra={})=>({schema:1,id:'m'+(++n),key,status,revisionId,at:'2026-11-01T00:00:00.000Z',...extra});
// Morgan Stanley Platinum Uber: revision 1 was a 200/year credit, the current revision is 15 a month, so the terms changed.
const MS_UBER='rule.amex-us-us-morgan-stanley-platinum-card.uber';
// Sapphire Reserve dining: revision 2 changed only wording or evidence, not amount, currency, quantity or period.
const CSR_DINING='rule.chase-us-sapphire-reserve.dining';
const oldest=id=>ruleRevisions(id)[0].revisionId;

test('the fixtures still have the revision history these tests rely on',()=>{
 const ms=ruleRevisions(MS_UBER),csr=ruleRevisions(CSR_DINING);
 assert.ok(ms.length>1&&ms[0].terms.period!==ms.at(-1).terms.period,'Morgan Stanley Uber changed its period');
 assert.ok(csr.length>1&&['amount','currency','quantity','period'].every(f=>csr[0].terms[f]===csr.at(-1).terms[f]),'Sapphire dining kept its terms');
});

test('markRevision: same revision, carried, changed and missing',()=>{
 const terms=(_,rev)=>({'rule.a@1':{amount:10,period:'calendar-month'},'rule.a@2':{amount:10,period:'calendar-month'},'rule.a@3':{amount:20,period:'calendar-month'}})[rev]||null;
 assert.equal(markRevision(null,'rule.a','rule.a@2',{terms}),null);
 assert.equal(markRevision({revisionId:'rule.a@2'},'rule.a','rule.a@2',{terms}),'current');
 assert.equal(markRevision({revisionId:'rule.a@1'},'rule.a','rule.a@2',{terms}),'carried');
 assert.equal(markRevision({revisionId:'rule.a@1'},'rule.a','rule.a@3',{terms}),'changed');
 assert.equal(markRevision({revisionId:'rule.a@0'},'rule.a','rule.a@2',{terms}),'missing','a revision the data no longer has');
 assert.equal(markRevision({revisionId:'rule.b@1'},'rule.a','rule.a@2',{terms}),'missing','another rule');
 assert.equal(markRevision({revisionId:null},'rule.a','rule.a@2',{terms}),'missing');
});

test('(1) a used mark with usage on an ended cycle under an older revision still counts in the year ledger',()=>{
 const ms=card('amex-us-us-morgan-stanley-platinum-card',1,{feeDate:{month:3,day:15}}),asOf='2026-11-20';
 const key=(start,end)=>JSON.stringify([ms.id,MS_UBER,start,end]);
 const old=oldest(MS_UBER);
 const ended=ev(key('2026-09-01','2026-09-30'),'used',old,{usage:{amount:15,value:12,limit:15,currency:'USD',title:'Uber',date:'2026-09-10'}});
 const current=ev(key('2026-11-01','2026-11-30'),'used',old);
 const [l]=creditLedger([ms],[ended,current],asOf,{basis:'calendar-year'});
 const uber=l.credits.find(c=>c.ruleId===MS_UBER);
 assert.equal(uber.used,15,'September counts; November was marked before the terms changed');
 const [unmarked]=creditLedger([ms],[],asOf,{basis:'calendar-year'});
 assert.equal(uber.open,unmarked.credits.find(c=>c.ruleId===MS_UBER).open,'November stays open, never used');
 // The same marks under the current revision give the same September total, so nothing moved to notCaptured.
 const now=creditTasks([ms],asOf).find(t=>t.ruleId===MS_UBER).revisionId;
 const [same]=creditLedger([ms],[{...ended,revisionId:now}],asOf,{basis:'calendar-year'});
 assert.equal(same.credits.find(c=>c.ruleId===MS_UBER).notCaptured,uber.notCaptured);
});

test('(2) a current-cycle mark carries over when only wording or evidence changed',()=>{
 const csr=card('chase-us-sapphire-reserve',2,{feeDate:{month:8,day:1}}),day='2026-11-04';
 const task=creditTasks([csr],day).find(t=>t.ruleId===CSR_DINING);assert.ok(task);assert.notEqual(task.revisionId,oldest(CSR_DINING));
 const mark=ev(task.key,'used',oldest(CSR_DINING));
 assert.deepEqual(taskMark(task,[mark],day),{status:'used',mark,changed:false});
 assert.equal(reminderTasks([task],[mark],task.period.end).length,0);
 const r=queryCredits({use:'dining'},{cards:[csr],events:[mark],day});
 assert.ok(r.groups.markedUsed.some(i=>i.title===task.title));
 assert.ok(!r.groups.unknownStatus.some(i=>i.title===task.title));
});

test('(3) a current-cycle mark needs confirmation when the amount or period changed',()=>{
 const ms=card('amex-us-us-morgan-stanley-platinum-card',3,{feeDate:{month:3,day:15}}),day='2026-11-28';
 const task=creditTasks([ms],day).find(t=>t.ruleId===MS_UBER);assert.ok(task);
 const mark=ev(task.key,'used',oldest(MS_UBER),{usage:{amount:15,value:null,limit:15,currency:'USD',title:'Uber',date:'2026-11-03'}});
 const marked=taskMark(task,[mark],day);
 assert.equal(marked.status,'unknown');assert.equal(marked.changed,true);assert.equal(marked.mark,mark,'the earlier mark stays visible');
 assert.deepEqual(reminderTasks([task],[mark],day).map(t=>t.key),[task.key],'reminders still fire');
 const r=queryCredits({},{cards:[ms],events:[mark],day});
 const item=r.groups.unknownStatus.find(i=>i.cycle?.start===task.period.start&&i.title===task.title);
 assert.ok(item,'listed as unknown');assert.equal(item.reason,'marked-before-terms-changed');
 assert.equal(item.markedBeforeTermsChanged.status,'used');assert.equal(item.markedBeforeTermsChanged.usedAmount,15);
 assert.ok(!r.groups.markedUsed.some(i=>i.title===task.title),'never reported as used');
 assert.match(r.reasonMeaning['marked-before-terms-changed'],/not used/);
 // Once the user confirms under the current revision it counts again.
 const again=ev(task.key,'used',task.revisionId);again.at='2026-11-02T00:00:00.000Z';
 assert.equal(taskStatus(task,[mark,again],day),'used');
});

test('(4) a four-year mark keeps its reuse date across a revision with an unchanged period',()=>{
 const csr=card('chase-us-sapphire-reserve',4,{feeDate:{month:5,day:20}});
 const row=offCycleRows([csr],'2026-11-10').find(r=>r.state==='four-year');assert.ok(row);
 const older=row.ruleId+'@2026-01-01.0',mark=ev(row.key,'used',older,{usedOn:'2024-02-29'});
 const same=()=>({amount:120,currency:'USD',quantity:null,period:'rolling-four-years'});
 assert.deepEqual(offCycleStatus(row,[mark],{terms:same}),{status:'used',usedOn:'2024-02-29',nextEligible:'2028-02-29'});
 assert.equal(fourYearReuse([row],[mark])[0]?.nextEligible,'2028-02-29','a revision the data does not have keeps the date, as before');
 const changed=(_,rev)=>rev===older?{amount:100,period:'rolling-four-years'}:{amount:120,period:'rolling-four-years'};
 const st=offCycleStatus(row,[mark],{terms:changed});
 assert.equal(st.status,'available');assert.equal(st.changed,true);assert.equal(st.mark.usedOn,'2024-02-29');
});

test('a one-off mark under an older revision: carried when unchanged, needs confirming when changed',()=>{
 const row={state:'one-off',key:JSON.stringify(['c','rule.a','one-off']),ruleId:'rule.a',revisionId:'rule.a@2'};
 const mark=ev(row.key,'used','rule.a@1');
 assert.deepEqual(offCycleStatus(row,[mark],{terms:()=>({amount:50})}),{status:'used'});
 const st=offCycleStatus(row,[mark],{terms:(_,rev)=>({amount:rev==='rule.a@1'?40:50})});
 assert.equal(st.status,'unknown');assert.equal(st.changed,true);
 assert.deepEqual(offCycleStatus(row,[mark]),{status:'unknown'},'a revision the data does not have stays unknown');
});

test('creditView reads an older-revision mark against the day it shows, not today',()=>{
 const ms=card('amex-us-us-morgan-stanley-platinum-card',5,{feeDate:{month:3,day:15}}),day='2026-11-28';
 const task=creditTasks([ms],day).find(t=>t.ruleId===MS_UBER);assert.ok(task);
 const mark=ev(task.key,'used',oldest(MS_UBER));
 const row=asOf=>creditView([task],[mark],asOf,{state:'all'}).rows.find(r=>r.task.key===task.key);
 assert.equal(row(day).status,'unknown','the cycle shown is current on that day, so the changed-terms mark needs confirming');
 assert.equal(row(day).changed,true);
 assert.equal(row('2026-12-15').status,'used','once the cycle has ended on the day shown, the earlier mark is history and counts');
});
