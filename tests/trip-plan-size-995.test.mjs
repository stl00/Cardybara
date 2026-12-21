// #995: trip-points-whole-hant failed live. On the case wallet (the whole catalogue, synthetic) plan_trip returned more
// than one chat message holds, so the agent loop replaced it with result_too_large and the budget (sum and shortfall) was
// lost. Separately, a bilingual programme name such as "達美 Delta" matched no transfer partner, so no budget was worked
// out. These tests run the tool on the same wallet and the real agent loop with a canned provider (no network, no key).
import test from 'node:test';
import assert from 'node:assert/strict';
import {runLiveCase,caseWallet} from '../evals/live-case.mjs';
import {liveCases} from '../evals/fixtures.mjs';
import {runWalletTool} from '../src/walletAgent.js';
import {partnerMatches} from '../src/transferRoutes.js';
import {boundCredits,boundTransferCards} from '../src/planBounds.js';
import {chatAgent} from '../scripts/chat-agent.mjs';
import {MAX_MESSAGE_CHARS} from '../src/chatProtocol.js';
import {validToolResult} from '../src/cloudProtocol.js';

const c=liveCases.find(x=>x.id==='trip-points-whole-hant');
const DELTA='programme.delta-skymiles',MARRIOTT='programme.marriott-bonvoy',HYATT='programme.world-of-hyatt';
// The arguments the live model passed, with the bilingual names it used.
const ARGS={airline:'達美 Delta',programme:'萬豪 Marriott',nights:5,milesNeeded:80000,pointsPerNight:20000,points:150000,when:'12月20日到25日',destination:'JP'};
// The same trip with English names, which resolved before #995: on main its plan was too large to send at all.
const ENGLISH={...ARGS,airline:'Delta',programme:'Marriott'};
const call=(name,args,id='call_1')=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});

test('a programme named in two scripts resolves to that programme, and two different programmes resolve to none',()=>{
 for(const name of ['達美 Delta','达美 Delta','Delta 达美','达美Delta','Delta (達美)','Delta / 达美'])assert.equal(partnerMatches(DELTA,name),true,name);
 for(const name of ['萬豪 Marriott','万豪 Marriott','Marriott（萬豪）'])assert.equal(partnerMatches(MARRIOTT,name),true,name);
 // What already matched still does.
 for(const name of ['Delta','達美','SkyMiles'])assert.equal(partnerMatches(DELTA,name),true,name);
 // Two programmes named together are never guessed into either.
 for(const [id,name] of [[MARRIOTT,'万豪 Hyatt'],[HYATT,'万豪 Hyatt'],[DELTA,'Delta / Marriott'],[MARRIOTT,'Delta / Marriott'],[DELTA,'达美 Marriott']])assert.equal(partnerMatches(id,name),false,name);
 // A part that names no programme is not dropped to make a match.
 assert.equal(partnerMatches(DELTA,'達美 Qwerty'),false);
});

test('bounded lists keep every count and say how many entries were left out',()=>{
 const item=i=>({card:'Card '+i,title:'Credit '+i});
 const credits={groups:{markedUnused:[item(1)],unknownStatus:[item(2),item(3),item(4)],noFixedCycle:[item(5)]},groupCounts:{markedUnused:1,unknownStatus:3,noFixedCycle:1},totalItems:5,truncated:false};
 const cut=boundCredits(credits,3,{use:'hotel'});
 assert.deepEqual(cut.groups,{markedUnused:[item(1)],unknownStatus:[item(2),item(3)],noFixedCycle:[]});
 assert.equal(cut.truncated,true);assert.equal(cut.omittedItems,2);assert.deepEqual(cut.groupCounts,credits.groupCounts);assert.match(cut.omittedNote,/2 more are not shown.*query_credits with use hotel/);
 assert.equal(boundCredits(credits,5),credits,'a list within the bound is unchanged');
 const names=n=>Array.from({length:n},(_,i)=>'Card '+i);
 const once=boundTransferCards({programmes:[{partners:[1]}],matchedCards:names(30),cardsWithoutTransferRecord:names(3)},24);
 assert.deepEqual(once.omittedCards,{matchedCards:6});assert.equal(once.matchedCards.length,24);assert.equal(once.cardsWithoutTransferRecord.length,3);assert.deepEqual(once.programmes,[{partners:[1]}]);
 // A list cut again (a plan_trip leg) still counts everything it left out.
 assert.deepEqual(boundTransferCards(once,12).omittedCards,{matchedCards:18});
});

