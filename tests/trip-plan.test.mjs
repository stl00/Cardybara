// #183: a whole-trip question (flight + hotel stay + what covers me) uses plan_flight, query_credits and
// find_protections in one round, with the same date words, and the answer is checked against all three results.
// A scripted model drives the real agent loop; no network and no live model.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runAgentTurn,AGENT_TARGET} from './helpers/agent-target.mjs';
import {SYSTEM} from '../src/chatProtocol.js';
import {planResults} from '../src/creditClaims.js';
import {renderCreditAnswers} from '../src/creditAnswer.js';

const cards=JSON.parse(readFileSync(new URL('./fixtures/wallet-products.json',import.meta.url))).cards;
const context={cards,events:[],day:'2026-11-10'};
const call=(name,args,id)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
const toolResults=messages=>messages.filter(m=>m.role==='tool').map(m=>JSON.parse(m.content));

// Synthetic whole-trip questions. Award price and points are the user's own stated numbers.
const TRIPS=[
 {lang:'zh-Hans',question:'12月20日到27日坐达美飞东京，机票要80000里程，我有60000点，住凯悦，怎么付最好？有什么保障？',when:'12月20日到27日',route:'飞东京',
  flight:(row,dates)=>`${dates.start} 至 ${dates.end}（日期是推定的）。航班：奖励座位和里程价格无法查询。${row.programme} 转 ${row.partner}，需要 ${n(row.toReachMiles.spend)} 点，还差 ${n(row.shortfall.pointsShort)} 点。`,
  cover:found=>'保障：'+found.map(c=>c.name+'（'+c.coverageTypes.join('、')+'）').join('；')+'。以各卡的保障指南为准，这不是保险建议；没有记录的卡是未找到记录，不是没有保障。'},
 {lang:'zh-Hant',question:'12月20日到27日搭達美飛東京，機票要80000哩，我有60000點，住凱悅，怎麼付比較好？有什麼保障？',when:'12月20日到27日',route:'飛東京',
  flight:(row,dates)=>`${dates.start} 至 ${dates.end}（日期是推定的）。航班：獎勵座位和哩程價格無法查詢。${row.programme} 轉 ${row.partner}，需要 ${n(row.toReachMiles.spend)} 點，還差 ${n(row.shortfall.pointsShort)} 點。`,
  cover:found=>'保障：'+found.map(c=>c.name+'（'+c.coverageTypes.join('、')+'）').join('；')+'。以各卡的保障指南為準，這不是保險建議；沒有記錄的卡是未找到記錄，不是沒有保障。'},
 {lang:'en',question:'Flying Delta to Tokyo Dec 20-27 (the award is 80,000 miles and I have 60,000 points) and staying at a Hyatt — how should I pay and what covers me?',when:'Dec 20-27',route:'to Tokyo',
  flight:(row,dates)=>`Dates ${dates.start} to ${dates.end} (assumed year). Award seats and award prices could not be checked. ${row.programme} to ${row.partner}: you need ${n(row.toReachMiles.spend)} points and are ${n(row.shortfall.pointsShort)} short.`,
  cover:found=>'Cover: '+found.map(c=>c.name+' ('+c.coverageTypes.join(', ')+')').join('; ')+'. Each card\'s guide to benefits controls; this is not insurance advice. A card with no record is not found, not uncovered.'},
];
const n=x=>x.toLocaleString('en-US');
const tripCalls=t=>[
 call('plan_flight',{airline:t.lang==='en'?'Delta':t.lang==='zh-Hans'?'达美':'達美',route:t.route,when:t.when,destination:'JP',milesNeeded:80000,points:60000},'flight'),
 call('query_credits',{use:'hotel',when:t.when,destination:'JP'},'hotel'),
 call('find_protections',{},'cover'),
];
// The answer a well-behaved model writes: every number is copied from a tool result, in the fixed order.
function composeAnswer(t,results){
 const [flight,hotel,cover]=results;
 const row=flight.transfers.programmes.flatMap(g=>g.partners.map(p=>({...p,programme:g.programme}))).find(r=>r.toReachMiles&&r.shortfall);
 assert.ok(row,'the synthetic wallet has a published route to the airline');
 const credits=renderCreditAnswers(planResults([flight.credits,hotel]),t.question,{});
 return [t.flight(row,flight.dates),credits,t.cover(cover.cards.filter(c=>c.status==='found'))].join('\n\n');
}
function scripted(t,answers){
 const requests=[];let step=0;
 const request=async payload=>{
  requests.push(payload);step++;
  if(step===1)return {message:{role:'assistant',content:'',tool_calls:tripCalls(t)}};
  const content=answers[step-2](toolResults(payload.messages));
  return {message:{role:'assistant',content}};
 };
 return {request,requests};
}

