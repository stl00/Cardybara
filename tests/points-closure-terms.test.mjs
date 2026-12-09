// points_accounts returns recorded closure / expiry terms (#1070). The terms data is #1068, not yet merged, so the reader is
// tested on a synthetic closure block put on a pooling rule for the test; without one every topic is unknown.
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

test('no recorded closure terms: every topic is unknown, never kept or lost',()=>{
 const t=topicsOf(tool([csp],{programme:'Ultimate Rewards'}));
 for(const k of ['card-closed','last-card-closed','product-change','expiry']){assert.equal(t[k].status,'not-recorded');assert.equal(t[k].answer,'The terms do not say.');}
});

test('a recorded statement carries its summary, window, sources and check date; a null value stays unknown',()=>{
 const sourceIds=src(ur());
 const closure={checkedAt:'2026-12-01',statements:[
  {topic:'last-card-closed',value:'move-first',summaryEn:'Synthetic: move points first.',window:'synthetic window',sourceIds,checkedAt:'2026-12-01'},
  {topic:'expiry',value:null,unknownReason:'Synthetic: terms silent, checked 2026-12-01.',sourceIds,checkedAt:'2026-12-01'}]};
 withClosure(closure,()=>{
  const t=topicsOf(tool([csp],{programme:'Ultimate Rewards'}));
  const s=t['last-card-closed'].statements[0];
  assert.equal(s.value,'move-first');assert.equal(s.window,'synthetic window');assert.equal(s.checkedAt,'2026-12-01');assert.ok(s.sources.length);
  const e=t.expiry.statements[0];
  assert.equal(e.status,'terms-do-not-say');assert.equal(e.value,null);assert.equal(e.answer,'The terms do not say.');assert.ok(!('summary' in e));
  assert.equal(t['card-closed'].status,'not-recorded');
 });
});

test('a product-specific statement is returned only when a held card is one of the products it names',()=>{
 const sourceIds=src(ur()),pid=c=>matchCardProduct(c).product.id;
 const closure={statements:[{topic:'card-closed',value:'kept',summaryEn:'Synthetic: only for the named card.',productIds:[pid(csr)],sourceIds}]};
 withClosure(closure,()=>{
  const mine=topicsOf(tool([csp,csr],{programme:'Ultimate Rewards'}));
  assert.equal(mine['card-closed'].statements[0].value,'kept');assert.deepEqual(mine['card-closed'].statements[0].onlyForProducts,[pid(csr)]);
  const other=topicsOf(tool([csp],{programme:'Ultimate Rewards'}));
  assert.equal(other['card-closed'].status,'not-recorded');assert.equal(other['card-closed'].namesOtherProductsOnly,true);
 });
});

test('the tool description tells the model to report unknown terms as "the terms do not say"',()=>{
 const d=agentTools.find(x=>x.function.name==='points_accounts').function.description;
 assert.match(d,/the terms do not say/);
});
