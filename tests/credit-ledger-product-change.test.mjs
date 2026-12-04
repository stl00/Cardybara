import test from 'node:test';
import assert from 'node:assert/strict';
import {creditLedger} from '../src/creditLedger.js';
import {walletLedgerSummary} from '../src/walletLedger.js';
import {benefitProfiles} from '../src/benefitRules.js';
// #806: a synthetic Chase card (fee date Aug 1) that was a Sapphire Reserve and is now a Sapphire Preferred, read on
// 2026-11-20. Marks made under the Reserve stay in the used totals of the windows they fall in. All synthetic.
const asOf='2026-11-20';
const CSR='chase-us-sapphire-reserve',CSP='chase-us-chase-sapphire-preferred-credit-card';
const card={id:'c1',name:'CREDIT CARD',bank:'Chase',region:'US',currency:'USD',feeDate:{month:8,day:1},productId:CSP};
const rule=(product,id)=>benefitProfiles.find(p=>p.productId===product).benefits.find(b=>b.knowledgeRuleId===`rule.${product}.${id}`);
let n=0;
const at='2026-11-10T00:00:00.000Z';
const mark=(product,id,start,end,status,amount,cardId=card.id)=>{const b=rule(product,id);return {id:'e'+(++n),key:JSON.stringify([cardId,b.knowledgeRuleId,start,end]),status,revisionId:b.revisionId,at,...(amount!=null?{usage:{amount,limit:b.amount}}:{})};};
const ge=rule(CSR,'global-entry');
const earlier=[
 mark(CSR,'peloton','2026-09-01','2026-09-30','used'), // 10: card year and calendar year
 mark(CSR,'lyft','2026-10-01','2026-10-31','partial',4), // 4 of 10: card year and calendar year
 mark(CSR,'peloton','2026-10-01','2026-10-31','skipped'), // nothing
 mark(CSR,'peloton','2026-08-01','2026-08-31','unused'), // nothing
 {id:'e'+(++n),key:JSON.stringify([card.id,ge.knowledgeRuleId,'four-year']),status:'used',usedOn:'2026-09-15',revisionId:ge.revisionId,at}, // 120: both 2026 windows
 mark(CSR,'dining','2026-01-01','2026-06-30','used'), // 150: calendar 2026 and the previous card year only
 // Dismissed by the user: stays out even though it is marked used.
 mark(CSR,'stubhub','2026-07-01','2026-12-31','used'),
 {id:'d1',key:JSON.stringify([card.id,rule(CSR,'stubhub').knowledgeRuleId]),status:'dismissed',at},
 // A rule id the knowledge data no longer has: ignored, not guessed.
 {id:'e'+(++n),key:JSON.stringify([card.id,'rule.chase-us-sapphire-reserve.gone','2026-09-01','2026-09-30']),status:'used',at},
 // Another card's Reserve mark: not this card's.
 mark(CSR,'peloton','2026-09-01','2026-09-30','used',null,'other')
];
const current=[
 mark(CSP,'doordash-promo','2026-09-01','2026-09-30','used'), // 10
 mark(CSP,'hotel-credit','2026-08-01','2027-07-31','used') // 100 (card-year cycle starting 2026-08-01)
];
const events=[...current,...earlier];
const cents=x=>Math.round(x*100)/100;
const pick=l=>({available:l.available,used:l.used,unused:l.unused,skipped:l.skipped,notCaptured:l.notCaptured,open:l.open});
const ledger=(evs,opts)=>creditLedger([card],evs,asOf,opts)[0];
const title=id=>rule(CSR,id).title;