test('the system prompt routes a whole-trip question to all three tools with the same date words',()=>{
 assert.match(SYSTEM,/whole-trip question/);
 assert.match(SYSTEM,/plan_flight for the flight, query_credits with use hotel for the stay, and find_protections/);
 assert.match(SYSTEM,/same date words verbatim/);
 // The flight-only rule no longer forbids a hotel query_credits call in the same turn.
 assert.doesNotMatch(SYSTEM,/do not call convert_points or query_credits for the same question/);
 assert.match(SYSTEM,/Award seats were not checked|award seats were not checked/);
});

for(const t of TRIPS){
 test(`${t.lang}: a whole-trip question runs flight, hotel credits and protections once each, on one set of dates`,async()=>{
  const s=scripted(t,[results=>composeAnswer(t,results)]);
  const r=await runAgentTurn({history:[],question:t.question,context,request:s.request});
  assert.deepEqual(r.tools,['plan_flight','query_credits','find_protections'],'each tool once, in one round');
  assert.equal(s.requests.length,2,'one tool round and one answer');
  const calls=r.messages.find(m=>m.tool_calls)?.tool_calls.map(c=>({name:c.function.name,args:JSON.parse(c.function.arguments)}));
  assert.equal(calls[0].args.when,t.when);assert.equal(calls[1].args.when,t.when,'the same date words reach both date tools');
  assert.equal(calls[1].args.use,'hotel');
  const [flight,hotel,cover]=toolResults(r.messages);
  assert.equal(flight.dates.start,'2026-12-20');assert.equal(flight.dates.end,'2026-12-27');
  assert.deepEqual([hotel.window.start,hotel.window.end],[flight.dates.start,flight.dates.end],'flight and hotel resolve to the same window');
  assert.equal(flight.award.status,'not-checked');
  assert.ok(cover.cards.some(c=>c.status==='found'),'the synthetic wallet holds at least one protection record');
  assert.ok(cover.cards.some(c=>c.status==='not_found'));
  // The composed answer passes the checks without a repair: its numbers all come from tool results.
  assert.deepEqual(r.trace.filter(x=>['grounding','repair','fallback'].includes(x.type)).map(x=>[x.type,x.passed]),[['grounding',true]]);
  assert.ok(r.answer.includes('2026-12-20'));
  assert.equal(r.memory.trip?.start,'2026-12-20','the trip dates are remembered for a follow-up');
 });
}

test('a whole-trip answer with a number no tool returned is sent back for repair',async()=>{
 const t=TRIPS[2];
 const s=scripted(t,[results=>composeAnswer(t,results).replace(/are [\d,]+ short/,'are 7,777 short'),results=>composeAnswer(t,results)]);
 const r=await runAgentTurn({history:[],question:t.question,context,request:s.request});
 const checks=r.trace.filter(x=>['grounding','repair'].includes(x.type));
 assert.equal(checks[0].passed,false);assert.ok(checks[0].codes.includes('unsupported_number'));
 assert.equal(checks[1].passed,true);assert.ok(!r.answer.includes('7,777'));
});

