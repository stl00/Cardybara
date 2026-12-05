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
 mark(CSR,'lyft','2026-09-01','2026-09-30','partial'), // partly used, no amount: the public limit 10, both windows
 mark(CSR,'peloton','2026-10-01','2026-10-31','skipped'), // nothing
 mark(CSR,'peloton','2026-08-01','2026-08-31','unused'), // nothing
 {id:'e'+(++n),key:JSON.stringify([card.id,ge.knowledgeRuleId,'four-year']),status:'used',usedOn:'2026-09-15',revisionId:ge.revisionId,at}, // 120: both 2026 windows
 mark(CSR,'dining','2026-01-01','2026-06-30','used'), // 150: calendar 2026 and the previous card year only
 // Dismissed by the user after marking it used: still counts where it was used (#832). StubHub H2 2026 starts
 // 2026-07-01, so 150 in calendar 2026 and the previous card year, nothing in the current card year.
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

test('card year 2026-08-01..2027-07-31: earlier-product marks add 144 to used and nothing else',()=>{
 // Earlier product: Peloton Sep 10 + Lyft Oct 4 (partial, recorded) + Lyft Sep 10 (partial, no amount: limit) + Global Entry 120
 // = 144 over 4 uses. Dining H1 started before the window.
 // Current product (own marks only): DoorDash Sep 10 + hotel credit 100 = 110 used. Total used 110 + 144 = 254; net of the 95 fee 159.
 const only=ledger(current,{basis:'card-year'}),l=ledger(events,{basis:'card-year'});
 assert.equal(only.used,110);assert.equal(only.earlierProduct,undefined);
 assert.deepEqual(l.earlierProduct,{used:144,count:4,credits:[
  {ruleId:ge.knowledgeRuleId,title:ge.title,cycle:'rolling-four-years',count:1,used:120},
  {ruleId:rule(CSR,'lyft').knowledgeRuleId,title:title('lyft'),cycle:'calendar-month',count:2,used:14},
  {ruleId:rule(CSR,'peloton').knowledgeRuleId,title:title('peloton'),cycle:'calendar-month',count:1,used:10}
 ]});
 assert.deepEqual(pick(l),{...pick(only),used:254});
 assert.deepEqual(l.credits,only.credits,'the current product credits are untouched');
 assert.deepEqual(l.offCycle,only.offCycle,'the current product off-cycle line is untouched');
 assert.deepEqual(l.netOfFee,{used:159,available:only.netOfFee.available});
});
test('calendar year 2026: dining H1 and the dismissed StubHub H2 are inside, so earlier-product used is 444',()=>{
 // 10 + 4 + 10 + 120 + dining H1 150 + StubHub H2 150 (dismissed, #832) = 444 over 6 uses. Current: DoorDash 10 + hotel credit 100 (its cycle starts 2026-08-01) = 110. Used 554.
 const only=ledger(current,{basis:'calendar-year'}),l=ledger(events,{basis:'calendar-year'});
 assert.equal(only.used,110);
 assert.equal(l.earlierProduct.used,444);assert.equal(l.earlierProduct.count,6);
 assert.deepEqual(l.earlierProduct.credits.find(c=>c.ruleId.endsWith('.dining')),{ruleId:rule(CSR,'dining').knowledgeRuleId,title:title('dining'),cycle:'calendar-half-year',count:1,used:150});
 assert.deepEqual(l.earlierProduct.credits.find(c=>c.ruleId.endsWith('.stubhub')),{ruleId:rule(CSR,'stubhub').knowledgeRuleId,title:title('stubhub'),cycle:'calendar-half-year',count:1,used:150});
 assert.deepEqual(pick(l),{...pick(only),used:554});
});
test('previous card year 2025-08-01..2026-07-31 picks up only the earlier-product marks in it',()=>{
 // Dining H1 2026 (starts 2026-01-01) and the dismissed StubHub H2 2026 (starts 2026-07-01) fall in it: 300.
 // Global Entry was used 2026-09-15, after the window.
 const only=ledger(current,{basis:'card-year',previous:true}),l=ledger(events,{basis:'card-year',previous:true});
 assert.deepEqual(l.earlierProduct,{used:300,count:2,credits:[{ruleId:rule(CSR,'dining').knowledgeRuleId,title:title('dining'),cycle:'calendar-half-year',count:1,used:150},
  {ruleId:rule(CSR,'stubhub').knowledgeRuleId,title:title('stubhub'),cycle:'calendar-half-year',count:1,used:150}]});
 assert.deepEqual(pick(l),{...pick(only),used:cents(only.used+300)});
 // Calendar 2025 has no earlier-product mark: the entry is exactly the one without them.
 assert.deepEqual(ledger(events,{basis:'calendar-year',previous:true}),ledger(current,{basis:'calendar-year',previous:true}));
});
test('the wallet-wide card-year total includes earlier-product credits',()=>{
 const {rows,totals}=walletLedgerSummary([card],events,asOf);
 assert.equal(rows[0].used,254);assert.deepEqual(totals.map(t=>[t.currency,t.used]),[['USD',254]]);
});
test('a partly-used earlier-product mark counts its recorded amount, else the public limit of that cycle',()=>{
 // Card year: Lyft Oct partial with 4 recorded = 4; Lyft Sep partial with nothing recorded = the Sep limit 10; a partial
 // with 0 recorded counts nothing (it was written down as 0). DoorDash retail Oct partial, no amount: 10 x 2 = 20.
 const lyft=rule(CSR,'lyft').knowledgeRuleId,retail=rule(CSR,'doordash-retail').knowledgeRuleId;
 const only=[mark(CSR,'lyft','2026-10-01','2026-10-31','partial',4),mark(CSR,'lyft','2026-09-01','2026-09-30','partial'),
  mark(CSR,'lyft','2026-08-01','2026-08-31','partial',0),mark(CSR,'doordash-retail','2026-10-01','2026-10-31','partial')];
 const l=ledger(only,{basis:'card-year'});
 assert.deepEqual(l.earlierProduct,{used:34,count:3,credits:[
  {ruleId:retail,title:rule(CSR,'doordash-retail').title,cycle:'calendar-month',count:1,used:20},
  {ruleId:lyft,title:title('lyft'),cycle:'calendar-month',count:2,used:14}
 ]});
 assert.equal(l.used,34);assert.equal(l.unused,ledger([],{basis:'card-year'}).unused,'the earlier product adds no unused');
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
