// #480: the hotel half of a trip. Every branch: no route, rate unpublished, points short, enough, dates missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runWalletTool,validateToolCall,stayRows,stayCashComparison,STAY_PAY_CASH_ROWS} from '../src/walletAgent.js';
import {caseWallet} from '../evals/live-case.mjs';
import {liveCases} from '../evals/fixtures.mjs';
import {runAgentTurn} from '../src/agentSession.js';
import {chatRequest,MAX_MESSAGE_CHARS} from '../src/chatProtocol.js';
const cards=JSON.parse(readFileSync(new URL('./fixtures/wallet-products.json',import.meta.url))).cards;
const ctx={cards,events:[],day:'2026-11-10'};
const call=args=>({id:'c1',type:'function',function:{name:'plan_stay',arguments:JSON.stringify(args)}});
const rows=r=>r.transfers.programmes.flatMap(g=>g.partners);
const published={partner:'Test Hotel',rate:'published',ratio:{from:1,to:1},minimumPoints:1000,incrementPoints:1000,sourceIds:[]};
const group=row=>[{programme:'P',partners:[row]}];

test('plan_stay with a held path and no award price says nothing about points needed and marks availability not checked',()=>{
 const r=runWalletTool(call({programme:'Hyatt',nights:3,when:'Dec 20-27'}),ctx);
 assert.equal(r.kind,'stay-plan');assert.equal(r.availability.status,'not-checked');
 assert.equal(r.dates.start,'2026-12-20');assert.equal(r.dates.end,'2026-12-27');
 assert.ok(r.transfers.partnerFound);assert.match(r.transfers.pointsNote,/No award price/);
 assert.ok(rows(r).every(x=>x.stay.status==='no-award-price'));
 assert.equal(r.protections.scored,false);assert.ok(r.protections.cards.length>0);
});
test('no route: a programme no held card reaches is said so, with no rows',()=>{
 const r=runWalletTool(call({programme:'Nowhere Stays',nights:2}),ctx);
 assert.equal(r.transfers.partnerFound,false);assert.match(r.transfers.partnerNote,/No transfer rule/);assert.equal(rows(r).length,0);
});
test('rate unpublished: a stated nightly price gives a hotel-point total and no points to transfer',()=>{
 const r=runWalletTool(call({programme:'Hyatt',nights:3,pointsPerNight:20000,points:10000}),ctx);
 assert.ok(rows(r).length>0);
 for(const x of rows(r)){assert.equal(x.rate,'not-published');assert.equal(x.stay.status,'rate-not-published');assert.equal(x.stay.totalHotelPoints,60000);assert.equal(x.stay.spend,undefined);assert.equal(x.stay.shortfall,undefined);}
});
test('points short and enough, from a published rate, rounded to whole transfer steps',()=>{
 const short=stayRows(group(published),{nights:3,pointsPerNight:20500,points:50000})[0].partners[0].stay;
 assert.equal(short.status,'computed');assert.equal(short.totalHotelPoints,61500);assert.equal(short.spend,62000);
 assert.deepEqual(short.shortfall,{statedPoints:50000,pointsShort:12000,enough:false});
 const enough=stayRows(group(published),{nights:3,pointsPerNight:20500,points:70000})[0].partners[0].stay;
 assert.deepEqual(enough.shortfall,{statedPoints:70000,pointsShort:0,enough:true});
 const noPoints=stayRows(group(published),{nights:2,pointsPerNight:10000})[0].partners[0].stay;
 assert.equal(noPoints.spend,20000);assert.equal(noPoints.shortfall,undefined);
});
test('dates missing: no date words, or words that give no window, ask for dates instead of guessing',()=>{
 const none=runWalletTool(call({programme:'Hyatt',nights:3}),ctx);
 assert.equal(none.dates.needsDates,true);assert.equal(none.dates.phrase,null);assert.equal(none.dates.start,undefined);
 const vague=runWalletTool(call({programme:'Hyatt',nights:3,when:'sometime soon'}),ctx);
 assert.deepEqual([vague.dates.needsDates,vague.dates.phrase],[true,'sometime soon']);
 assert.equal(runWalletTool(call({programme:'Hyatt',nights:3,when:'December'}),ctx).dates.start,'2026-12-01');
});
test('arguments: nights and programme are required, nights is a whole number, no unknown keys',()=>{
 assert.throws(()=>validateToolCall(call({programme:'Hyatt'})),/invalid_arguments/);
 assert.throws(()=>validateToolCall(call({nights:2})),/invalid_arguments/);
 assert.throws(()=>validateToolCall(call({programme:'Hyatt',nights:2.5})),/invalid_arguments/);
 assert.throws(()=>validateToolCall(call({programme:'Hyatt',nights:0})),/invalid_arguments/);
 // #756: the flight's cashFare is not a plan_stay argument; the hotel's cash rate has its own names.
 assert.throws(()=>validateToolCall(call({programme:'Hyatt',nights:2,cashFare:5,cashFareCurrency:'USD'})),/invalid_arguments/);
 assert.equal(validateToolCall(call({programme:'Hyatt',nights:2,pointsPerNight:15000})).name,'plan_stay');
});

