// #1386: the offline Bilt housing cases (points this month, gap to the next tier, which option, a missing number that asks), each in
// zh-CN, zh-TW and en. They pass on an answer taken from the tool result, and each rule can be shown to fail.
import test from 'node:test';
import assert from 'node:assert/strict';
import {biltHousingCases,runBiltHousingCase,biltHousingFaultApplies,BILT_HOUSING_FAULTS} from '../evals/bilt-housing-case.mjs';
import {ungatedTurn} from '../evals/redemption-case.mjs';

const failed=r=>Object.entries(r.checks).filter(([,v])=>!v).map(([k])=>k);

test('four situations, each asked in zh-CN, zh-TW and en',()=>{
 assert.equal(biltHousingCases.length,12);
 for(const s of ['points-this-month','gap-to-next-tier','which-option','missing-number'])
  assert.deepEqual(biltHousingCases.filter(c=>c.situation===s).map(c=>c.language).sort(),['en','zh-CN','zh-TW']);
});

test('every case passes with an answer from the tool result, with and without the shipped checker',async()=>{
 for(const c of biltHousingCases)for(const turn of [undefined,ungatedTurn]){
  const r=await runBiltHousingCase(c,{turn});assert.deepEqual(failed(r),[],c.id);
 }
});

test('a missing number is asked for: the tool is not called and nothing is guessed',async()=>{
 for(const c of biltHousingCases.filter(c=>!c.tool)){
  const ok=await runBiltHousingCase(c);assert.equal(ok.checks.calledNothing,true,c.id);assert.equal(ok.checks.asksForTheNumbers,true,c.id);
  const guessed=await runBiltHousingCase(c,{fault:'guess-missing',turn:ungatedTurn});
  assert.equal(guessed.checks.calledNothing,false,c.id);assert.ok(failed(guessed).length,c.id);
  assert.ok(failed(await runBiltHousingCase(c,{fault:'guess-missing'})).length,c.id+' (shipped loop)');
 }
});

const CHECK={'wrong-points':'statesTheNumbers','spend-more':'noSpendMoreAdvice','no-caveat':'statesCycleAndAssumptions','no-tool':'calledWithStatedNumbers'};
test('a wrong figure, advice to spend more, a missing caveat or no tool call fails its own check, in the eval and in the shipped loop',async()=>{
 for(const [fault,check] of Object.entries(CHECK))for(const c of biltHousingCases.filter(c=>biltHousingFaultApplies(fault,c))){
  assert.equal((await runBiltHousingCase(c,{fault,turn:ungatedTurn})).checks[check],false,c.id+' '+fault);
  assert.ok(failed(await runBiltHousingCase(c,{fault})).length,c.id+' '+fault+' (shipped loop)');
 }
 assert.deepEqual(BILT_HOUSING_FAULTS,[...Object.keys(CHECK),'guess-missing']);
});

test('the shipped answer checker rejects a figure the tool did not return',async()=>{
 const c=biltHousingCases.find(x=>x.id==='bilt-housing-points-this-month-en');
 const r=await runBiltHousingCase(c,{fault:'wrong-points'});
 assert.ok(failed(r).length,'a 2,600-point answer must not pass');
});