test('card year 2026-08-01..2027-07-31: earlier-product marks add 134 to used and nothing else',()=>{
 // Earlier product: Peloton Sep 10 + Lyft Oct 4 (partial) + Global Entry 120 = 134 over 3 uses. Dining H1 started before the window.
 // Current product (own marks only): DoorDash Sep 10 + hotel credit 100 = 110 used. Total used 110 + 134 = 244; net of the 95 fee 149.
 const only=ledger(current,{basis:'card-year'}),l=ledger(events,{basis:'card-year'});
 assert.equal(only.used,110);assert.equal(only.earlierProduct,undefined);
 assert.deepEqual(l.earlierProduct,{used:134,count:3,credits:[
  {ruleId:ge.knowledgeRuleId,title:ge.title,cycle:'rolling-four-years',count:1,used:120},
  {ruleId:rule(CSR,'lyft').knowledgeRuleId,title:title('lyft'),cycle:'calendar-month',count:1,used:4},
  {ruleId:rule(CSR,'peloton').knowledgeRuleId,title:title('peloton'),cycle:'calendar-month',count:1,used:10}
 ]});
 assert.deepEqual(pick(l),{...pick(only),used:244});
 assert.deepEqual(l.credits,only.credits,'the current product credits are untouched');
 assert.deepEqual(l.offCycle,only.offCycle,'the current product off-cycle line is untouched');
 assert.deepEqual(l.netOfFee,{used:149,available:only.netOfFee.available});
});
test('calendar year 2026: the first-half dining credit is inside, so earlier-product used is 284',()=>{
 // 10 + 4 + 120 + dining H1 150 = 284 over 4 uses. Current: DoorDash 10 + hotel credit 100 (its cycle starts 2026-08-01) = 110. Used 394.
 const only=ledger(current,{basis:'calendar-year'}),l=ledger(events,{basis:'calendar-year'});
 assert.equal(only.used,110);
 assert.equal(l.earlierProduct.used,284);assert.equal(l.earlierProduct.count,4);
 assert.deepEqual(l.earlierProduct.credits.find(c=>c.ruleId.endsWith('.dining')),{ruleId:rule(CSR,'dining').knowledgeRuleId,title:title('dining'),cycle:'calendar-half-year',count:1,used:150});
 assert.deepEqual(pick(l),{...pick(only),used:394});
});
test('previous card year 2025-08-01..2026-07-31 picks up only the earlier-product marks in it',()=>{
 // Only dining H1 2026 (starts 2026-01-01) falls in it: 150. Global Entry was used 2026-09-15, after the window.
 const only=ledger(current,{basis:'card-year',previous:true}),l=ledger(events,{basis:'card-year',previous:true});
 assert.deepEqual(l.earlierProduct,{used:150,count:1,credits:[{ruleId:rule(CSR,'dining').knowledgeRuleId,title:title('dining'),cycle:'calendar-half-year',count:1,used:150}]});
 assert.deepEqual(pick(l),{...pick(only),used:cents(only.used+150)});
 // Calendar 2025 has no earlier-product mark: the entry is exactly the one without them.
 assert.deepEqual(ledger(events,{basis:'calendar-year',previous:true}),ledger(current,{basis:'calendar-year',previous:true}));
});
test('the wallet-wide card-year total includes earlier-product credits',()=>{
 const {rows,totals}=walletLedgerSummary([card],events,asOf);
 assert.equal(rows[0].used,244);assert.deepEqual(totals.map(t=>[t.currency,t.used]),[['USD',244]]);
});
test('a card without a product change gets exactly the entry it always did',()=>{
 // The same Reserve marks on a card that is still a Reserve are its current credits, not an earlier product.
 const csr={...card,productId:CSR};
 for(const basis of ['card-year','calendar-year'])for(const previous of [false,true]){
  assert.equal(ledger([],{basis,previous}).earlierProduct,undefined);
  const r=creditLedger([csr],earlier,asOf,{basis,previous})[0];
  assert.equal('earlierProduct' in r,false);
  assert.equal(Math.round((r.used+r.unused+r.skipped+r.notCaptured+r.open)*100),Math.round(r.available*100));
 }
 // And the Preferred with only its own marks has no earlierProduct key at all.
 assert.equal('earlierProduct' in ledger(current,{basis:'card-year'}),false);
});