// #709: the per-card lists that only repeat a name are listed once by name, so a wallet of many cards stays sendable.
test('plan_stay lists cards with no protection or transfer record by name only, and matchedCards only when narrowed',()=>{
 const r=runWalletTool(call({programme:'Hyatt',nights:3,when:'Dec 20-27'}),ctx);
 assert.ok(r.protections.cards.every(c=>c.status==='found'&&c.coverage.length));
 assert.ok(r.protections.cards.some(c=>c.name==='Sapphire Reserve'));
 assert.ok(r.protections.notFound.length>0&&r.protections.notFound.every(x=>typeof x==='string'&&/\((US|HK|CA)\)$/.test(x)));
 assert.match(r.protections.note,/not proof they have no coverage/);
 assert.ok(r.transfers.cardsWithoutTransferRecord.every(x=>typeof x==='string'));
 assert.equal(r.transfers.matchedCards,undefined);assert.equal(r.transfers.allHeldCards,cards.length);
 const one=runWalletTool(call({programme:'Hyatt',nights:3,cardName:'Sapphire Reserve'}),ctx);
 assert.deepEqual(one.transfers.matchedCards,['Sapphire Reserve']);
});
// #709: whatever a tool returns, a result longer than one chat message must not fail the turn. The model is told to narrow.
test('a tool result over the message limit reaches the model as result_too_large, and the turn still answers',async()=>{
 const big={kind:'stay-plan',filler:'x'.repeat(MAX_MESSAGE_CHARS+10)};
 const message={role:'assistant',content:'',tool_calls:[call({programme:'Hyatt',nights:3})]};
 const seen=[];
 const request=async payload=>{chatRequest(payload);seen.push(payload.messages);return {message:{role:'assistant',content:'这次查询涉及的卡太多，请告诉我要看哪张卡或哪个地区。'}};};
 const r=await runAgentTurn({history:[],question:'凯悦积分住 3 晚够吗？',context:ctx,request,remoteTools:new Set(['plan_stay']),rounds:[{message,results:{c1:big}}]});
 const tool=seen[0].find(m=>m.role==='tool');
 assert.equal(JSON.parse(tool.content).error,'result_too_large');assert.ok(!tool.content.includes('xxxx'));
 assert.ok(r.answer.includes('哪张卡'));
 assert.equal(r.trace.find(t=>t.type==='tool').tooLarge,true);
});

// #756: a stated nightly cash rate against the award, all maths in code. Synthetic rates; Marriott via Membership Rewards US
// is 1:1 at the default 1.5 cents, via Ultimate Rewards has no published rate, and via Membership Rewards HK is valued in HKD.
const stay=(extra,c=ctx)=>runWalletTool(call({programme:'Marriott',nights:3,pointsPerNight:30000,...extra}),c);
const mrUS=r=>r.cashComparison.rows.find(x=>x.programme==='Membership Rewards'&&x.region==='US');
const usd=(rate,extra={})=>stay({cashRatePerNight:rate,cashRateCurrency:'USD',...extra});

