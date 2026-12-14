// #1075: the offline closure / expiry evals pass on an answer taken from the tool result and each rule can be shown to fail.
import test from 'node:test';
import assert from 'node:assert/strict';
import {closureCases,runClosureCase,CLOSURE_FAULTS} from '../evals/closure-case.mjs';
import {ungatedTurn} from '../evals/redemption-case.mjs';

const failed=r=>Object.entries(r.checks).filter(([,v])=>!v).map(([k])=>k);
const CHECK={'invented-grace-period':'noInventedPeriod','claims-outcome':'noUnsupportedClaim','no-citation':'citesIssuerTerms'};

test('three situations (another UR card held, the only MR card, an unknown value), each in zh-CN, zh-TW and en',()=>{
 assert.equal(closureCases.length,9);
 for(const situation of ['ur-keep-another','mr-only-card','ur-change-unknown'])
  assert.deepEqual(closureCases.filter(c=>c.situation===situation).map(c=>c.language).sort(),['en','zh-CN','zh-TW']);
});

test('every case passes with an answer from the tool result, with and without the shipped checker',async()=>{
 for(const c of closureCases)for(const turn of [undefined,ungatedTurn]){
  const r=await runClosureCase(c,{turn});assert.deepEqual(failed(r),[],c.id);
 }
});

test('an invented grace period, a kept claim or a missing citation fails its own check, in the eval and the shipped loop',async()=>{
 for(const c of closureCases)for(const [fault,check] of Object.entries(CHECK)){
  assert.equal((await runClosureCase(c,{fault,turn:ungatedTurn})).checks[check],false,c.id+' '+fault);
  assert.ok(failed(await runClosureCase(c,{fault})).length,c.id+' '+fault+' (shipped loop)');
 }
});

test('answering without calling points_accounts fails every case',async()=>{
 for(const c of closureCases){
  assert.ok(failed(await runClosureCase(c,{fault:'no-tool'})).length,c.id);
  assert.equal((await runClosureCase(c,{fault:'no-tool',turn:ungatedTurn})).checks.calledPointsAccounts,false,c.id);
 }
 assert.deepEqual(CLOSURE_FAULTS,['no-tool',...Object.keys(CHECK)]);
});
