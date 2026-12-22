// The wallet tracks credits by value form, including spend-unlocked and use-counted benefits (#1246).
// Every card, date and mark here is synthetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import {benefitProfiles,isTrackableCredit} from '../src/benefitRules.js';
import {cardProducts} from '../src/productCatalog.js';
import {ACTIVE_BANKS} from '../extension-next/providers.js';
import {newWalletCard} from '../src/walletRegistry.js';
import {creditTasks,feeDateNeededRows,offCycleRows,isLocked,reminderTasks,validatePersonalEvent} from '../src/personalBenefits.js';
import {creditLedger} from '../src/creditLedger.js';
import {creditView} from '../src/creditView.js';
import {countQuota,isSpendUnlock} from '../src/knowledge.js';
import {factText,lockedText,usesUsed,groupByScenario} from '../src/creditFacts.js';
import {translations} from '../src/i18n/index.js';

const DAY='2026-12-20',FEE={month:5,day:20};
const MONEY=['statement-credit','wallet-credit','checkout-discount'];
const inForce=b=>!b.applicability&&!(b.validFrom&&b.validFrom>DAY)&&!(b.validThrough&&b.validThrough<DAY);
const products=benefitProfiles.map(p=>({profile:p,product:cardProducts.find(x=>x.id===p.productId)})).filter(x=>x.product&&ACTIVE_BANKS.includes(x.product.bank));
const card=(product,extra={})=>({...newWalletCard({bank:product.bank,name:'Synthetic card',tail:'0000'},'manual-'+products.findIndex(x=>x.product.id===product.id)),productId:product.id,currency:'USD',...extra});
const rowsOf=c=>[...creditTasks([c],DAY),...feeDateNeededRows([c],DAY),...offCycleRows([c],DAY)];
const find=pick=>{for(const {profile,product} of products){const b=profile.benefits.find(b=>inForce(b)&&pick(b));if(b)return {b,product};}throw Error('no such rule');};
const fill=(text,args=[])=>text.replace(/\{(\d)\}/g,(_,i)=>args[i]);
const event=(row,status,extra={})=>validatePersonalEvent({schema:1,id:'e-'+status+(extra.uses??''),key:row.key,status,at:'2026-12-20T12:00:00.000Z',revisionId:row.revisionId,...extra});

test('no amount-bearing credit form is missing from the list, with or without a fee date',()=>{
 let checked=0;
 for(const {profile,product} of products){
  const want=profile.benefits.filter(b=>inForce(b)&&MONEY.includes(b.facets?.form)&&(b.amount>0||b.monthlyAmounts));
  for(const c of [card(product),card(product,{feeDate:FEE})]){
   const have=new Set(rowsOf(c).map(r=>r.ruleId));
   assert.deepEqual(want.filter(b=>!have.has(b.knowledgeRuleId)).map(b=>b.knowledgeRuleId),[],product.id);
  }
  checked+=want.length;
 }
 assert.ok(checked>100);
});

test('every credit or promo the old category test listed is still listed, and priced ones stay in the ledger',()=>{
 for(const {profile,product} of products){
  const c=card(product,{feeDate:FEE}),old=profile.benefits.filter(b=>inForce(b)&&['credit','promo'].includes(b.category));
  const have=new Set(rowsOf(c).map(r=>r.ruleId));
  assert.ok(old.every(b=>have.has(b.knowledgeRuleId)),product.id);
  const tasks=new Set(creditTasks([c],DAY).map(t=>t.ruleId));
  // cash-bonus is a deposit to another account, not a credit to use (#1242), so it is a perk to read now.
  for(const b of old.filter(b=>b.facets?.form!=='cash-bonus'&&b.amount>0&&b.period==='calendar-month'))assert.ok(tasks.has(b.knowledgeRuleId),b.knowledgeRuleId);
  const [ledger]=creditLedger([c],[],DAY,{basis:'calendar-year'});
  const counted=new Set((ledger?.credits||[]).map(x=>x.ruleId));
  for(const b of old.filter(b=>b.amount>0&&b.period==='calendar-month'&&b.facets?.form!=='cash-bonus'&&!isSpendUnlock(b)))assert.ok(counted.has(b.knowledgeRuleId),b.knowledgeRuleId);
 }
});

test('a spend-unlocked credit is locked: not open, not reminded, not available until marked unlocked',()=>{
 const {b,product}=find(b=>isSpendUnlock(b)&&b.period==='calendar-year'&&b.amount>0&&b.facets.unlock.amount),c=card(product,{feeDate:FEE});
 const task=creditTasks([c],DAY).find(t=>t.ruleId===b.knowledgeRuleId);
 assert.equal(isLocked(task,[]),true);
 const view=creditView([task],[],DAY);
 assert.deepEqual([view.open.length,view.rows.length,view.locked.length],[0,0,1]);
 assert.equal(reminderTasks([task],[],DAY,30).length,0);
 const available=events=>creditLedger([c],events,DAY,{basis:'calendar-year'})[0].credits.find(x=>x.ruleId===b.knowledgeRuleId)?.available??0;
 assert.equal(available([]),0);
 const unlocked=[event(task,'unknown',{unlocked:true})];
 assert.equal(isLocked(task,unlocked),false);
 assert.equal(creditView([task],unlocked,DAY).open.length,1);
 assert.equal(reminderTasks([task],unlocked,DAY,30).length,1);
 assert.equal(available(unlocked),b.amount);
 assert.equal(isLocked(task,[event(task,'used')]),false);
 assert.match(lockedText(task,fill),/未解锁：周期（每个日历年）内消费满 US\$ /);
});

