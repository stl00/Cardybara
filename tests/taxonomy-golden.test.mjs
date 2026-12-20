import test from 'node:test';
import assert from 'node:assert/strict';
import {ruleRevisions} from '../src/knowledge.js';
// Epic #1242 golden examples (non-HK rows land here; HK structures such as vacation credits, quotas and
// accelerators are #1247; #17 (Costco purchase protection) stays out because the Costco membership rules duplicate existing protection-* rules and need a withdrawal decision, see the PR, earning rows are #1250, schedule rows #1248). The three HK fee rows that this
// backfill already reclassifies are asserted too.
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
 {n:18,id:'capital-one-us-quicksilver-rewards-credit-card.foreign-transaction-fee',category:'fee',form:'fee-waiver'},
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
 if(g.id.endsWith('foreign-transaction-fee')){assert.equal(r.kind,'fee');return;} // fee rules are not benefit rules; no facets backfill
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
