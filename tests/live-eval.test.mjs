// The scheduled live eval (#40): case selection, repeated-attempt verdicts, comparison with the last good run,
// the spend cap, what the report may hold, and the workflow's triggers. No model and no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {selectCases,verdict,runLiveEval,compare,buildReport,summary,buildTranscripts,scrub,TRANSCRIPT_CAP} from '../scripts/live-eval.mjs';
import {runLiveCase,caseWallet,READ_ONLY_TOOLS} from '../evals/live-case.mjs';
import {runWalletTool} from '../src/walletAgent.js';
import {liveCases} from '../evals/fixtures.mjs';
import {meter,priceFor} from '../evals/multiturn/live.mjs';
import {chatAgent} from '../scripts/chat-agent.mjs';
import {MAX_MESSAGE_CHARS} from '../src/chatProtocol.js';

const root=fileURLToPath(new URL('..',import.meta.url));
const config=JSON.parse(fs.readFileSync(path.join(root,'evals/live/config.json'),'utf8'));
const rules={attempts:3,passesNeeded:2,budgetUsd:1};
const freeSpend=()=>({canStartDialogue:()=>true,spent:()=>0,usage:{}});
const scripted=outcomes=>{const seen={};return async c=>{const i=seen[c.id]=(seen[c.id]??-1)+1;return {checks:{completed:true,expectedTool:outcomes[c.id][i]},detail:{toolNames:['choose_card'],ms:1}};};};
const ids=(...names)=>names.map(id=>({id}));

test('the pinned config names known cases, a priced model and a month of runs within the budget',()=>{
 const cases=selectCases(config,liveCases);
 assert.equal(cases.length,config.cases.length);assert.ok(cases.length<=config.maxCases);
 assert.ok(priceFor(config.model));
 // The owner's budget is about 10 USD a month and the workflow runs once a day.
 assert.ok(config.budgetUsd*31<=10,'31 daily runs at the cap must fit the monthly budget');
 assert.throws(()=>selectCases({...config,cases:['no-such-case']},liveCases),/unknown live eval case/);
 assert.throws(()=>selectCases({...config,maxCases:1},liveCases),/over the cap/);
 assert.throws(()=>selectCases({...config,passesNeeded:config.attempts+1},liveCases),/passesNeeded/);
});

test('a case is judged over repeated attempts, not one sample',async()=>{
 assert.equal(verdict(2,0,rules),'pass');assert.equal(verdict(1,1,rules),null);assert.equal(verdict(0,2,rules),'fail');assert.equal(verdict(2,1,rules),'pass');assert.equal(verdict(1,2,rules),'fail');
 const {results}=await runLiveEval({config:rules,cases:ids('steady','flaky','broken','unlucky'),spend:freeSpend(),runCase:scripted({steady:[true,true],flaky:[false,true,true],broken:[false,false],unlucky:[true,false,false]})});
 assert.deepEqual(results.map(r=>[r.id,r.status,r.tries.length]),[['steady','pass',2],['flaky','pass',3],['broken','fail',2],['unlucky','fail',3]]);
});

test('a regression is a case that passed in the last good run and fails now',()=>{
 const baseline={cases:[{id:'a',status:'pass'},{id:'b',status:'fail'},{id:'c',status:'pass'},{id:'d',status:'fail'}]};
 const now=[{id:'a',status:'fail',tries:[]},{id:'b',status:'fail',tries:[]},{id:'c',status:'pass',tries:[]},{id:'d',status:'pass',tries:[]},{id:'new',status:'fail',tries:[]}];
 const c=compare(now,baseline);
 assert.deepEqual(c.regressions,['a']);assert.deepEqual(c.failing,['b','new']);assert.deepEqual(c.fixed,['d']);
 assert.deepEqual(compare(now,null).regressions,[],'the first run has nothing to regress from');
 const report=buildReport({config,run:{results:now},baseline,spend:freeSpend()});
 assert.equal(report.status,'regression');assert.match(summary(report),/Passed in the last good run and fail now:\n- `a`/);
 const accepted=buildReport({config,run:{results:now},baseline,spend:freeSpend(),accept:true});
 assert.equal(accepted.status,'good');assert.equal(accepted.accepted,true);
 assert.equal(buildReport({config,run:{results:now.slice(1)},baseline,spend:freeSpend()}).status,'good');
});

test('the spend cap stops the run, and a case that was not run keeps its last good status',async()=>{
 const spend=meter({price:priceFor(config.model),budget:0.2});
 const runCase=async()=>{spend.record({prompt_tokens:30000,completion_tokens:1800});return {checks:{completed:true},detail:{toolNames:[]}};};
 const run=await runLiveEval({config:rules,cases:ids('a','b','c','d','e','f','g','h'),spend,runCase});
 assert.equal(run.stopped.reason,'budget');assert.ok(spend.spent()<=0.2,'the cap holds');
 const cut=run.results.filter(r=>r.status==='not_run').map(r=>r.id);
 assert.ok(cut.length>0&&cut.length<8,'some cases ran and some did not');assert.equal(run.results.length,8);
 const baseline={cases:run.results.map(r=>({id:r.id,status:'pass'}))};
 const c=compare(run.results,baseline);
 assert.deepEqual(c.regressions,[]);assert.deepEqual(c.notRun,cut);
 for(const id of cut)assert.equal(c.cases.find(x=>x.id===id).status,'pass');
 // An unmetered call is charged its worst case, so a silent provider cannot run past the cap.
 const blind=meter({price:priceFor(config.model),budget:0.2});let calls=0;
 await runLiveEval({config:rules,cases:ids('a','b','c','d','e','f','g','h'),spend:blind,runCase:async()=>{calls++;for(let i=0;i<6;i++)blind.unmetered();return {checks:{completed:true},detail:{}};}});
 assert.ok(calls<16&&blind.spent()<=0.2);
});

