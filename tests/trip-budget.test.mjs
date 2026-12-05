// #811: plan_trip runs the flight and the stay plan once each and adds their points needs per source programme, in
// code. Synthetic wallet (tests/fixtures/wallet-products.json) and synthetic award prices and points only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runWalletTool,validateToolCall,tripBudget,agentTools} from '../src/walletAgent.js';
import {WALLET_TOOLS} from '../src/walletSummary.js';
import {reduceToolResult,topicItems} from '../src/conversationState.js';

const cards=JSON.parse(readFileSync(new URL('./fixtures/wallet-products.json',import.meta.url))).cards;
const context={cards,events:[],day:'2026-11-10'};
const call=(name,args)=>({id:'c1',type:'function',function:{name,arguments:JSON.stringify(args)}});
const run=(name,args)=>runWalletTool(call(name,args),context);
const row=(budget,programme,region='US')=>budget.rows.find(r=>r.programme===programme&&r.region===region);

// Delta and Marriott are both reached from Membership Rewards US in the synthetic wallet.
const SAME={airline:'Delta',programme:'Marriott',nights:5,milesNeeded:80000,pointsPerNight:20000,points:150000,region:'US',when:'Dec 20-25'};

test('same programme: the trip budget adds both needs and shows a shortfall each planner alone does not',()=>{
 const flight=run('plan_flight',{airline:'Delta',milesNeeded:80000,points:150000,region:'US'});
 const flightRow=flight.transfers.programmes.find(g=>g.programme==='Membership Rewards').partners.find(p=>p.shortfall);
 assert.equal(flightRow.shortfall.enough,true,'the flight alone looks covered');
 const stay=run('plan_stay',{programme:'Marriott',nights:5,pointsPerNight:20000,points:150000,region:'US'});
 const stayRow=stay.transfers.programmes.find(g=>g.programme==='Membership Rewards').partners.find(p=>p.stay?.shortfall);
 assert.equal(stayRow.stay.shortfall.enough,true,'the stay alone looks covered');

 const trip=run('plan_trip',SAME);
 assert.equal(trip.kind,'trip-plan');
 assert.equal(trip.budget.status,'computed');
 const mr=row(trip.budget,'Membership Rewards');
 assert.equal(mr.status,'computed');
 assert.equal(mr.flightPoints,flightRow.toReachMiles.spend);
 assert.equal(mr.stayPoints,stayRow.stay.spend);
 assert.equal(mr.totalPoints,mr.flightPoints+mr.stayPoints);
 assert.deepEqual(mr.shortfall,{statedPoints:150000,pointsShort:mr.totalPoints-150000,enough:false});
 assert.ok(mr.totalPoints>150000,'the trip as a whole is short');
 // The halves are the planners' own results, without protections (find_protections reads those), on one set of dates.
 assert.equal(trip.flight.kind,'flight-plan');assert.equal(trip.stay.kind,'stay-plan');
 assert.equal(trip.flight.protections,undefined);assert.equal(trip.stay.protections,undefined);
 assert.deepEqual([trip.flight.dates.start,trip.flight.dates.end],[trip.stay.dates.start,trip.stay.dates.end]);
 // Stated points go only to the budget, so no half compares them on its own.
 assert.ok(!JSON.stringify(trip.flight.transfers).includes('"shortfall"'));
 assert.ok(!JSON.stringify(trip.stay.transfers).includes('"shortfall"'));
});

test('different programmes: no combined figure, and a note says why',()=>{
 // Delta is reached from Membership Rewards, Hyatt from Ultimate Rewards: never added together.
 const trip=run('plan_trip',{airline:'Delta',programme:'Hyatt',nights:5,milesNeeded:80000,pointsPerNight:20000,points:150000});
 assert.equal(trip.budget.status,'different-programmes');
 assert.match(trip.budget.note,/different programmes/);
 assert.ok(trip.budget.rows.length>=2);
 for(const r of trip.budget.rows){assert.ok(['flight-only','stay-only'].includes(r.status),r.status);assert.equal(r.totalPoints,undefined);assert.equal(r.shortfall,undefined);}
 assert.equal(row(trip.budget,'Membership Rewards').status,'flight-only');
});

test('without a stated award price on either side, no sum, and the missing price is named',()=>{
 for(const [drop,missing] of [['milesNeeded',['flight']],['pointsPerNight',['stay']]]){
  const {[drop]:_,...args}=SAME,trip=run('plan_trip',args);
  assert.equal(trip.budget.status,'no-award-price');
  assert.deepEqual(trip.budget.missing,missing);
  assert.match(trip.budget.note,new RegExp('award price of the '+missing[0]));
  for(const r of trip.budget.rows){assert.equal(r.totalPoints,undefined);assert.equal(r.shortfall,undefined);}
 }
 const {milesNeeded,pointsPerNight,...none}=SAME;
 assert.deepEqual(run('plan_trip',none).budget.missing,['flight','stay']);
});

