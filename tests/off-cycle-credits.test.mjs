// Credits without a calendar cycle: four-year, one-off and ongoing rows (stl00/Cardybara#274). Synthetic cards and marks only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {benefitProfiles} from '../src/benefitRules.js';
import {cardProducts} from '../src/productCatalog.js';
import {ACTIVE_BANKS} from '../extension-next/providers.js';
import {isListedBenefit} from '../src/knowledge.js';
import {newWalletCard} from '../src/walletRegistry.js';
import {creditTasks,feeDateNeededRows,offCycleRows,offCycleStatus,nextFourYears,validatePersonalEvent,activeTasks,dismissKey} from '../src/personalBenefits.js';

const DAY='2026-11-10';
const inForce=b=>isListedBenefit(b)&&!b.applicability&&!(b.validFrom&&b.validFrom>DAY)&&!(b.validThrough&&b.validThrough<DAY);
const products=benefitProfiles.filter(p=>p.coverage!=='variant-unconfirmed').map(p=>cardProducts.find(x=>x.id===p.productId)).filter(p=>p&&ACTIVE_BANKS.includes(p.bank));
const card=(product,i,extra={})=>({...newWalletCard({bank:product.bank,name:'Synthetic '+i,tail:String(1000+i)},'manual-'+i),productId:product.id,...extra});

test('every listed benefit rule appears in exactly one of: cycle task, needs-fee-date, four-year, one-off, ongoing',()=>{
 const counts={task:0,'needs-fee-date':0,'four-year':0,'one-off':0,ongoing:0,'cycle-not-stated':0};
 for(const feeDate of [undefined,{month:5,day:20}])for(const [i,product] of products.entries()){
  const c=card(product,i,feeDate?{feeDate}:{}),expected=benefitProfiles.find(p=>p.productId===product.id).benefits.filter(inForce).map(b=>b.knowledgeRuleId).sort();
  const groups=[creditTasks([c],DAY).map(t=>['task',t.ruleId]),feeDateNeededRows([c],DAY).map(r=>['needs-fee-date',r.ruleId]),offCycleRows([c],DAY).map(r=>[r.state,r.ruleId])].flat();
  for(const [g] of groups)counts[g]++;
  assert.deepEqual(groups.map(x=>x[1]).sort(),expected,product.id+(feeDate?' dated':' undated'));
 }
 for(const k of Object.keys(counts))assert.ok(counts[k]>0,'covers '+k);
});

test('four-year: unmarked is available; marking the date shows +4 years; marking again replaces it',()=>{
 const product=cardProducts.find(p=>p.id==='chase-us-sapphire-reserve'),c=card(product,1,{feeDate:{month:5,day:20}});
 const row=offCycleRows([c],DAY).find(r=>r.state==='four-year');assert.ok(row);
 assert.deepEqual(offCycleStatus(row,[]),{status:'available',usedOn:null,nextEligible:null});
 const ev=(id,at,usedOn,status='used')=>validatePersonalEvent({schema:1,id,key:row.key,status,at,revisionId:row.revisionId,...(usedOn?{usedOn}:{})});
 const first=ev('a','2026-11-01T00:00:00.000Z','2024-02-29');
 assert.deepEqual(offCycleStatus(row,[first]),{status:'used',usedOn:'2024-02-29',nextEligible:'2028-02-29'});
 const second=ev('b','2026-11-02T00:00:00.000Z','2026-03-15');
 assert.equal(offCycleStatus(row,[first,second]).nextEligible,'2030-03-15');
 assert.equal(offCycleStatus(row,[first,second,ev('c','2026-11-03T00:00:00.000Z',null,'unknown')]).status,'available');
 assert.equal(nextFourYears('2026-11-10'),'2030-11-10');
 assert.throws(()=>ev('d','2026-11-04T00:00:00.000Z',null),/invalid/,'used needs a date');
 assert.throws(()=>ev('e','2026-11-04T00:00:00.000Z','2999-01-01'),/invalid/,'no future date');
 assert.throws(()=>ev('f','2026-11-04T00:00:00.000Z','2026-02-30'),/invalid/);
});

test('one-off rows take used / not relevant; ongoing rows take no mark but can be dismissed',()=>{
 const c=card(cardProducts.find(p=>p.id==='chase-us-world-of-hyatt-credit-card'),2),hk=card(cardProducts.find(p=>p.id==='hsbc-hk-hk-red-credit-card'),3)/* #1247: Amex HK Platinum credits became cycle tasks */,rows=offCycleRows([c,hk],DAY);
 const oneOff=rows.find(r=>r.state==='one-off');assert.ok(oneOff);
 const mk=status=>validatePersonalEvent({schema:1,id:status,key:oneOff.key,status,at:'2026-11-01T00:00:00.000Z',revisionId:oneOff.revisionId});
 assert.equal(offCycleStatus(oneOff,[mk('skipped')]).status,'skipped');
 assert.equal(offCycleStatus(oneOff,[mk('used')]).status,'used');
 assert.equal(offCycleStatus(oneOff,[]).status,'unknown');
 assert.throws(()=>mk('partial'),/invalid/);
 const ongoing=rows.find(r=>r.state==='ongoing'&&r.cardId===hk.id);assert.ok(ongoing,'missing period is an ongoing perk, not a guessed cycle');
 assert.equal(offCycleStatus(ongoing,[]),null);
 const off=[validatePersonalEvent({schema:1,id:'x',key:dismissKey(hk.id,ongoing.ruleId),status:'dismissed',at:'2026-11-01T00:00:00.000Z'})];
 assert.ok(!activeTasks(rows,off).some(r=>r.ruleId===ongoing.ruleId));
});

