// #1186: convert_points and points_accounts with no narrowing, on a wallet holding the whole catalogue (synthetic), came to
// 100% and 87% of one chat message. They are now cut like plan_flight (#1108): only over a threshold, with counts of what was
// left out. Offline only; no network, no key.
import test from 'node:test';
import assert from 'node:assert/strict';
import {runWalletTool} from '../src/walletAgent.js';
import {caseWallet} from '../evals/live-case.mjs';
import {context,liveCases} from '../evals/fixtures.mjs';
import {MAX_MESSAGE_CHARS} from '../src/chatProtocol.js';
import {validToolResult} from '../src/cloudProtocol.js';
import {fitConvertPoints,fitPointsAccounts,POINTS_RESULT_CHARS} from '../src/planBounds.js';

const call=(name,args)=>({id:'c1',type:'function',function:{name,arguments:JSON.stringify(args)}});
const run=(name,args,language,wallet=context)=>runWalletTool(call(name,args),{...wallet,language});

test('unnarrowed convert_points and points_accounts stay under 80% of the message limit, valid, and say what they left out',()=>{
 for(const language of ['en','zh-CN'])for(const [name,args] of [['convert_points',{}],['convert_points',{points:50000}],['points_accounts',{}]]){
  const r=run(name,args,language),chars=JSON.stringify(r).length;
  assert.ok(chars<MAX_MESSAGE_CHARS*0.8,`${language} ${name} ${JSON.stringify(args)}: ${chars}`);
  assert.equal(validToolResult(r),true);
  assert.equal(r.truncated,true);
  assert.match(r.omittedCardsNote,/cardName, partner, programme or region/);
  assert.match(r.omittedCardsNote,/no transfer relationship or no points/);
  assert.ok(r.omittedCards.matchedCards>0);
  assert.equal(r.matchedCards.length+r.omittedCards.matchedCards,context.cards.length,'every card is listed or counted');
 }
});

test('a cut list never turns a left-out card into one without a record; the without-record semantics stay',()=>{
 const r=run('convert_points',{},'en');
 assert.ok(r.cardsWithoutTransferRecord.length+r.omittedCards.cardsWithoutTransferRecord>0);
 assert.match(r.withoutRecordNote,/not proof they cannot transfer/);
 assert.equal(r.programmes.length,4);
 for(const g of r.programmes)for(const p of g.partners)assert.ok(p.rate&&p.sources.length);
 const full=run('points_accounts',{},'en');
 assert.ok(full.programmes.length>0&&full.cardsOutside.length+full.omittedCards.cardsOutside>0);
});

test('narrowed calls and the held-card cases come back unchanged: no cut, no omitted counts',()=>{
 const narrowed=[['convert_points',{cardName:'Gold'}],['convert_points',{partner:'Hyatt'}],['points_accounts',{programme:'Membership Rewards'}],['points_accounts',{programme:'Ultimate Rewards'}],['points_accounts',{cardName:'Gold'}]];
 for(const [name,args] of narrowed){
  const r=run(name,args,'en');
  assert.equal(r.omittedCards,undefined,name+JSON.stringify(args));
  assert.ok(JSON.stringify(r).length<=POINTS_RESULT_CHARS);
  assert.equal(name==='convert_points'?fitConvertPoints(r):fitPointsAccounts(r),r,'under the threshold the result is returned as is');
 }
 for(const id of ['convert-stated-points','points-add-up','redemption-cash-vs-transfer']){
  const c=liveCases.find(x=>x.id===id),wallet=caseWallet(c);
  const args=c.expectedArgs;
  const r=run(c.expectTool,args,'zh-CN',wallet);
  assert.equal(r.omittedCards,undefined,id);
  assert.notEqual(r.truncated,true,id);
  assert.equal((c.expectTool==='convert_points'?fitConvertPoints:fitPointsAccounts)(r),r,id);
 }
});
