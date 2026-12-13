// #1075: points_accounts reads the closure terms as points-pooling.json records them (#1068). The reader once expected
// another shape, so every recorded MR US and UR term came back not-recorded; these run on the committed data.
import test from 'node:test';
import assert from 'node:assert/strict';
import {poolingRules} from '../src/pointsPooling.js';
import {runWalletTool} from '../src/walletAgent.js';
import {cards} from '../evals/fixtures.mjs';

const wallet=ids=>ids.map(id=>cards.find(c=>c.productId===id));
const programme=(ids,args)=>runWalletTool({id:'c1',type:'function',function:{name:'points_accounts',arguments:JSON.stringify(args)}},{cards:wallet(ids),events:[],day:'2026-12-11',language:'en'}).programmes[0];
const KEYS={lastCardClosed:'last-card-closed',closeWithOtherLinked:'close-with-other-linked',movePoints:'move-points',productChange:'product-change',expiry:'expiry'};

test('every statement committed for MR US and UR reaches the tool result with its status, text, sources and date',()=>{
 for(const [ids,name] of [[['amex-us-us-american-express-gold-card'],'Membership Rewards'],[['chase-us-chase-sapphire-preferred-credit-card','chase-us-sapphire-reserve'],'Ultimate Rewards']]){
  const rule=poolingRules.find(r=>r.label===name&&r.region==='US'),got=programme(ids,{programme:name,region:'US'}).closure.topics;
  const recorded=Object.keys(rule.closure).filter(k=>k!=='checkedAt');
  assert.deepEqual(got.map(t=>t.topic).sort(),recorded.map(k=>KEYS[k]).sort(),name+': every committed key is read and none is made up');
  for(const key of recorded){
   const data=rule.closure[key],t=got.find(x=>x.topic===KEYS[key]);
   assert.equal(t.checkedAt,data.checkedAt,key);assert.deepEqual(t.sources.map(s=>s.id).sort(),[...data.sourceIds].sort(),key);
   if(data.status==='stated'){assert.equal(t.status,'recorded',key);assert.equal(t.summary,data.summaryEn,key);}
   else{assert.equal(t.status,'terms-do-not-say',key);assert.equal(t.reason,data.reason,key);assert.ok(!('summary' in t),key);}
  }
 }
});

test('the committed UR statements are not widened to a wallet with no Sapphire card',()=>{
 const topics=programme(['chase-us-freedom-unlimited'],{programme:'Ultimate Rewards'}).closure.topics;
 for(const k of ['last-card-closed','move-points','expiry']){const t=topics.find(x=>x.topic===k);assert.equal(t.status,'not-recorded',k);assert.equal(t.namesOtherProductsOnly,true,k);assert.ok(!('summary' in t),k);}
});

test('a programme with no closure block is unknown on every topic',()=>{
 const topics=runWalletTool({id:'c1',type:'function',function:{name:'points_accounts',arguments:'{"programme":"Bilt Rewards"}'}},{cards:[],events:[],day:'2026-12-11',language:'en'}).programmes[0].closure.topics;
 assert.ok(topics.length>=3&&topics.every(t=>t.status==='not-recorded'));
});
