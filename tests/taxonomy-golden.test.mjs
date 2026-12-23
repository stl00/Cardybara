import test from 'node:test';
import assert from 'node:assert/strict';
import {ruleRevisions} from '../src/knowledge.js';
// Epic #1242 golden examples. Rows 9-16 and 19-21 are asserted on the rule's "Should be" facets; rows 11, 17, 18, 22
// and 23 are asserted as described below. HK structures such as vacation credits, quotas and accelerators are #1247;
// the three HK fee rows that this backfill already reclassifies (6, 7, 8) are asserted too.
const current=id=>ruleRevisions('rule.'+id).filter(r=>r.status==='published').at(-1);
const facetsOf=id=>current(id).facets;
const GOLDEN=[
 {n:9,id:'amex-us-us-american-express-gold-card.uber',category:'credit',form:'wallet-credit'},
 {n:9,id:'amex-us-us-the-platinum-card.uber-cash',category:'credit',form:'wallet-credit'},
 {n:10,id:'chase-us-sapphire-reserve.lyft',category:'credit',form:'statement-credit'},
 {n:10,id:'chase-us-sapphire-reserve-for-business-credit-card.lyft',category:'credit',form:'statement-credit'},
 {n:12,id:'amex-us-us-the-platinum-card.hotel-credit',category:'credit',form:'statement-credit',channels:['amex-fhr','amex-thc']},
 {n:13,id:'amex-us-us-the-platinum-card.airline-fee',category:'credit',form:'statement-credit',choice:'airline'},
 {n:14,id:'amex-us-us-delta-skymiles-gold-card.delta-flight',category:'credit',form:'statement-credit',unlock:'spend-threshold'},
 {n:15,id:'chase-us-ihg-one-rewards-premier-select-credit-card.food-beverage',category:'credit',form:'statement-credit',period:'calendar-quarter'},
 {n:16,id:'amex-us-us-hilton-honors-aspire-card.property',category:'credit',form:'statement-credit',period:'per-stay'},
 {n:19,id:'amex-us-us-morgan-stanley-platinum-card.cashplus',category:'promo',form:'cash-bonus',unlock:'relationship'},
 {n:20,id:'bilt-us-bilt-palladium-card.bilt-cash',category:'credit',form:'wallet-credit'},
 {n:21,id:'chase-us-united-quest.award-discount',category:'promo',form:'redemption-discount'},
 {n:6,id:'hsbc-hk-hk-visa-gold-card.fee-waiver',category:'fee',form:'fee-waiver'},
 {n:7,id:'amex-hk-hk-american-express-explorer-credit-card.waiver',category:'fee',form:'fee-waiver',unlock:'spend-threshold'},
 {n:8,id:'hsbc-hk-hk-pulse-dual-currency-diamond.fx',category:'fee',form:'fee-waiver'},
];
for(const g of GOLDEN)test(`golden #${g.n} ${g.id}`,()=>{
 const r=current(g.id);
 assert.ok(r,'rule exists');
 assert.equal(r.category,g.category);
 if(r.terms.category!==undefined)assert.equal(r.terms.category,g.category);
 assert.equal(r.facets.form,g.form);
 if(g.unlock)assert.equal(r.facets.unlock.type,g.unlock);
 if(g.channels)assert.deepEqual(r.facets.scope.channels,g.channels);
 if(g.choice)assert.equal(r.facets.requiresChoice.what,g.choice);
 if(g.period)assert.equal(r.terms.period,g.period);
 if(g.coverage)assert.equal(r.terms.coverage.type,g.coverage);
});
test('the golden Uber Cash and Lyft rules share one form per mechanism',()=>{
 assert.equal(facetsOf('amex-us-us-american-express-gold-card.uber').form,facetsOf('amex-us-us-the-platinum-card.uber-cash').form);
 assert.equal(facetsOf('chase-us-sapphire-reserve.lyft').form,facetsOf('chase-us-sapphire-reserve-for-business-credit-card.lyft').form);
});

