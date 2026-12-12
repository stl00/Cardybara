// points_accounts returns recorded closure / expiry terms (#1070). This file tests the reader's rules on a synthetic block in
// the recorded shape (#1068), put on a pooling rule for the test; points-closure-reader.test.mjs reads the committed data.
import test from 'node:test';
import assert from 'node:assert/strict';
import {poolingRules} from '../src/pointsPooling.js';
import {runWalletTool,agentTools} from '../src/walletAgent.js';
import {matchCardProduct} from '../src/productCatalog.js';

const card=(id,name)=>({id,bank:'Chase',region:'US',name,currency:'USD'});
const csp=card('a','Chase Sapphire Preferred'),csr=card('b','Chase Sapphire Reserve');
const tool=(cards,args={})=>runWalletTool({id:'c1',type:'function',function:{name:'points_accounts',arguments:JSON.stringify(args)}},{cards,events:[],day:'2026-11-11',language:'en-US'});
const ur=()=>poolingRules.find(r=>r.label==='Ultimate Rewards');
const topicsOf=r=>Object.fromEntries(r.programmes.find(p=>p.programme==='Ultimate Rewards').closure.topics.map(t=>[t.topic,t]));
const withClosure=(closure,fn)=>{const rule=ur(),before=rule.closure;rule.closure=closure;try{return fn();}finally{if(before===undefined)delete rule.closure;else rule.closure=before;}};
const src=rule=>rule.sourceIds.slice(0,1);

const statement=(over={})=>({status:'stated',summaryEn:'Synthetic.',productIds:null,sourceIds:src(ur()),checkedAt:'2026-12-01',reason:null,...over});

test('no recorded closure terms: every topic is unknown, never kept or lost',()=>{
 withClosure(undefined,()=>{
  const t=topicsOf(tool([csp],{programme:'Ultimate Rewards'}));
  for(const k of ['last-card-closed','close-with-other-linked','move-points','product-change','expiry']){assert.equal(t[k].status,'not-recorded');assert.equal(t[k].answer,'The terms do not say.');}
 });
});

test('a recorded statement carries its summary, sources and check date; an unstated one stays unknown',()=>{
 const closure={checkedAt:'2026-12-01',lastCardClosed:statement({summaryEn:'Synthetic: move points first.'}),
  expiry:statement({status:'unknown',summaryEn:null,sourceIds:[],reason:'Synthetic: terms silent, checked 2026-12-01.'})};
 withClosure(closure,()=>{
  const t=topicsOf(tool([csp],{programme:'Ultimate Rewards'}));
  const s=t['last-card-closed'];
  assert.equal(s.status,'recorded');assert.equal(s.summary,'Synthetic: move points first.');assert.equal(s.checkedAt,'2026-12-01');assert.ok(s.sources.length);
  assert.equal(t.expiry.status,'terms-do-not-say');assert.equal(t.expiry.answer,'The terms do not say.');assert.ok(!('summary' in t.expiry));
  assert.equal(t['product-change'].status,'not-recorded');
  assert.ok(!('move-points' in t),'an optional topic the data does not have is left out');
 });
});

test('a product-specific statement is returned only when a held card is one of the products it names',()=>{
 const pid=c=>matchCardProduct(c).product.id;
 const closure={movePoints:statement({summaryEn:'Synthetic: only for the named card.',productIds:[pid(csr)]})};
 withClosure(closure,()=>{
  const mine=topicsOf(tool([csp,csr],{programme:'Ultimate Rewards'}));
  assert.equal(mine['move-points'].status,'recorded');assert.deepEqual(mine['move-points'].onlyForProducts,[pid(csr)]);
  const other=topicsOf(tool([csp],{programme:'Ultimate Rewards'}));
  assert.equal(other['move-points'].status,'not-recorded');assert.equal(other['move-points'].namesOtherProductsOnly,true);
 });
});

test('the tool description tells the model to report unknown terms as "the terms do not say"',()=>{
 const d=agentTools.find(x=>x.function.name==='points_accounts').function.description;
 assert.match(d,/the terms do not say/);
});
