// #1529: "what hotel benefits do I have" on a wallet of 20+ cards. More than twelve matches come back as a catalogue of all
// of them by card, and ruleIds reads the full text. Offline, synthetic wallets of public products.
import test from 'node:test';
import {renderBenefitAnswer} from '../src/creditAnswer.js';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {agentTools,runWalletTool,runWalletToolAsync,validateToolCall} from '../src/walletAgent.js';
import {benefitCatalogue,CATALOGUE_CHARS,FULL_RULES,MAX_RULE_IDS} from '../src/benefitCatalogue.js';
import {topicItems,reduceToolResult} from '../src/conversationState.js';
import {runAgentTurn} from '../src/agentSession.js';
import {answerGrounding} from '../src/answerGrounding.js';
import {MAX_MESSAGE_CHARS} from '../src/chatProtocol.js';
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
 // Naming every held card would also score 100%, so no call may do that.
 assert.ok(r.rows.every(x=>x.named<x.wallet),JSON.stringify(r.rows.filter(x=>x.named>=x.wallet)));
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

test('the catalogue tells the model a list needs no full rules, and one benefit\'s conditions do (#1636)',()=>{
 const {note}=find(HOTEL).catalogue;
 assert.match(note,/answer now from them and do not read the rules with ruleIds/);assert.match(note,/how a particular benefit works or for its conditions, read that rule in full with ruleIds first/);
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
 // A slip in the ids still gets an answer: a revision string, too many ids, or none.
 assert.equal(find({query:'IHG',ruleIds:[r.rules[0].revision]}).rules.length,1);
 const ids=find(HOTEL).catalogue.cards.flatMap(c=>c.items.map(x=>x.id)).slice(0,13),many=find({query:'酒店',ruleIds:ids});
 assert.equal(many.rules.length,MAX_RULE_IDS);assert.deepEqual(many.notReadRuleIds,ids.slice(MAX_RULE_IDS));
 assert.ok(find({...HOTEL,ruleIds:[]}).catalogue);
 for(const bad of ['x',[1],['A B']])assert.throws(()=>validateToolCall(call({query:'x',ruleIds:bad})),/invalid_arguments/);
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

test('the topic index follows the answer: one item per card, one per rule for a named card, rules read by id first',()=>{
 const result=find(HOTEL),items=topicItems({name:'find_benefits',result},cards),named=find({query:'benefits',cardName:'Sapphire Reserve'});
 assert.equal(items.length,result.catalogue.cards.length);assert.ok(items.every(i=>i.card&&!i.rule));
 assert.equal(topicItems({name:'find_benefits',result:named},cards)[0].rule,'rule.'+named.catalogue.cards[0].items[0].id);
 const listed=reduceToolResult({},{name:'find_benefits',args:HOTEL,result},{cards}),args={query:'IHG',ruleIds:['chase-us-ihg-premier.anniversary-new']};
 const read=reduceToolResult(listed,{name:'find_benefits',args,result:find(args)},{cards,appendItems:true});
 assert.equal(read.topics.items[0].rule,'rule.chase-us-ihg-premier.anniversary-new');
});

test('a question that also asks about foreign fees gets the whole list too',()=>{
 const r=find({query:'酒店权益 境外手续费'});
 assert.ok(r.foreignTransactionFees);assert.ok(r.catalogue.cards.some(c=>c.card==='IHG Premier'));assert.equal(r.totalMatches,find({query:'酒店权益'}).totalMatches);
});

test('a fee question fits one message on a large wallet, with any filter, and keeps every card\'s rate',()=>{
 const cobrand=Object.values(set.wallets['cobrand-30']).map(toCard);
 for(const wallet of [cards,cobrand,everyCard])for(const language of ['zh-CN','en-US'])for(const filter of [{},{category:'membership'},{category:'hotel-service'},{category:'lounge'},{scenarioId:'hotel-stay'},{scenarioId:'airport'}])for(const query of ['酒店权益 境外手续费','lounge 休息室 foreign transaction fee']){
  const r=find({query,...filter},{cards:wallet,language}),size=JSON.stringify(r).length;
  assert.ok(size<=MAX_MESSAGE_CHARS,`${wallet.length} cards ${language} ${query} ${JSON.stringify(filter)}: ${size}`);
  assert.equal(r.foreignTransactionFees.cards.length,wallet.length);
  assert.ok(r.foreignTransactionFees.cards.every(c=>c.status==='no-record'||typeof c.rate==='number'));
 }
});

test('an answer may cite the link of a shortened fee record',()=>{
 const r=find({query:'境外手续费'}),fee=r.foreignTransactionFees.cards.find(c=>c.name==='Sapphire Reserve');
 assert.match(fee.url,/^https:/);assert.equal(fee.rule,undefined);
 const grade=answerGrounding(`Sapphire Reserve 的境外交易手续费是 ${fee.rate}%。[来源](${fee.url})`,[r],{contextText:day});
 assert.ok(grade.passed,JSON.stringify(grade.issues));
});

test('a filter with no matching word is not presented as the matches, and points to the right cards',()=>{
 const r=find({query:'Global Entry',scenarioId:'travel'});
 assert.match(r.catalogue.note,/No word of the query matched/);assert.ok(r.suggestions);
 assert.ok(r.possiblyRelated.cards.some(c=>c.items.some(x=>x.id==='chase-us-sapphire-reserve.global-entry')));
});

test('when the judge rejects the matches it reads what the words found outside the filter, and only a yes keeps that',async()=>{
 const run=replies=>{let asked=0;const judge={question:'Global Entry',maxCalls:2,used:0,complete:async()=>replies[asked++]};return runWalletToolAsync(call({query:'Global Entry',category:'lounge'}),{cards,events:[],day,judge}).then(r=>({r,asked}));};
 const kept=await run(['{"answers":[]}','{"answers":[1]}']);
 assert.equal(kept.asked,2);assert.deepEqual(kept.r.rules,[]);assert.equal(kept.r.unknownSubject,undefined);assert.ok(kept.r.possiblyRelated.cards.length);
 const none=await run(['{"answers":[]}','{"answers":[]}']);assert.ok(none.r.unknownSubject);assert.equal(none.r.possiblyRelated,undefined);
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
 assert.equal((await run('只有 IHG Premier 有。以下卡没有酒店权益：\n- '+named.replaceAll('\n','\n- '))).coversCards,false);
 assert.equal((await run('Sapphire Reserve、Aspire、Brilliant、The Platinum Card、Venture X')).coversCards,false);
 // A remark about the other cards before the list must not remove the list (seen on the hosted version, 2026-12-28).
 const list='\n\n- '+named.replaceAll('\n','\n- ');
 assert.equal((await run('你的酒店权益在 13 张卡上（其余卡没有匹配到酒店权益记录）。以下是公开规则：'+list)).coversCards,true);
 assert.equal((await run('**以下卡没有酒店权益：**'+list)).coversCards,false);
 assert.equal((await run(named.replaceAll('\n','、')+'没有酒店权益。')).coversCards,false);
 for(const opener of ['你有 13 张卡有酒店权益（其余卡没有匹配到酒店权益记录）：','以下卡没有酒店权益：\n- Gold\n- Blue Cash Everyday\n\n**有酒店权益的卡**','其余 9 张没有匹配到酒店权益，这 13 张有：'])assert.equal((await run(opener+list)).coversCards,true,opener);
 for(const heading of ['**没有酒店权益的卡**','### 没有酒店权益的卡'])assert.equal((await run(heading+list)).coversCards,false,heading);
 assert.equal((await run('以下卡没有酒店权益：\n'+named.split('\n').map((x,n)=>`${n+1}. ${x}`).join('\n'))).coversCards,false);
});

test('find_benefits needs a query or ids: ids alone read those rules (#1642)',()=>{
 const ids=['chase-us-ihg-premier.anniversary-new'];
 assert.equal(find({ruleIds:ids}).rules.length,1);
 for(const args of [{},{ruleIds:[]},{category:'membership'}])assert.throws(()=>validateToolCall(call(args)),e=>e.message==='invalid_arguments'&&e.refusal.field==='query'&&e.refusal.rule==='missing');
});

test('the list in code keeps to the lookups made for the use asked about, and is null with none (#1642)',()=>{
 const hotel={query:'酒店 会籍',scenarioId:'hotel-stay'},wide={query:'会员 membership',category:'membership'};
 const text=renderBenefitAnswer([find(wide),wide,find(hotel),hotel],'我有哪些酒店福利和会籍？'),alone=renderBenefitAnswer([find(hotel),hotel],'我有哪些酒店福利和会籍？');
 assert.equal(text,alone);assert.match(text,/^- /m);assert.match(text,/不一定完整/);
 assert.ok(renderBenefitAnswer([find(wide),wide],'会员？'));
 assert.equal(renderBenefitAnswer([{tool:'list_cards'},{}],'x'),null);
 const cover={query:'rental car 租车',category:'protection'};assert.equal(renderBenefitAnswer([find(cover),cover],'租车有保险吗？'),null,'coverage is never answered with a list');
 const plain={query:'rental car insurance coverage'},ids={ruleIds:['chase-us-sapphire-reserve.rental']};
 assert.equal(renderBenefitAnswer([find(plain),plain],'Does my Gold Card cover a rental car?'),null);
 assert.equal(renderBenefitAnswer([find(plain),plain],'Rental car?'),null,'mostly protections, whatever the question says');
 assert.equal(renderBenefitAnswer([find(ids),ids],'租车怎么用？'),null,'protections read by id');
 // A counts-level catalogue has no titles, only how many; a card whose only matches are protections is not shown as having none.
 const counts={catalogue:{level:'counts',cards:[{card:'A',region:'US',count:7},{card:'B',region:'US',count:3}]}};
 assert.match(renderBenefitAnswer([counts,{query:'福利'}],'我有什么福利？'),/\*\*A\*\* · 7 项[\s\S]*\*\*B\*\* · 3 项/);
 const mixed={asOf:day,catalogue:{level:'summaries',cards:[{card:'A',region:'US',count:4,items:['a','b','c','d'].map(x=>({id:'x.'+x,title:'Perk '+x}))},{card:'B',region:'US',count:1,items:[{id:'chase-us-sapphire-reserve.rental',title:'Rental'}]}]}};
 for(const [q,said] of [['旅行福利？',/没有列出不等于没有保障/],['我這張卡有什麼旅行福利？',/沒有列出不等於沒有保障/],['My travel perks?',/does not mean not covered/]]){
  const text=renderBenefitAnswer([mixed,{query:'travel'}],q);
  assert.match(text,/Perk d/);assert.doesNotMatch(text,/\*\*B\*\*|Rental/);assert.match(text,said);
 }
 const none={query:'zzqx',scenarioId:'hotel-stay'};assert.equal(renderBenefitAnswer([find(none),none],'x'),null,'matches by filter alone are not the answer');
});
