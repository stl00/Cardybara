import test from 'node:test';
import assert from 'node:assert/strict';
import {queryCreditLedger,ledgerRow} from '../src/creditQuery.js';
import {runWalletTool,agentTools} from '../src/walletAgent.js';
import {renderCreditAnswers,renderLedgerAnswer} from '../src/creditAnswer.js';
import {benefitProfiles} from '../src/benefitRules.js';
import {creditLedger} from '../src/creditLedger.js';
import {walletLedgerSummary} from '../src/walletLedger.js';
// Synthetic Sapphire Reserve (fee date Aug 1) read on 2026-11-20 through the assistant's credit tool. Totals match
// tests/credit-ledger.test.mjs: card year used 300 + 10 + 10, not captured 115; the calendar year adds the first-half
// dining credit, which is not marked here, so 150 sits in not captured (545 + 150 = 695) instead of used.
const day='2026-11-20';
const csr={id:'csr',name:'Sapphire Reserve',bank:'Chase',region:'US',currency:'USD',feeDate:{month:8,day:1}};
const csrNoDate={...csr,feeDate:null};
const rule=id=>benefitProfiles.flatMap(p=>p.benefits).find(b=>b.knowledgeRuleId==='rule.chase-us-sapphire-reserve.'+id);
const mark=(id,start,end,status)=>{const b=rule(id);return {id:'e'+id+start,key:JSON.stringify(['csr',b.knowledgeRuleId,start,end]),status,revisionId:b.revisionId,at:'2026-11-10T00:00:00.000Z'};};
const events=[mark('travel','2026-08-01','2027-07-31','used'),mark('lyft','2026-09-01','2026-09-30','used'),mark('lyft','2026-10-01','2026-10-31','used')];
const get=(r,name)=>r.cards.find(c=>c.card===name);