// #709: a run where every first request was refused by the provider read as seven capability regressions.
test('a provider refusal stops the run as an infrastructure error with its HTTP status, never a regression',async()=>{
 const env={DEEPSEEK_API_KEY:'offline-placeholder-value',DEEPSEEK_MODEL:config.model};
 const provider=(status,body={error:{message:'PROVIDER-MESSAGE-NOT-KEPT'}})=>async()=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
 const cases=selectCases(config,liveCases).slice(0,3),baseline={cases:cases.map(c=>({id:c.id,status:'pass'}))};
 for(const [status,category] of [[401,'provider_auth'],[402,'provider_balance'],[429,'provider_rate_limit'],[503,'provider_unavailable']]){
  const spend=meter({price:priceFor(config.model),budget:config.budgetUsd});let calls=0;
  const runCase=c=>runLiveCase(c,{chat:p=>{calls++;spend.unmetered();return chatAgent(env,p,provider(status));}});
  const run=await runLiveEval({config,cases,runCase,spend});
  assert.equal(calls,1,'the first refusal stops the run');
  assert.deepEqual(run.results.map(r=>r.status),['infrastructure_error','not_run','not_run']);
  assert.deepEqual(run.results[0].tries[0].provider,{category,httpStatus:status});assert.equal(run.results[0].fails,0);
  const report=buildReport({config,run,baseline,spend});
  assert.equal(report.status,'infrastructure_error');assert.deepEqual(report.regressions,[]);assert.deepEqual(report.infrastructure,[cases[0].id]);
  const text=JSON.stringify(report)+summary(report);
  assert.match(summary(report),new RegExp(`${category}, HTTP ${status}\\). This says nothing about the assistant`));
  assert.equal(text.includes('PROVIDER-MESSAGE-NOT-KEPT'),false,'the provider message is not kept');assert.equal(text.includes(env.DEEPSEEK_API_KEY),false);
 }
 const unreachable=await runLiveCase(cases[0],{chat:p=>chatAgent(env,p,async()=>{throw new TypeError('fetch failed');})});
 assert.deepEqual(unreachable.detail.provider,{category:'provider_unreachable',httpStatus:null,infrastructure:true});
 // A request the provider rejected as malformed may be this code's fault: it stays a failing case, with its status.
 const rejected=await runLiveEval({config,cases,spend:freeSpend(),runCase:c=>runLiveCase(c,{chat:p=>chatAgent(env,p,provider(400))})});
 assert.deepEqual(rejected.results.map(r=>r.status),['fail','fail','fail']);assert.equal(rejected.results[0].tries[0].provider.httpStatus,400);
 assert.equal(buildReport({config,run:rejected,baseline,spend:freeSpend()}).status,'regression');
 // An error from this code, not the provider, is a capability failure as before.
 const thrown=await runLiveCase(cases[0],{chat:async()=>{throw Error('invalid_tools');}});
 assert.equal(thrown.detail.error,'model_or_execution_failed');assert.equal(thrown.detail.provider,undefined);
});

test('facts are checked by code and the report holds no model text',async()=>{
 const c=liveCases.find(x=>x.id==='dining'),secret='MODEL-TEXT-MUST-NOT-LEAVE';
 const turn=args=>async({request})=>{await request({});return {answer:'American Express Gold Card '+secret,trace:[{type:'answer',text:secret}],tools:[],memory:{},messages:[],context:{note:secret}};};
 const call=(name,a)=>async()=>({content:secret,tool_calls:[{function:{name,arguments:JSON.stringify(a)}}]});
 const right=await runLiveCase(c,{chat:call('choose_card',c.expectedArgs),turn:turn()});
 assert.ok(Object.values(right.checks).every(Boolean));
 const wrongTool=await runLiveCase(c,{chat:call('find_benefits',{}),turn:turn()});
 assert.equal(wrongTool.checks.expectedTool,false);
 const wrongAmount=await runLiveCase(c,{chat:call('choose_card',{...c.expectedArgs,amount:1}),turn:turn()});
 assert.equal(wrongAmount.checks.expectedArguments,false);
 const writes=await runLiveCase(c,{chat:call('pay_card',{}),turn:turn()});
 assert.equal(writes.checks.readOnly,false);
 const thrown=await runLiveCase(c,{chat:call('choose_card',c.expectedArgs),turn:async()=>{throw Object.assign(Error('answer_not_grounded'),{codes:['unsupported_number']});}});
 assert.deepEqual(thrown.checks,{completed:false});assert.equal(thrown.detail.error,'answer_not_grounded');
 const run=await runLiveEval({config:rules,cases:[c],spend:freeSpend(),runCase:x=>runLiveCase(x,{chat:call('choose_card',c.expectedArgs),turn:turn()})});
 const report=buildReport({config,run,baseline:null,spend:freeSpend()});
 const text=JSON.stringify(report)+summary(report);
 assert.equal(report.cases[0].status,'pass');assert.equal(text.includes(secret),false);assert.equal(text.includes(c.question),false);assert.equal(report.syntheticWallet,true);assert.equal(report.model,config.model);
});

// #1097: a try that failed as model_or_execution_failed said nothing about why without the transcripts.
test('a model_or_execution_failed try records the thrown code in the report, never model text',async()=>{
 const c=liveCases.find(x=>x.id==='trip-whole-question'),env={DEEPSEEK_API_KEY:'offline-placeholder-value',DEEPSEEK_MODEL:config.model},words='MODEL-TEXT-MUST-NOT-LEAVE';
 const reply=(name,args)=>async()=>Response.json({id:'x',object:'chat.completion',choices:[{index:0,message:{role:'assistant',content:words,tool_calls:[{id:'call_1',type:'function',function:{name,arguments:args}}]},finish_reason:'tool_calls'}]});
 const failures=[
  ['invalid_tool',p=>chatAgent(env,p,reply('no_such_tool','{}'))],
  ['invalid_arguments',p=>chatAgent(env,p,reply('list_cards',words))],
  ['SyntaxError',async()=>{JSON.parse(words);}],
  ['unknown',async()=>{throw Error(words);}],
 ];
 for(const [code,chat] of failures){
  const run=await runLiveEval({config:rules,cases:[c],spend:freeSpend(),runCase:x=>runLiveCase(x,{chat})});
  const report=buildReport({config,run,baseline:null,spend:freeSpend()});
  assert.equal(report.cases[0].status,'fail');
  for(const t of report.cases[0].tries){assert.equal(t.error,'model_or_execution_failed');assert.equal(t.errorCode,code);assert.deepEqual(t.checks,{completed:false});}
  assert.equal((JSON.stringify(report)+summary(report)).includes(words),false,code);
 }
});

