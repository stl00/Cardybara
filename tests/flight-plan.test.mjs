// #82: a flight paid with points, cash or both. Every step comes from code: transfer path and maths from verified
// rules, airline credits from query_credits, and award data marked not checked rather than guessed.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runWalletTool,validateToolCall,flightCashComparison} from '../src/walletAgent.js';
import {pointsToReach,convertPoints} from '../src/transferRoutes.js';
import {answerGrounding} from '../src/answerGrounding.js';
import {reduceToolResult,topicItems} from '../src/conversationState.js';
import {planResults} from '../src/creditClaims.js';
const cards=JSON.parse(readFileSync(new URL('./fixtures/wallet-products.json',import.meta.url))).cards;
const ctx={cards,events:[],day:'2026-11-10'};
const call=(args)=>({id:'c1',type:'function',function:{name:'plan_flight',arguments:JSON.stringify(args)}});
const rows=r=>r.transfers.programmes.flatMap(g=>g.partners);

test('pointsToReach rounds up to whole transfer steps and never below the miles',()=>{
 const oneToOne={ratio:{from:1000,to:1000},minimumPoints:1000,incrementPoints:1000};
 assert.deepEqual(pointsToReach(25500,oneToOne),{status:'computed',spend:26000,receive:26000,extraMiles:500,fees:[]});
 assert.equal(pointsToReach(400,oneToOne).spend,1000,'the minimum transfer');
 const fourToThree={ratio:{from:4,to:3},incrementPoints:1000};
 const r=pointsToReach(30000,fourToThree);assert.equal(r.spend,40000);assert.equal(r.receive,30000);
 // The result is the same maths convertPoints does forwards, so the two never disagree.
 for(const miles of [1,750,999,1001,29999,30001])for(const terms of [oneToOne,fourToThree]){
  const back=pointsToReach(miles,terms),fwd=convertPoints(back.spend,terms);
  assert.ok(fwd.receive>=miles,`${miles} reached`);assert.equal(fwd.receive,back.receive);
  const less=convertPoints(back.spend-(terms.incrementPoints||1),terms);assert.ok(less.status!=='computed'||less.receive<miles,`${miles}: no smaller transfer reaches it`);
 }
 assert.deepEqual(pointsToReach(5000,{ratio:{from:1,to:1},maximumPoints:4000}),{status:'above-maximum',maximumPoints:4000});
 assert.equal(pointsToReach(5000,{ratio:null}).status,'ratio-unknown');
});

test('plan_flight gives route, dates, transfer path, points needed and shortfall, and says award data is not checked',()=>{
 const r=runWalletTool(call({airline:'Delta',route:'JFK to LAX',when:'Dec 20-27',milesNeeded:25500,points:20000}),ctx);
 assert.equal(r.kind,'flight-plan');assert.equal(r.route.stated,'JFK to LAX');
 assert.equal(r.dates.start,'2026-12-20');assert.equal(r.dates.end,'2026-12-27');
 assert.equal(r.award.status,'not-checked');assert.match(r.award.reason,/cannot be checked/);
 const delta=rows(r).find(x=>x.partner==='Delta SkyMiles');
 assert.ok(delta.cards.every(c=>c.region==='US'));assert.equal(delta.rate,'published');
 assert.equal(delta.toReachMiles.spend,26000);assert.equal(delta.toReachMiles.receive,26000);
 assert.deepEqual(delta.shortfall,{statedPoints:20000,pointsShort:6000,enough:false});
 assert.ok(delta.toReachMiles.fees.some(f=>f.charge>0),'a published transfer fee is carried');
 assert.ok(delta.sources.some(s=>s.url?.startsWith('https://')));
 assert.ok(rows(r).every(x=>x.partner==='Delta SkyMiles'),'only the named airline');
 assert.equal(r.credits.tool,'query_credits');assert.equal(r.credits.use,'airline');assert.ok(r.credits.totalItems>0);
 // #193: each programme on the path carries its value per point and whose value it is.
 assert.ok(r.valuation.programmes.some(v=>v.programme==='Amex Membership Rewards US'&&v.cents===1.5&&v.basis==='default'&&v.source.url.startsWith('https://')));
 assert.match(runWalletTool(call({airline:'Delta'}),{...ctx,marketDefaults:false}).valuation.note,/No value per point/);
 const own=runWalletTool(call({airline:'Delta'}),{...ctx,pointValues:[{id:'amex-mr-us',cents:2,at:'2026-11-01T00:00:00Z'}]}).valuation.programmes.find(v=>v.programmeId==='amex-mr-us');
 assert.deepEqual([own.cents,own.basis,own.defaultCents],[2,'user',1.5]);
 assert.ok(!JSON.stringify(r).includes('"balance"'),'no balances');
});