test('plan_trip on the whole-catalogue wallet keeps its budget, with headroom under the message limit',()=>{
 const r=runWalletTool(call('plan_trip',ARGS),caseWallet(c)),chars=JSON.stringify(r).length;
 assert.ok(chars<MAX_MESSAGE_CHARS*0.75,'plan_trip keeps headroom under the message limit: '+chars);
 assert.equal(r.budget.status,'computed');
 const mr=r.budget.rows.find(x=>x.programme==='Membership Rewards'&&x.region==='US');
 assert.equal(mr.totalPoints,180000);assert.deepEqual(mr.shortfall,{statedPoints:150000,pointsShort:30000,enough:false});
 // The transfer rows the budget rests on stay whole; the long lists say what they left out and how to narrow.
 assert.ok(r.flight.transfers.programmes.some(g=>g.partners.some(p=>p.partner==='Delta SkyMiles'&&p.toReachMiles?.spend===80000)));
 assert.ok(r.stay.transfers.programmes.some(g=>g.partners.some(p=>p.partner==='Marriott Bonvoy')));
 for(const leg of [r.flight,r.stay]){
  assert.ok(leg.transfers.omittedCards&&Object.values(leg.transfers.omittedCards).every(n=>n>0));assert.match(leg.transfers.omittedCardsNote,/cardName or region/);
  // The flight leg held 10 credits before #1245 moved fee waivers out of credit, so only the stay leg is still cut.
  if(leg===r.stay){assert.equal(leg.credits.truncated,true);assert.ok(leg.credits.omittedItems>0);assert.match(leg.credits.omittedNote,/query_credits/);}
  assert.equal(Object.values(leg.credits.groups).reduce((n,g)=>n+g.length,0)+(leg.credits.omittedItems||0),leg.credits.totalItems);
 }
});

test('with a stated cash price on both legs plan_trip still fits one message and the hosted tool-result limit',()=>{
 const r=runWalletTool(call('plan_trip',{...ENGLISH,cashFare:900,cashFareCurrency:'USD',cashRatePerNight:400,cashRateCurrency:'USD'}),caseWallet(c)),chars=JSON.stringify(r).length;
 assert.ok(chars<MAX_MESSAGE_CHARS*0.9,'plan_trip with both cash comparisons: '+chars);assert.equal(validToolResult(r),true);
 assert.equal(r.budget.status,'computed');assert.ok(r.flight.cashComparison&&r.stay.cashComparison);
 for(const leg of [r.flight,r.stay]){assert.ok(leg.payCash.choice);assert.ok(leg.payCash.rows.length<=3);assert.ok(leg.payCash.pointValues.some(v=>v.programme===leg.payCash.choice.pointValue?.programme)||!leg.payCash.choice.pointValue);}
});

test('trip-points-whole-hant completes through the real agent loop with the plan, budget included, sent to the model',async()=>{
 const replies=[{role:'assistant',content:'',tool_calls:[call('plan_trip',ENGLISH)]},{role:'assistant',content:'按 2026-12-20 至 2026-12-25 計算。同一個 Membership Rewards 帳戶：機票 80,000 點加酒店 100,000 點，合計 180,000 點，比你的 150,000 點還差 30,000 點，不夠。機位和房態未查。另有未標記的航空抵扣：IHG Premier 的 United TravelBank、Morgan Stanley Platinum Card 的航司雜費抵扣、Hilton Honors Aspire Card 的機票抵扣。'}];
 const sent=[];let n=0;
 const fetcher=async(url,init)=>{sent.push(JSON.parse(init.body));const message=replies[Math.min(n++,1)];return Response.json({id:'x',object:'chat.completion',choices:[{index:0,message,finish_reason:message.tool_calls?'tool_calls':'stop'}],usage:{prompt_tokens:1,completion_tokens:1}});};
 const r=await runLiveCase(c,{chat:p=>chatAgent({DEEPSEEK_API_KEY:'canned'},p,fetcher)});
 assert.equal(r.detail.error,undefined);
 // The second request carries the plan itself, budget included, not result_too_large.
 const tool=sent[1].messages.find(m=>m.role==='tool');
 assert.ok(tool,'the plan result is sent back to the model');assert.ok(!tool.content.includes('result_too_large'));
 assert.equal(JSON.parse(tool.content).budget.status,'computed');
 assert.ok(Object.values(r.checks).every(Boolean),JSON.stringify(r.checks));
});