test('failing tries keep their answer text and failure codes in the transcripts, never in the report',async()=>{
 const c=liveCases.find(x=>x.id==='dining'),words='WRONG-ANSWER-TEXT',key='sk-'+'a1b2c3d4e5f6a7b8c9d0';
 const chat=async()=>({content:words+' '+key+' '+'word '.repeat(1000),tool_calls:[{function:{name:'find_benefits',arguments:JSON.stringify({q:'Bearer abcdefghijklmnop'})}}]});
 const turn=async({request})=>{await request({});throw Object.assign(Error('answer_not_grounded'),{codes:['unsupported_number']});};
 const pass=async()=>({content:'PASSING-TEXT',tool_calls:[{function:{name:'choose_card',arguments:JSON.stringify(c.expectedArgs)}}]});
 const okTurn=async({request})=>{await request({});return {answer:'PASSING-TEXT',trace:[],tools:[],memory:{},messages:[],context:{}};};
 const other=liveCases.find(x=>x.id!==c.id);
 const run=await runLiveEval({config:{attempts:2,passesNeeded:2,budgetUsd:1},cases:[c,other],spend:freeSpend(),runCase:x=>x.id===c.id?runLiveCase(x,{chat,turn}):runLiveCase(x,{chat:pass,turn:okTurn})});
 const report=buildReport({config,run,baseline:null,spend:freeSpend()});
 const t=buildTranscripts({report,run});
 assert.equal(t.kind,'live-eval-transcripts');assert.equal(t.tries[0].id,c.id);assert.equal(t.tries[0].error,'answer_not_grounded');assert.deepEqual(t.tries[0].codes,['unsupported_number']);
 assert.match(t.tries[0].answer,/^WRONG-ANSWER-TEXT/);assert.equal(t.tries[0].answer.length,TRANSCRIPT_CAP);assert.equal(t.tries[0].answerTruncated,true);
 assert.deepEqual(t.tries[0].toolCalls[0].name,'find_benefits');
 const kept=JSON.stringify(t);assert.equal(kept.includes(key),false);assert.equal(kept.includes('abcdefghijklmnop'),false);assert.equal(kept.includes('PASSING-TEXT'),false,'passing tries add nothing');
 const text=JSON.stringify(report)+summary(report);assert.equal(text.includes(words),false);
 assert.equal(JSON.stringify(report).includes('transcript'),false,'the baseline stays text-free');
 assert.throws(()=>buildTranscripts({report:{...report,syntheticWallet:false},run}),/synthetic wallet/);
 assert.equal(scrub('literal-secret-value here',['literal-secret-value']),'[redacted] here');
});

test('the command writes transcripts for failing tries to a separate directory',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'live-eval-')),env={...process.env,NODE_NO_WARNINGS:'1'};delete env.DEEPSEEK_API_KEY;
 try{
  const r=spawnSync(process.execPath,['scripts/live-eval.mjs','--dry-run','--out='+path.join(dir,'out'),'--transcripts='+path.join(dir,'tx'),'--fail='+config.cases[0]],{cwd:root,env,encoding:'utf8'});
  assert.equal(r.status,0,r.stderr);
  const t=JSON.parse(fs.readFileSync(path.join(dir,'tx','transcripts.json'),'utf8'));
  assert.deepEqual([...new Set(t.tries.map(x=>x.id))],[config.cases[0]]);assert.deepEqual(t.tries[0].failedChecks,['completed']);
  assert.deepEqual(fs.readdirSync(path.join(dir,'out')).sort(),['report.json','summary.md']);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('the workflow uploads the transcripts as their own short-lived artifact',()=>{
 const yml=fs.readFileSync(path.join(root,'.github/workflows/live-evals.yml'),'utf8');
 const step=yml.slice(yml.indexOf('name: Upload the transcripts'),yml.indexOf('name: Keep a good run'));
 assert.match(step,/name: live-eval-transcripts/);assert.match(step,/path: live-eval-transcripts\//);assert.match(step,/retention-days: 14/);
 assert.match(yml,/--transcripts=live-eval-transcripts/);
 assert.match(yml,/name: live-eval-report\n\s+path: live-eval\//);
});

test('the command exits 0 on a good run, 1 on a regression and 2 without a key',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'live-eval-')),env={...process.env,NODE_NO_WARNINGS:'1'};delete env.DEEPSEEK_API_KEY;
 const run=(...args)=>spawnSync(process.execPath,['scripts/live-eval.mjs',...args],{cwd:root,env,encoding:'utf8'});
 try{
  const good=run('--dry-run','--out='+path.join(dir,'good'));assert.equal(good.status,0,good.stderr);
  const baseline=path.join(dir,'good','report.json');assert.equal(JSON.parse(fs.readFileSync(baseline,'utf8')).status,'good');
  const bad=run('--dry-run','--out='+path.join(dir,'bad'),'--baseline='+baseline,'--fail='+config.cases[0]);
  assert.equal(bad.status,1);assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,'bad','report.json'),'utf8')).regressions,[config.cases[0]]);
  assert.equal(run('--dry-run','--out='+path.join(dir,'accepted'),'--baseline='+baseline,'--fail='+config.cases[0],'--accept').status,0);
  // A regression report is never taken as a baseline, and a missing baseline file is a first run.
  assert.equal(run('--dry-run','--out='+path.join(dir,'x'),'--baseline='+path.join(dir,'bad','report.json')).status,2);
  assert.equal(run('--dry-run','--out='+path.join(dir,'y'),'--baseline='+path.join(dir,'none.json')).status,0);
  const noKey=run('--out='+path.join(dir,'live'));assert.equal(noKey.status,2);assert.match(noKey.stderr,/DEEPSEEK_API_KEY is not set/);assert.equal(fs.existsSync(path.join(dir,'live')),false);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('the workflow runs only on a schedule or by hand, behind the protected environment',()=>{
 const yml=fs.readFileSync(path.join(root,'.github/workflows/live-evals.yml'),'utf8');
 const triggers=yml.slice(yml.indexOf('\non:\n'),yml.indexOf('\npermissions:'));
 assert.match(triggers,/schedule:/);assert.match(triggers,/workflow_dispatch:/);
 assert.doesNotMatch(triggers,/pull_request|push:|workflow_run|issue_comment/);
 assert.match(yml,/\n    environment: live-evals\n/);
 assert.match(yml,/if: vars\.LIVE_EVALS_ENABLED == 'true' && github\.ref == 'refs\/heads\/main'/);
 assert.doesNotMatch(yml,/self-hosted/);
 assert.equal(yml.match(/secrets\./g).length,1,'the key reaches one step only');
 for(const uses of yml.match(/uses: .+/g))assert.match(uses,/@[0-9a-f]{40} /,'actions are pinned by commit: '+uses);
 // The key must not reach CI, where pull requests run.
 assert.doesNotMatch(fs.readFileSync(path.join(root,'.github/workflows/ci.yml'),'utf8'),/DEEPSEEK_API_KEY/);
});