test('tripBudget never adds across regions or programmes, and stated points are compared per programme',()=>{
 const g=(programme,region,partners)=>({programme,region,partners});
 const flight={transfers:{programmes:[g('MR','US',[{partner:'Air',toReachMiles:{status:'computed',spend:30000}}]),g('MR','HK',[{partner:'Air',toReachMiles:{status:'computed',spend:40000}}])]}};
 const stay={transfers:{programmes:[g('MR','US',[{partner:'Inn',stay:{status:'computed',spend:20000}},{partner:'Inn 2',stay:{status:'computed',spend:25000}}]),g('UR','US',[{partner:'Inn',stay:{status:'computed',spend:10000}}])]}};
 const b=tripBudget(flight,stay,{points:45000,milesNeeded:1,pointsPerNight:1});
 assert.equal(b.status,'computed');
 assert.deepEqual(b.rows.map(r=>[r.programme,r.region,r.status,r.totalPoints??null]),[['MR','US','computed',50000],['MR','HK','flight-only',null],['UR','US','stay-only',null]]);
 assert.equal(b.rows[0].stayPartner,'Inn','the fewest points that reach the award');
 assert.deepEqual(b.rows[0].shortfall,{statedPoints:45000,pointsShort:5000,enough:false});
 // An unpublished rate on one side: the programme reaches both, but nothing is added.
 const unpublished={transfers:{programmes:[g('MR','US',[{partner:'Inn',rate:'not-published',stay:{status:'rate-not-published'}}])]}};
 const n=tripBudget(flight,unpublished,{points:45000,milesNeeded:1,pointsPerNight:1});
 assert.equal(n.status,'not-computed');assert.equal(n.rows[0].status,'not-computed');assert.equal(n.rows[0].totalPoints,undefined);
});

test('plan_trip is wired like plan_flight and plan_stay',()=>{
 assert.ok(agentTools.some(t=>t.function.name==='plan_trip'));
 assert.ok(WALLET_TOOLS.includes('plan_trip'),'runs in the extension, on the user\'s own credit marks');
 assert.equal(validateToolCall(call('plan_trip',{airline:'达美',programme:'凯悦',nights:3})).name,'plan_trip');
 assert.throws(()=>validateToolCall(call('plan_trip',{airline:'Delta',nights:3})),/invalid_arguments/,'the hotel programme is required');
 assert.throws(()=>validateToolCall(call('plan_trip',{airline:'Delta',programme:'Hyatt',nights:2.5})),/invalid_arguments/);
 assert.throws(()=>validateToolCall(call('plan_trip',{airline:'Delta',programme:'Hyatt',nights:2,cashFare:300})),/invalid_arguments/,'no cash side: a stay paid in cash keeps the plan_flight route');
 const r=run('plan_trip',SAME);
 const state=reduceToolResult({},{name:'plan_trip',args:SAME,result:r},{cards});
 assert.equal(state.trip?.start,r.flight.dates.start,'the trip dates are remembered for a follow-up');
 assert.ok(topicItems({name:'plan_trip',result:r},cards).some(i=>i.card));
});

// #871: plan_trip passes rooms to its stay half, and the budget adds the whole party's stay need.
test('plan_trip with rooms sums the stay need of every room in the budget',()=>{
 const one=run('plan_trip',SAME),two=run('plan_trip',{...SAME,rooms:2});
 const a=row(one.budget,'Membership Rewards'),b=row(two.budget,'Membership Rewards');
 assert.equal(b.status,'computed');assert.equal(two.stay.rooms.count,2);
 assert.equal(b.stayPoints,a.stayPoints*2,'the stay need doubles for two rooms');
 assert.equal(b.flightPoints,a.flightPoints,'the flight is not touched by rooms');
 assert.equal(b.totalPoints,b.flightPoints+b.stayPoints);
 assert.deepEqual(b.shortfall,{statedPoints:150000,pointsShort:b.totalPoints-150000,enough:false});
 // A stated total for both rooms is not multiplied again.
 const total=run('plan_trip',{...SAME,pointsPerNight:40000,rooms:2,roomPricesStatedAs:'total'});
 assert.equal(row(total.budget,'Membership Rewards').stayPoints,b.stayPoints);assert.equal(total.stay.rooms.pricesStatedAs,'total');
 assert.throws(()=>validateToolCall(call('plan_trip',{...SAME,roomPricesStatedAs:'total'})),/invalid_arguments/);
 assert.throws(()=>validateToolCall(call('plan_trip',{...SAME,rooms:2,pricesStatedAs:'total'})),/invalid_arguments/,'pricesStatedAs on plan_trip is the flight basis and needs travellers');
});