test('stay cash comparison: cash cheaper, award cheaper and equal come from code',()=>{
 // 90,000 points at 1.5 cents is 1,350.00; 3 nights at 400 plus 60 taxes is 1,260.00.
 const cash=mrUS(usd(400,{taxesAndFees:60}));
 assert.deepEqual([cash.status,cash.hotelPoints,cash.pointsSpent,cash.pointsCashEquivalent,cash.awardTotal,cash.cashTotal,cash.cheaper],['computed',90000,90000,1350,1350,1260,'cash-cheaper']);
 assert.deepEqual(cash.pointValue,{cents:1.5,basis:'default'});
 assert.equal(cash.centsPerHotelPoint,1.4,'1,260.00 / 90,000 points');assert.equal(cash.centsPerPointSpent,1.4);
 const award=mrUS(usd(500));
 assert.deepEqual([award.cashTotal,award.cheaper,award.centsPerHotelPoint],[1500,'award-cheaper',1.67]);
 assert.equal(mrUS(usd(450)).cheaper,'equal');
 // A value the user said in this chat comes first.
 const own=mrUS(usd(450,{pointValues:{MR:2}}));
 assert.deepEqual([own.pointValue.basis,own.awardTotal,own.cheaper],['stated',1800,'cash-cheaper']);
 const r=usd(400);assert.equal(r.cashComparison.status,'computed');assert.equal(r.cashComparison.cashTotal,1200);assert.match(r.cashComparison.note,/not cash out of pocket/);
 assert.ok(r.valuation.programmes.some(v=>v.basis==='default'));
});

test('stay cash comparison gives nothing when the inputs cannot support it',()=>{
 const r=usd(400);
 const hk=r.cashComparison.rows.find(x=>x.region==='HK');
 assert.deepEqual([hk.status,hk.pointValueCurrency,hk.cashRateCurrency],['currency-mismatch','HKD','USD']);
 assert.equal(hk.cheaper,undefined);assert.equal(hk.awardTotal,undefined);assert.match(hk.note,/differ/);
 const ur=r.cashComparison.rows.find(x=>x.programme==='Ultimate Rewards');
 assert.equal(ur.status,'rate-not-published');assert.equal(ur.pointsSpent,undefined);assert.equal(ur.cheaper,undefined);
 const noAward=runWalletTool(call({programme:'Marriott',nights:3,cashRatePerNight:400,cashRateCurrency:'USD'}),ctx).cashComparison;
 assert.equal(noAward.status,'not-computed');assert.ok(noAward.rows.every(x=>x.status==='no-award-price'&&x.cheaper===undefined));
 const noValue=mrUS(stay({cashRatePerNight:400,cashRateCurrency:'USD'},{...ctx,marketDefaults:false}));
 assert.equal(noValue.status,'no-point-value');assert.equal(noValue.awardTotal,undefined);
 // Every Hyatt path in this wallet has no published rate: nothing is compared.
 const hyatt=runWalletTool(call({programme:'Hyatt',nights:3,pointsPerNight:20000,cashRatePerNight:300,cashRateCurrency:'USD'}),ctx).cashComparison;
 assert.equal(hyatt.status,'not-computed');assert.ok(hyatt.rows.every(x=>x.status==='rate-not-published'));
});

test('no stated cash rate: no cashComparison and no valuation are returned',()=>{
 const r=stay({});
 assert.equal(r.cashComparison,undefined);assert.equal(r.valuation,undefined);
 assert.ok(rows(r).some(x=>x.stay.status==='computed'),'the points maths still runs');
});