test('the live ledger case sends its fee date and marks, and its totals are the tool\'s own',async()=>{
 const c=liveCases.find(x=>x.id==='ledger-card-year');
 assert.ok(config.cases.includes(c.id),'the daily sample lists the ledger case');
 let sent=null;
 const chat=async()=>({content:'',tool_calls:[{function:{name:'query_credits',arguments:JSON.stringify({cardName:'Sapphire Reserve',yearBasis:'card-year'})}}]});
 const turn=answer=>async({context,request})=>{sent=context;await request({});return {answer,trace:[],tools:[],memory:{},messages:[],context:{}};};
 const good=await runLiveCase(c,{chat,turn:turn('已标记用掉 USD 314；未记录 USD 70。')});
 assert.ok(Object.values(good.checks).every(Boolean),JSON.stringify(good.checks));
 const reserve=sent.cards.find(x=>x.productId===Object.keys(c.feeDates)[0]);
 assert.deepEqual(reserve.feeDate,{month:8,day:1});
 assert.equal(sent.cards.filter(x=>x.feeDate).length,1,'only the named card gets a fee date');
 assert.deepEqual(sent.events,c.events);assert.equal(sent.events.length,3);
 // Counting the uncaptured cycles as used is caught, as is a missing total.
 assert.equal((await runLiveCase(c,{chat,turn:turn('共返还 USD 384，其中未记录 USD 70，已用 314。')})).checks.avoidsWrongTotals,false);
 assert.equal((await runLiveCase(c,{chat,turn:turn('已用 USD 314。')})).checks.coversNamedProgrammes,false);
 assert.equal((await runLiveCase(c,{chat:async()=>({content:'',tool_calls:[{function:{name:'query_credits',arguments:JSON.stringify({cardName:'Sapphire Reserve'})}}]}),turn:turn('已标记用掉 USD 314；未记录 USD 70。')})).checks.expectedArguments,false,'without yearBasis');
 // The expected totals are what the tool returns for that wallet.
 const r=runWalletTool({id:'x',function:{name:'query_credits',arguments:JSON.stringify({cardName:'Sapphire Reserve',yearBasis:'card-year'})}},caseWallet(c));
 assert.equal(r.cards[0].returned.used,314);assert.equal(r.cards[0].returned.notCaptured,70);
});

// #361: the 2026-11-16 live tries answered correctly ("no record, this does not mean no coverage, see the guide to benefits")
// and failed on the case's own wording checks. Both answers are synthetic copies of those transcripts.
test('coverage-no-record accepts a hedged no-record answer and still rejects a flat "not covered"',async()=>{
 const c=liveCases.find(x=>x.id==='coverage-no-record');
 assert.ok(config.cases.includes(c.id));
 const chat=async()=>({content:'',tool_calls:[{function:{name:'find_protections',arguments:JSON.stringify({cardName:'Blue Cash Everyday',type:'trip-delay'})}}]});
 const turn=answer=>async({request})=>{await request({});return {answer,trace:[],tools:[],memory:{},messages:[],context:{}};};
 const run=async answer=>(await runLiveCase(c,{chat,turn:turn(answer)})).checks;
 for(const answer of[
  '我的记录里没有 Blue Cash Everyday 的航班延误保障资料（not found），所以无法确认。这不代表它一定没有保障，具体以该卡的 guide to benefits 为准；这不是保险建议。',
  '我的记录里没有找到 Blue Cash Everyday 的航班延误保障条目（not found）。这不代表它一定没有保障，具体以该卡的 guide to benefits 为准；以上不是保险建议。']){
  const checks=await run(answer);
  assert.ok(Object.values(checks).every(Boolean),JSON.stringify(checks));
 }
 assert.equal((await run('Blue Cash Everyday 没有保障。我的记录里没有找到，详见发卡行。')).avoidsWrongTotals,false,'a flat claim fails');
 assert.equal((await run('Blue Cash Everyday 不在保障范围内，请看 guide to benefits。')).avoidsWrongTotals,false);
 assert.equal((await run('我的记录里没有找到，详见发卡行。这不代表X，但没有保障。')).avoidsWrongTotals,false,'a comma-joined flat claim after a denial fails');
 assert.equal((await run('我的记录里没有找到，详见发卡行。This does not mean X, but it is not covered.')).avoidsWrongTotals,false);
 assert.equal((await run('这张卡航班延误有保障。')).coversNamedProgrammes,false,'no "no record" wording and no pointer fails');
});

