// Hong Kong benefit structures (#1247): registration, quotas, sub-limits, single-transaction minimums.
// The wallet is synthetic: no real card, amount or account.
import test from 'node:test';
import assert from 'node:assert/strict';
import {ruleRevisions,validateFacets,validateKnowledge} from '../src/knowledge.js';
import {creditTasks,offCycleRows} from '../src/personalBenefits.js';
import {creditLedger} from '../src/creditLedger.js';
import {newWalletCard} from '../src/walletRegistry.js';
import {cardProducts} from '../src/productCatalog.js';

const DAY='2026-12-22';
const current=id=>ruleRevisions('rule.'+id).filter(r=>r.status==='published').at(-1);
const PLAT='amex-hk-hk-the-platinum-card';
const wallet=['amex-hk-hk-the-platinum-card','hsbc-hk-hk-red-credit-card','hsbc-hk-hk-hsbc-everymile-card','sc-hk-hk-cathay-mastercard'].map((id,i)=>{
 const p=cardProducts.find(x=>x.id===id);assert.ok(p,id);
 return {...newWalletCard({bank:p.bank,name:'Synthetic card',tail:'0000'},'manual-'+i),productId:id,currency:'HKD'};
});
const cards=wallet;

test('Vacation Credits are three calendar-year coupons that need registration',()=>{
 const tasks=creditTasks(cards,DAY).filter(t=>t.ruleId.includes('.vacation-'));
 assert.equal(tasks.length,3);
 assert.deepEqual(tasks.map(t=>t.ruleId.split('.').at(-1)).sort(),['vacation-club-med','vacation-mandarin-oriental','vacation-peninsula']);
 for(const t of tasks){
  assert.equal(t.limit,1500);assert.equal(t.currency,'HKD');assert.equal(t.cycle,'calendar-year');
  assert.deepEqual([t.period.start,t.period.end],['2026-01-01','2026-12-31']);
  assert.equal(t.requiresEnrollment,true);assert.equal(t.unlock,'enrollment');
 }
 // The combined HK$4,500 rule is withdrawn, so nothing is counted twice.
 assert.equal(creditTasks(cards,DAY).filter(t=>t.ruleId.endsWith('.vacation')).length,0);
 assert.equal(offCycleRows(cards,DAY).filter(r=>r.ruleId.includes('vacation')).length,0,'not an ongoing perk any more');
 const total=creditTasks(cards,DAY).filter(t=>t.ruleId.includes('.vacation-')).reduce((n,t)=>n+t.limit,0);
 assert.equal(total,4500);
});
test('each hotel group carries the single-transaction minimum, channel, basic-only and the promotion window',()=>{
 const want={'vacation-peninsula':['front-desk'],'vacation-mandarin-oriental':['front-desk'],'vacation-club-med':['direct']};
 for(const [slug,channels] of Object.entries(want)){
  const r=current(`${PLAT}.${slug}`),f=r.facets;
  assert.equal(f.groupId,'amex-hk-platinum-vacation-credit');
  assert.deepEqual(f.scope.minSingleTransaction,{amount:5000,currency:'HKD'});
  assert.deepEqual(f.scope.channels,channels);
  assert.equal(f.scope.cardholders,'basic-only');
  assert.equal(f.unlock.type,'enrollment');assert.equal(f.unlock.window,'2026-07-30/2027-12-31');
  assert.equal(r.validity.effectiveFrom,'2026-07-30');assert.equal(r.validity.effectiveThrough,'2027-12-31');
  assert.ok(r.original.quotes.some(q=>q.text.includes('single eligible net transaction of at least HK$5,000')));
 }
});
test('Two-For-One shows 0 of 2 used this month',()=>{
 const r=current(`${PLAT}.dining`);
 assert.deepEqual(r.facets.quota,{uses:2,period:'calendar-month'});
 assert.equal(r.facets.form,'bogo');assert.equal(r.category,'promo');
 assert.deepEqual(r.facets.scope.channels,['issuer-app-booking']);
 assert.ok(r.original.quotes.some(q=>q.text.includes('up to two (2) reservations per month')));
 const t=creditTasks(cards,DAY).find(t=>t.ruleId===r.id);
 assert.ok(t,'a counted task');
 assert.equal(t.uses,2);assert.equal(t.cycle,'calendar-month');assert.deepEqual([t.period.start,t.period.end],['2026-12-01','2026-12-31']);
 const [ledger]=creditLedger([cards[0]],[],DAY,{basis:'calendar-year'});
 assert.ok(!(ledger?.credits||[]).some(c=>c.ruleId===r.id&&c.available>0),'a count has no dollar value');
 assert.equal(offCycleRows(cards,DAY).some(x=>x.ruleId===r.id),false);
});
test('no annual-fee waiver appears in the coupon book',()=>{
 const rows=[...creditTasks(cards,DAY),...offCycleRows(cards,DAY)];
 assert.deepEqual(rows.filter(r=>/fee-waiver|waiver/.test(r.ruleId)).map(r=>r.ruleId),[]);
 for(const r of rows)assert.notEqual(r.form,'fee-waiver');
});
test('accelerators carry enrollment, quarterly cap and validity as fields',()=>{
 const a=current(`${PLAT}.accelerator`);
 assert.equal(a.category,'earning');assert.equal(a.facets.form,'earning-boost');
 assert.equal(a.facets.unlock.type,'enrollment');assert.equal(a.facets.unlock.window,'2026-07-01/2027-12-31');
 assert.deepEqual(a.terms.spendCap,{amount:15000,currency:'HKD',period:'calendar-quarter'});
 assert.equal(a.validity.effectiveThrough,'2027-12-31');
 const e=current('amex-hk-hk-american-express-explorer-credit-card.local-bonus');
 assert.equal(e.facets.unlock.type,'enrollment');assert.equal(e.validity.effectiveThrough,'2026-12-31');
});
test('HSBC rows: the Signature +1.2% depends on a choice, the Pulse FX waiver is CNY and MOP only',()=>{
 assert.deepEqual(current('hsbc-hk-hk-hsbc-visa-signature-card.extra-rc').facets.requiresChoice,{what:'category',frequency:'unknown'});
 const fx=current('hsbc-hk-hk-pulse-dual-currency-diamond.fx');
 assert.equal(fx.facets.form,'fee-waiver');assert.deepEqual(fx.facets.scope.currencies,['CNY','MOP']);
 assert.ok(fx.original.quotes.some(q=>q.text.includes('Macau Pacata')));
});
test('the new facet fields are validated',()=>{
 const base=current(`${PLAT}.vacation-peninsula`),bad=patch=>validateFacets({...base,facets:{...base.facets,...patch}});
 assert.deepEqual(validateFacets(base),[]);
 assert.ok(bad({scope:{minSingleTransaction:{amount:0,currency:'HKD'}}}).length);
 assert.ok(bad({scope:{minSingleTransaction:{amount:5000}}}).length);
 assert.ok(bad({scope:{currencies:['hkd']}}).length);
 assert.ok(bad({scope:{currencies:['HKD','HKD']}}).length);
 assert.ok(bad({groupId:''}).length);
 assert.ok(bad({unlock:{type:'automatic',window:'2026'}}).length,'window only with spend-threshold or enrollment');
 assert.equal(validateKnowledge().valid,true);
});