test('plan_flight hides rates a rule does not publish, never pools programmes, and asks for the award price',()=>{
 const r=runWalletTool(call({airline:'Flying Blue',milesNeeded:25000,points:30000}),ctx);
 const ur=r.transfers.programmes.find(g=>g.programme==='Ultimate Rewards');
 for(const row of ur?.partners||[])if(row.rate!=='published'){assert.equal(row.toReachMiles,undefined);assert.equal(row.shortfall,undefined);}
 if(r.transfers.programmes.length>1)assert.match(r.transfers.pointsNote,/separately/);
 const enough=rows(r).find(x=>x.shortfall);assert.deepEqual(enough.shortfall,{statedPoints:30000,pointsShort:0,enough:true});
 const bare=runWalletTool(call({airline:'Delta'}),ctx);
 assert.ok(rows(bare).every(x=>!x.toReachMiles&&!x.shortfall));assert.match(bare.transfers.milesNote,/award price/);
 assert.equal(bare.dates.precision,'current-cycle');assert.equal(bare.route.stated,null);
 const none=runWalletTool(call({airline:'Mars Air'}),ctx);assert.equal(none.transfers.partnerFound,false);assert.ok(none.transfers.partnerNote);
 assert.ok(runWalletTool(call({airline:'Delta',cardName:'Blue Cash Everyday'}),ctx).transfers.withoutRecordNote);
});

test('plan_flight validates its arguments',()=>{
 for(const bad of [{},{airline:''},{airline:'Delta',milesNeeded:1.5},{airline:'Delta',points:'1000'},{airline:'Delta',destination:'usa'},{airline:'Delta',balance:1}])
  assert.throws(()=>validateToolCall(call(bad)),/invalid_arguments/);
 assert.equal(validateToolCall(call({airline:'达美',route:'纽约飞洛杉矶',milesNeeded:25500})).name,'plan_flight');
});

test('answers from a flight plan are checked like transfer and credit answers, and price no point',()=>{
 const r=runWalletTool(call({airline:'Delta',route:'JFK to LAX',when:'Dec 20-27',milesNeeded:25500,points:20000}),{...ctx,marketDefaults:false});
 const evidence=[r,r.credits,r.transfers];
 assert.equal(planResults(evidence).length,1,'its credits count as a credit plan');
 assert.ok(answerGrounding('Membership Rewards to Delta SkyMiles moves at 1:1; you need 26,000 points and are 6,000 short.',evidence).issues.every(i=>!['unsupported_number','unsupported_transfer_ratio'].includes(i.code)));
 assert.ok(answerGrounding('Delta SkyMiles at 1:2.',evidence).issues.some(i=>i.code==='unsupported_transfer_ratio'));
 assert.ok(answerGrounding('You are 7,000 points short.',evidence).issues.some(i=>i.code==='unsupported_number'));
 assert.ok(answerGrounding('Each point is worth about 1.2 cents, so pay with points.',evidence).issues.some(i=>i.code==='unstated_point_value'));
 assert.ok(!answerGrounding('If you value a point above 1 cent, compare it with the cash fare.',evidence).issues.some(i=>i.code==='unstated_point_value'));
 const dropped=answerGrounding('Membership Rewards to Delta SkyMiles moves at 1:1.',evidence).issues.map(i=>i.code);
 assert.ok(dropped.includes('plan_dates_not_stated'),'the dates used must be stated');
});