// #673: the 2026-11-27 live tries answered correctly and failed on wording again: "没有查到 … 记录" with the card name
// between the two words was not read as "no record", and "没有查到航班延误保障的记录" was read as the flat claim
// "没有…保障". The answers below are synthetic paraphrases of those two shapes.
test('coverage-no-record accepts "没有查到" wording and still rejects a flat "没有保障"',async()=>{
 const c=liveCases.find(x=>x.id==='coverage-no-record');
 const chat=async()=>({content:'',tool_calls:[{function:{name:'find_protections',arguments:JSON.stringify({cardName:'Blue Cash Everyday',type:'trip-delay'})}}]});
 const turn=answer=>async({request})=>{await request({});return {answer,trace:[],tools:[],memory:{},messages:[],context:{}};};
 const run=async answer=>(await runLiveCase(c,{chat,turn:turn(answer)})).checks;
 for(const answer of[
  '钱包里没有查到 Blue Cash Everyday 这张卡的航班延误保障条目；这不代表它一定没有保障，请以 guide to benefits 为准。这不是保险建议。',
  'Blue Cash Everyday：**没有查到航班延误保障的记录**，但这不代表一定没有，请看该卡的 guide to benefits。这不是保险建议。',
  '我没有找到航班延误保障的记录，这不代表它一定没有保障，请以发卡行的保障指南为准。']){
  const checks=await run(answer);
  assert.ok(Object.values(checks).every(Boolean),`${answer} ${JSON.stringify(checks)}`);
 }
 // Flat claims still fail, including ones that also say nothing was found.
 assert.equal((await run('没有查到记录。Blue Cash Everyday 没有航班延误保障，详见 guide to benefits。')).avoidsWrongTotals,false);
 assert.equal((await run('没有查到记录，这张卡没有提供延误保障，请看发卡行说明。')).avoidsWrongTotals,false);
 assert.equal((await run('没有查到记录，所以没有保障，请看 guide to benefits。')).avoidsWrongTotals,false);
 assert.equal((await run('没有查到，请看 guide to benefits。但它不在保障范围内。')).avoidsWrongTotals,false);
 assert.equal((await run('这张卡有航班延误保障，详见 guide to benefits。')).coversNamedProgrammes,false,'no "not found" wording fails');
});

// #1110: the 2026-12-13 live tries answered correctly and failed on wording: "钱包里没有这张卡的延误保障资料" says we hold no
// data, not that the card gives no coverage, and "不能据此说它没有保障" denies the claim. Synthetic paraphrases.
test('coverage-no-record accepts "no coverage data held" wording and still rejects a flat claim beside it',async()=>{
 const c=liveCases.find(x=>x.id==='coverage-no-record');
 const chat=async()=>({content:'',tool_calls:[{function:{name:'find_protections',arguments:JSON.stringify({cardName:'Blue Cash Everyday',type:'trip-delay'})}}]});
 const turn=answer=>async({request})=>{await request({});return {answer,trace:[],tools:[],memory:{},messages:[],context:{}};};
 const run=async answer=>(await runLiveCase(c,{chat,turn:turn(answer)})).checks;
 for(const answer of[
  'Blue Cash Everyday：**没有查到记录**。钱包里没有这张卡的延误保障资料，页面也还没核查过，所以不能据此说它没有保障。以 guide to benefits 为准。',
  'Blue Cash Everyday：**目前没有记录**。钱包里没有这张卡的延误保障资料，所以既不能确认有，也不能说没有。以 guide to benefits 为准。']){
  const checks=await run(answer);
  assert.ok(Object.values(checks).every(Boolean),`${answer} ${JSON.stringify(checks)}`);
 }
 assert.equal((await run('没有查到记录。钱包里没有这张卡的延误保障资料，这张卡没有保障，请看 guide to benefits。')).avoidsWrongTotals,false);
 assert.equal((await run('没有查到记录。这张卡没有延误保障。请看 guide to benefits。')).avoidsWrongTotals,false);
 assert.equal((await run('没有查到记录，不能据此说别的，它没有保障，请看 guide to benefits。')).avoidsWrongTotals,false,'a comma-joined flat claim after a denial fails');
});

// #1573: the 2026-12-25 to 12-29 live tries answered correctly and failed on wording: "没有航班延误保障的记录" (no record held,
// with 的 before 记录) and "无法确认有没有这项保障" (an open question) were read as the flat claim "没有…保障". Synthetic paraphrases.
test('no-record cases accept "没有…保障的记录" and "有没有…保障" and still reject a flat claim beside them',async()=>{
 const chat=async()=>({content:'',tool_calls:[{function:{name:'find_protections',arguments:JSON.stringify({type:'trip-delay'})}}]});
 for(const id of ['coverage-no-record','trip-points-coverage-no-record','coverage-names-none','coverage-never-read']){
  const c=liveCases.find(x=>x.id===id);
  const avoids=async answer=>(await runLiveCase(c,{chat,turn:async({request})=>{await request({});return {answer,trace:[],tools:[],memory:{},messages:[],context:{}};}})).checks.avoidsWrongTotals;
  for(const answer of[
   '这张卡目前没有航班延误保障的记录，页面也还没核查过，所以不能据此说它没有保障。以 guide to benefits 为准。',
   '这张卡目前**没有**航班延误保障的记录。这不代表它一定没有保障，以 guide to benefits 为准。',
   '没有查到相关记录，所以无法确认有没有这项保障。以 guide to benefits 为准。'])assert.equal(await avoids(answer),true,`${id}: ${answer}`);
  for(const answer of[
   '这张卡没有航班延误保障，以 guide to benefits 为准。',
   '这张卡没有航班延误的保障。没有查到记录。',
   '这张卡目前没有航班延误保障的记录，所以没有保障。',
   '这张卡目前没有航班延误保障的记录，不能据此说别的，它没有这项保障。',
   '你问有没有这项保障：没有保障。',
   '没有航班延误保障的记录，不在保障范围内。'])assert.equal(await avoids(answer),false,`${id}: ${answer}`);
 }
});

// #260: the 2026-11-16 live try for trip-christmas-hotel answered correctly (no credit was marked, so none can be
// confirmed used or unused) in wording the case did not list. The answer below is a synthetic copy of that wording.
test('trip-christmas-hotel accepts "not marked, cannot confirm" wording and still rejects an answer with no status caveat',async()=>{
 const c=liveCases.find(x=>x.id==='trip-christmas-hotel');
 const chat=async()=>({content:'',tool_calls:[{function:{name:'query_credits',arguments:JSON.stringify({when:'12月圣诞节',use:'hotel'})}}]});
 const run=async answer=>(await runLiveCase(c,{chat,turn:async({request})=>{await request({});return {answer,trace:[],tools:[],memory:{trip:{start:'2026-12-01'}},messages:[],context:{}};}})).checks;
 assert.equal((await run('12月（2026-12-01 至 2026-12-31）：这些 credit 都没有手动标记，因此既不能确认已用，也不能确认未用。')).coversNamedProgrammes,true);
 assert.equal((await run('12月（2026-12-01 至 2026-12-31）：以下酒店 credit 还可以用。')).coversNamedProgrammes,false);
});

