// #1003: since #719 a protection question runs find_benefits beside find_protections, and a card named with its region
// competes with "search in the same round". Offline: tool results and prompt text only; no model, no network, no key.
import test from 'node:test';
import assert from 'node:assert/strict';
import {runWalletTool,agentTools} from '../src/walletAgent.js';
import {SYSTEM} from '../src/chatProtocol.js';
import {caseWallet} from '../evals/live-case.mjs';

const call=args=>({id:'t',function:{name:'find_benefits',arguments:JSON.stringify(args)}});
const wallet=caseWallet({heldProductIds:['amex-us-us-blue-cash-everyday'],expectTool:'find_protections'});

test('an empty protection search says no record, never no coverage, and suggests no unrelated scenario', () => {
 for(const query of ['航班延误 保障','flight delay insurance','trip delay']){
  const r=runWalletTool(call({query,category:'protection',cardName:'Blue Cash Everyday'}),wallet);
  assert.equal(r.rules.length,0,query);
  assert.equal(r.suggestions,undefined,query);
  const note=r.notFoundNote||r.unknownSubject?.note;
  assert.match(note,/say no record was found/,query);
  assert.match(note,/guide to benefits/,query);
  assert.match(note,/Never say the card has no coverage/,query);
  assert.doesNotMatch(note,/none of their cards lists/,query);
 }
});

test('an empty search outside protection keeps its suggestions', () => {
 const r=runWalletTool(call({query:'航班延误',cardName:'Blue Cash Everyday'}),wallet);
 assert.equal(r.rules.length,0);
 assert.equal(r.notFoundNote,undefined);
 assert.ok(r.suggestions||r.unknownSubject);
});

