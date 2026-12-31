// #1644, #1645: the comparison drawn beside an answer says what the tool said, and only beside an answer that agrees with it.
// Synthetic cards only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {resultOf,addResult,resultsFor,cleanResults,nextStep,stepResult,heldFor,NO_STEPS,MAX_RESULTS} from '../src/chatResults.js';
import {quickChoice} from '../src/purchaseChoice.js';
import {chooseCard} from '../src/cardDecision.js';
import {namedForTools} from '../src/walletSummary.js';
import {cardMentionIndex} from '../src/cardMentions.js';
import {cleanTurns} from '../src/chatStore.js';

const card=(id,bank,name)=>({id,bank,region:'US',name,tail:'1111',currency:'USD'});
const cards=[card('gold','Amex US','American Express Gold Card'),card('csr','Chase','Chase Sapphire Reserve'),card('cfu','Chase','Chase Freedom Unlimited')];
const wallet={cards:namedForTools(cards),events:[],day:'2026-12-31',pointValues:[]},index=cardMentionIndex(cards);
const choose=args=>chooseCard(args,wallet),dining=resultOf('choose_card',choose({category:'dining',amount:100,currency:'USD'}));

test('a drawn choice has the tool\'s own figures, as Overview shows them',()=>{
 const raw=choose({category:'dining',amount:100,currency:'USD'});
 assert.equal(dining.view.card,raw.choice.card);assert.equal(dining.view.value,raw.choice.value);assert.equal(dining.view.earn.reward,raw.rows[0].earn.reward);
 assert.deepEqual(dining.view.others.map(o=>o.card),raw.rows.slice(1).map(r=>r.card));
 assert.deepEqual(dining.view.others.map(o=>o.value),[raw.rows[1].valueAtPointValue,raw.rows[2].earn.reward]);
 assert.deepEqual(dining.view,quickChoice({category:'dining',amount:100,currency:'USD'},{...wallet,marketDefaults:raw.choice.pointValue?.basis==='default'}));
 assert.equal(dining.compared,3);
});

test('only a choice that names a card is drawn',()=>{
 for(const [name,raw] of [['query_credits',choose({category:'dining',currency:'USD'})],['choose_card',null],['choose_card',{error:'x'}],['choose_card',{tool:'choose_card',needsDates:true}],['choose_card',chooseCard({category:'dining'},{...wallet,cards:[]})]])assert.equal(resultOf(name,raw),null);
});

test('a purchase asked again replaces its result; another one is added, up to the limit',()=>{
 const more=resultOf('choose_card',choose({category:'dining',amount:50,currency:'USD'})),gas=resultOf('choose_card',choose({category:'gas',currency:'USD'}));
 assert.deepEqual(addResult(addResult([dining],gas),more),[more,gas]);
 let list=[];for(const category of ['dining','gas','flight','hotel','other'])list=addResult(list,{type:'choice',purchase:{category}});
 assert.equal(list.length,MAX_RESULTS);assert.equal(list.at(-1).purchase.category,'other');
});

test('an answer that names another card gets no comparison that disagrees with it',()=>{
 for(const answer of ['Use **Amex Gold**.','餐厅用 American Express Gold Card。'])assert.deepEqual(resultsFor([dining],answer,cards,index),[dining],answer);
 for(const answer of ['Use Chase Sapphire Reserve: the Gold is over its cap.','I am not sure.'])assert.deepEqual(resultsFor([dining],answer,cards,index),[],answer);
 assert.equal(heldFor(cards,dining.view.others[0].card,'US').id,'csr','a name the tools use finds the wallet\'s card');
});

test('a result is stored with its turn, and an unreadable one leaves the text',()=>{
 const turn=results=>[{role:'user',content:'q'},{role:'assistant',content:'a',tools:[],results}];
 const stored=JSON.parse(JSON.stringify(cleanTurns(turn([dining]))));
 assert.deepEqual(cleanTurns(stored)[1].results,[JSON.parse(JSON.stringify(dining))]);
 const broken=edit=>{const r=structuredClone(dining);edit(r);return r;};
 for(const bad of [null,{},broken(r=>{r.v=2}),broken(r=>{r.view.earn=null}),broken(r=>{r.view.others=[{}]}),broken(r=>{r.view.card={}}),broken(r=>{r.view.sources[0].url='javascript:alert(1)'}),broken(r=>{r.view.sources[0].title='x'.repeat(20000)})])
  assert.deepEqual(cleanTurns(turn([bad]))[1],{seq:1,role:'assistant',content:'a',tools:[]});
 assert.deepEqual(cleanResults('x'),[]);
 assert.equal(cleanTurns([{role:'user',content:'q',results:[dining]}])[0].results,undefined,'the user\'s own words carry none');
});

test('steps tick only what ran, once each',()=>{
 const run=[{phase:'thinking'},{phase:'tool',name:'find_benefits'},{phase:'tool',name:'find_benefits'},{phase:'thinking'}].reduce(nextStep,NO_STEPS);
 assert.deepEqual(run,{done:[{name:'find_benefits'}],now:{phase:'thinking'}});
 const compared=nextStep(stepResult(nextStep(NO_STEPS,{phase:'tool',name:'choose_card'}),dining),{phase:'thinking'});
 assert.equal(compared.done[0].result,dining);
 const echoed=[{phase:'tool',name:'choose_card'},{phase:'thinking'}].reduce(nextStep,compared);
 assert.deepEqual(echoed.done,compared.done,'the gateway naming the same tool again adds no step');
});