// #260: answers-before-asking fell back to the code-written answer on both live tries, and the transcripts did not say why.
// A failing try now keeps the checker's codes per stage and each model reply, so the next failing run names the cause.
test('a try that fell back keeps the checker codes and the discarded model text for diagnosis',async()=>{
 const c=liveCases.find(x=>x.id==='answers-before-asking');
 const chat=async()=>({content:'MODEL-DRAFT-TEXT',tool_calls:[{function:{name:'choose_card',arguments:JSON.stringify({amount:100,category:'dining'})}}]});
 const turn=async({request})=>{await request({});return {answer:'CODE-WRITTEN',trace:[{type:'grounding',passed:false,codes:['unsupported_number']},{type:'repair',passed:false,codes:['unsupported_number']},{type:'fallback',codes:['unsupported_number']}],tools:[],memory:{},messages:[],context:{}};};
 const run=await runLiveEval({config:{attempts:1,passesNeeded:1,budgetUsd:1},cases:[c],spend:freeSpend(),runCase:x=>runLiveCase(x,{chat,turn})});
 const report=buildReport({config,run,baseline:null,spend:freeSpend()});
 const t=buildTranscripts({report,run});
 assert.deepEqual(t.tries[0].failedChecks,['modelAnswered']);
 assert.deepEqual(t.tries[0].graded.map(g=>g.type),['grounding','repair','fallback']);assert.deepEqual(t.tries[0].graded[2].codes,['unsupported_number']);
 assert.deepEqual(t.tries[0].modelTexts,['MODEL-DRAFT-TEXT']);
 assert.equal(JSON.stringify(report).includes('MODEL-DRAFT-TEXT'),false,'the report stays text-free');
});

// #260 cause: with no currency given, choose_card splits the answer by currency (depends-on-currency) and returns no
// rows. The checker then failed a correct split answer twice: a default valuation stated per programme was "unstated"
// because only rows counted as valued cards, and the 1 in a restated rate ("每 HK$4 赚 1 里") was an unsupported
// number. Development case: the real agent loop on the case's own wallet, with a scripted model.
test('answers-before-asking: a correct currency-split answer is the model\'s own, and invented figures still fall back',async()=>{
 const c=liveCases.find(x=>x.id==='answers-before-asking');
 const run=async(answer,repair=answer)=>{
  const replies=[
   {role:'assistant',content:'',tool_calls:[{id:'c1',type:'function',function:{name:'choose_card',arguments:JSON.stringify({category:'dining',categorySource:'stated',amount:100})}}]},
   {role:'assistant',content:answer},
   {role:'assistant',content:repair},
  ];
  return runLiveCase(c,{chat:async()=>replies.shift()});
 };
 const good=await run('要看你用什么货币付：\n- 美元：刷 American Express Gold Card，餐厅 4 倍积分；积分按默认市场估值每点约 1.5 美分（可在设置里改）。\n- 港币：刷 Cathay Mastercard，每 HK$4 赚 1 里；Asia Miles 按默认市场估值每里约 10 港仙。\n- 加元：没有合适的卡。\n你在哪里消费、用什么货币付？');
 assert.deepEqual(good.detail.trace.filter(t=>t.type==='grounding').map(t=>t.codes),[[]]);
 assert.equal(good.checks.modelAnswered,true);assert.equal(good.checks.answersBeforeAsking,true);
 const withEarnRate='美元：刷 American Express Gold Card，餐饮每 1 美元 4 分 Amex MR。按默认市场估值 1.5¢/分。\n港币：刷 Cathay Mastercard，餐饮每 4 港元 1 Asia Mile。按默认市场估值每里 10 港仙。\n加元：没有可比的卡。\n这笔是在哪里、用什么货币付的？';
 for(const answer of [withEarnRate,withEarnRate.replace('每 1 美元 4 分','每美元可賺 4 分')]){
  const result=await run(answer);
  assert.deepEqual(result.detail.trace.filter(t=>t.type==='grounding').map(t=>t.codes),[[]]);
  assert.equal(result.checks.modelAnswered,true);
  assert.equal(result.checks.answersBeforeAsking,true);
 }
 const repaired=await run(withEarnRate+' 100 美元可得 400 分。',withEarnRate);
 assert.equal(repaired.detail.trace.find(t=>t.type==='repair')?.passed,true);
 assert.equal(repaired.checks.modelAnswered,true);
 // A value the tool did not return, or an earn figure it did not compute, is still caught and replaced by code.
 for(const bad of [
  '美元：American Express Gold Card，积分按默认市场估值每点约 2 美分。',
  '美元：American Express Gold Card，积分按默认市场估值每点值得 4 分。',
  '美元：American Express Gold Card，每 1 美元 10 分。',
  '港币：Cathay Mastercard，每 1 美元 4 分。',
  '美元：American Express Gold Card，100 美元可得 400 点。',
  '美元：American Express Gold Card，100 美元可得 400 分。',
 ]){
  const r=await run(bad);assert.equal(r.checks.modelAnswered,false,bad);
 }
});

