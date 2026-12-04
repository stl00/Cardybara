import test from 'node:test';
import assert from 'node:assert/strict';
import {queryCreditLedger,ledgerRow} from '../src/creditQuery.js';
import {runWalletTool,agentTools} from '../src/walletAgent.js';
import {renderCreditAnswers,renderLedgerAnswer} from '../src/creditAnswer.js';
import {benefitProfiles} from '../src/benefitRules.js';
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
// #807: credits used under a card's earlier product (#806). Synthetic ledger entry shaped as #806 specifies: the card
// changed product mid card year. Earlier product: one monthly credit used in full (15) and one month partly used (10),
// so earlierProduct.used = 15 + 10 = 25 over 2 cycles. Current product marks: 300 + 10 + 10 = 320. The wallet ledger's
// used total already includes the earlier product: 320 + 25 = 345; available, notCaptured and open leave it out.
const changedEntry={cardId:'chg',currency:'USD',period:{start:'2026-08-01',end:'2027-07-31'},annualFee:795,
 available:2030,used:345,unused:0,skipped:0,notCaptured:115,open:1595,netOfFee:{used:345-795,available:2030-795},
 credits:[{title:'Travel Credit',cycle:'annual',cycles:1,available:300,used:300,unused:0,skipped:0,notCaptured:0,open:0},{title:'Lyft Credit',cycle:'monthly',cycles:12,available:120,used:20,unused:0,skipped:0,notCaptured:20,open:80}],
 earlierProduct:{used:25,count:2,credits:[{ruleId:'rule.synthetic-earlier.ride',title:'Ride Credit',cycle:'2026-08',used:15},{ruleId:'rule.synthetic-earlier.ride',title:'Ride Credit',cycle:'2026-09',used:10}]}};
test('a product change: the captured total equals the wallet ledger total and names the earlier-product credit',()=>{
 const row=ledgerRow({card:'Changed Card',cardRegion:'US',currency:'USD',basis:'card-year'},changedEntry);
 assert.equal(row.returned.used,345);
 assert.equal(row.returned.used,row.credits.reduce((a,c)=>a+c.used,0)+row.earlierProduct.used); // reconciles with what is listed
 assert.equal(row.netOfFee.used,345-795);
 assert.deepEqual(row.earlierProduct,{used:25,count:2,underEarlierCardType:true,credits:[{title:'Ride Credit',cycle:'2026-08',used:15},{title:'Ride Credit',cycle:'2026-09',used:10}]});
 assert.equal(row.returned.available,2030);assert.equal(row.returned.open,1595);assert.equal(row.returned.notCaptured,115);
 const result={mode:'ledger',basis:'card-year',cards:[row]};
 const en=renderLedgerAnswer(result,'How much did my credits return this card year?');
 assert.match(en,/marked used: USD 345/);assert.match(en,/includes USD 25 used under an earlier card type \(this card no longer has these credits\): Ride Credit$/m);
 assert.match(renderLedgerAnswer(result,'我的 credit 今年返还了多少？'),/其中 USD 25 是换卡前在原卡种下标记已用的/);
 assert.match(renderLedgerAnswer(result,'我的 credit 今年返還了多少？'),/其中 USD 25 是換卡前在原卡種下標記已用的/);
});
test('without a product change the ledger answer is exactly what it was',()=>{
 const {earlierProduct,...plain}=changedEntry;
 const row=ledgerRow({card:'Plain'},{...plain,used:320});
 assert.equal('earlierProduct' in row,false);
 assert.equal('earlierProduct' in ledgerRow({card:'Plain'},{...plain,earlierProduct:{used:0,count:0,credits:[]}}),false);
 for(const basis of ['card-year','calendar-year']){
  const r=queryCreditLedger({basis},{cards:[csr],events,day});
  assert.equal(r.cards.some(c=>'earlierProduct' in c),false);
  assert.doesNotMatch(renderLedgerAnswer(r,'How much did my credits return?'),/earlier card type/);
 }
 assert.match(queryCreditLedger({basis:'card-year'},{cards:[csr],events,day}).meaning.earlierProduct,/never as credits still available/);
 assert.match(agentTools.find(t=>t.function.name==='query_credits').function.parameters.properties.yearBasis.description,/earlierProduct/);
});