test('card year and calendar year totals come from the ledger, with not captured kept apart from used',()=>{
 const cy=get(queryCreditLedger({basis:'card-year'},{cards:[csr],events,day}),'Sapphire Reserve');
 assert.deepEqual(cy.returned,{available:2030,used:320,unused:0,skipped:0,notCaptured:115,open:1595});
 const cal=get(queryCreditLedger({basis:'calendar-year'},{cards:[csr],events,day}),'Sapphire Reserve');
 assert.equal(cal.returned.used,320);assert.equal(cal.returned.notCaptured,695);assert.equal(cal.annualFee,795);
});
test('with no marks nothing is used; ended cycles are not captured',()=>{
 const r=get(queryCreditLedger({basis:'card-year'},{cards:[csr],events:[],day}),'Sapphire Reserve');
 assert.equal(r.returned.used,0);assert.equal(r.returned.unused,0);assert.equal(r.returned.skipped,0);
 assert.ok(r.returned.notCaptured>0);assert.equal(r.returned.notCaptured+r.returned.open,r.returned.available);
});
test('a card year without a fee date has no totals and asks for the date; the calendar year still answers',()=>{
 const cy=get(queryCreditLedger({basis:'card-year'},{cards:[csrNoDate],events,day}),'Sapphire Reserve');
 assert.equal(cy.returned,null);assert.equal(cy.needsFeeDate,true);assert.match(cy.nextStep,/set it on the card/);
 const cal=get(queryCreditLedger({basis:'calendar-year'},{cards:[csrNoDate],events,day}),'Sapphire Reserve');
 assert.equal(cal.needsFeeDate,true);assert.ok(cal.returned.available>0);assert.ok(cal.cardYearCreditsLeftOut>0);
});
test('the tool takes yearBasis, rejects a bad basis, and the code-written answer covers all three languages',()=>{
 const def=agentTools.find(t=>t.function.name==='query_credits');
 assert.deepEqual(def.function.parameters.properties.yearBasis.enum,['card-year','calendar-year']);
 const run=(args,question)=>{const r=runWalletTool({id:'t',function:{name:'query_credits',arguments:JSON.stringify(args)}},{cards:[csr],events,day});return [r,renderCreditAnswers([r],question)];};
 const [r,en]=run({yearBasis:'card-year'},'How much did my credits return this card year?');
 assert.equal(r.mode,'ledger');assert.match(en,/not captured \(cycle ended with no mark; not the same as used\): USD 115/);
 assert.match(run({yearBasis:'calendar-year'},'我的 credit 今年返还了多少？')[1],/未记录（周期已结束但没有标记，不代表用过）: USD 695/);
 assert.match(run({yearBasis:'calendar-year'},'我的 credit 今年返還了多少？')[1],/未記錄（週期已結束但沒有標記，不代表用過）: USD 695/);
 assert.throws(()=>queryCreditLedger({basis:'fiscal'},{cards:[csr],events,day}),/invalid_ledger_basis/);
});
// #807: credits used under a card's earlier product (#806), end to end through the assistant's tool and the real
// ledger. Synthetic Chase card (fee date Aug 1) that was a Sapphire Reserve and is now a Sapphire Preferred, read on
// 2026-11-20, card year 2026-08-01..2027-07-31. Hand-computed (same marks as tests/credit-ledger-product-change.test.mjs):
// earlier product (Reserve) Peloton Sep 10 + Lyft Oct partial 4 + Lyft Sep partial with no amount at its limit 10 +
// Global Entry 120 (used 2026-09-15) = 144 over 4 uses; Dining H1 2026 started before the window, so it is out.
// Current product (Preferred) DoorDash Sep 10 + hotel credit 100 = 110. Used 110 + 144 = 254; net of the 95 fee 159.
const CSR='chase-us-sapphire-reserve',CSP='chase-us-chase-sapphire-preferred-credit-card';
const changed={id:'chg',name:'Changed Card',bank:'Chase',region:'US',currency:'USD',feeDate:{month:8,day:1},productId:CSP};
const pRule=(product,id)=>benefitProfiles.find(p=>p.productId===product).benefits.find(b=>b.knowledgeRuleId===`rule.${product}.${id}`);
const pMark=(product,id,start,end,status,amount)=>{const b=pRule(product,id);return {id:`p${product}${id}${start}`,key:JSON.stringify(['chg',b.knowledgeRuleId,start,end]),status,revisionId:b.revisionId,at:'2026-11-10T00:00:00.000Z',...(amount!=null?{usage:{amount,limit:b.amount}}:{})};};
const ge=pRule(CSR,'global-entry');
const changedCurrent=[pMark(CSP,'doordash-promo','2026-09-01','2026-09-30','used'),pMark(CSP,'hotel-credit','2026-08-01','2027-07-31','used')];
const changedEvents=[...changedCurrent,
 pMark(CSR,'peloton','2026-09-01','2026-09-30','used'),pMark(CSR,'lyft','2026-10-01','2026-10-31','partial',4),
 pMark(CSR,'lyft','2026-09-01','2026-09-30','partial'),pMark(CSR,'dining','2026-01-01','2026-06-30','used'),
 {id:'pge',key:JSON.stringify(['chg',ge.knowledgeRuleId,'four-year']),status:'used',usedOn:'2026-09-15',revisionId:ge.revisionId,at:'2026-11-10T00:00:00.000Z'}];