// Row 18: the epic wanted the Capital One "no foreign fee" membership rule to become a fee fact. That already happened
// on main (2026-11-26): the benefit rule is withdrawn and the fee rule `foreign-transaction-fee` (kind fee, category
// fee, rate 0) carries the fact. Fee rules are not benefit rules, so they have no `form` facet.
test('golden #18 capital-one quicksilver no foreign fee is a withdrawn benefit plus a fee rule',()=>{
 const base='capital-one-us-quicksilver-rewards-credit-card';
 const benefit=ruleRevisions('rule.'+base+'.no-foreign-fee').at(-1);
 assert.equal(benefit.status,'withdrawn');
 const fee=current(base+'.foreign-transaction-fee');
 assert.equal(fee.kind,'fee');
 assert.equal(fee.category,'fee');
 assert.equal(fee.terms.period,'foreign-transaction');
 assert.equal(fee.terms.rate,0);
 assert.equal(fee.facets,undefined);
});
// Row 11: Platinum Uber Cash carries the December bonus as a month schedule, like the Morgan Stanley Platinum.
test('golden #11 amex platinum uber-cash has a December bonus month schedule',()=>{
 const r=current('amex-us-us-the-platinum-card.uber-cash');
 assert.equal(r.terms.period,'calendar-month');
 assert.equal(r.terms.amount,15);
 assert.deepEqual(r.terms.monthlyAmounts,[...Array(11).fill(15),35]);
 assert.deepEqual(r.terms.monthlyAmounts,current('amex-us-us-morgan-stanley-platinum-card.uber').terms.monthlyAmounts);
 assert.ok(r.original.quotes.some(q=>q.text.includes('$15 in Uber Cash each month, plus a bonus $20 in December')));
});
// Row 17: the Costco Citi `purchase-protection` membership rule duplicated `protection-purchase-protection`, which
// already is the "Should be" (form protection + coverage). The duplicate is withdrawn in favour of it, and the
// protection rule now carries the duplicate's quote too, so no issuer wording leaves the current knowledge.
test('golden #17 costco purchase protection is one protection rule with coverage; the membership duplicate is withdrawn',()=>{
 const base='citi-us-costco-anywhere-visa-business-card-by-citi';
 const dup=ruleRevisions(`rule.${base}.purchase-protection`).at(-1);
 assert.equal(dup.status,'withdrawn');
 assert.equal(dup.terms.replacedByRuleId,`rule.${base}.protection-purchase-protection`);
 const r=current(base+'.protection-purchase-protection');
 assert.equal(r.category,'protection');
 assert.equal(r.facets.form,'protection');
 assert.equal(r.terms.coverage.type,'purchase-protection');
 for(const q of dup.original.quotes)assert.ok(r.original.quotes.some(x=>x.sourceId===q.sourceId&&x.text===q.text),q.text);
});
// Rows 22 and 23 are earning rules: caps, basis and activation, each next to the issuer's own sentence.
test('golden #22 amex gold earning has spendCap, basis and quotes',()=>{
 for(const [suffix,amount] of [['earning-restaurant',50000],['earning-supermarket',25000]]){
  const r=current('amex-us-us-american-express-gold-card.'+suffix);
  assert.deepEqual(r.terms.spendCap,{amount,currency:'USD',period:'calendar-year'});
  assert.equal(r.terms.annualSpendCap,amount);
  // The issuer sentence states no basis (MCC, merchant name), so it stays unknown.
  assert.equal(r.facets.scope.basis,'unknown');
  const dollars='$'+amount.toLocaleString('en-US');
  assert.ok(r.original.quotes.some(q=>q.sourceId==='gold-us-earn'&&q.text.includes(`on up to ${dollars} in purchases per calendar year`)));
 }
});
test('golden #23 chase freedom flex rotating 5% requires activation each quarter',()=>{
 const r=current('chase-us-chase-freedom-flex-credit-card.earning-0');
 assert.equal(r.facets.unlock.type,'activation-each-period');
 assert.equal(r.terms.spendCap.period,'calendar-quarter');
 assert.ok(r.content.sourceText.startsWith('Activate each quarter to earn 5%'));
});
// Rows 1-5 and 8: Hong Kong structures (#1247). The details are asserted in tests/hk-benefit-structures.test.mjs.
test('golden #1 amex hk platinum vacation credits are three registered coupons; the combined rule is withdrawn',()=>{
 const base='amex-hk-hk-the-platinum-card';
 assert.equal(ruleRevisions(`rule.${base}.vacation`).at(-1).status,'withdrawn');
 for(const slug of ['vacation-peninsula','vacation-mandarin-oriental','vacation-club-med']){
  const r=current(`${base}.${slug}`);
  assert.equal(r.category,'credit');assert.equal(r.facets.form,'statement-credit');assert.equal(r.terms.period,'calendar-year');
  assert.equal(r.terms.amount,1500);assert.equal(r.facets.unlock.type,'enrollment');
  assert.deepEqual(r.facets.scope.minSingleTransaction,{amount:5000,currency:'HKD'});assert.equal(r.facets.scope.cardholders,'basic-only');
 }
});
test('golden #2 two-for-one dining is a bogo with a quota of 2 a month booked in the app',()=>{
 const r=current('amex-hk-hk-the-platinum-card.dining');
 assert.equal(r.facets.form,'bogo');assert.deepEqual(r.facets.quota,{uses:2,period:'calendar-month'});assert.deepEqual(r.facets.scope.channels,['issuer-app-booking']);
});
for(const [n,id] of [[3,'amex-hk-hk-the-platinum-card.accelerator'],[4,'amex-hk-hk-american-express-explorer-credit-card.local-bonus'],[5,'hsbc-hk-hk-hsbc-visa-signature-card.extra-rc']])
 test(`golden #${n} ${id} is an earning boost`,()=>{const r=current(id);assert.equal(r.category,'earning');assert.equal(r.facets.form,'earning-boost');});
test('golden #3 and #4 need enrollment; #5 depends on the chosen category; #8 is scoped to CNY and MOP',()=>{
 assert.equal(facetsOf('amex-hk-hk-the-platinum-card.accelerator').unlock.type,'enrollment');
 assert.equal(facetsOf('amex-hk-hk-american-express-explorer-credit-card.local-bonus').unlock.type,'enrollment');
 assert.equal(facetsOf('hsbc-hk-hk-hsbc-visa-signature-card.extra-rc').requiresChoice.what,'category');
 assert.deepEqual(facetsOf('hsbc-hk-hk-pulse-dual-currency-diamond.fx').scope.currencies,['CNY','MOP']);
});