test('a use-counted benefit is a row of N of M uses with no dollar total',()=>{
 const {b,product}=find(b=>countQuota(b)>1&&b.facets.quota.period==='calendar-year'),c=card(product,{feeDate:FEE});
 const task=creditTasks([c],DAY).find(t=>t.ruleId===b.knowledgeRuleId);
 assert.equal(task.uses,b.facets.quota.uses);
 assert.equal(task.limit,task.uses);
 const mark=event(task,'partial',{uses:2});
 assert.equal(mark.uses,2);
 assert.equal(usesUsed(task,'partial',mark),2);
 assert.equal(usesUsed(task,'used',null),task.uses);
 assert.equal(usesUsed(task,'unknown',null),0);
 const [ledger]=creditLedger([c],[mark],DAY,{basis:'calendar-year'});
 assert.ok(!ledger.credits.some(x=>x.ruleId===b.knowledgeRuleId));
 assert.throws(()=>event(task,'partial',{uses:1.5}),/invalid_quota_uses/);
});

test('Atmos Summit lounge passes are two per calendar quarter, not eight per year',()=>{
 const {product}=products.find(x=>x.product.id==='boa-us-atmos-rewards-summit-visa-infinite'),c=card(product);
 const on=day=>creditTasks([c],day).find(t=>t.ruleId==='rule.boa-us-atmos-rewards-summit-visa-infinite.lounge');
 const q4=on('2026-12-22'),q1=on('2027-01-01');
 assert.deepEqual([q4.uses,q4.cycle,q4.period.start,q4.period.end],[2,'calendar-quarter','2026-10-01','2026-12-31']);
 assert.deepEqual([q1.uses,q1.period.start,q1.period.end],[2,'2027-01-01','2027-03-31']);
 assert.notEqual(q4.key,q1.key);
});

test('the predicate follows form, and unclassified rules keep the category answer',()=>{
 assert.equal(isTrackableCredit({category:'hotel-service',facets:{form:'statement-credit'},amount:1}),true);
 assert.equal(isTrackableCredit({category:'lounge',facets:{form:'access',quota:{uses:2,period:'calendar-year'}}}),true);
 assert.equal(isTrackableCredit({category:'promo',facets:{form:'cash-bonus'},amount:1}),false);
 assert.equal(isTrackableCredit({category:'promo',facets:{form:'percent-discount'}}),false);
 assert.equal(isTrackableCredit({category:'promo',terms:{amount:1},facets:{form:'percent-discount'}}),true);
 assert.equal(isTrackableCredit({category:'credit'}),true);
});

test('row facts state cycle, unlock, channel and nights, translated, and groups follow scenario order',()=>{
 const row={cycle:'calendar-half-year',unlock:'enrollment',channels:['amex-fhr','amex-thc'],minimumNights:2};
 assert.equal(factText(row,fill),'每半年 · 需登记 · 渠道：Amex Travel FHR / Amex Travel THC · 至少入住 2 晚');
 for(const language of ['en-US','zh-TW']){
  const missing=[];factText(row,(text,args)=>{if(!translations[language]?.[text])missing.push(text);return fill(text,args);});
  assert.deepEqual(missing,[],language);
 }
 assert.deepEqual(groupByScenario([{scenario:'dining'},{scenario:null},{scenario:'travel'}]).map(g=>g.id),['travel','dining','other']);
 assert.deepEqual(groupByScenario([{scenario:'dining'},{scenario:'travel'},{scenario:'dining'}],{firstSeen:true}).map(g=>[g.id,g.items.length]),[['dining',2],['travel',1]]);
});

// The expected totals come from the published terms alone, as the category test counted them before #1246.
test('ledger totals are unchanged for credits that were already tracked',()=>{
 const PER_YEAR={'calendar-month':12,'calendar-quarter':4,'calendar-half-year':2,'calendar-year':1};
 const yearly=b=>Math.round((b.monthlyAmounts?b.monthlyAmounts.reduce((a,n)=>a+n,0):b.amount*PER_YEAR[b.period])*(b.quantity||1)*100)/100;
 const periods=new Set();let checked=0;
 for(const {profile,product} of products){
  // Left out on purpose: spend-unlocked credits start locked, and a cash bonus is not a credit to use (#1242).
  const old=profile.benefits.filter(b=>inForce(b)&&['credit','promo'].includes(b.category)&&PER_YEAR[b.period]&&(b.amount>0||b.monthlyAmounts)
   &&!b.validFrom&&!b.validThrough&&!isSpendUnlock(b)&&b.facets?.form!=='cash-bonus');
  const [ledger]=creditLedger([card(product,{feeDate:FEE})],[],DAY,{basis:'calendar-year'});
  const available=new Map((ledger?.credits||[]).map(x=>[x.ruleId,x.available]));
  assert.deepEqual(old.map(b=>[b.knowledgeRuleId,available.get(b.knowledgeRuleId)]),old.map(b=>[b.knowledgeRuleId,yearly(b)]),product.id);
  for(const b of old)periods.add(b.period);
  checked+=old.length;
 }
 assert.ok(checked>50);
 assert.equal(periods.size,4);
});