test('a hotel credit marked unused is netted against the cash side as a possible saving',()=>{
 const r=usd(460),row=mrUS(r);
 assert.equal(row.cheaper,'award-cheaper','1,350 award against 1,380 cash');
 const plan=credit=>stayCashComparison({args:{nights:3,pointsPerNight:30000,cashRatePerNight:460,cashRateCurrency:'USD'},programmes:r.transfers.programmes,valuation:r.valuation,credits:{groups:{markedUnused:credit}}});
 const withCredit=plan([{publicLimit:100,currency:'USD'},{publicLimit:500,currency:'HKD'}]).rows.find(x=>x.region==='US'&&x.programme==='Membership Rewards');
 assert.deepEqual([withCredit.withUnusedCredit.unusedCredit,withCredit.withUnusedCredit.cashSide,withCredit.withUnusedCredit.cheaper],[100,1280,'cash-cheaper']);
 assert.equal(withCredit.cheaper,'award-cheaper','the headline verdict ignores the credit');
 assert.match(withCredit.withUnusedCredit.note,/not a certain one/);
 assert.equal(plan([]).rows.find(x=>x.region==='US'&&x.programme==='Membership Rewards').withUnusedCredit,undefined);
});

test('cash rate arguments are validated',()=>{
 for(const bad of [{cashRatePerNight:300},{cashRateCurrency:'USD'},{cashRatePerNight:0,cashRateCurrency:'USD'},{cashRatePerNight:300,cashRateCurrency:'usd'},{taxesAndFees:20},{cashRatePerNight:300,cashRateCurrency:'USD',taxesAndFees:-1},{cashRatePerNight:'300',cashRateCurrency:'USD'},{cashFare:300,cashRateCurrency:'USD'}])
  assert.throws(()=>validateToolCall(call({programme:'Hyatt',nights:2,...bad})),/invalid_arguments/);
 assert.equal(validateToolCall(call({programme:'Hyatt',nights:2,cashRatePerNight:300,cashRateCurrency:'USD',taxesAndFees:45.5,pointValues:{MR:2}})).name,'plan_stay');
});

// #757: with a stated rate, payCash is choose_card's own answer for a hotel at rate x nights + taxes; without one there is none.
const chooseCard=(args,c=ctx)=>runWalletTool({id:'c2',type:'function',function:{name:'choose_card',arguments:JSON.stringify(args)}},c);
test('payCash matches choose_card for the stated stay, is absent without a rate, and leaves cashComparison alone',()=>{
 for(const [rate,currency,taxes,pointValues] of [[400,'USD',60],[450,'USD',undefined,{MR:2}],[1200,'HKD',150.5]]){
  const extra={cashRatePerNight:rate,cashRateCurrency:currency,...(taxes!=null?{taxesAndFees:taxes}:{}),...(pointValues?{pointValues}:{})},r=stay(extra);
  const amount=Math.round(rate*100*3+(taxes||0)*100)/100;
  const cc=chooseCard({category:'hotel',amount,currency,nights:3,...(pointValues?{pointValues}:{})});
  assert.equal(r.payCash.kind,'pay-cash-card');
  assert.deepEqual(r.payCash.purchase,cc.purchase);assert.equal(r.payCash.purchase.amount,amount);assert.equal(r.payCash.purchase.nights,3);
  assert.deepEqual(r.payCash.choice,cc.choice);assert.deepEqual(r.payCash.rows,cc.rows.slice(0,STAY_PAY_CASH_ROWS));assert.deepEqual(r.payCash.pointValues,cc.pointValues);
  assert.equal(r.payCash.rowsNote===undefined,cc.rows.length<=STAY_PAY_CASH_ROWS);
  assert.match(r.payCash.note,/not looked up/);assert.match(r.payCash.note,/does not change/);
  // The verdict is the one stayCashComparison gives on its own inputs.
  assert.deepEqual(r.cashComparison,stayCashComparison({args:{programme:'Marriott',nights:3,pointsPerNight:30000,...extra},programmes:r.transfers.programmes,valuation:r.valuation,credits:r.credits}));
 }
 assert.equal(usd(400).payCash.purchase.amount,1200);
 assert.equal(stay({}).payCash,undefined);
 // Narrowing the plan's cards narrows payCash the same way.
 const one=stay({cardName:'Sapphire Reserve',cashRatePerNight:400,cashRateCurrency:'USD'});
 assert.deepEqual(one.payCash.choice,chooseCard({category:'hotel',amount:1200,currency:'USD',nights:3},{...ctx,cards:cards.filter(c=>c.name.includes('Sapphire Reserve'))}).choice);
});
test('payCash keeps plan_stay under the message limit on a wallet of the whole catalogue',()=>{
 const w=caseWallet(liveCases.find(x=>x.id==='stay-points-hotel'));
 assert.ok(w.cards.length>100);
 for(const programme of ['Hyatt','Marriott']){
  const r=runWalletTool(call({programme,nights:5,pointsPerNight:20000,points:90000,when:'12月20日到25日',cashRatePerNight:400,cashRateCurrency:'USD',taxesAndFees:60}),w);
  assert.ok(r.payCash.rows.length<=STAY_PAY_CASH_ROWS);assert.ok(r.payCash.choice.card);
  assert.ok(JSON.stringify(r).length<MAX_MESSAGE_CHARS,'plan_stay with payCash on the catalogue wallet: '+JSON.stringify(r).length);
 }
});

