import test from 'node:test';
import assert from 'node:assert/strict';
import {toolCases,TOOL_CASE_DAY} from '../evals/fixtures.mjs';
import {context} from '../evals/holdout/context.mjs';
import {runWalletTool} from '../src/walletAgent.js';
// #1259: the nine held-out tool cases retired from evals/holdout run here at the day their data was recorded.
test('retired held-out tool cases hold at the day their knowledge was recorded',()=>{
 assert.equal(toolCases.length,9);
 for(const c of toolCases){
  const r=runWalletTool({id:c.id,function:{name:c.tool,arguments:JSON.stringify(c.args)}},{...context,day:TOOL_CASE_DAY});
  assert.ok(c.check(r),c.id);
 }
});