test('a card named with its region is listed and restricted before the benefit search answers for it', () => {
 assert.match(SYSTEM,/A card named with its country or region[^.]*call list_cards, then find_benefits with that card's region and listed cardName/);
});

// #1330: a shortened cardName ("Platinum") also reaches Peninsula Platinum, so the prompt and the tool both say to copy the listed name exactly.
test('the listed card name is copied exactly, never shortened',()=>{
 assert.match(SYSTEM,/listed cardName, copied exactly as list_cards shows it and never a shortened word/);
 const tool=agentTools.find(t=>t.function.name==='find_benefits');
 assert.match(tool.function.parameters.properties.cardName.description,/copied exactly as list_cards shows it.*never shorten a listed name/);
});

// #1330 behaviour: the shortened name that failed the live eval is flagged as ambiguous; the listed name resolves to one card.
test('a shortened card name that also matches another card is flagged, the listed name is restricted to one card',()=>{
 const hk=caseWallet({expectTool:'find_benefits'});
 const short=runWalletTool(call({query:'Hilton status registration',cardName:'Platinum',region:'HK'}),hk);
 assert.ok(short.matchedCards.includes('The Platinum Card'));
 assert.ok(short.matchedCards.includes('American Express Peninsula Platinum Card'));
 assert.deepEqual(short.ambiguousCardName.matchedCards,short.matchedCards);
 assert.match(short.ambiguousCardName.note,/copied exactly as list_cards shows it/);
 const exact=runWalletTool(call({query:'Hilton status registration',cardName:'The Platinum Card',region:'HK'}),hk);
 assert.deepEqual(exact.matchedCards,['The Platinum Card']);
 assert.equal(exact.ambiguousCardName,undefined);
});

// #1330: the live eval then showed the model filtering by programme (Hilton) alone and dropping region and cardName.
test('a named programme is added to region and cardName, never used instead of them',()=>{
 assert.match(SYSTEM,/add programme, never use it instead of region and cardName/);
 const tool=agentTools.find(t=>t.function.name==='find_benefits');
 assert.match(tool.function.parameters.properties.programme.description,/never replaces region and cardName/);
});

// #1330 code guard: a programme-only find_benefits call gets the held card's region and name when the question names one card.
import {completeBenefitScope} from '../src/walletAgent.js';
test('a programme-only find_benefits call is completed with the card the question names',()=>{
 const w=caseWallet({expectTool:'find_benefits'}),cards=w.cards;
 const q='How do I register my Hong Kong Platinum Card for Hilton status?';
 const got=completeBenefitScope({programme:'Hilton',query:'Hilton status'},q,cards);
 assert.equal(got.region,'HK');assert.equal(got.cardName,'The Platinum Card');
 const keep=completeBenefitScope({programme:'Hilton',query:'x',region:'CA',cardName:'Other'},q,cards);
 assert.equal(keep.cardName,'Other');assert.equal(keep.region,'CA');
 assert.deepEqual(completeBenefitScope({query:'Hilton'},q,cards),{query:'Hilton'});
 assert.deepEqual(completeBenefitScope({programme:'Hilton',query:'x'},'How do I get Hilton status?',cards),{programme:'Hilton',query:'x'});
});

import {runAgentTurn} from '../src/agentSession.js';
test('the turn runs and records find_benefits with the completed region and cardName',async()=>{
 const w=caseWallet({expectTool:'find_benefits'});let n=0;
 const request=async()=>({message:n++===0
  ?{role:'assistant',content:'',tool_calls:[{id:'c1',type:'function',function:{name:'find_benefits',arguments:JSON.stringify({query:'Hilton status registration',programme:'Hilton'})}}]}
  :{role:'assistant',content:'Register through the issuer page.'}});
 const r=await runAgentTurn({history:[],question:'How do I register my Hong Kong Platinum Card for Hilton status?',context:w,request}).catch(e=>e);
 const sent=(r.messages||[]).flatMap(m=>m.tool_calls||[]).map(t=>JSON.parse(t.function.arguments));
 assert.equal(sent[0]?.region,'HK');assert.equal(sent[0]?.cardName,'The Platinum Card');
});

// #1330: the live check on find_benefits arguments reads the model's own calls and, separately, the calls that ran after code completion.
import {runLiveCase} from '../evals/live-case.mjs';
const argCall=args=>({id:'c1',type:'function',function:{name:'find_benefits',arguments:JSON.stringify(args)}});
const scopeCase=()=>({id:'t',question:'q',expectTool:'find_benefits',expectedArgs:{region:'HK',cardName:'The Platinum Card'}});
const scopeChecks=async(modelArgs,ranArgs)=>(await runLiveCase(scopeCase(),{
 chat:async()=>({content:'',tool_calls:[argCall(modelArgs)]}),
 turn:async({request})=>{await request({});return {answer:'ok',trace:[],tools:['find_benefits'],memory:{},messages:[{role:'assistant',tool_calls:[argCall(ranArgs)]}],context:{}};}})).checks;
test('the live arguments check fails when the model dropped cardName even though code completed it',async()=>{
 const checks=await scopeChecks({query:'x',programme:'Hilton'},{query:'x',programme:'Hilton',region:'HK',cardName:'The Platinum Card'});
 assert.equal(checks.expectedArguments,false);
 assert.equal(checks.expectedExecutedArguments,true);
});
test('the live arguments check passes both ways when the model named the card, and fails the executed one when the call that ran lacks it',async()=>{
 const full={query:'x',region:'HK',cardName:'The Platinum Card'};
 const ok=await scopeChecks(full,full);
 assert.equal(ok.expectedArguments,true);assert.equal(ok.expectedExecutedArguments,true);
 const lost=await scopeChecks(full,{query:'x',programme:'Hilton'});
 assert.equal(lost.expectedArguments,true);assert.equal(lost.expectedExecutedArguments,false);
});

// #1330: a passing mention of another card must not pick that card.
test('completeBenefitScope does not pick a card the question only mentions in passing',()=>{
 const all=caseWallet({expectTool:'find_benefits'}).cards;
 const pick=(name,region)=>all.find(c=>c.name===name&&c.region===region);
 const cards=[pick('The Platinum Card','HK'),pick('Sapphire Reserve','US')];
 assert.ok(cards.every(Boolean));
 const bare={programme:'Hilton',query:'x'};
 // Two held cards named: ambiguous, nothing is added.
 assert.deepEqual(completeBenefitScope(bare,'Compare my Sapphire Reserve and my Hong Kong Platinum Card for Hilton status',cards),bare);
 // A card the wallet does not hold, named in passing, adds nothing.
 assert.deepEqual(completeBenefitScope(bare,'My friend has the Citi Strata Elite Card; how do I get Hilton status?',cards),bare);
 // The model's own region wins over a card of another region.
 assert.deepEqual(completeBenefitScope({...bare,region:'CA'},'How do I get Hilton status with my Hong Kong Platinum Card?',cards),{...bare,region:'CA'});
});