// #810: as for choose_card and plan_flight, a point value the user did not state is dropped before plan_stay runs, before the
// call enters history, and before the extension is handed the call. Synthetic values.
// The answer text is not under test: a grounding repair gets the last answer again.
const script=steps=>{let n=0;const requests=[];return {requests,request:async p=>{requests.push(structuredClone(p));const step=steps[Math.min(n++,steps.length-1)];assert.ok(typeof step==='string'||n===1,'unexpected model call');return {message:typeof step==='string'?{role:'assistant',content:step}:{role:'assistant',content:'',tool_calls:step}};}};};
const callArgs=messages=>messages.flatMap(x=>x.tool_calls||[]).map(c=>JSON.parse(c.function.arguments));
const stayArgs={programme:'Marriott',nights:3,pointsPerNight:30000,cashRatePerNight:400,cashRateCurrency:'USD',pointValues:{MR:2}};
test('plan_stay drops a point value the user did not state, and keeps one they did',async()=>{
 const m=script([[call(stayArgs)],'万豪住 3 晚，按默认市场估值比较，可在设置里改。']);
 const r=await runAgentTurn({history:[],question:'万豪 3 晚每晚 30000 分，现金每晚 400 美元，用积分划算吗？',context:ctx,request:m.request});
 const tool=JSON.parse(m.requests[1].messages.find(x=>x.role==='tool').content);
 const mr=tool.valuation.programmes.find(v=>v.programmeId==='amex-mr-us');
 assert.ok(['user','default'].includes(mr.basis),'an invented value is never basis stated: '+mr.basis);
 assert.ok(tool.cashComparison.rows.every(x=>x.pointValue?.basis!=='stated'));
 assert.deepEqual(callArgs(r.messages).map(a=>a.pointValues),[undefined],'an invented value never enters history');
 const s=script([[call(stayArgs)],'按你说的每点 2 美分比较。']);
 const said=await runAgentTurn({history:[],question:'万豪 3 晚每晚 30000 分，现金每晚 400 美元，MR 一点值 2 美分，用积分划算吗？',context:ctx,request:s.request});
 const kept=JSON.parse(s.requests[1].messages.find(x=>x.role==='tool').content);
 assert.deepEqual(kept.valuation.programmes.find(v=>v.programmeId==='amex-mr-us').basis,'stated');
 assert.deepEqual(callArgs(said.messages).map(a=>a.pointValues),[{MR:2}],'a stated value stays in the call');
 // The cloud path hands the extension the filtered call.
 const remote=await runAgentTurn({history:[],question:'万豪 3 晚每晚 30000 分，现金每晚 400 美元，用积分划算吗？',context:ctx,request:script([[call(stayArgs)]]).request,remoteTools:new Set(['plan_stay'])});
 const handed=JSON.parse(remote.pending.calls[0].function.arguments);
 assert.equal(handed.pointValues,undefined);assert.equal(handed.programme,'Marriott');
 assert.deepEqual(callArgs(remote.pending.rounds.map(x=>x.message??x)).map(a=>a.pointValues),[undefined]);
});

