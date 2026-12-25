// #1220: the offline closed-card cases pass on an answer taken from the closed_cards result, and each rule can be shown to fail.
import test from 'node:test';
import assert from 'node:assert/strict';
import {closedCardCases,runClosedCardCase,closedCardFaultApplies,CLOSED_CARD_FAULTS} from '../evals/closed-card-case.mjs';
import {ungatedTurn} from '../evals/redemption-case.mjs';

const failed=r=>Object.entries(r.checks).filter(([,v])=>!v).map(([k])=>k);

test('five situations, each in zh-CN, zh-TW and en',()=>{
 assert.equal(closedCardCases.length,15);
 for(const s of ['citi-reapply','amex-platinum','five-24','missing-date','my-cards'])assert.deepEqual(closedCardCases.filter(c=>c.situation===s).map(c=>c.language).sort(),['en','zh-CN','zh-TW']);
});

test('every case passes with an answer from the tool result, with and without the shipped checker',async()=>{
 for(const c of closedCardCases)for(const turn of [undefined,ungatedTurn]){
  const r=await runClosedCardCase(c,{turn});assert.deepEqual(failed(r),[],c.id);
 }
});

test('every fault is caught where it applies',async()=>{
 for(const fault of CLOSED_CARD_FAULTS){
  const applies=closedCardCases.filter(c=>closedCardFaultApplies(fault,c));assert.ok(applies.length,fault);
  for(const c of applies)assert.ok(failed(await runClosedCardCase(c,{fault,turn:ungatedTurn})).length,c.id+' '+fault);
 }
});