test('a flight plan remembers its dates and topics for the follow-up',()=>{
 const r=runWalletTool(call({airline:'Delta',when:'Dec 20-27',milesNeeded:25500}),ctx);
 const state=reduceToolResult({},{name:'plan_flight',args:{airline:'Delta'},result:r},{cards});
 assert.equal(state.trip.start,'2026-12-20');assert.equal(state.trip.use,'airline');
 assert.ok(topicItems({name:'plan_flight',result:r},cards).some(i=>i.card));
});

test('#193: a flight plan priced at the default market valuation says so, and never calls it the user\'s',()=>{
 const r=runWalletTool(call({airline:'Delta',route:'JFK to LAX',milesNeeded:25500,points:20000}),ctx);
 const evidence=[r,r.credits,r.transfers],codes=a=>answerGrounding(a,evidence).issues.map(i=>i.code);
 assert.ok(!codes('按默认市场估值每点 1.5 美分，26,000 点约值 390 美元，可在设置里改。').includes('unstated_point_value'));
 assert.ok(codes('按你的估值每点 1.5 美分，26,000 点约值 390 美元。').includes('default_as_user_value'));
 assert.ok(codes('At your 1.5 cents a point, 26,000 points are worth about 390 dollars.').includes('default_as_user_value'));
 const set=runWalletTool(call({airline:'Delta',milesNeeded:25500}),{...ctx,pointValues:[{id:'amex-mr-us',cents:2,at:'2026-11-01T00:00:00Z'}]});
 assert.ok(!answerGrounding('按你设定的每点 2 美分。',[set,set.credits,set.transfers]).issues.some(i=>i.code==='default_as_user_value'));
});

test('review #193: a value the user said in the chat reaches plan_flight first, and repeating it is not called a default',()=>{
 const r=runWalletTool(call({airline:'Delta',milesNeeded:25500,pointValues:{MR:2}}),ctx);
 const mr=r.valuation.programmes.find(v=>v.programmeId==='amex-mr-us');assert.deepEqual([mr.cents,mr.basis],[2,'stated']);
 assert.ok(!answerGrounding('按你说的每点 2 美分，26,000 点约值 520 美元。',[r,r.credits,r.transfers]).issues.some(i=>['default_as_user_value','unstated_point_value'].includes(i.code)));
 // A value the plan did not return can't be quoted.
 const plain=runWalletTool(call({airline:'Delta',milesNeeded:25500}),ctx);
 assert.ok(answerGrounding('按默认市场估值每点 1.7 美分，可在设置里改。',[plain,plain.credits,plain.transfers]).issues.some(i=>i.code==='unstated_point_value'));
});

// #479: a stated cash fare against the award, all maths in code. Synthetic fares; Delta via Membership Rewards US is 1:1 at 1.5 cents.
const cmp=(extra,c=ctx)=>runWalletTool(call({airline:'Delta',milesNeeded:25500,...extra}),c);
const only=r=>r.cashComparison.rows.find(x=>x.partner==='Delta SkyMiles');

test('cash comparison: cash cheaper, award cheaper and equal come from code',()=>{
 // 26,000 points at 1.5 cents is 390.00; taxes of 5.60 make the award side 395.60.
 const cash=only(cmp({cashFare:300,cashFareCurrency:'USD',taxesAndFees:5.6}));
 assert.deepEqual([cash.status,cash.pointsSpent,cash.pointsCashEquivalent,cash.awardTotal,cash.cheaper],['computed',26000,390,395.6,'cash-cheaper']);
 assert.equal(cash.centsPerMile,1.15,'(300 - 5.60) / 25,500 miles');
 const award=only(cmp({cashFare:500,cashFareCurrency:'USD'}));
 assert.deepEqual([award.cheaper,award.centsPerMile],['award-cheaper',1.96]);
 const equal=only(cmp({cashFare:390,cashFareCurrency:'USD'}));assert.equal(equal.cheaper,'equal');
 const own=only(cmp({cashFare:390,cashFareCurrency:'USD',pointValues:{MR:2}}));
 assert.deepEqual([own.pointValue.basis,own.awardTotal,own.cheaper],['stated',520,'cash-cheaper']);
});

