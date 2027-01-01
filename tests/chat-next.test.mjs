// #1646, #1647: the credits drawn under an answer are the ones it names, their state is the wallet's own mark, and the next
// questions follow from what the answer showed. Synthetic cards only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {resultOf,resultsFor,addResult,early} from '../src/chatResults.js';
import {nextQuestions} from '../src/nextQuestions.js';
import {queryCredits} from '../src/creditQuery.js';
import {chooseCard} from '../src/cardDecision.js';
import {creditTasks,taskMark,beforeUsed,dismissKey} from '../src/personalBenefits.js';
import {namedForTools} from '../src/walletSummary.js';
import {cardMentionIndex} from '../src/cardMentions.js';
import {cleanTurns} from '../src/chatStore.js';

const day='2026-12-31',card=(id,bank,name)=>({id,bank,region:'US',name,tail:'1111',currency:'USD'});
const cards=[card('gold','Amex US','American Express Gold Card'),card('csr','Chase','Chase Sapphire Reserve')],index=cardMentionIndex(cards),tools=namedForTools(cards);
const mark=(task,status)=>({schema:1,id:'e-'+task.ruleId,key:task.key,status,at:day+'T01:00:00.000Z',revisionId:task.revisionId});
const credits=(events=[])=>resultOf('query_credits',queryCredits({},{cards:tools,events,day}));
const choice=args=>resultOf('choose_card',chooseCard({category:'dining',amount:100,currency:'USD',...args},{cards:tools,events:[],day,pointValues:[]}));
const gold=creditTasks(cards,day).filter(t=>t.cardId==='gold');

test('only the credits an answer names are drawn, and only open ones',()=>{
 const all=credits(),item=all.items.find(i=>i.title===gold[0].title);
 assert.ok(item&&all.items.length>1);
 for(const name of item.names)assert.deepEqual(resultsFor([all],`American Express Gold Card: ${name}`,cards,index)[0].items.map(i=>i.title),[item.title],name);
 assert.deepEqual(resultsFor([all],'American Express Gold Card has nothing left.',cards,index),[]);
 assert.deepEqual(resultsFor([all],item.title,cards,index),[],'a title without its card may be another card\'s');
 assert.ok(!credits([mark(gold[0],'used')]).items.some(i=>i.title===item.title&&i.card===item.card),'a used credit is not open');
 assert.deepEqual(early([all]),[],'the list waits for the text');
});

test('drawn credits match a task on the Credits page, with its limit and date',()=>{
 const tasks=creditTasks(cards,day);
 for(const i of credits().items){const task=tasks.find(t=>t.title===i.title&&t.period.end===i.end);assert.ok(task,i.title);assert.equal(task.limit,i.limit,i.title);assert.equal(task.currency,i.currency,i.title);}
});

test('a list of credits is stored with its turn; a damaged one is dropped and the text stays',()=>{
 const [r]=resultsFor([credits()],`American Express Gold Card: ${gold[0].title}`,cards,index),turn=x=>[{role:'user',content:'q'},{role:'assistant',content:'a',tools:[],results:[x]}];
 assert.equal(cleanTurns(JSON.parse(JSON.stringify(turn(r))))[1].results[0].items[0].title,r.items[0].title);
 for(const bad of [{...r,items:[]},{...r,items:[{...r.items[0],end:'soon'}]},{...r,items:[{...r.items[0],title:{}}]},{...r,v:2}])assert.equal(cleanTurns(turn(bad))[1].results,undefined);
});

