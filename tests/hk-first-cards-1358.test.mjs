// Fees, earning and benefits of the first BOC HK, Hang Seng, Mox and Citi HK cards (#1358).
// Offline and synthetic: the wallet holds products by id only, with no real card, tail or amount.
import test from 'node:test';
import assert from 'node:assert/strict';
import {queryKnowledge} from '../src/knowledge.js';
import {chooseCard} from '../src/cardDecision.js';
import {cardProducts} from '../src/productCatalog.js';

const DAY='2026-12-24';
const MOX='mox-hk-mox-credit',CITI='citi-hk-hk-citi-premiermiles-card';
const CNCBI=['cncbi-hk-cncbi-motion-credit-card','cncbi-hk-cncbi-motion-credit-card-virtual'];
const rules=(id,kind)=>queryKnowledge({productId:id,kind,asOf:DAY}).rules;
const fee=(id,role)=>rules(id,'fee').find(r=>r.terms.cardholderRole===role);
const ftf=id=>rules(id,'fee').find(r=>r.terms.period==='foreign-transaction');
const wallet=ids=>({cards:ids.map(id=>{const p=cardProducts.find(x=>x.id===id);assert.ok(p,id);return {id:'t-'+id,productId:id,name:p.name,bank:p.bank,region:'HK',currency:'HKD'};}),events:[],day:DAY,marketDefaults:true});

test('annual fee and foreign transaction fee per card, each with a short issuer quote',()=>{
 const want={[MOX]:[0,undefined,1.95],[CITI]:[1800,900,1.95]};
 for(const [id,[primary,additional,rate]] of Object.entries(want)){
  assert.equal(fee(id,'primary').terms.amount,primary,id);
  if(additional!==undefined)assert.equal(fee(id,'additional').terms.amount,additional,id);
  assert.equal(ftf(id).terms.rate,rate,id);
  for(const r of [...rules(id,'fee'),...rules(id,'earning-rate')]){
   assert.ok(r.content.sourceText&&r.content.sourceText.split(/\s+/).length<=22,r.id);
   assert.ok(r.evidence.rawRef?.sha256,r.id+' needs a rawRef to the local snapshot');
  }
 }
});
test('Citi HK points are a programme of their own, with the partners, ratio and fee the issuer lists',()=>{
 const t=rules(CITI,'transfer-relationship');
 assert.equal(t.length,11);
 assert.ok(t.every(r=>r.terms.fromProgrammeId==='programme.citi-thankyou-hk'&&r.transferRate.rate.from===12&&r.terms.minimumPoints===18000));
 assert.ok(t.some(r=>r.terms.toProgrammeId==='programme.cathay-asia-miles'));
});
test('BOC HK and Hang Seng wait for a follow-up: no rule is half-recorded',()=>{
 for(const id of ['boc-hk-hk-boc-cheers-visa-infinite-card','boc-hk-hk-boc-cheers-visa-signature-card','hang-seng-hk-enjoy-card'])assert.equal(queryKnowledge({productId:id,asOf:DAY}).rules.length,0,id);
});
test('CNCBI Motion is recorded as unknown: the issuer refused the page, so no number is invented',()=>{
 for(const id of CNCBI){
  assert.equal(queryKnowledge({productId:id,asOf:DAY}).rules.length,0,id);
 }
});
test('choose_card compares the cards for local dining, online and overseas spend',()=>{
 const w=wallet([MOX,CITI]);
 const local=chooseCard({category:'dining',amount:500,currency:'HKD',country:'HK'},w);
 assert.equal(local.rows.length,2);
 const rate=(r,card)=>r.rows.find(x=>x.card===card)?.earn;
 // Local dining: Mox cashback 1% base; Citi HK$8 a mile.
 assert.equal(rate(local,'Mox Credit').rate,1);assert.equal(rate(local,'Mox Credit').unit,'cashback-percent');
 assert.equal(rate(local,'Citi PremierMiles Card').rate,8);
 // Mox's 2% needs Mox+ and its miles need the other reward mode, so they are options, not counted.
 assert.ok(local.rows.find(x=>x.card==='Mox Credit').optional.some(o=>o.rate===2&&o.needs.includes('mox-plus-required')));
 const online=chooseCard({category:'online-retail',amount:500,currency:'HKD',country:'HK'},w);
 assert.equal(rate(online,'Mox Credit').rate,1);assert.ok(online.rows.some(r=>r.card==='Citi PremierMiles Card'));
 const abroad=chooseCard({category:'dining',amount:10000,currency:'JPY',country:'JP'},w);
 const citi=abroad.rows.find(r=>r.card==='Citi PremierMiles Card');
 assert.equal(citi.earn.rate,4);assert.equal(citi.foreignFee.rate,1.95);
 assert.ok(abroad.rows.every(r=>r.foreignFee?.rate===1.95),'every card here records its 1.95% fee');
});