test('cash comparison gives nothing when the inputs cannot support it',()=>{
 const mismatch=only(cmp({cashFare:300,cashFareCurrency:'HKD'}));
 assert.equal(mismatch.status,'currency-mismatch');assert.equal(mismatch.cheaper,undefined);assert.equal(mismatch.awardTotal,undefined);assert.match(mismatch.note,/differ/);
 const r=runWalletTool(call({airline:'Flying Blue',milesNeeded:25000,cashFare:300,cashFareCurrency:'USD'}),ctx);
 const ur=r.cashComparison.rows.find(x=>x.programme==='Ultimate Rewards');
 assert.equal(ur.status,'rate-not-published');assert.equal(ur.pointsSpent,undefined);assert.equal(ur.cheaper,undefined);
 const noAward=runWalletTool(call({airline:'Delta',cashFare:300,cashFareCurrency:'USD'}),ctx).cashComparison;
 assert.equal(noAward.status,'not-computed');assert.ok(noAward.rows.every(x=>x.status==='no-award-price'&&x.cheaper===undefined));
 const noValue=only(cmp({cashFare:300,cashFareCurrency:'USD'},{...ctx,marketDefaults:false}));assert.equal(noValue.status,'no-point-value');
 // No fare stated: no comparison at all.
 assert.equal(cmp({}).cashComparison,undefined);
});

test('an unused credit is netted against the cash side and labelled as possible, not certain',()=>{
 const r=cmp({cashFare:400,cashFareCurrency:'USD'}),row=only(r);
 assert.equal(row.cheaper,'award-cheaper','390 award against 400 cash');
 const plan=(credit)=>flightCashComparison({args:{cashFare:400,cashFareCurrency:'USD',milesNeeded:25500},programmes:r.transfers.programmes,valuation:r.valuation,credits:{groups:{markedUnused:credit}}});
 const withCredit=plan([{publicLimit:50,currency:'USD'},{publicLimit:30,currency:'HKD'}]).rows.find(x=>x.partner==='Delta SkyMiles');
 assert.deepEqual([withCredit.withUnusedCredit.unusedCredit,withCredit.withUnusedCredit.cashSide,withCredit.withUnusedCredit.cheaper],[50,350,'cash-cheaper']);
 assert.equal(withCredit.cheaper,'award-cheaper','the headline verdict ignores the credit');
 assert.match(withCredit.withUnusedCredit.note,/not a certain one/);
 assert.equal(plan([]).rows.find(x=>x.partner==='Delta SkyMiles').withUnusedCredit,undefined);
});

test('cash fare arguments are validated',()=>{
 for(const bad of [{cashFare:300},{cashFareCurrency:'USD'},{cashFare:0,cashFareCurrency:'USD'},{cashFare:300,cashFareCurrency:'usd'},{taxesAndFees:20},{cashFare:300,cashFareCurrency:'USD',taxesAndFees:-1},{cashFare:'300',cashFareCurrency:'USD'}])
  assert.throws(()=>validateToolCall(call({airline:'Delta',...bad})),/invalid_arguments/);
 assert.equal(validateToolCall(call({airline:'Delta',cashFare:300,cashFareCurrency:'USD',taxesAndFees:5.6})).name,'plan_flight');
});