// #871: a stated number of rooms. Prices are per room unless the user said a total; code multiplies them before the points
// needed, the shortfall and the cash comparison, so the model never does. Stated points are a balance. Synthetic numbers only.
test('plan_stay multiplies per-room prices by the stated rooms before every calculation',()=>{
 const base={programme:'Marriott',nights:4,pointsPerNight:20000,points:100000,cashRatePerNight:250,cashRateCurrency:'USD',taxesAndFees:40.5,region:'US'};
 const one=runWalletTool(call(base),ctx),two=runWalletTool(call({...base,rooms:2}),ctx);
 const mr=r=>r.transfers.programmes.find(g=>g.programme==='Membership Rewards').partners.find(p=>p.stay?.status==='computed');
 const cmp=r=>r.cashComparison.rows.find(x=>x.programme==='Membership Rewards'&&x.status==='computed');
 assert.equal(mr(one).stay.totalHotelPoints,80000);assert.equal(mr(two).stay.totalHotelPoints,160000,'points needed for both rooms');
 assert.equal(mr(two).stay.spend,mr(one).stay.spend*2);
 assert.deepEqual(mr(one).stay.shortfall,{statedPoints:100000,pointsShort:Math.max(mr(one).stay.spend-100000,0),enough:mr(one).stay.spend<=100000});
 assert.deepEqual(mr(two).stay.shortfall,{statedPoints:100000,pointsShort:mr(two).stay.spend-100000,enough:false},'stated points are not multiplied');
 // Both sides of the cash comparison double: the rate and taxes, and the points spent.
 assert.equal(one.cashComparison.cashTotal,1040.5);assert.equal(two.cashComparison.cashTotal,2081);
 assert.deepEqual(two.cashComparison.cashRatePerNight,{amount:500,currency:'USD'});assert.equal(two.cashComparison.taxesAndFees,81);
 assert.equal(cmp(two).pointsSpent,cmp(one).pointsSpent*2);assert.equal(cmp(two).awardTotal,Math.round(cmp(one).awardTotal*200)/100);
 assert.equal(cmp(two).centsPerHotelPoint,cmp(one).centsPerHotelPoint,'cents per point is the same per room or for both');
 assert.equal(two.payCash.purchase.amount,2081);
 assert.deepEqual(two.rooms,{count:2,pricesStatedAs:'per-room',perRoom:{pointsPerNight:20000,cashRatePerNight:250,taxesAndFees:40.5},total:{pointsPerNight:40000,cashRatePerNight:500,taxesAndFees:81},note:two.rooms.note});
 assert.match(two.rooms.note,/never multiply/);
 // One room, or no argument, leaves the result as it was apart from the echo.
 const solo=runWalletTool(call({...base,rooms:1}),ctx);
 assert.equal(one.rooms,undefined);
 const {rooms,...rest}=solo;assert.deepEqual(rest,one);assert.equal(rooms.count,1);
 // A stated total is not multiplied again.
 const total=runWalletTool(call({...base,pointsPerNight:40000,cashRatePerNight:500,taxesAndFees:81,rooms:2,pricesStatedAs:'total'}),ctx);
 assert.equal(mr(total).stay.totalHotelPoints,160000);assert.equal(total.cashComparison.cashTotal,2081);
 assert.equal(cmp(total).awardTotal,cmp(two).awardTotal);assert.equal(total.rooms.perRoom,undefined);assert.equal(total.rooms.pricesStatedAs,'total');
});

test('plan_stay takes rooms only as a whole number, and pricesStatedAs only with rooms',()=>{
 for(const bad of [{rooms:1.5},{rooms:0},{rooms:10},{pricesStatedAs:'total'},{rooms:2,pricesStatedAs:'per-traveller'},{rooms:2,pricesStatedAs:'each'}])
  assert.throws(()=>validateToolCall(call({programme:'Hyatt',nights:2,...bad})),/invalid_arguments/,JSON.stringify(bad));
 assert.doesNotThrow(()=>validateToolCall(call({programme:'Hyatt',nights:2,rooms:2,pricesStatedAs:'total'})));
});