test('next questions follow from the result, at most three, in each language',()=>{
 const ask=(results,extra={})=>nextQuestions(results,{cards,events:[],day,...extra});
 assert.deepEqual(ask([]),[]);
 assert.deepEqual(ask([choice()],{language:'en-US'}).map(q=>q.text),['Which credits are left on my American Express Gold Card this period?','Is it still the best card if I pay abroad?','And for groceries?']);
 for(const language of ['zh-CN','zh-TW','en-US']){const rows=[ask([choice()],{language}),ask([credits()],{language})].flat();assert.ok(rows.length>=4);for(const q of rows)assert.ok(q.text&&!/undefined|\{0\}/.test(q.text),q.text);}
 const first=ask([choice()])[0].text;assert.ok(!ask([choice()],{asked:[first]}).some(q=>q.text===first),'not offered twice in one chat');
 assert.ok(!ask([choice({country:'JP'})]).some(q=>q.key==='abroad'),'already about abroad');
 assert.ok(!ask([choice()],{events:gold.map(t=>mark(t,'used'))}).some(q=>q.key==='left'),'nothing left to ask about');
 assert.ok(!ask([choice()],{cards:cards.slice(0,1)}).some(q=>q.key==='buy'),'one card leaves no choice');
 assert.ok(!ask(addResult([choice()],choice({category:'supermarket'}))).some(q=>/超市|餐厅/.test(q.text)),'no purchase asked twice');
});

test('a credit question names an open credit, and others only when another card has one ending',()=>{
 const [r]=resultsFor([credits()],`American Express Gold Card: ${gold[0].title}`,cards,index);
 assert.ok(nextQuestions([r],{cards,events:[],day}).find(q=>q.key==='how').text.includes(r.items[0].title));
 assert.ok(!nextQuestions([r],{cards,events:creditTasks(cards,day).filter(t=>t.title===r.items[0].title).map(t=>mark(t,'used')),day}).some(q=>q.key==='how'&&q.text.includes(r.items[0].title)));
 assert.ok(!nextQuestions([r],{cards:cards.slice(0,1),events:[],day}).some(q=>q.key==='others'));
});

const lookup=(held,events=[])=>resultOf('query_credits',queryCredits({},{cards:namedForTools(held),events,day}));
const drawn=(held,answer,events)=>resultsFor([lookup(held,events)],answer,held,cardMentionIndex(held)).flatMap(r=>r.items).map(i=>i.card.replace(/^.*(Gold|Platinum|Reserve).*$/,'$1')+': '+i.names.at(-1));

test('each credit goes with the card it is said of',()=>{
 const held=[cards[0],card('plat','Amex US','The Platinum Card')];
 assert.deepEqual(drawn(held,'Your American Express Gold Card has the Uber Cash. The Platinum Card (US) has the Resy credit.').sort(),['Gold: $120 Uber Cash','Platinum: '+lookup(held).items.find(i=>/Platinum/.test(i.card)&&/Resy/.test(i.title)).names.at(-1)].sort());
 assert.deepEqual(drawn(held,'**American Express Gold Card**\n- Resy Credit\n- Uber Cash\n').sort(),['Gold: $100 Resy Credit','Gold: $120 Uber Cash']);
 assert.deepEqual(drawn(held,'The Uber Cash on your American Express Gold Card ends today.'),['Gold: $120 Uber Cash']);
 assert.deepEqual(drawn(held,'Use your American Express Gold Card for dining: it earns 4x. Nothing is left on it.'),[],'an ordinary word is not a title');
 const three=[...held,cards[1]];
 for(const answer of ['Use the Uber Cash on your American Express Gold Card and the Resy Credit on The Platinum Card (US).','American Express Gold Card has 4x.\n\nThe Platinum Card (HK)\n- Resy Credit','American Express Gold Card has 4x.\n\nDelta SkyMiles Reserve American Express Card\n- Resy Credit'])assert.deepEqual(drawn(three,answer),[],answer);
 const first='Start with your American Express Gold Card, which ends today.\n\n';
 for(const answer of [first+'1. **American Express Gold Card**\n- Points\n\n2. **The Platinum Card**\n- Resy Credit',first+'- The Platinum Card:\n- Resy Credit',first+'| | American Express Gold Card | The Platinum Card |\n|---|---|---|\n| Resy Credit | - | $100 |',first+'**Amex Plat**\n- Resy Credit',first+'- Hilton Honors Aspire Card\n  - Resy Credit','Your American Express Gold Card is fine; your other card has the Resy Credit.'])assert.deepEqual(drawn(three,answer),[],answer);
 assert.deepEqual(drawn(three,'**American Express Gold Card**\n- Uber Cash: add your Gold card to Uber\n- Resy Credit').sort(),['Gold: $100 Resy Credit','Gold: $120 Uber Cash']);
 assert.deepEqual(drawn(three,'**American Express Gold Card**\n- Uber Cash…\n\n**Platinum**\n- Resy Credit\n- Uber Cash'),['Gold: $120 Uber Cash'],'a bare tier ends the list above it');
 assert.deepEqual(drawn(three,'- American Express Gold Card\n  - Uber Cash\n  - Resy Credit').sort(),['Gold: $100 Resy Credit','Gold: $120 Uber Cash']);
});

