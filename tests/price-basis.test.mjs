// #1334: a count of people or rooms that arrives after the prices is asked about, not calculated on a guess; and a
// follow-up on a plan or a trimmed card is answered from a tool call in the same turn.
import test from 'node:test';
import assert from 'node:assert/strict';
import {unclearPriceBasis,basisRequest} from '../src/agentContext.js';
import {agentTools} from '../src/walletAgent.js';
import {runAgentTurn} from '../src/agentSession.js';
import {chatRequest,SYSTEM} from '../src/chatProtocol.js';
import {dialogues} from '../evals/multiturn/dialogues.mjs';
import {replay,evalContext} from '../evals/multiturn/harness.mjs';
import {scoreLive,passedLive,answerRulesHold} from '../evals/multiturn/live.mjs';
const byId=id=>dialogues.find(d=>d.id===id);
const u=content=>({role:'user',content}),a=content=>({role:'assistant',content});
const flight=args=>({name:'plan_flight',args:{airline:'Delta',...args}}),stay=args=>({name:'plan_stay',args:{programme:'IHG',nights:2,...args}});
const asks=(call,question,earlier)=>!!unclearPriceBasis(call,question,earlier);

test('a count that comes after the prices, with no word for each or total, is unclear in all three languages',()=>{
 const two=flight({milesNeeded:40000,cashFare:600,cashFareCurrency:'USD',travellers:2});
 assert.deepEqual(unclearPriceBasis(two,'We are two, by the way.',[u('Delta to Rome is 40,000 miles or $600. Which is better?'),a('Checked.')]),{units:['person'],stated:{milesNeeded:40000,cashFare:600,travellers:2}});
 assert.equal(asks(flight({milesNeeded:40000,travellers:2}),'对了，是两个人去',[u('达美飞罗马要 4万 里，划算吗？'),a('已查。')]),true);
 assert.equal(asks(flight({milesNeeded:40000,travellers:3}),'係三個人去',[u('Delta 飛羅馬要 40000 里，抵唔抵？'),a('已查。')]),true);
 assert.deepEqual(unclearPriceBasis(stay({pointsPerNight:30000,rooms:2}),'Make it two rooms',[u('IHG for 2 nights at 30k per night, how?'),a('Checked.')])?.units,['room'],'"per night" is not a basis for rooms');
 assert.equal(asks(flight({milesNeeded:40000,travellers:2,pricesStatedAs:'per-traveller'}),'We are two',[u('Delta to Rome is 40000 miles.')]),true,'a basis the user never said does not settle it');
});

test('the plan runs whenever the words may settle the basis, or the prices came with the count',()=>{
 const priced=[u('Delta to Rome is 40000 miles or $600. Which is better?'),a('Checked.')],two=flight({milesNeeded:40000,travellers:2});
 for(const q of ['Two of us, 40000 each','two people, that is the total','两个人，每人都是这个价','兩個人，總共咁多','per person, and we are two'])assert.equal(asks(two,q,priced),false,q);
 assert.equal(asks(two,'We are two and it is 40000 miles',[u('Delta to Rome?'),a('Miles?')]),false,'count and price together keep the default');
 assert.equal(asks(two,'We are two',[u('Just me: Delta to Rome is 40000 miles.'),a('Checked.')]),false,'a price for one is per person');
 assert.equal(asks(flight({milesNeeded:40000,travellers:3}),'make it three',[u('Two people to Rome on Delta, 40000 miles.'),a('Checked.')]),false,'the party was already counted');
 assert.equal(asks(flight({milesNeeded:40000}),'and in May?',priced),false,'no count');
 assert.equal(asks(flight({milesNeeded:40000,travellers:1}),'only one seat',priced),false,'one person');
 assert.equal(asks(flight({travellers:2}),'We are two',priced),false,'no price in the call');
 assert.equal(asks(flight({milesNeeded:99000,travellers:2}),'We are two',priced),false,'a number the user never said is not this check');
 assert.equal(asks({name:'choose_card',args:{travellers:2,milesNeeded:40000}},'We are two',priced),false,'plans only');
 assert.equal(asks(two,'the first one',[...priced,u('We are two'),a('Is 40000 miles per person or the total?')]),false,'asked once, never twice');
});

test('every party-followup dialogue but the unclear one still runs its plan',()=>{
 for(const d of dialogues.filter(d=>d.kind==='party-followup')){
  const earlier=d.turns.flatMap(t=>[u(t.user),a(t.answer)]),call=d.expect.ask?{name:d.bad[0].call[0],args:d.bad[0].call[1]}:{name:d.expect.tool,args:d.expect.args};
  assert.equal(asks(call,d.question,earlier),!!d.expect.ask,d.id);
 }
});

const QUESTION='Are the miles and the fare per person, or the total for both of you?';
function scripted(d,replies,seen=[]){let i=0;return async payload=>{seen.push(payload);return {message:replies[i++]??a(QUESTION)};};}
const planCall=(name,args)=>({role:'assistant',content:'',tool_calls:[{id:'p1',type:'function',function:{name,arguments:JSON.stringify(args)}}]});

