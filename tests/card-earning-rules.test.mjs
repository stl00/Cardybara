// What one held card earns on a category (HSBC Elite 酒店几倍积分): get_card_rules reads the sourced earning-rate
// rules that choose_card ranks with, so the assistant can cite the multiple instead of answering 查不到.
import test from 'node:test';
import assert from 'node:assert/strict';
import {runWalletTool,agentTools} from '../src/walletAgent.js';
import {SYSTEM} from '../src/chatProtocol.js';
import {answerGrounding} from '../src/answerGrounding.js';
import {context} from '../evals/fixtures.mjs';

const day='2026-12-18',wallet={...context,day};
const call=(args)=>({id:'e1',type:'function',function:{name:'get_card_rules',arguments:JSON.stringify(args)}});
const rules=args=>runWalletTool(call({kind:'earning-rate',...args}),wallet);

test('get_card_rules accepts kind earning-rate and says when to use it',()=>{
 const tool=agentTools.find(t=>t.function.name==='get_card_rules').function;
 assert.ok(tool.parameters.properties.kind.enum.includes('earning-rate'));
 assert.match(tool.description,/kind earning-rate/);
 assert.match(SYSTEM,/kind earning-rate/);
});

for(const [cardName,category] of [['HSBC Elite','机票、酒店和租车'],['Autograph Journey','酒店']])
 test(`${cardName}: hotel earns 5 points per USD, sourced`,()=>{
  const r=rules({region:'US',cardName});
  assert.equal(r.matchedCards.length,1);
  assert.ok(r.rules.length>=3);assert.ok(r.rules.every(x=>x.kind==='earning-rate'&&x.cards.length===1));
  const hotel=r.rules.find(x=>x.terms.spendCategory===category);
  assert.equal(hotel.terms.multiplier,5);assert.equal(hotel.terms.unit,'points-per-USD');
  assert.ok(hotel.sources.some(s=>s.url));
 });

test('an answer citing the returned multiple passes the grounding check',()=>{
 const r=rules({region:'US',cardName:'HSBC Elite'});
 const {issues}=answerGrounding('HSBC Elite World Elite Mastercard 订酒店是 5 倍积分（每美元 5 点），只限酒店商户类别码。',[r]);
 assert.deepEqual(issues.filter(i=>i.code!=='missing_source'),[]);
});

test('a held card with no earning-rate rule returns none, not a default rate',()=>{
 const r=rules({cardName:'No Such Card'});
 assert.deepEqual(r.rules,[]);assert.match(r.coverage,/no earning rate/);
});

test('a programme argument does not filter earning-rate rules away',()=>{
 const r=rules({region:'US',cardName:'HSBC Elite',programme:'Membership Rewards'});
 assert.ok(r.rules.some(x=>x.terms.multiplier===5));
 const t=runWalletTool(call({kind:'transfer-relationship',programme:'No Such Programme'}),wallet);
 assert.deepEqual(t.rules,[]);
});