test('a whole-trip answer that drops the hotel credits fails the credit coverage check',async()=>{
 const t=TRIPS[0];
 const flightOnly=results=>{const [flight]=results;const full=composeAnswer(t,results);return full.split('\n\n')[0]+'\n\n'+renderCreditAnswers(planResults([flight.credits]),t.question,{});};
 const s=scripted(t,[flightOnly,results=>composeAnswer(t,results)]);
 const r=await runAgentTurn({history:[],question:t.question,context,request:s.request});
 const first=r.trace.find(x=>x.type==='grounding');
 assert.equal(first.passed,false);assert.ok(first.codes.includes('plan_item_omitted'),'hotel credits returned by query_credits must be covered');
 assert.equal(r.trace.find(x=>x.type==='repair').passed,true);
});

// #811: when the hotel is paid with points too, plan_trip replaces plan_flight + query_credits, so the round with
// find_protections (and find_benefits, by the protection rule) stays within runAgentTurn's 4-call cap.
test('the system prompt routes a whole trip that pays the hotel with points to plan_trip',()=>{
 assert.match(SYSTEM,/pays the hotel with the points of a named hotel programme, call plan_trip once instead of plan_flight and query_credits/);
 assert.match(SYSTEM,/Never add the flight and stay points yourself/);
 assert.match(SYSTEM,/A stay paid in cash keeps the route above/);
});

// #957: #887 and #936 put the cash-per-leg and payCash.protections sentences between the plan_trip rule and "A stay paid
// in cash keeps the route above", so "the route above" read as plan_trip / payCash and a cash-hotel whole trip that asks how
// to pay and what covers it ("住凯悦，怎么付最好？有什么保障？", live case trip-whole-question) stopped calling query_credits
// and find_protections. The cash-stay rule stays right after the plan_trip rule, names its tools, and the per-leg cash
// sentence is scoped to a plan_trip call.
test('a whole trip with the hotel paid in cash keeps plan_flight + query_credits, stated next to the plan_trip rule',()=>{
 const anchor=SYSTEM.indexOf('Never add the flight and stay points yourself. A stay paid in cash keeps the route above');
 assert.ok(anchor>0,'the cash-stay rule follows the plan_trip rule directly');
 const rule=SYSTEM.slice(anchor,SYSTEM.indexOf('. In a plan_trip call',anchor));
 assert.match(rule,/plan_flight, query_credits with use hotel and find_protections/);
 assert.match(rule,/never plan_trip or plan_stay/);
 // #1110: the model read the chain name in "住凯悦" as a hotel programme paid with points and called plan_trip.
 assert.match(rule,/naming only the hotel or its chain \(住凯悦, stay at a Hyatt\) is not naming hotel points/);
 assert.equal(SYSTEM.split('A stay paid in cash keeps the route above').length,2,'said once, where "the route above" is the whole-trip route');
 const cash=SYSTEM.indexOf('when the user also states a cash fare or a nightly cash rate for a leg');
 assert.ok(cash>anchor,'cash per leg is said after the cash-stay rule, inside a plan_trip call');
 assert.ok(SYSTEM.indexOf('payCash.protections')>anchor);
 assert.doesNotMatch(SYSTEM,/When the user states a cash fare or a nightly cash rate for a leg, pass it to plan_trip/);
});

