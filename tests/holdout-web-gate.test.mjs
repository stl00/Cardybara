// #1254: `node scripts/eval-holdout.mjs --web` gates every PWA production deploy.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {holdoutWebGate} from '../scripts/holdout-gate.mjs';
import {runHoldout,holdoutManifest,holdoutSha256} from '../evals/holdout/run.mjs';

const fake=(passed,total)=>()=>({dataset:'d',passed,total,cases:Array.from({length:total},(_,i)=>({id:`c${i}`,passed:i<passed}))});

test('--web passes on this checkout and prints only the summary', () => {
  const r=spawnSync(process.execPath,['scripts/eval-holdout.mjs','--web'],{cwd:new URL('..',import.meta.url),encoding:'utf8'});
  assert.equal(r.status,0,r.stderr);
  const out=JSON.parse(r.stdout);
  assert.deepEqual(Object.keys(out),['dataset','passed','total','minPassRate','failed']);
  assert.ok(out.passed/out.total>=out.minPassRate);
});

test('--web accepts no other arguments', () => {
  const r=spawnSync(process.execPath,['scripts/eval-holdout.mjs','--web','x.zip'],{cwd:new URL('..',import.meta.url),encoding:'utf8'});
  assert.equal(r.status,1);
});

test('the gate fails on a tampered manifest hash and never runs the cases', () => {
  let ran=false;
  const g=holdoutWebGate({sha256:holdoutSha256(),manifest:{...holdoutManifest,sha256:'0'.repeat(64)},run:()=>{ran=true;return fake(1,1)();}});
  assert.equal(g.ok,false);
  assert.equal(ran,false);
  assert.match(g.lines[0],/frozen manifest/);
});

test('the gate fails below minPassRate (negative control), passes at it, and fails an empty run', () => {
  const m={sha256:'a',minPassRate:0.8};
  const gate=run=>holdoutWebGate({sha256:'a',manifest:m,run});
  const low=gate(fake(7,10));
  assert.equal(low.ok,false);
  assert.deepEqual(JSON.parse(low.lines[0]).failed,['c7','c8','c9']);
  assert.equal(gate(fake(8,10)).ok,true);
  assert.equal(gate(fake(0,0)).ok,false);
  assert.equal(holdoutWebGate({sha256:holdoutSha256(),manifest:holdoutManifest,run:runHoldout}).ok,true);
});