test('a product change: the answer total equals the hand-computed wallet ledger total and names the earlier credits',()=>{
 const r=runWalletTool({id:'t',function:{name:'query_credits',arguments:JSON.stringify({yearBasis:'card-year'})}},{cards:[changed],events:changedEvents,day});
 const row=get(r,'Changed Card');
 assert.equal(row.returned.used,254);assert.equal(row.netOfFee.used,159);
 assert.deepEqual(row.earlierProduct,{used:144,count:4,underEarlierCardType:true,credits:[
  {title:ge.title,cycle:'rolling-four-years',used:120},
  {title:pRule(CSR,'lyft').title,cycle:'calendar-month',used:14},
  {title:pRule(CSR,'peloton').title,cycle:'calendar-month',used:10}]});
 // Same total as the wallet ledger card, and the earlier credits add nothing to what is still available.
 const wallet=walletLedgerSummary([changed],changedEvents,day);
 assert.equal(row.returned.used,wallet.rows[0].used);assert.equal(row.returned.notCaptured,wallet.rows[0].notCaptured);assert.equal(row.returned.available,wallet.rows[0].available);
 const only=get(queryCreditLedger({basis:'card-year'},{cards:[changed],events:changedCurrent,day}),'Changed Card');
 assert.equal(only.returned.used,110);assert.equal('earlierProduct' in only,false);
 assert.deepEqual({...row.returned,used:only.returned.used},only.returned,'only used changes');
 assert.equal(row.returned.used,row.credits.reduce((a,c)=>a+c.used,0)+row.earlierProduct.used,'reconciles with the credits listed');
 const en=renderCreditAnswers([r],'How much did my credits return this card year?');
 assert.match(en,/marked used: USD 254/);
 assert.match(en,new RegExp(`includes USD 144 used under an earlier card type \\(this card no longer has these credits\\): ${ge.title}, ${pRule(CSR,'lyft').title}, ${pRule(CSR,'peloton').title}$`,'m'));
 assert.match(renderCreditAnswers([r],'我的 credit 今年返还了多少？'),/其中 USD 144 是换卡前在原卡种下标记已用的/);
 assert.match(renderCreditAnswers([r],'我的 credit 今年返還了多少？'),/其中 USD 144 是換卡前在原卡種下標記已用的/);
 // Calendar 2026 also takes in Dining H1 150: earlier 294, used 110 + 294 = 404.
 const cal=get(queryCreditLedger({basis:'calendar-year'},{cards:[changed],events:changedEvents,day}),'Changed Card');
 assert.equal(cal.earlierProduct.used,294);assert.equal(cal.earlierProduct.count,5);assert.equal(cal.returned.used,404);
});
test('without a product change the ledger answer is exactly what it was',()=>{
 const plain=creditLedger([csr],events,day,{basis:'card-year'})[0];
 assert.equal('earlierProduct' in plain,false);
 assert.equal('earlierProduct' in ledgerRow({card:'Plain'},{...plain,earlierProduct:{used:0,count:0,credits:[]}}),false);
 for(const basis of ['card-year','calendar-year']){
  const r=queryCreditLedger({basis},{cards:[csr],events,day});
  assert.equal(r.cards.some(c=>'earlierProduct' in c),false);
  assert.doesNotMatch(renderLedgerAnswer(r,'How much did my credits return?'),/earlier card type/);
 }
 assert.match(queryCreditLedger({basis:'card-year'},{cards:[csr],events,day}).meaning.earlierProduct,/never as credits still available/);
 assert.match(agentTools.find(t=>t.function.name==='query_credits').function.parameters.properties.yearBasis.description,/earlierProduct/);
});
test('after "stop reminding" the assistant still reports the months the user marked used (#832)',()=>{
 // Synthetic Lyft 10/month marked used Jan-Mar 2026, then dismissed: calendar 2026 used stays 30 in the answer and in the ledger.
 const used=['01-31','02-28','03-31'].map(s=>{const [m,d]=s.split('-');return mark('lyft',`2026-${m}-01`,`2026-${m}-${d}`,'used');});
 const dismissed=[...used,{id:'dl',key:JSON.stringify(['csr',rule('lyft').knowledgeRuleId]),status:'dismissed',at:'2026-11-15T00:00:00.000Z'}];
 const before=get(queryCreditLedger({basis:'calendar-year'},{cards:[csr],events:used,day}),'Sapphire Reserve');
 const after=get(queryCreditLedger({basis:'calendar-year'},{cards:[csr],events:dismissed,day}),'Sapphire Reserve');
 assert.equal(before.returned.used,30);assert.equal(after.returned.used,30);
 assert.equal(after.returned.used,creditLedger([csr],dismissed,day,{basis:'calendar-year'})[0].used);
});
// #893: the previous card year or calendar year. Synthetic Sapphire Reserve (fee date Aug 1) with marks: travel 300 for the
// card year 2025-08-01..2026-07-31 used, Lyft Dec 2025 used 10, Lyft Mar 2026 partly used 4 of 10, Lyft Sep 2026 used 10.
// Read in January 2027 (the year-end question). Hand-computed:
// previous card year 2025-08-01..2026-07-31: available travel 300 + 2026 hotel 250 + Lyft 12x10 + The Edit 500 + dining 2x150
// + DoorDash 12x20 + StubHub 2x150 + Peloton 12x10 = 2130; used 300 + 10 + 4 = 314; unused 6 (rest of the partial March);
// nothing open (every cycle starting in it has ended by 2027-01-15); not captured 2130 - 320 = 1810.
// previous calendar year read on 2026-11-20 is 2025: travel 300 (cycle starts 2025-08-01) + Lyft 120 + dining 300 + DoorDash
// 240 + StubHub 300 + Peloton 120 = 1380, used 300 + 10 = 310, nothing open, not captured 1070; the Sep 2026 mark stays out.
const prevMark=(id,start,end,status,amount)=>({...mark(id,start,end,status),id:'p'+id+start,...(amount!=null?{usage:{amount,limit:10,currency:'USD'}}:{})});
const prevEvents=[prevMark('travel','2025-08-01','2026-07-31','used'),prevMark('lyft','2025-12-01','2025-12-31','used'),prevMark('lyft','2026-03-01','2026-03-31','partial',4),prevMark('lyft','2026-09-01','2026-09-30','used')];
const january='2027-01-15';
test('previous card year and previous calendar year match the ledger and the hand-computed totals',()=>{
 const cy=get(queryCreditLedger({basis:'card-year',yearPeriod:'previous'},{cards:[csr],events:prevEvents,day:january}),'Sapphire Reserve');
 assert.deepEqual(cy.period,{start:'2025-08-01',end:'2026-07-31'});assert.equal(cy.yearPeriod,'previous');
 assert.deepEqual(cy.returned,{available:2130,used:314,unused:6,skipped:0,notCaptured:1810,open:0});
 const l=creditLedger([csr],prevEvents,january,{basis:'card-year',previous:true})[0];
 assert.deepEqual(cy.returned,{available:l.available,used:l.used,unused:l.unused,skipped:l.skipped,notCaptured:l.notCaptured,open:l.open});
 assert.ok(cy.credits.every(c=>c.open===0),'no cycle of the previous card year is open in January');
 const cal=queryCreditLedger({basis:'calendar-year',yearPeriod:'previous'},{cards:[csr],events:prevEvents,day});
 const row=get(cal,'Sapphire Reserve');
 assert.deepEqual(row.period,{start:'2025-01-01',end:'2025-12-31'});
 assert.deepEqual(row.returned,{available:1380,used:310,unused:0,skipped:0,notCaptured:1070,open:0});
 assert.deepEqual(row.returned.used,creditLedger([csr],prevEvents,day,{basis:'calendar-year',previous:true})[0].used);
 assert.equal(cal.yearPeriod,'previous');assert.match(cal.meaning.yearPeriod,/previous is the one before it/);
});
test('the tool passes yearPeriod through; omitted or current reads exactly what it did before',()=>{
 const run=args=>runWalletTool({id:'t',function:{name:'query_credits',arguments:JSON.stringify(args)}},{cards:[csr],events,day});
 for(const basis of ['card-year','calendar-year']){
  const before=run({yearBasis:basis}),current=run({yearBasis:basis,yearPeriod:'current'});
  assert.deepEqual(current,before);assert.equal(before.yearPeriod,'current');
  assert.deepEqual(get(before,'Sapphire Reserve').returned,get(queryCreditLedger({basis},{cards:[csr],events,day}),'Sapphire Reserve').returned);
 }
 assert.deepEqual(get(run({yearBasis:'card-year',yearPeriod:'previous'}),'Sapphire Reserve').period,{start:'2025-08-01',end:'2026-07-31'});
 const def=agentTools.find(t=>t.function.name==='query_credits').function.parameters.properties.yearPeriod;
 assert.deepEqual(def.enum,['current','previous']);assert.match(def.description,/Only with yearBasis/);assert.match(def.description,/never compute dates/);
 assert.throws(()=>run({yearPeriod:'previous'}),/invalid_arguments/,'yearPeriod without yearBasis');
 assert.throws(()=>run({yearBasis:'card-year',yearPeriod:'last'}),/invalid_arguments/);
 assert.throws(()=>queryCreditLedger({basis:'card-year',yearPeriod:'last'},{cards:[csr],events,day}),/invalid_ledger_period/);
});
test('a previous card year before the card was opened, or without a fee date, has no totals',()=>{
 const young={...csr,feeDate:{month:8,day:1,year:2026}};
 const b=get(queryCreditLedger({basis:'card-year',yearPeriod:'previous'},{cards:[young],events:prevEvents,day}),'Sapphire Reserve');
 assert.equal(b.beforeCard,true);assert.equal(b.returned,null);assert.equal(b.period,null);assert.match(b.nextStep,/before this card was opened/);assert.match(b.nextStep,/do not answer with zeros/);
 assert.equal('credits' in b,false);
 const n=get(queryCreditLedger({basis:'card-year',yearPeriod:'previous'},{cards:[csrNoDate],events:prevEvents,day}),'Sapphire Reserve');
 assert.equal(n.needsFeeDate,true);assert.equal(n.returned,null);assert.match(n.nextStep,/set it on the card/);
 // The current card year of the young card still answers.
 assert.ok(get(queryCreditLedger({basis:'card-year'},{cards:[young],events:prevEvents,day}),'Sapphire Reserve').returned.available>0);
});
test('the code-written answer names the previous period and its dates in three languages',()=>{
 const r=queryCreditLedger({basis:'card-year',yearPeriod:'previous'},{cards:[csr],events:prevEvents,day:january});
 const hans=renderLedgerAnswer(r,'我的 Sapphire Reserve 上一个卡年 credit 返还了多少？');
 assert.match(hans,/^上一个卡年内 Credit 返还/);assert.match(hans,/2025-08-01 – 2026-07-31/);assert.match(hans,/已标记已用: USD 314/);assert.doesNotMatch(hans,/周期未结束/);
 const cal=queryCreditLedger({basis:'calendar-year',yearPeriod:'previous'},{cards:[csr],events:prevEvents,day});
 assert.match(renderLedgerAnswer(cal,'我的 credit 去年返還了多少？'),/^上一個日曆年內 Credit 返還[\s\S]*2025-01-01 – 2025-12-31/);
 assert.match(renderLedgerAnswer(cal,'How much did my credits return last year?'),/^Credits returned in the previous calendar year[\s\S]*marked used: USD 310/);
 const young=queryCreditLedger({basis:'card-year',yearPeriod:'previous'},{cards:[{...csr,feeDate:{month:8,day:1,year:2026}}],events:[],day});
 const en=renderLedgerAnswer(young,'How much did my credits return in the previous card year?');
 assert.match(en,/began before this card was opened/);assert.doesNotMatch(en,/USD 0/);
 // The current period keeps its old heading.
 assert.match(renderLedgerAnswer(queryCreditLedger({basis:'card-year'},{cards:[csr],events,day}),'How much?'),/^Credits returned in the card year/);
});