test('two cards of one product get no list: a tap could mark the other one',()=>{
 const two=[cards[0],{...cards[0],id:'gold-2',tail:'2222'}];
 assert.deepEqual(drawn(two,'American Express Gold Card: Uber Cash'),[]);
 assert.ok(!nextQuestions([choice()],{cards:two,events:[],day}).some(q=>q.key==='left'));
});

test('undo gives back the mark the user had made',()=>{
 const task=gold[0],at=n=>`2026-12-31T0${n}:00:00.000Z`,ev=(n,status,extra={})=>({schema:1,id:'u'+n,key:task.key,status,at:at(n),revisionId:task.revisionId,...extra});
 for(const status of ['unused','skipped']){const events=[ev(1,status),ev(2,'used')];assert.equal(taskMark(task,events,day).status,'used');assert.equal(beforeUsed(task,events,day).status,status);}
 assert.equal(beforeUsed(task,[ev(1,'used'),ev(2,'used')],day).status,'unknown');assert.equal(beforeUsed(task,[],day).status,'unknown');
 const usage={amount:3,currency:'USD'};assert.deepEqual(beforeUsed(task,[ev(1,'partial',{usage}),ev(2,'used')],day),{status:'partial',details:{usage}});
});

test('two lookups in one turn are one list, and visits are not money',()=>{
 const all=lookup(cards),part=n=>({...all,items:all.items.slice(...n)}),merged=addResult([part([0,3])],part([2,6]));
 assert.equal(merged.length,1);assert.equal(merged[0].items.length,6);
 const visits=resultOf('query_credits',{groups:{unknownStatus:[{card:'X',title:'Lounge',uses:2,publicLimit:null,currency:'USD',cycle:{start:day,end:day}}]}});
 assert.equal(visits.items[0].uses,true);assert.equal(visits.items[0].limit,2);
});

test('a question names the card as the tools do and skips credits no longer tracked',()=>{
 const mine=[{...cards[0],name:"Mom's Gold 1234",productId:'amex-us-us-american-express-gold-card'},cards[1]];
 for(const q of nextQuestions([choice()],{cards:mine,events:[],day}))assert.doesNotMatch(q.text,/Mom|1234/);
 const dismissed=gold.map((t,i)=>({schema:1,id:'d'+i,key:dismissKey('gold',t.ruleId),status:'dismissed',at:day+'T01:00:00.000Z',revisionId:null}));
 assert.ok(!nextQuestions([choice()],{cards,events:dismissed,day}).some(q=>q.key==='left'));
});

test('a longer list says how many are left out',()=>{
 const all=lookup(cards),answer=all.items.map(i=>`${i.card}: ${i.names.at(-1)}`).join('\n'),[r]=resultsFor([all],answer,cards,index);
 assert.ok(all.items.length>8);assert.equal(r.items.length,8);assert.equal(r.more,all.items.length-8);
 assert.equal(cleanTurns([{role:'user',content:'q'},{role:'assistant',content:'a',tools:[],results:[r]}])[1].results[0].more,r.more);
});
