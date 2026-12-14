// Closure, product-change and expiry statements for MR US and Chase UR (#1068): recorded only where the issuer's
// own signed-out terms say so, card-specific where the terms name products, and null with a dated reason otherwise.
import test from 'node:test';
import assert from 'node:assert/strict';
import {poolingRule,poolingRules} from '../src/pointsPooling.js';
import sources from '../src/data/knowledge/sources.json' with {type:'json'};
import products from '../src/data/card-products.json' with {type:'json'};

const KEYS={'pooling.amex-mr-us':['lastCardClosed','closeWithOtherLinked','productChange','expiry'],'pooling.chase-ur-us':['lastCardClosed','movePoints','productChange','expiry']};
const closure=id=>poolingRules.find(r=>r.id===id).closure;
const date=/^20\d{2}-\d{2}-\d{2}$/;

test('every closure statement is either sourced and bilingual, or null with a dated reason',()=>{
 const productIds=new Set((products.products||products).map(p=>p.id)),official=new Map(sources.map(s=>[s.id,s.authority]));
 for(const [id,keys] of Object.entries(KEYS)){
  const c=closure(id),rule=poolingRules.find(r=>r.id===id);
  assert.deepEqual(Object.keys(c).filter(k=>k!=='checkedAt').sort(),[...keys].sort());
  assert.match(c.checkedAt,date);
  for(const k of keys){
   const s=c[k];assert.match(s.checkedAt,date,id+' '+k);
   if(s.status==='stated'){
    assert.ok(s.summary&&s.summaryEn&&s.reason===null,k);
    assert.ok(s.sourceIds.length&&s.sourceIds.every(x=>official.get(x)==='official'&&rule.sourceIds.includes(x)),k+' official sources of the rule');
    if(s.productIds)assert.ok(s.productIds.length&&s.productIds.every(p=>productIds.has(p)),k+' known products');
   }else{
    assert.equal(s.status,'unknown');
    assert.ok(s.reason&&s.summary===null&&s.summaryEn===null&&s.productIds===null&&s.sourceIds.length===0,k+' stays null with a reason');
   }
  }
 }
 assert.equal(poolingRule('programme.amex-membership-rewards-hk').closure,undefined,'HK MR is out of scope');
});

test('Amex US MR: last linked product cancelled forfeits points; nothing else is inferred',()=>{
 const c=closure('pooling.amex-mr-us');
 assert.equal(c.lastCardClosed.status,'stated');
 assert.match(c.lastCardClosed.summaryEn,/lost immediately.*last Product/);
 assert.match(c.lastCardClosed.summaryEn,/30 days/);
 assert.deepEqual(c.lastCardClosed.sourceIds,['mr-us-terms']);
 for(const k of ['closeWithOtherLinked','productChange','expiry'])assert.equal(c[k].status,'unknown',k);
});

test('Chase UR: closure and expiry statements name only the Sapphire products whose agreements were read',()=>{
 const c=closure('pooling.chase-ur-us'),named=['chase-us-chase-sapphire-preferred-credit-card','chase-us-sapphire-reserve'];
 for(const k of ['lastCardClosed','movePoints','expiry']){assert.equal(c[k].status,'stated',k);assert.deepEqual(c[k].productIds,named,k);}
 assert.match(c.lastCardClosed.summaryEn,/at least 30 days/);
 assert.match(c.expiry.summaryEn,/do not expire as long as the account is open/);
 assert.equal(c.productChange.status,'unknown');
 assert.equal(poolingRules.find(r=>r.id==='pooling.chase-ur-us').earningProductIds.some(p=>named.includes(p)),false,'not widened to the Freedom and Ink cards');
});
