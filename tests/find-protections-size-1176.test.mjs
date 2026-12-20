// #1176: find_protections with no narrowing on a wallet holding the whole catalogue (synthetic) is sent in the same round
// as plan_flight or plan_trip; it must stay clearly under the chat message limit (the agent loop drops a result over it).
import test from 'node:test';
import assert from 'node:assert/strict';
import {caseWallet} from '../evals/live-case.mjs';
import {liveCases} from '../evals/fixtures.mjs';
import {runWalletTool} from '../src/walletAgent.js';
import {fitProtections,PROTECTIONS_RESULT_CHARS} from '../src/planBounds.js';
import {MAX_MESSAGE_CHARS} from '../src/chatProtocol.js';
import {validToolResult} from '../src/cloudProtocol.js';

const wallet=caseWallet(liveCases.find(x=>x.id==='trip-points-whole-hant'));
const run=(args,ctx)=>runWalletTool({id:'call_1',type:'function',function:{name:'find_protections',arguments:JSON.stringify(args)}},ctx);

test('find_protections on the whole-catalogue wallet keeps headroom under the message limit and counts what it cut',()=>{
 for(const language of ['en','zh-CN'])for(const args of [{},{region:'US'}]){
  const r=run(args,{...wallet,language}),chars=JSON.stringify(r).length,label=language+' '+JSON.stringify(args);
  assert.ok(chars<MAX_MESSAGE_CHARS*0.8,label+': '+chars);
  assert.equal(validToolResult(r),true);
  const selected=r.matchedCards.length+r.omitted.matchedCards;
  assert.equal(r.cards.length+r.omitted.cards.found+r.omitted.cards.notFound,selected,'every card is listed or counted');
  assert.ok(r.omitted.cards.notFound>0&&r.cards.some(c=>c.status==='found')&&r.cards.some(c=>c.status==='not_found'));
  assert.equal(r.rules.length,12);assert.ok(r.totalMatches>=r.rules.length);
  assert.equal(r.truncated,true);
  assert.match(r.omittedNote,/never call it uncovered/);assert.match(r.omittedNote,/type, cardName or region/);
  assert.match(r.notFoundNote,/Never say they have no coverage/);
 }
});

test('narrowed calls and small wallets are returned whole; a type on the whole wallet still fits',()=>{
 const few={...wallet,cards:wallet.cards.slice(0,3),language:'en'};
 for(const [args,ctx] of [[{},few],[{cardName:'Sapphire Reserve'},{...wallet,language:'en'}],[{region:'HK'},{...wallet,language:'zh-CN'}]]){
  const r=run(args,ctx);
  assert.ok(JSON.stringify(r).length<=PROTECTIONS_RESULT_CHARS,JSON.stringify(args));
  assert.equal(r.omitted,undefined);assert.equal(r.omittedNote,undefined);
  assert.equal(fitProtections(r),r);
 }
 const r=run({type:'rental-car'},{...wallet,language:'en'});
 assert.ok(JSON.stringify(r).length<MAX_MESSAGE_CHARS*0.8);assert.equal(validToolResult(r),true);
});
