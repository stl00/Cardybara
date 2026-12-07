import test from 'node:test';
import assert from 'node:assert/strict';
import {queryCreditLedger} from '../src/creditQuery.js';
import {walletLedgerSummary} from '../src/walletLedger.js';
import {benefitProfiles} from '../src/benefitRules.js';
// #1006: for cards with no fee date the assistant's calendar-year walletTotals equal the wallet summary's totals.
// Synthetic wallets read on 2026-12-06, for this calendar year and the one before.
const day='2026-12-06';
const profile=id=>benefitProfiles.find(p=>p.productId===id);
const undated=(id,productId)=>({id,name:id,bank:'Capital One',region:'US',currency:'USD',productId});
const ventureXBusiness=undated('vxb','capital-one-us-venture-x-business-card');
const venture=undated('venture','capital-one-us-venture-rewards-credit-card');
const fourYear=profile(ventureXBusiness.productId).benefits.find(b=>b.period==='rolling-four-years');
const fourYearMark={id:'m1',key:JSON.stringify(['vxb',fourYear.knowledgeRuleId,'four-year']),status:'used',usedOn:'2026-03-02',revisionId:fourYear.revisionId,at:'2026-03-02T00:00:00.000Z'};
const both=(cards,events,previous)=>({
 assistant:queryCreditLedger({basis:'calendar-year',yearPeriod:previous?'previous':'current'},{cards,events,day}).walletTotals,
 wallet:walletLedgerSummary(cards,events,day,{previous}).totals});

test('a marked four-year credit on a card with no calendar-cycle credit is in both totals',()=>{
 const {assistant,wallet}=both([ventureXBusiness],[fourYearMark],false);
 assert.deepEqual(assistant,wallet);
 assert.equal(wallet.length,1);assert.equal(wallet[0].offCycleUsed,120);assert.equal(wallet[0].cards,1);
});
test('a card with nothing to count joins neither total',()=>{
 const {assistant,wallet}=both([venture],[],false);
 assert.deepEqual(wallet,[]);assert.deepEqual(assistant,[]);
});
test('the previous calendar year agrees too',()=>{
 for(const [cards,events] of [[[ventureXBusiness],[fourYearMark]],[[venture],[]]]){
  const {assistant,wallet}=both(cards,events,true);
  assert.deepEqual(assistant,wallet);
 }
});
test('a card whose only figure is an earlier-product mark is counted in both',()=>{
 const csr='chase-us-sapphire-reserve';
 const peloton=profile(csr).benefits.find(b=>b.knowledgeRuleId===`rule.${csr}.peloton`);
 const changed={...venture,id:'chg',name:'chg'};
 const mark={id:'m2',key:JSON.stringify(['chg',peloton.knowledgeRuleId,'2026-09-01','2026-09-30']),status:'used',revisionId:peloton.revisionId,at:'2026-09-10T00:00:00.000Z'};
 const {assistant,wallet}=both([changed],[mark],false);
 assert.deepEqual(assistant,wallet);
 assert.equal(wallet.length,1);assert.equal(wallet[0].used,peloton.amount);assert.equal(wallet[0].cards,1);
});