// #899: a stay abroad paid in cash is ranked net of each card's foreign transaction fee, as choose_card does for a purchase abroad.
const FEE_CARD={id:'t-fee',productId:'chase-us-ink-business-cash-credit-card',name:'Ink Business Cash',bank:'Chase',region:'US',currency:'USD'};
const FREE_CARD={id:'t-free',productId:'chase-us-chase-freedom-flex-credit-card',name:'Freedom Flex',bank:'Chase',region:'US',currency:'USD'};
const feeCtx=order=>({cards:order,events:[],day:'2026-11-26'});
const abroad=(extra,c)=>runWalletTool(call({programme:'Hyatt',nights:3,cashRatePerNight:300,cashRateCurrency:'EUR',...extra}),c);
test('plan_stay destination abroad puts foreignFee on the payCash rows and ranks net of it; without it today\'s result stays',()=>{
 for(const order of [[FEE_CARD,FREE_CARD],[FREE_CARD,FEE_CARD]]){
  const c=feeCtx(order),withDest=abroad({destination:'MX'},c),without=abroad({},c);
  const cc=chooseCard({category:'hotel',amount:900,currency:'EUR',nights:3,country:'MX'},c);
  assert.deepEqual(withDest.payCash.choice,cc.choice);assert.deepEqual(withDest.payCash.rows,cc.rows.slice(0,STAY_PAY_CASH_ROWS));
  assert.equal(withDest.payCash.choice.card,FREE_CARD.name);
  assert.equal(withDest.payCash.rows.find(r=>r.card===FEE_CARD.name).foreignFee.rate,3);
  assert.ok(!withDest.payCash.purchase.assumptions?.includes('country-assumed-domestic-for-each-card')&&withDest.payCash.purchase.country==='MX');
  assert.deepEqual(without.payCash,runWalletTool(call({programme:'Hyatt',nights:3,cashRatePerNight:300,cashRateCurrency:'EUR'}),c).payCash);
  assert.equal(without.payCash.purchase.country,null);
 }
});
test('a stay in the card currency abroad with a destination is no longer assumed domestic',()=>{
 const c=feeCtx([FEE_CARD,FREE_CARD]);
 const r=abroad({destination:'MX',cashRateCurrency:'USD'},c),base=abroad({cashRateCurrency:'USD'},c);
 assert.equal(r.payCash.purchase.country,'MX');assert.equal(base.payCash.purchase.country,null);
 assert.equal(r.payCash.rows.find(x=>x.card===FEE_CARD.name).foreignFee.applies,'unconfirmed');
 assert.equal(base.payCash.rows.find(x=>x.card===FEE_CARD.name).foreignFee,undefined);
});
test('plan_trip forwards destination to the stay payCash; the flight payCash is unchanged',()=>{
 const c=feeCtx([FEE_CARD,FREE_CARD]);
 const trip=extra=>runWalletTool({id:'t1',type:'function',function:{name:'plan_trip',arguments:JSON.stringify({airline:'Delta',route:'JFK to CUN',programme:'Hyatt',nights:3,cashRatePerNight:300,cashRateCurrency:'EUR',cashFare:500,cashFareCurrency:'EUR',...extra})}},c);
 const withDest=trip({destination:'MX'}),without=trip({});
 assert.equal(withDest.stay.payCash.rows.find(r=>r.card===FEE_CARD.name).foreignFee.rate,3);
 assert.equal(withDest.stay.payCash.choice.card,FREE_CARD.name);
 assert.equal(without.stay.payCash.purchase.country,null);
 assert.deepEqual(withDest.flight.payCash,without.flight.payCash);
});
test('plan_stay destination must be two capital letters',()=>{
 for(const bad of ['usa','mx','M','MEX','M1',5,''])assert.throws(()=>validateToolCall(call({programme:'Hyatt',nights:2,destination:bad})),/invalid_arguments/);
 assert.equal(validateToolCall(call({programme:'Hyatt',nights:2,destination:'MX'})).name,'plan_stay');
});
