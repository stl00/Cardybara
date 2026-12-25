// One rule for checklist or long-term perk (#1368). Synthetic cards and marks only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {benefitProfiles} from '../src/benefitRules.js';
import {cardProducts} from '../src/productCatalog.js';
import {benefitView} from '../src/knowledge.js';
import {newWalletCard} from '../src/walletRegistry.js';
import {creditTasks,offCycleRows,offCycleStatus,validatePersonalEvent} from '../src/personalBenefits.js';
import {offCycleBuckets} from '../src/creditView.js';
import {cycleLabel} from '../src/creditCycle.js';

const DAY='2026-11-10';
const card=(productId,i=1)=>({...newWalletCard({bank:cardProducts.find(p=>p.id===productId).bank,name:'Synthetic '+i,tail:String(1000+i)},'manual-'+i),productId,feeDate:{month:5,day:20}});

test('every published benefit rule gets exactly one result, and a standing per-stay or per-trip rule is never a checklist item',()=>{
 let n=0,perks=0;
 for(const p of benefitProfiles)for(const b of p.benefits){
  n++;const v=benefitView(b);
  assert.ok(v===null||v==='checklist'||v==='perk',b.knowledgeRuleId);
  if(b.facets?.quota&&!(b.amount>0))assert.equal(v,'checklist',b.knowledgeRuleId+' count quota');
  if(['per-stay','per-trip'].includes(b.period)&&!(b.facets?.quota&&!(b.amount>0))){assert.notEqual(v,'checklist',b.knowledgeRuleId);if(v==='perk')perks++;}
 }
 assert.ok(n>100&&perks>5);
});

test('forms and periods map as the issue lists them',()=>{
 const t=(extra,terms={})=>benefitView({category:'promo',facets:{},...extra,terms:{period:'ongoing',...terms}});
 assert.equal(t({},{period:'per-stay',amount:100}),'perk','per stay with a dollar cap');
 assert.equal(t({},{period:'per-trip'}),'perk');
 assert.equal(t({facets:{form:'elite-status'}},{period:'calendar-year'}),'perk');
 assert.equal(t({facets:{form:'percent-discount'}},{period:'calendar-month'}),'perk','uncapped discount');
 assert.equal(t({facets:{form:'percent-discount'}},{period:'calendar-month',amount:50}),'checklist');
 assert.equal(t({category:'credit',facets:{form:'statement-credit'}},{period:'calendar-month',amount:10}),'checklist');
 assert.equal(t({category:'credit',facets:{form:'statement-credit'}},{period:'rolling-four-years',amount:100}),'checklist');
 assert.equal(t({category:'credit',facets:{form:'statement-credit'}},{period:undefined,amount:100}),'checklist','amount with no period');
 assert.equal(t({category:'promo',facets:{form:'certificate',quota:{uses:2,period:'per-stay'}}},{period:'per-stay'}),'checklist','a count quota wins');
 assert.equal(t({category:'earning',facets:{form:'earning-boost'}}),null);
 assert.equal(t({category:'fee',facets:{form:'fee-waiver'}}),null);
 assert.equal(t({category:'channel',facets:{form:'account-feature'}}),null);
});

test('IHG fourth night and Hilton property credit are perks, not open checklist rows, and an old used mark does not hide them',()=>{
 for(const [productId,ruleId] of [['chase-us-ihg-premier','rule.chase-us-ihg-premier.fourth-night'],['amex-us-us-hilton-honors-aspire-card','rule.amex-us-us-hilton-honors-aspire-card.property']]){
  const c=card(productId),rows=offCycleRows([c],DAY),row=rows.find(r=>r.ruleId===ruleId);
  assert.ok(row,ruleId+' is listed');assert.equal(row.state,'ongoing',ruleId+' is a perk row');
  assert.ok(!creditTasks([c],DAY).some(t=>t.ruleId===ruleId));
  // A one-off mark written before this change stays readable and changes nothing.
  const old=validatePersonalEvent({schema:1,id:'old',key:JSON.stringify([c.id,ruleId,'one-off']),status:'used',at:'2026-10-01T00:00:00.000Z',revisionId:row.revisionId});
  assert.equal(offCycleStatus(row,[old]),null);
  const buckets=offCycleBuckets(rows,[old],'todo');
  assert.ok(!buckets.open.some(({r})=>r.ruleId===ruleId),'not an open checklist row');
  assert.ok(buckets.perks.some(r=>r.ruleId===ruleId),'shown among the perks');
  assert.ok(offCycleBuckets(rows,[old],'done').open.every(({r})=>r.ruleId!==ruleId),'not in done either');
 }
});

test('perk labels say every eligible stay / every trip, not one-off',()=>{
 assert.equal(cycleLabel('per-stay'),'每次符合条件的入住');
 assert.equal(cycleLabel('per-trip'),'每趟旅程');
});