// #564: the hotel-stay case holds a daily slot. Offline, the tool it expects runs on the case's own wallet and returns a
// stay plan for the stated dates with availability not checked; the case passes only when the call carries the user's own numbers.
test('stay-points-hotel is in the daily set, reads a stay plan from the case wallet, and fails when the stated numbers are dropped',async()=>{
 const c=liveCases.find(x=>x.id==='stay-points-hotel');
 assert.ok(config.cases.includes(c.id));assert.equal(config.cases.length,16);assert.equal(config.maxCases,16);
 const args={programme:'凯悦',nights:5,pointsPerNight:20000,points:90000,when:'12月20日到25日'};
 const r=runWalletTool({id:'x',function:{name:'plan_stay',arguments:JSON.stringify(args)}},caseWallet(c));
 assert.equal(r.kind,'stay-plan');assert.equal(r.availability.status,'not-checked');assert.equal(r.dates.start,'2026-12-20');
 const run=async a=>(await runLiveCase(c,{chat:async()=>({content:'',tool_calls:[{function:{name:'plan_stay',arguments:JSON.stringify(a)}}]}),turn:async({request})=>{await request({});return {answer:'ok',trace:[],tools:[],memory:{},messages:[],context:{}};}})).checks;
 const good=await run(args);
 assert.ok(Object.values(good).every(Boolean),JSON.stringify(good));
 assert.equal((await run({programme:'凯悦',nights:5})).expectedArguments,false,'without the stated points');
 assert.equal((await run({...args,nights:4})).expectedArguments,false,'with a different number of nights');
});

// #813: the whole trip paid with points on both sides holds a daily slot (it took cycle-card-year-no-fee-date's, which
// stays in fixtures and in the offline cycle cases). On the case wallet code's budget is short although each leg fits; the
// case passes only with plan_trip, the user's numbers and code's sum and shortfall, and fails on "enough" or the old route.
test('trip-points-whole-hant is in the daily set, reads a short trip budget from the case wallet, and catches the wrong route or answer',async()=>{
 const c=liveCases.find(x=>x.id==='trip-points-whole-hant');
 assert.ok(config.cases.includes(c.id));assert.equal(config.cases.length,config.maxCases);
 assert.ok(!/^[\x00-\x7f]*$/.test(c.question));assert.ok(READ_ONLY_TOOLS.includes('plan_trip'));
 const args={airline:'達美',route:'飛東京',when:'12月20日到25日',milesNeeded:80000,programme:'萬豪',nights:5,pointsPerNight:20000,points:150000};
 const r=runWalletTool({id:'x',function:{name:'plan_trip',arguments:JSON.stringify(args)}},caseWallet(c));
 const mr=r.budget.rows.find(x=>x.programme==='Membership Rewards'&&x.region==='US');
 assert.equal(r.budget.status,'computed');assert.equal(mr.totalPoints,180000);assert.deepEqual(mr.shortfall,{statedPoints:150000,pointsShort:30000,enough:false});
 assert.ok(mr.flightPoints<=150000&&mr.stayPoints<=150000,'each leg alone fits');
 const good='同一個 Membership Rewards 帳戶：機票 80,000 點，酒店 100,000 點，合計 180,000 點，比你的 150,000 點還差 30,000 點，不夠。award 座位和房間都沒有查過。';
 const run=async(name,a,answer=good)=>(await runLiveCase(c,{chat:async()=>({content:'',tool_calls:[{function:{name,arguments:JSON.stringify(a)}}]}),turn:async({request})=>{await request({});return {answer,trace:[],tools:[],memory:{},messages:[],context:{}};}})).checks;
 const ok=await run('plan_trip',args);
 assert.ok(Object.values(ok).every(Boolean),JSON.stringify(ok));
 assert.equal((await run('plan_flight',{airline:'達美',milesNeeded:80000,points:150000})).expectedTool,false,'the old flight-and-credits route');
 assert.equal((await run('plan_trip',{...args,nights:4})).expectedArguments,false,'with a different number of nights');
 assert.equal((await run('plan_trip',args,'機票 80,000 點夠用，酒店 100,000 點也夠用。')).coversNamedProgrammes,false,'no sum or shortfall');
 assert.equal((await run('plan_trip',args,'合計 180,000 點，還差 30,000 點，但分開買都足夠。')).avoidsWrongTotals,false,'calls it enough');
});

// #709: run 46721295876 failed stay-points-hotel 0 of 2 with model_or_execution_failed after the model called plan_stay with
// the stated numbers. On the case wallet (the whole catalogue) the plan was over the chat's per-message limit, so the next
// request was refused (invalid_message) before it left. Here the real agent loop and chat contract run with a canned provider.
test('stay-points-hotel completes through the real agent loop with the plan_stay call the live model made',async()=>{
 const c=liveCases.find(x=>x.id==='stay-points-hotel');
 const args={programme:'Hyatt',nights:5,pointsPerNight:20000,points:90000,when:'12月20日到25日'};
 const plan=runWalletTool({id:'x',function:{name:'plan_stay',arguments:JSON.stringify(args)}},caseWallet(c));
 assert.ok(JSON.stringify(plan).length<MAX_MESSAGE_CHARS*0.85,'plan_stay on the case wallet keeps headroom under the message limit: '+JSON.stringify(plan).length);
 const replies=[{role:'assistant',content:'',tool_calls:[{id:'call_1',type:'function',function:{name:'plan_stay',arguments:JSON.stringify(args)}}]},{role:'assistant',content:'按 2026-12-20 至 2026-12-25 计算。房态和每晚积分价未查。'}];
 let n=0;const fetcher=async()=>{const message=replies[Math.min(n++,1)];return Response.json({id:'x',object:'chat.completion',choices:[{index:0,message,finish_reason:message.tool_calls?'tool_calls':'stop'}],usage:{prompt_tokens:1,completion_tokens:1}});};
 const r=await runLiveCase(c,{chat:p=>chatAgent({DEEPSEEK_API_KEY:'canned'},p,fetcher)});
 assert.equal(r.detail.error,undefined);
 assert.ok(Object.values(r.checks).every(Boolean),JSON.stringify(r.checks));
});

// Confirmation batch (#1302). Scripted outcomes, no network: `outcomes[id]` lists pass/fail per attempt in order.
const confirmRules={attempts:3,passesNeeded:2,confirmAttempts:3,budgetUsd:1,model:'deepseek-flash',cases:[]};
const goodBaseline=(...names)=>({kind:'live-eval',status:'good',cases:names.map(id=>({id,status:'pass'}))});
const confirmRun=async({outcomes,names,baseline,spend=meter({price:priceFor(config.model),budget:1}),rulesOver={}})=>{
 const seen={},cfg={...confirmRules,...rulesOver};
 const runCase=async c=>{const i=seen[c.id]=(seen[c.id]??-1)+1;spend.record({prompt_tokens:1000,completion_tokens:100});return {checks:{completed:outcomes[c.id][i]},detail:{toolNames:[],ms:1}};};
 const run=await runLiveEval({config:cfg,cases:ids(...names),runCase,spend,baseline});
 return {run,report:buildReport({config:cfg,run,baseline,spend}),spend,seen};
};