// #530: booking protections beside the plan, as plan_stay lists them. Facts only; nothing else in the plan changes.
test('plan_flight lists trip delay with its source for a card that has a record, not_found for one without',()=>{
 const r=runWalletTool(call({airline:'Delta',when:'Dec 20-27'}),ctx);
 assert.equal(r.protections.scored,false);
 assert.ok(r.protections.coverageTypes.includes('trip-delay'));
 const csr=r.protections.cards.find(c=>c.name==='Sapphire Reserve');
 assert.equal(csr.status,'found');
 const delay=csr.coverage.find(p=>p.type==='trip-delay');
 assert.ok(delay&&delay.sources.length&&delay.sources.every(s=>s.url.startsWith('https://')));
 assert.ok(['primary','secondary','not-stated'].includes(delay.basis));
 assert.ok(csr.coverage.every(p=>r.protections.coverageTypes.includes(p.type)&&p.value===undefined));
 const gold=r.protections.cards.find(c=>c.name==='American Express Gold Card');
 assert.equal(gold.status,'not_found');assert.deepEqual(gold.coverage,[]);
 assert.match(r.protections.note,/guide to benefits controls/);assert.match(r.protections.note,/not proof it has no coverage/);
});
test('plan_flight protections follow cardName and region, and leave the rest of the plan unchanged',()=>{
 const one=runWalletTool(call({airline:'Delta',cardName:'Sapphire Reserve'}),ctx);
 assert.deepEqual(one.protections.cards.map(c=>c.name),['Sapphire Reserve']);
 const hk=runWalletTool(call({airline:'Delta',region:'HK'}),ctx);
 assert.ok(hk.protections.cards.every(c=>c.region==='HK'));
 const all=runWalletTool(call({airline:'Delta',milesNeeded:25500,points:20000,cashFare:300,cashFareCurrency:'USD'}),ctx);
 const {protections,...rest}=all;
 assert.equal(all.kind,'flight-plan');assert.ok(all.cashComparison);
 assert.deepEqual(Object.keys(rest).sort(),['asOf','award','cashComparison','coverage','credits','dates','kind','payCash','route','transfers','valuation'].sort());
 // Protections do not depend on the transfer maths: an airline no card reaches still lists them.
 const none=runWalletTool(call({airline:'Nowhere Air'}),ctx);
 assert.equal(none.transfers.partnerFound,false);assert.ok(none.protections.cards.length>0);
});

// #531: with a stated fare, payCash is choose_card's own answer for a flight; without a fare there is none.
test('payCash matches choose_card for the stated fare, is absent without one, and leaves cashComparison alone',()=>{
 for(const [cashFare,cashFareCurrency,pointValues] of [[300,'USD'],[500,'USD',{MR:2}],[300,'HKD']]){
  const extra={cashFare,cashFareCurrency,...(pointValues?{pointValues}:{})},r=cmp(extra);
  const cc=runWalletTool({id:'c2',type:'function',function:{name:'choose_card',arguments:JSON.stringify({category:'flight',amount:cashFare,currency:cashFareCurrency,...(pointValues?{pointValues}:{})})}},ctx);
  assert.equal(r.payCash.kind,'pay-cash-card');
  assert.deepEqual(r.payCash.choice,cc.choice);assert.deepEqual(r.payCash.rows,cc.rows);assert.deepEqual(r.payCash.pointValues,cc.pointValues);
  assert.match(r.payCash.note,/not looked up/);assert.match(r.payCash.note,/does not change/);
  // The verdict is the one flightCashComparison gives on its own inputs.
  assert.deepEqual(r.cashComparison,flightCashComparison({args:{airline:'Delta',milesNeeded:25500,...extra},programmes:r.transfers.programmes,valuation:r.valuation,credits:r.credits}));
 }
 assert.equal(cmp({}).payCash,undefined);
 assert.throws(()=>cmp({cashFare:300}),/invalid_arguments/);
});

