// #1529: "what hotel benefits do I have" on a wallet of 20+ cards. More than twelve matches come back as a catalogue of all
// of them by card, and ruleIds reads the full text. Offline, synthetic wallets of public products.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {agentTools,runWalletTool,runWalletToolAsync,validateToolCall} from '../src/walletAgent.js';
import {benefitCatalogue,CATALOGUE_CHARS,FULL_RULES,MAX_RULE_IDS} from '../src/benefitCatalogue.js';
import {topicItems} from '../src/conversationState.js';
import {runAgentTurn} from '../src/agentSession.js';
import {queryKnowledge} from '../src/knowledge.js';
import {cardProducts} from '../src/productCatalog.js';
import {runListEverything,cardsNamed,CARD_COVERAGE_MIN} from '../evals/benefit-recall/list-everything.mjs';
import {liveCases} from '../evals/fixtures.mjs';
import {caseWallet,runLiveCase} from '../evals/live-case.mjs';

const set=JSON.parse(readFileSync(new URL('../evals/benefit-recall/listall.json',import.meta.url),'utf8')),day=set.asOf;
const toCard=(id,i)=>{const p=cardProducts.find(x=>x.id===id);return {id:'c'+i,productId:id,name:p.name,bank:p.bank,region:p.region,currency:'USD'};};
const cards=Object.values(set.wallets['mixed-22']).map(toCard),everyCard=cardProducts.map(p=>p.id).map(toCard);
const call=(args,id='c1')=>({id,type:'function',function:{name:'find_benefits',arguments:JSON.stringify(args)}});
const find=(args,ctx={})=>runWalletTool(call(args),{cards,events:[],day,language:'zh-CN',...ctx});
const HOTEL={query:'酒店 hotel',scenarioId:'hotel-stay'};

test('list-everything questions reach at least 95% of the cards, and more than the twelve best rules do',async()=>{
 const r=await runListEverything(set);
 assert.ok(r.cardCoverage>=CARD_COVERAGE_MIN,JSON.stringify(r.rows.filter(x=>x.missed.length)));
 assert.ok(r.topTwelveCoverage<0.9,'control: the old limit fails this set');
 const asked=r.rows.find(x=>x.id==='hotel-hans');assert.equal(asked.coverage,1);assert.ok(asked.topTwelve<0.6);
});

test('past twelve matches every match is in the catalogue once per card; up to twelve come back in full',()=>{
 const many=find(HOTEL),ids=many.catalogue.cards.flatMap(c=>c.items.map(x=>x.id));
 assert.deepEqual(many.rules,[]);assert.ok(many.totalMatches>FULL_RULES);assert.equal(new Set(ids).size,many.totalMatches);
 assert.equal(many.catalogue.cardCount,many.catalogue.cards.length);assert.equal(many.truncated,false);
 assert.ok(many.catalogue.cards.some(c=>c.card==='IHG Premier'));
 const few=find({query:'免房晚',cardName:'IHG Premier'});assert.ok(few.rules.length&&few.rules.length<=FULL_RULES);assert.equal(few.catalogue,undefined);assert.equal(few.possiblyRelated,undefined);
});

test('a named card with many matches gives its best three in full beside its whole catalogue',()=>{
 const r=find({query:'Priority Pass',cardName:'Sapphire Reserve',scenarioId:undefined}),wide=find({query:'benefits',cardName:'Sapphire Reserve'});
 assert.ok(JSON.stringify(r).includes('priority-pass'));
 assert.equal(wide.rules.length,3);assert.equal(wide.catalogue.cards.length,1);assert.equal(wide.catalogue.cards[0].items.length,wide.totalMatches);
 assert.equal(topicItems({name:'find_benefits',result:wide},cards).length,wide.totalMatches,'the three are not counted twice');
});

test('recorded conditions travel with the short entry',()=>{
 const items=find(HOTEL).catalogue.cards.flatMap(c=>c.items);
 assert.deepEqual(items.find(x=>x.id==='amex-hk-hk-the-platinum-card.hilton').needs,['enrollment']);
 assert.match(items.find(x=>x.id==='amex-us-us-hilton-honors-aspire-card.extra-night-30k').needs.join(),/spend 30000/);
});

test('a filter that is too narrow still reaches the other cards, apart from the matches',()=>{
 const r=find({query:'酒店 hotel',category:'hotel-service'}),names=list=>(list||[]).map(c=>c.card);
 assert.ok(!r.rules.some(x=>x.cards.some(c=>c.name==='IHG Premier')));
 assert.ok(names(r.possiblyRelated.cards).includes('IHG Premier'));
 const shown=new Set(r.rules.map(x=>x.revision.split('@')[0].slice(5)));
 assert.ok(r.possiblyRelated.cards.every(c=>c.items.every(x=>!shown.has(x.id))));
});