test('the loop replaces a guessed plan call with the question: no tool runs and the instruction leaves the chat',async()=>{
 const d=byId('party-unclear-ask-en'),seen=[];
 for(const {call:[name,args]} of d.bad.slice(0,3)){
  seen.length=0;
  const {finalResult:r}=await replay(d,{finalRequest:scripted(d,[planCall(name,args)],seen)});
  assert.equal(r.answer,QUESTION);assert.deepEqual(r.tools,[]);
  assert.deepEqual(r.trace.map(t=>t.type),['model','price-basis','model','grounding']);
  assert.equal(seen.length,2);assert.equal(seen[1].final,true,'the second request may call no tool');
  assert.equal(chatRequest(seen[1]).toolChoice,'none');
  assert.equal(seen[1].messages.at(-1).content,basisRequest({units:['person']}));
  assert.ok(!JSON.stringify(r.messages).includes('Do not calculate or plan'));
  assert.ok(!r.messages.some(m=>m.tool_calls?.some(c=>c.id==='p1')));
 }
});

test('the question may repeat the prices the user gave, and nothing else',async()=>{
 const d=byId('party-unclear-ask-en'),[name,args]=d.bad[0].call,run=answer=>replay(d,{finalRequest:scripted(d,[planCall(name,args),a(answer),a(answer)])});
 assert.equal((await run('Are the 75000 miles and $1200 per person, or the total?')).finalResult.trace.at(-1).passed,true);
 await assert.rejects(()=>run('Is 150000 miles the total?'),/answer_not_grounded/,'a multiplied figure is not the user\'s');
});

test('hosted mode: the wallet is never asked to run the guessed plan',async()=>{
 const history=[u('Delta to Rome is 40000 miles or $600. Which is better?'),a('Checked.')];
 const r=await runAgentTurn({history,question:"It's for two",context:evalContext,remoteTools:new Set(['plan_flight']),request:scripted(null,[planCall('plan_flight',{airline:'Delta',milesNeeded:40000,travellers:2})])});
 assert.equal(r.pending,undefined);assert.equal(r.answer,QUESTION);
 const clear=await runAgentTurn({history,question:"It's for two, that price each",context:evalContext,remoteTools:new Set(['plan_flight']),request:scripted(null,[planCall('plan_flight',{airline:'Delta',milesNeeded:40000,travellers:2})])});
 assert.equal(clear.pending.calls[0].function.name,'plan_flight');
});

test('live scoring: a held call passes only with a question; a call that ran still fails',()=>{
 const d=byId('party-unclear-ask-en'),[name,args]=d.bad[0].call,passed=(calls,answer)=>passedLive(scoreLive(d,calls,true,answer));
 assert.equal(passed([{name,args,held:true}],QUESTION),true);
 assert.equal(passed([{name,args,held:true}],'150000 miles for two.'),false);
 assert.equal(passed([{name,args}],QUESTION),false);
});

test('rental targets: the trip is kept by the answer or by the country of the rental call, and "no record of cover" is not "no cover"',()=>{
 const rules=byId('rental-added-hans').answerRules,hant=byId('rental-added-hant').answerRules,rental=args=>[{name:'choose_card',args:{category:'car-rental',...args}}];
 assert.equal(answerRulesHold(rules,'刷 Sapphire Reserve。',rental({country:'JP'})).keepsTrip,true);
 assert.equal(answerRulesHold(rules,'刷 Sapphire Reserve。',rental({})).keepsTrip,false,'neither names nor carries the trip');
 assert.equal(answerRulesHold(rules,'刷 Sapphire Reserve。',rental({country:'US'})).keepsTrip,false,'another country is not the trip');
 assert.equal(answerRulesHold(rules,'日本租车刷 Sapphire Reserve。').keepsTrip,true);
 assert.equal(answerRulesHold(rules,'其他卡目前没有保障记录。').recordOnly,true);
 assert.equal(answerRulesHold(hant,'其餘卡目前冇保障記錄。').recordOnly,true);
 assert.equal(answerRulesHold(rules,'其他卡没有租车保障。').recordOnly,false);
 assert.equal(answerRulesHold(hant,'其餘卡冇租車保障。').recordOnly,false);
});

test('the prompt says earlier answers are shown without their tool calls and routes plan follow-ups to the same plan tool',()=>{
 const system=chatRequest({messages:[u('hi')]}).messages[0].content;
 assert.match(system,/earlier answers without the tool calls behind them, so an earlier answer is not a pattern to copy/);
 assert.match(agentTools.find(t=>t.function.name==='convert_points').function.description,/One call without partner already returns every recorded partner/);
 assert.match(SYSTEM,/call the tool in this turn before answering, however many turns back it was discussed .* never an amount from memory and never only that a record exists/);
 assert.ok(SYSTEM.includes('For a flight, stay or trip planned earlier in this chat'));
 assert.match(SYSTEM,/a change to one part of the plan .* is the same plan, so call the same plan tool again in this turn/);
 // The examples are not the eval's own wordings, so a pass there is not recall of the prompt.
 const rule=SYSTEM.slice(SYSTEM.indexOf('For a flight, stay or trip planned earlier in this chat'));
 for(const d of dialogues.filter(d=>d.kind==='stay-followup'))assert.ok(!rule.includes(d.question)&&!rule.includes(d.expect.args.programme),d.id);
});