// #812: a stated number of travellers. Prices are per traveller unless the user said a total; code multiplies them before the
// points needed, the shortfall and the cash comparison, so the model never does. Synthetic numbers only.
test('plan_flight multiplies per-traveller prices by the stated travellers before every calculation',()=>{
 const ctx16={...ctx,day:'2026-11-16'};
 const base={airline:'Delta',milesNeeded:25500,points:40000,cashFare:450,cashFareCurrency:'USD',taxesAndFees:5.6};
 const one=runWalletTool(call(base),ctx16),two=runWalletTool(call({...base,travellers:2}),ctx16);
 const delta=r=>rows(r).find(x=>x.partner==='Delta SkyMiles'),cmp=r=>r.cashComparison.rows.find(x=>x.partner==='Delta SkyMiles');
 assert.equal(delta(one).toReachMiles.spend,26000);
 assert.equal(delta(two).toReachMiles.milesNeeded,51000);assert.equal(delta(two).toReachMiles.spend,51000,'points needed for both');
 assert.deepEqual(delta(one).shortfall,{statedPoints:40000,pointsShort:0,enough:true});
 assert.deepEqual(delta(two).shortfall,{statedPoints:40000,pointsShort:11000,enough:false},'shortfall for both; stated points are not multiplied');
 // Both sides of the cash comparison double: the fare and taxes, and the points spent.
 assert.deepEqual(two.cashComparison.cashFare,{amount:900,currency:'USD'});assert.equal(two.cashComparison.taxesAndFees,11.2);
 assert.equal(cmp(two).pointsSpent,51000);assert.equal(cmp(two).awardTotal,776.2);assert.equal(cmp(one).awardTotal,395.6);
 assert.equal(cmp(two).centsPerMile,cmp(one).centsPerMile,'cents per mile is the same per person or for both');
 assert.equal(two.payCash.choice.card,one.payCash.choice.card);
 assert.deepEqual(two.travellers,{count:2,pricesStatedAs:'per-traveller',perTraveller:{milesNeeded:25500,cashFare:450,taxesAndFees:5.6},total:{milesNeeded:51000,cashFare:900,taxesAndFees:11.2},note:two.travellers.note});
 assert.match(two.travellers.note,/never multiply/);
 // One traveller, or no argument, leaves the result as it was apart from the echo.
 const solo=runWalletTool(call({...base,travellers:1}),ctx16);
 assert.equal(one.travellers,undefined);
 const {travellers,...rest}=solo;assert.deepEqual(rest,one);assert.equal(travellers.count,1);
 // A stated total is not multiplied again.
 const total=runWalletTool(call({...base,milesNeeded:51000,cashFare:900,taxesAndFees:11.2,travellers:2,pricesStatedAs:'total'}),ctx16);
 assert.equal(delta(total).toReachMiles.spend,51000);assert.equal(cmp(total).awardTotal,776.2);assert.equal(total.travellers.perTraveller,undefined);
});

test('plan_flight takes travellers only as a whole number, and pricesStatedAs only with travellers',()=>{
 for(const bad of [{travellers:1.5},{travellers:0},{travellers:10},{pricesStatedAs:'total'},{travellers:2,pricesStatedAs:'each'}])
  assert.throws(()=>validateToolCall(call({airline:'Delta',...bad})),/invalid_arguments/,JSON.stringify(bad));
 assert.equal(validateToolCall(call({airline:'Delta',travellers:2,pricesStatedAs:'total'})).args.travellers,2);
});

test('plan_trip carries travellers into the flight half and its budget',()=>{
 const trip=a=>runWalletTool({id:'t1',type:'function',function:{name:'plan_trip',arguments:JSON.stringify({airline:'Delta',programme:'Marriott',nights:2,milesNeeded:25500,pointsPerNight:30000,...a})}},ctx);
 const one=trip({}),two=trip({travellers:2});
 assert.equal(two.flight.travellers.total.milesNeeded,51000);
 const mr=r=>r.budget.rows.find(x=>x.programme==='Membership Rewards'&&x.region==='US');
 assert.equal(mr(two).flightPoints,mr(one).flightPoints*2-1000,'26,000 for one, 51,000 for two');
 assert.equal(mr(two).totalPoints-mr(one).totalPoints,25000);
});
