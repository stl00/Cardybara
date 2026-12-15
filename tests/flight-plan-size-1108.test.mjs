// #1108: on a wallet holding the whole catalogue (synthetic), a standalone plan_flight returned more than one chat message
// holds, mostly its per-card protections list, so the agent loop replaced it with result_too_large and the model got no
// figures. These tests run the tool on that wallet and the real agent loop with a canned provider (no network, no key).
import test from 'node:test';
import assert from 'node:assert/strict';
import {runLiveCase,caseWallet} from '../evals/live-case.mjs';
import {liveCases} from '../evals/fixtures.mjs';
import {runWalletTool} from '../src/walletAgent.js';
import * as bounds from '../src/planBounds.js';
import {chatAgent} from '../scripts/chat-agent.mjs';
import {MAX_MESSAGE_CHARS} from '../src/chatProtocol.js';
import {validToolResult} from '../src/cloudProtocol.js';

const c=liveCases.find(x=>x.id==='trip-points-whole-hant');
const ARGS={airline:'Delta',milesNeeded:80000,points:150000,when:'12月20日到25日',destination:'JP'};
const CASH={...ARGS,route:'SFO to Tokyo',travellers:2,cashFare:900,cashFareCurrency:'USD'};
const call=args=>({id:'call_1',type:'function',function:{name:'plan_flight',arguments:JSON.stringify(args)}});

test('plan_flight on the whole-catalogue wallet stays clearly under the message limit and says what it left out',()=>{
 const wallet=caseWallet(c);
 for(const [args,language] of [[{airline:'Delta'},'en'],[ARGS,'zh-TW'],[CASH,'en'],[CASH,'zh-CN']]){
  const r=runWalletTool(call(args),{...wallet,language}),chars=JSON.stringify(r).length;
  assert.ok(chars<MAX_MESSAGE_CHARS*0.8,language+' plan_flight keeps headroom under the message limit: '+chars);
  assert.equal(validToolResult(r),true);
  const {cards,omittedCards,omittedCardsNote}=r.protections;
  assert.equal(cards.length+omittedCards.found+omittedCards.notFound,wallet.cards.length,'every card is listed or counted');
  assert.ok(omittedCards.found>0&&omittedCards.notFound>0);
  assert.ok(cards.some(x=>x.status==='found'&&x.coverage.length)&&cards.some(x=>x.status==='not_found'));
  assert.match(omittedCardsNote,/find_protections narrowed by cardName or region/);
  if(args.cashFare){assert.ok(r.payCash.choice);assert.ok(r.payCash.rows.length<=3);assert.match(r.payCash.rowsNote,/choose_card/);assert.equal(r.cashComparison.status,'computed');}
  if(args.milesNeeded)assert.ok(r.transfers.programmes.some(g=>g.partners.some(p=>p.toReachMiles)));
 }
});

test('a protections list within the bounds, and a plan under the size limit, are left as they are',()=>{
 const protections={scored:false,cards:[{name:'A',status:'found',coverage:[]},{name:'B',status:'not_found',coverage:[]}]};
 assert.equal(bounds.boundProtectionCards(protections,{found:1,notFound:1}),protections);
 assert.deepEqual(bounds.boundProtectionCards(protections,{found:1,notFound:0}).omittedCards,{found:0,notFound:1});
 const plan={kind:'flight-plan',protections};
 assert.equal(bounds.fitFlightPlan(plan),plan);
 const wallet=caseWallet(c),few={...wallet,cards:wallet.cards.slice(0,20)};
 const r=runWalletTool(call(CASH),few);
 assert.equal(r.protections.cards.length,20);assert.equal(r.protections.omittedCards,undefined);
 assert.equal(r.payCash.rowsNote,undefined);assert.ok(r.payCash.rows.length>3);
});

test('plan_flight reaches the model through the real agent loop instead of result_too_large',async()=>{
 const replies=[{role:'assistant',content:'',tool_calls:[call(CASH)]},{role:'assistant',content:'機位和票價未查。'}];
 const sent=[];let n=0;
 const fetcher=async(url,init)=>{sent.push(JSON.parse(init.body));const message=replies[Math.min(n++,1)];return Response.json({id:'x',object:'chat.completion',choices:[{index:0,message,finish_reason:message.tool_calls?'tool_calls':'stop'}],usage:{prompt_tokens:1,completion_tokens:1}});};
 const r=await runLiveCase(c,{chat:p=>chatAgent({DEEPSEEK_API_KEY:'canned'},p,fetcher)});
 assert.equal(r.detail.error,undefined);
 const tool=sent[1].messages.find(m=>m.role==='tool');
 assert.ok(tool,'the plan result is sent back to the model');assert.ok(!tool.content.includes('result_too_large'));
 const plan=JSON.parse(tool.content);
 assert.equal(plan.kind,'flight-plan');assert.ok(plan.protections.omittedCards.found>0);assert.ok(plan.cashComparison);
});
