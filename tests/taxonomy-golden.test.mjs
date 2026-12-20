import test from 'node:test';
import assert from 'node:assert/strict';
import {ruleRevisions} from '../src/knowledge.js';
// Epic #1242 golden examples. Rows 9, 10, 12-16, 19-21 are asserted on the rule's "Should be" facets; row 18 and
// row 17 are asserted as described below; rows 11, 22 and 23 are test.todo because their data is out of this PR's scope
// (schedule #1248, earning #1250). HK structures such as vacation credits, quotas and accelerators are #1247; the three HK
// fee rows that this backfill already reclassifies (6, 7, 8) are asserted too.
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
 {n:19,id:'amex-us-us-morgan-stanley-platinum-card.cashplus',category:'credit',form:'cash-bonus'},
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
// Row 17: the Costco Citi `purchase-protection` membership rule duplicates the existing `protection-purchase-protection`
// rule, which already is the "Should be" (form protection + coverage). The duplicate stays an account-feature until a
// withdrawal decision is made (issue comment on #1245).
test('golden #17 costco purchase protection is carried by the protection rule with coverage',()=>{
 const r=current('citi-us-costco-anywhere-visa-business-card-by-citi.protection-purchase-protection');
 assert.equal(r.category,'protection');
 assert.equal(r.facets.form,'protection');
 assert.equal(r.terms.coverage.type,'purchase-protection');
});
test.todo('golden #17 the duplicate Costco membership purchase-protection rule is withdrawn (needs a withdrawal decision)');
test.todo('golden #11 amex platinum uber-cash has a December bonus month schedule (schedule row, #1248)');
test.todo('golden #22 amex gold earning has spendCap, basis and quotes (earning row, #1250)');
test.todo('golden #23 chase freedom flex rotating 5% has requiresActivation (earning row, #1250)');