test('ruleIds reads those rules in full, only for held cards, and names ids it cannot read',()=>{
 const r=find({query:'IHG',ruleIds:['chase-us-ihg-premier.anniversary-new','chase-us-united-club-card.bags','made-up.rule']});
 assert.equal(r.rules.length,1);assert.ok(r.rules[0].howToUse.length&&r.rules[0].original.quotes.length&&r.rules[0].sources.length);
 assert.deepEqual(r.unknownRuleIds,['chase-us-united-club-card.bags','made-up.rule']);
 for(const bad of [[],'x',[1],['A B'],Array(MAX_RULE_IDS+1).fill('a.b')])assert.throws(()=>validateToolCall(call({query:'x',ruleIds:bad})),/invalid_arguments/);
 assert.ok(agentTools.find(t=>t.function.name==='find_benefits').function.parameters.properties.ruleIds);
});

test('the catalogue gives up detail, never a card, to stay in its budget',()=>{
 const matches=queryKnowledge({kind:'benefit',asOf:day}).rules,all=benefitCatalogue({matches},everyCard);
 assert.equal(all.catalogue.level,'counts');
 const levels=new Set();
 for(const budget of [1e7,60000,CATALOGUE_CHARS,1]){
  const r=benefitCatalogue({matches,related:matches.slice(0,40)},everyCard,{budget});levels.add(r.catalogue.level);
  assert.equal(r.catalogue.cards.length,all.catalogue.cards.length);assert.ok(r.possiblyRelated);
 }
 assert.ok(levels.has('summaries')&&levels.has('counts'));
 for(const language of ['zh-CN','en-US'])assert.ok(JSON.stringify(find({query:'benefits'},{cards:everyCard,language})).length<48000);
});

test('the answer judge can still empty a catalogue, and a kept one is unchanged',async()=>{
 const run=reply=>runWalletToolAsync(call({query:'我有什么酒店权益'}),{cards,events:[],day,judge:{question:'我有什么酒店权益',maxCalls:2,used:0,complete:async()=>reply}});
 const kept=await run('{"answers":[1]}');assert.ok(kept.catalogue);
 const emptied=await run('{"answers":[]}');assert.ok(emptied.unknownSubject);assert.equal(emptied.catalogue,undefined);assert.equal(emptied.possiblyRelated,undefined);assert.equal(emptied.totalMatches,0);
});

test('catalogue items enter the topic index in the order shown',()=>{
 const result=find(HOTEL),items=topicItems({name:'find_benefits',result},cards),first=result.catalogue.cards[0];
 assert.equal(items[0].rule,'rule.'+first.items[0].id);assert.equal(items.length,result.catalogue.cards.flatMap(c=>c.items).length);assert.ok(items.every(i=>i.rule&&i.card));
});

test('one turn: list first, then read one rule in full',async()=>{
 const seen=[],replies=[
  {role:'assistant',content:null,tool_calls:[call(HOTEL,'a')]},
  {role:'assistant',content:null,tool_calls:[call({query:'IHG 免房晚',ruleIds:['chase-us-ihg-premier.anniversary-new']},'b')]},
  {role:'assistant',content:'IHG Premier 每年有一晚免房晚，券上限 50,000 积分，可加点。'}];
 const r=await runAgentTurn({history:[],question:'IHG 的免房晚怎么用？',context:{cards,events:[],day,language:'zh-CN'},request:async p=>{seen.push(p);return {message:replies[seen.length-1]};}});
 const results=r.messages.filter(m=>m.role==='tool').map(m=>JSON.parse(m.content));
 assert.ok(results[0].catalogue&&!results[0].rules.length);assert.equal(results[1].rules.length,1);assert.match(r.answer,/50,000/);
 const step=r.trace.find(t=>t.type==='tool');assert.equal(step.catalogue,'summaries');assert.equal(step.catalogueCards,results[0].catalogue.cardCount);
});

test('the live case fails an answer that names only some of the cards',async()=>{
 const c=liveCases.find(x=>x.id==='hotel-list-everything-hans'),wallet=caseWallet(c);
 assert.equal(wallet.cards.length,22);
 const named=[...cardsNamed(runWalletTool(call({query:c.question}),{...wallet,language:'zh-CN'}))].join('\n');
 const run=async answer=>(await runLiveCase(c,{chat:async()=>({content:'',tool_calls:[call({query:'酒店'})]}),turn:async({request})=>{await request({});return {answer,trace:[],tools:[],memory:{},messages:[],context:{}};}})).checks;
 assert.equal((await run(named)).coversCards,true);
 assert.equal((await run('Sapphire Reserve、Aspire、Brilliant、The Platinum Card、Venture X')).coversCards,false);
});