const KEYS=["可再次申请", "记录使用日期", "上次使用日期", "下次可申请 {0}（上次 {1}）", "每四年一次，没有固定截止日", "按次使用", "按住宿次数", "需要先激活", "限定日期", "促销期内", "一次性权益：{0}。用过或与你无关就标记一下。", "长期权益（{0}）", "没有固定周期，作为长期权益查看", "未公布周期（{0}）", "发卡行没有公布这笔 Credit 何时重置，请以卡片条款为准；不显示重置日期，也不提醒。", "已使用", "不相关"];
test('strings exist in all three languages',()=>{
 const b=JSON.parse(readFileSync(new URL('../src/i18n/benefits.json',import.meta.url),'utf8'));
 for(const k of KEYS)for(const l of ['en-US','zh-TW'])assert.ok(b[l][k],l+' '+k);
});

test('a four-year or one-off credit can be dismissed: it leaves the list and reuse reminders, and shows in the restore list',async()=>{
 const {fourYearReuse,dismissedCredits}=await import('../src/personalBenefits.js');
 const products4=products.filter(p=>offCycleRows([card(p,9)],DAY).some(r=>r.state==='four-year'));assert.ok(products4.length,'a product with a four-year credit');
 const c=card(products4[0],9),rows=offCycleRows([c],DAY),four=rows.find(r=>r.state==='four-year');
 const used=[validatePersonalEvent({schema:1,id:'u',key:four.key,status:'used',at:'2026-11-01T00:00:00.000Z',revisionId:four.revisionId,usedOn:'2023-03-10'})];
 assert.equal(fourYearReuse(rows,used).length,1,'reminds before dismissal');
 const off=[...used,validatePersonalEvent({schema:1,id:'d',key:dismissKey(c.id,four.ruleId),status:'dismissed',at:'2026-11-02T00:00:00.000Z'})];
 assert.ok(!activeTasks(rows,off).some(r=>r.key===four.key));
 assert.equal(fourYearReuse(rows,off).length,0);
 assert.ok(dismissedCredits([c],off).some(d=>d.ruleId===four.ruleId),'restorable from the dismissed list');
 const back=[...off,validatePersonalEvent({schema:1,id:'r',key:dismissKey(c.id,four.ruleId),status:'restored',at:'2026-11-03T00:00:00.000Z'})];
 assert.ok(activeTasks(rows,back).some(r=>r.key===four.key));
 assert.equal(offCycleStatus(four,back).status,'used','restoring keeps the earlier used date');
 // The off-cycle row offers the same "stop reminding" action as cycle rows.
 const src=readFileSync(new URL('../src/PersonalWallet.jsx',import.meta.url),'utf8'),off_=src.slice(src.indexOf('const offRow='),src.indexOf('const headline='));
 assert.match(off_,/setDismissed\(r,'dismissed'\)/);
 assert.match(off_,/t\('不再提醒'\)/);
});

test('synthetic wallet: null-period credit is cycle-not-stated, ongoing promo stays ongoing, monthly credit is a cycle task',async()=>{
 const {offCycleBuckets}=await import('../src/creditView.js');
 const product=cardProducts.find(p=>p.id==='chase-us-united-quest'),profile=benefitProfiles.find(p=>p.productId===product.id),saved=profile.benefits;
 const rule=(id,period,extra={})=>({id,category:extra.category||'credit',period,amount:extra.amount??10,currency:'USD',title:'Synthetic '+id,condition:'Synthetic.',sourceIds:['quest-us'],knowledgeRuleId:'rule.synthetic.'+id,revisionId:'rule.synthetic.'+id+'@2026-01-01.1'});
 profile.benefits=[rule('nullperiod',undefined),rule('promo','ongoing',{category:'promo'}),rule('monthly','calendar-month')];
 try{
  const c=card(product,1),rows=offCycleRows([c],DAY),tasks=creditTasks([c],DAY),state=id=>rows.find(r=>r.ruleId==='rule.synthetic.'+id)?.state;
  assert.equal(state('nullperiod'),'cycle-not-stated');
  assert.equal(state('promo'),'ongoing');
  assert.equal(state('monthly'),undefined,'monthly is not an off-cycle row');
  assert.deepEqual(tasks.map(t=>t.ruleId),['rule.synthetic.monthly']);
  assert.equal(rows.length,2);
  const ns=rows.find(r=>r.state==='cycle-not-stated');
  assert.equal(ns.period,null);assert.equal(ns.limit,10);assert.equal(ns.key,dismissKey(c.id,ns.ruleId));assert.equal(offCycleStatus(ns,[]),null);
  // The list logic must not touch a status for rows that have none, for every filter, and must not list a row twice.
  for(const filter of ['todo','done','all']){
   const b=offCycleBuckets(rows,[],filter);
   assert.ok(!b.open.length,'no marked rows here ('+filter+')');
   assert.deepEqual(b.unstated.map(r=>r.ruleId),filter==='done'?[]:['rule.synthetic.nullperiod']);
   assert.deepEqual(b.perks.map(r=>r.ruleId),filter==='done'?[]:['rule.synthetic.promo']);
  }
  // A dismissed cycle-not-stated row leaves the list.
  const off=[validatePersonalEvent({schema:1,id:'d',key:ns.key,status:'dismissed',at:'2026-11-01T00:00:00.000Z'})];
  assert.equal(offCycleBuckets(activeTasks(rows,off),off,'all').unstated.length,0);
 }finally{profile.benefits=saved}
 // Source: the not-stated rows offer "stop reminding", as the PR says.
 const src=readFileSync(new URL('../src/PersonalWallet.jsx',import.meta.url),'utf8'),block=src.slice(src.indexOf('key:\'unstated\''),src.indexOf('key:\'perks\''));
 assert.match(block,/setDismissed\(r,'dismissed'\)/);
});