test('a scripted whole trip that pays the hotel with points runs in one round within the 4-call cap',async()=>{
 const question='Flying Delta Dec 20-25, the award is 80,000 miles; then 5 nights at a Marriott, 20,000 points a night. I have 150,000 points. Enough? What covers me?';
 const calls=[
  call('plan_trip',{airline:'Delta',route:'to Tokyo',when:'Dec 20-25',destination:'JP',milesNeeded:80000,programme:'Marriott',nights:5,pointsPerNight:20000,points:150000,region:'US'},'trip'),
  call('find_protections',{},'cover'),
  call('find_benefits',{query:'trip delay'},'benefits'),
 ];
 const compose=([trip,cover])=>{
  const mr=trip.budget.rows.find(r=>r.status==='computed');
  return [`Dates ${trip.flight.dates.start} to ${trip.flight.dates.end} (assumed year). Award seats, rooms and award prices could not be checked.`,
   `${mr.programme}: the flight needs ${n(mr.flightPoints)} points and the stay ${n(mr.stayPoints)}, ${n(mr.totalPoints)} in all, so you are ${n(mr.shortfall.pointsShort)} short.`,
   renderCreditAnswers(planResults([trip.flight.credits,trip.stay.credits]),question,{}),
   'Cover: '+cover.cards.filter(c=>c.status==='found').map(c=>c.name).join('; ')+'. Each card\'s guide to benefits controls; this is not insurance advice. A card with no record is not found, not uncovered.'].join('\n\n');
 };
 let step=0;const requests=[];
 const request=async payload=>{requests.push(payload);step++;
  if(step===1)return {message:{role:'assistant',content:'',tool_calls:calls}};
  return {message:{role:'assistant',content:compose(toolResults(payload.messages))}};};
 const r=await runAgentTurn({history:[],question,context,request});
 assert.deepEqual(r.tools,['plan_trip','find_protections','find_benefits']);
 assert.ok(r.tools.length<=4,'within the per-round cap');
 assert.equal(requests.length,2,'one tool round and one answer');
 const [trip]=toolResults(r.messages);
 assert.equal(trip.budget.status,'computed');
 assert.equal(trip.budget.rows.find(x=>x.status==='computed').shortfall.enough,false);
 assert.deepEqual(r.trace.filter(x=>['grounding','repair','fallback'].includes(x.type)).map(x=>[x.type,x.passed]),[['grounding',true]],'every number comes from the trip plan');
 assert.equal(r.memory.trip?.start,trip.flight.dates.start,'the trip dates are remembered');
 // The same round through the old route needs five calls, which the cap refuses (the hosted path reports it as a failed turn).

 const five=[call('plan_flight',{airline:'Delta'},'a'),call('plan_stay',{programme:'Marriott',nights:5},'b'),call('query_credits',{use:'hotel'},'c'),call('find_protections',{},'d'),call('find_benefits',{query:'trip delay'},'e')];
 await assert.rejects(runAgentTurn({history:[],question,context,request:async()=>({message:{role:'assistant',content:'',tool_calls:five}})}),AGENT_TARGET==='cloud'?/assistant_failed|tool_limit/:/tool_limit/);
});

// #872: a stated cash fare and nightly rate go to each leg of plan_trip unchanged, so each half compares cash exactly as
// plan_flight / plan_stay do. No combined cash figure is ever given. Synthetic prices only.
import {runWalletTool,validateToolCall} from '../src/walletAgent.js';
const trip=args=>runWalletTool(call('plan_trip',args,'t'),{...context,day:'2026-11-16'});
const single=(name,args)=>runWalletTool(call(name,args,'s'),{...context,day:'2026-11-16'});
const TRIP={airline:'Delta',programme:'Marriott',nights:3,milesNeeded:25500,pointsPerNight:30000,region:'US',when:'Dec 20-23'};
const FLIGHT={airline:'Delta',milesNeeded:25500,region:'US',when:'Dec 20-23'},STAY={programme:'Marriott',nights:3,pointsPerNight:30000,region:'US',when:'Dec 20-23'};

test('plan_trip: stated cash on both legs gives each leg the comparison its single-leg tool gives',()=>{
 const r=trip({...TRIP,cashFare:300,cashFareCurrency:'USD',flightTaxesAndFees:20,cashRatePerNight:400,cashRateCurrency:'USD',stayTaxesAndFees:60});
 const f=single('plan_flight',{...FLIGHT,cashFare:300,cashFareCurrency:'USD',taxesAndFees:20});
 const s=single('plan_stay',{...STAY,cashRatePerNight:400,cashRateCurrency:'USD',taxesAndFees:60});
 assert.ok(f.cashComparison&&s.cashComparison);
 assert.deepEqual(r.flight.cashComparison,f.cashComparison);
 assert.deepEqual(r.stay.cashComparison,s.cashComparison);
 assert.deepEqual(r.flight.payCash,f.payCash);
 assert.deepEqual(r.stay.payCash,s.payCash);
 // The maths is in code: the stay's cash total is the rate times the nights plus the stated taxes.
 assert.equal(r.stay.cashComparison.cashTotal,1260);
 // No combined cash figure: the budget adds points only, and the note forbids adding the legs.
 assert.doesNotMatch(JSON.stringify(r.budget),/cash/i);
 assert.match(r.cashNote,/No combined cash figure/);
 assert.doesNotMatch(r.cashNote,/convert/);
});