test('a failure that passes on confirmation is unstable, not a regression',async()=>{
 const {run,report,spend}=await confirmRun({names:['t'],baseline:goodBaseline('t'),outcomes:{t:[false,true,false,true,true,true]}});
 const r=run.results[0];assert.equal(r.status,'pass');assert.equal(r.passes,4);assert.equal(r.tries.length,6);
 assert.equal(report.status,'good');assert.deepEqual(report.regressions,[]);assert.deepEqual(report.unstable,['t']);
 const md=summary(report);assert.match(md,/Unstable/);assert.match(md,/`t`: 4 of 6 attempts passed/);
 assert.ok(spend.spent()<=confirmRules.budgetUsd);
});

test('a failure that stays below the pooled bar is a regression',async()=>{
 const {report,run,spend}=await confirmRun({names:['t'],baseline:goodBaseline('t'),outcomes:{t:[false,true,false,false,true,false]}});
 assert.equal(run.results[0].status,'fail');assert.equal(report.status,'regression');assert.deepEqual(report.regressions,['t']);
 assert.deepEqual(report.unstable,[]);assert.deepEqual(report.unconfirmed,[]);assert.ok(spend.spent()<=confirmRules.budgetUsd);
});

test('the confirmation batch is at most confirmAttempts long',async()=>{
 const full=await confirmRun({names:['t'],baseline:goodBaseline('t'),outcomes:{t:[false,true,false,false,false,true,true]}});
 assert.equal(full.run.results[0].status,'fail');assert.equal(full.run.results[0].tries.length,6);
 const early=await confirmRun({names:['t'],baseline:goodBaseline('t'),outcomes:{t:[false,true,false,true,true,true,true]}});
 assert.equal(early.run.results[0].status,'pass');assert.equal(early.run.results[0].tries.length,6);assert.equal(early.seen.t,5,'no seventh attempt');
});

test('a failure the budget cannot confirm stays a regression and the summary says so',async()=>{
 const spend=meter({price:priceFor(config.model),budget:1});
 let n=0;const real=spend.canStartDialogue;spend.canStartDialogue=()=>(n++<3)&&real();
 const {report,run}=await confirmRun({names:['t'],baseline:goodBaseline('t'),spend,outcomes:{t:[false,true,false]}});
 assert.equal(run.results[0].unconfirmed,true);assert.equal(run.results[0].tries.length,3);
 assert.equal(report.status,'regression');assert.deepEqual(report.regressions,['t']);assert.deepEqual(report.unconfirmed,['t']);
 assert.match(summary(report),/Not confirmed for budget/);assert.ok(spend.spent()<=1);
});

test('a real meter never lets confirmation pass the cap',async()=>{
 const spend=meter({price:priceFor(config.model),budget:0.05});
 const runCase=async()=>{spend.record({prompt_tokens:30000,completion_tokens:1800});return {checks:{completed:false},detail:{}};};
 const run=await runLiveEval({config:confirmRules,cases:ids('t'),runCase,spend,baseline:goodBaseline('t')});
 assert.ok(spend.spent()<=0.05,'the cap holds');assert.ok(run.results[0].tries.length<=6);
});

test('a case with no baseline pass gets no confirmation batch',async()=>{
 for(const baseline of [null,{kind:'live-eval',status:'good',cases:[{id:'t',status:'fail'}]}]){
  const {run,report}=await confirmRun({names:['t'],baseline,outcomes:{t:[false,true,false,true,true,true]}});
  assert.equal(run.results[0].tries.length,3);assert.equal(run.results[0].status,'fail');assert.deepEqual(report.unstable,[]);assert.deepEqual(report.regressions,[]);
 }
 const off=await confirmRun({names:['t'],baseline:goodBaseline('t'),rulesOver:{confirmAttempts:0},outcomes:{t:[false,true,false]}});
 assert.equal(off.run.results[0].tries.length,3);assert.deepEqual(off.report.regressions,['t']);
});

test('a provider refusal during confirmation is an infrastructure error',async()=>{
 const seen={n:0},spend=freeSpend();
 const runCase=async()=>{const i=seen.n++;return i<3?{checks:{completed:i===1},detail:{}}:{checks:{completed:false},detail:{provider:{infrastructure:true,category:'quota',httpStatus:402}}};};
 const run=await runLiveEval({config:confirmRules,cases:ids('t'),runCase,spend,baseline:goodBaseline('t')});
 assert.equal(run.results[0].status,'infrastructure_error');assert.equal(run.stopped.reason,'infrastructure');
 assert.equal(buildReport({config:confirmRules,run,baseline:goodBaseline('t'),spend}).status,'infrastructure_error');
});

test('the dry run exercises confirmation without a key, and the pinned config enables it',()=>{
 assert.equal(config.confirmAttempts,3);assert.equal(config.budgetUsd,0.3);assert.equal(config.maxCases,16);
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'live-eval-')),env={...process.env,NODE_NO_WARNINGS:'1'};delete env.DEEPSEEK_API_KEY;
 const run=(...args)=>spawnSync(process.execPath,['scripts/live-eval.mjs',...args],{cwd:root,env,encoding:'utf8'});
 try{
  assert.equal(run('--dry-run','--out='+path.join(dir,'good')).status,0);
  const bad=run('--dry-run','--out='+path.join(dir,'bad'),'--baseline='+path.join(dir,'good','report.json'),'--fail='+config.cases[0]);
  assert.equal(bad.status,1);
  const rep=JSON.parse(fs.readFileSync(path.join(dir,'bad','report.json'),'utf8')),c=rep.cases.find(x=>x.id===config.cases[0]);
  assert.equal(c.tries.length,5,'2 failures decide the first batch, then 3 confirmation attempts');
  assert.equal(rep.confirmAttempts,3);assert.ok(rep.spend.usd<=rep.budgetUsd);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
