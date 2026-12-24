// #1384: rent and a mortgage are never priced at a card's everyday rate, whatever category the model sends.
import test from 'node:test';
import assert from 'node:assert/strict';
import {cards as catalogue} from '../evals/fixtures.mjs';
import {chooseCard,looksLikeHousing,PURCHASE_CATEGORIES} from '../src/cardDecision.js';
import {runWalletTool,agentTools} from '../src/walletAgent.js';
import {runAgentTurn} from './helpers/agent-target.mjs';
import {renderChoiceAnswer} from '../src/decisionAnswer.js';
const DAY='2026-12-22',held=id=>catalogue.find(c=>c.productId===id);
const bilt=held('bilt-us-bilt-palladium-card'),gold=held('amex-us-us-american-express-gold-card');
const ctx={cards:[bilt,gold],events:[],day:DAY,marketDefaults:true};
const noReward=r=>{
 assert.equal(r.choice.kind,'none');assert.equal(r.choice.reason,'housing-not-priced');
 assert.deepEqual(r.rows,[]);assert.ok(!JSON.stringify(r).includes('"certainty":"confirmed"'));
 assert.equal(r.purchase.category,'housing');
};

test('housing is a purchase category the tool offers',()=>{
 assert.ok(PURCHASE_CATEGORIES.includes('housing'));
 const tool=agentTools.find(t=>t.function.name==='choose_card');
 assert.ok(tool.function.parameters.properties.category.enum.includes('housing'));
 assert.match(tool.function.parameters.properties.category.description,/房租/);assert.match(tool.function.parameters.properties.category.description,/房貸/);
});

for(const [lang,question] of [['zh-CN','房租刷哪张'],['zh-TW','房租刷哪張'],['en','which card for my mortgage']]){
 test(`${lang}: "${question}" gets no everyday rate even when the model sends other`,()=>{
  const r=chooseCard({category:'other',amount:3000,currency:'USD'},{...ctx,question});
  noReward(r);
  const b=r.housing.cards.find(c=>c.card===bilt.name);
  assert.equal(b.housingRule,'rule.bilt-us-bilt-palladium-card.housing-points');
  assert.equal(r.housing.cards.find(c=>c.card===gold.name).status,'acceptance-and-fee-unknown');
  const text=renderChoiceAnswer(r,question);
  assert.match(text,/housing-points/);assert.doesNotMatch(text,/\d\s*[xX倍]|6,?000/);
  const out=runWalletTool({id:'c1',type:'function',function:{name:'choose_card',arguments:JSON.stringify({category:'other',amount:3000,currency:'USD'})}},{...ctx,question});
  noReward(out);
 });
}

test('the merchant alone, or an explicit housing category, is enough',()=>{
 noReward(chooseCard({category:'other',merchant:'房租'},ctx));
 noReward(chooseCard({category:'housing',amount:3000},ctx));
 noReward(chooseCard({merchant:'monthly rent to my landlord',amount:3000},ctx));
});

test('car rental and other non-housing purchases are unchanged',()=>{
 for(const [raw,question] of [[{category:'car-rental',amount:300},'rent a car for the weekend'],[{category:'other',merchant:'Rent the Runway',amount:90},'which card for Rent the Runway'],[{category:'other',merchant:'Hertz',amount:300},'租车刷哪张'],[{category:'other',amount:50},'equipment rental at the hardware store, which card?'],[{category:'dining',amount:50},'which card for dinner']]){
  const a=chooseCard(raw,{...ctx,question}),b=chooseCard(raw,ctx);
  assert.notEqual(a.choice.reason,'housing-not-priced',question);assert.equal(a.purchase.category,b.purchase.category,question);
  assert.deepEqual(a.choice,b.choice,question);
 }
 assert.equal(looksLikeHousing('Rent the Runway'),false);assert.equal(looksLikeHousing('我要租车'),false);assert.equal(looksLikeHousing('房贷月供'),true);
});

test('through the agent loop the user\'s question reaches the guard, so other becomes housing',async()=>{
 const requests=[];let n=0;
 const request=async p=>{requests.push(structuredClone(p));return n++===0?{message:{role:'assistant',content:'',tool_calls:[{id:'h1',type:'function',function:{name:'choose_card',arguments:JSON.stringify({category:'other',amount:3000,currency:'USD'})}}]}}:{message:{role:'assistant',content:'房租没有可确认的返现。'}};};
 await runAgentTurn({history:[],question:'房租刷哪张',context:{cards:[bilt,gold],events:[],day:DAY},request});
 const tool=JSON.parse(requests[1].messages.at(-1).content);
 assert.equal(tool.choice.reason,'housing-not-priced');assert.equal(tool.purchase.category,'housing');assert.deepEqual(tool.rows,[]);
});