test('plan_trip: travellers and rooms multiply each leg\'s cash as the single-leg tools do',()=>{
 const r=trip({...TRIP,travellers:2,cashFare:300,cashFareCurrency:'USD',rooms:2,cashRatePerNight:400,cashRateCurrency:'USD'});
 assert.deepEqual(r.flight.cashComparison,single('plan_flight',{...FLIGHT,travellers:2,cashFare:300,cashFareCurrency:'USD'}).cashComparison);
 assert.deepEqual(r.stay.cashComparison,single('plan_stay',{...STAY,rooms:2,cashRatePerNight:400,cashRateCurrency:'USD'}).cashComparison);
});

test('plan_trip: cash on one leg only leaves the other leg without a comparison',()=>{
 const f=trip({...TRIP,cashFare:300,cashFareCurrency:'USD'});
 assert.ok(f.flight.cashComparison);assert.equal(f.stay.cashComparison,undefined);assert.equal(f.stay.payCash,undefined);
 assert.match(f.cashNote,/Only the flight/);
 const s=trip({...TRIP,cashRatePerNight:400,cashRateCurrency:'USD'});
 assert.ok(s.stay.cashComparison);assert.equal(s.flight.cashComparison,undefined);assert.equal(s.flight.payCash,undefined);
 assert.match(s.cashNote,/Only the stay/);
});

test('plan_trip: no cash argument leaves the result unchanged',()=>{
 const r=trip(TRIP);
 assert.equal(r.flight.cashComparison,undefined);assert.equal(r.stay.cashComparison,undefined);assert.equal(r.cashNote,undefined);
 const {cashNote,...withCash}=trip({...TRIP,cashFare:300,cashFareCurrency:'USD',cashRatePerNight:400,cashRateCurrency:'USD'});
 assert.deepEqual(withCash.budget,r.budget,'cash never changes the points budget');
});

test('plan_trip: legs in different currencies give no combined figure and no conversion',()=>{
 const r=trip({...TRIP,cashFare:300,cashFareCurrency:'USD',cashRatePerNight:3200,cashRateCurrency:'HKD'});
 assert.equal(r.flight.cashComparison.cashFare.currency,'USD');
 assert.equal(r.stay.cashComparison.cashRatePerNight.currency,'HKD');
 assert.match(r.cashNote,/No combined cash figure/);
 assert.match(r.cashNote,/USD while the rate is in HKD: do not convert/);
 assert.doesNotMatch(JSON.stringify(r.budget),/cash|USD|HKD/);
 // The trip adds only budget and the note to the two halves: there is nowhere a combined cash figure could sit.
 assert.deepEqual(Object.keys(r).sort(),['asOf','budget','cashNote','coverage','flight','kind','stay']);
});

test('plan_trip: each leg\'s taxes need that leg\'s cash price; the currency needs its amount',()=>{
 const v=args=>()=>validateToolCall(call('plan_trip',{...TRIP,...args},'v'));
 assert.throws(v({flightTaxesAndFees:20}),/invalid_arguments/);
 assert.throws(v({stayTaxesAndFees:20,cashFare:300,cashFareCurrency:'USD'}),/invalid_arguments/);
 assert.throws(v({cashFare:300}),/invalid_arguments/);
 assert.throws(v({cashRateCurrency:'USD'}),/invalid_arguments/);
 assert.throws(v({taxesAndFees:20,cashFare:300,cashFareCurrency:'USD'}),/invalid_arguments/,'the ambiguous single-leg name is not accepted');
 assert.doesNotThrow(v({cashFare:300,cashFareCurrency:'USD',flightTaxesAndFees:20,cashRatePerNight:400,cashRateCurrency:'USD',stayTaxesAndFees:0}));
});

test('the system prompt and plan_trip description leave the per-leg cash maths to code',()=>{
 assert.match(SYSTEM,/flight\.cashComparison and stay\.cashComparison/);
 assert.match(SYSTEM,/never add the two legs' cash/);
});
