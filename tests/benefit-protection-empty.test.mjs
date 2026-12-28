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
