// The weekly live multi-turn eval (#269): workflow gating, the summary format and the public report. No model, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const yml=fs.readFileSync(path.join(root,'.github/workflows/live-multiturn.yml'),'utf8');

test('the weekly workflow runs only on a schedule or by hand, on main, behind the protected environment',()=>{
 const triggers=yml.slice(yml.indexOf('\non:\n'),yml.indexOf('\npermissions:'));
 assert.match(triggers,/schedule:\n\s+# .*\n\s+- cron: '\d+ \d+ \* \* \d'/,'weekly: a day-of-week field');
 assert.match(triggers,/workflow_dispatch:/);
 assert.doesNotMatch(triggers,/pull_request|push:|workflow_run|issue_comment/);
 assert.match(yml,/\n    environment: live-evals\n/);
 assert.match(yml,/if: vars\.LIVE_EVALS_ENABLED == 'true' && github\.ref == 'refs\/heads\/main'/);
 assert.doesNotMatch(yml,/self-hosted/);
 assert.equal(yml.match(/secrets\./g).length,1,'the key reaches one step only');
 for(const uses of yml.match(/uses: .+/g))assert.match(uses,/@[0-9a-f]{40} /,'actions are pinned by commit: '+uses);
 assert.doesNotMatch(fs.readFileSync(path.join(root,'.github/workflows/ci.yml'),'utf8'),/live-multiturn|eval-multiturn[^\n]*--live/);
});

test('the workflow caps spend at 0.50 USD through the script and uploads a public report plus a job summary',()=>{
 assert.match(yml,/node scripts\/eval-multiturn\.mjs --live --budget-usd=0\.50 --public /);
 assert.doesNotMatch(yml.match(/node scripts\/eval-multiturn[^\n]*/)[0],/--limit|--case/,'the scheduled run is a full run, so the targets are scored');
 assert.match(yml,/--summary=live-multiturn\/summary\.md/);
 assert.match(yml,/GITHUB_STEP_SUMMARY/);
 assert.match(yml,/name: live-multiturn-report\n\s+path: live-multiturn\//);
});

test('#1144: the workflow opens, updates or closes one regression issue on exit 0 or 1, never on exit 2 or a pull request',()=>{
 assert.match(yml,/permissions:\n      contents: read\n      actions: read\n      issues: write\n    steps:/,'issues: write on the job only');
 assert.equal(yml.match(/issues: write/g).length,1);
 assert.doesNotMatch(yml.slice(0,yml.indexOf('\njobs:')),/issues: write/);
 const step=yml.slice(yml.indexOf('- name: Open or update the regression issue'),yml.indexOf('- name: Fail on'));
 assert.match(step,/if: steps\.eval\.outputs\.code == '0' \|\| steps\.eval\.outputs\.code == '1'/,'exit 2 opens nothing');
 assert.match(step,/--title "Live multi-turn eval below target" --label live-eval-regression --label ai/);
 assert.match(step,/gh issue close/);
 assert.match(step,/summary\.md/);
 assert.doesNotMatch(step,/report\.json|secrets\./,'the body is the summary and the run link only');
 assert.match(yml,/- name: Fail on a missed target or a run that could not be made\n\s+if: steps\.eval\.outputs\.code != '0'\n\s+run: exit 1/);
 const daily=fs.readFileSync(path.join(root,'.github/workflows/live-evals.yml'),'utf8');
 assert.match(daily,/select\(\.title == "Live assistant eval regressed"\)/,'the shared label no longer lets the daily run touch the weekly issue');
});

test('#1144: the targets decide the verdict: 89% overall misses, long-range 69% misses with 95% overall, both on target pass',async()=>{
 const {missedTargets,TARGETS,MIN_DIALOGUES}=await import('../evals/multiturn/summary.mjs');
 assert.deepEqual([TARGETS.overall,TARGETS['long-range']],[0.9,0.7]);
 const rep=(rate,lr,extra={})=>({summary:{n:80,rate,byKind:{'long-range':{n:10,rate:lr},ordinal:{n:10,rate:1}}},...extra});
 assert.deepEqual(missedTargets(rep(0.89,0.9)).map(m=>m.target),['overall']);
 assert.deepEqual(missedTargets(rep(0.95,0.69)).map(m=>m.target),['long-range']);
 assert.deepEqual(missedTargets(rep(0.9,0.7)),[],'exactly on target passes');
 assert.deepEqual(missedTargets(rep(0.95,0.9)),[]);
 assert.deepEqual(missedTargets({summary:{n:0,rate:null,byKind:{}}}).map(m=>m.target),['overall','long-range'],'no dialogue is not a pass');
 const short=rep(1,1,{stopped:{reason:'budget',before:'x',remaining:50}});short.summary.n=MIN_DIALOGUES-1;
 assert.deepEqual(missedTargets(short).map(m=>m.target),['dialogues']);
 short.summary.n=MIN_DIALOGUES;assert.deepEqual(missedTargets(short),[]);
});

test('#1144: a live run exits 1 below target and 0 on target, and the summary names the missed target',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'live-mt-')),env={...process.env,NODE_NO_WARNINGS:'1'};delete env.DEEPSEEK_API_KEY;
 const run=(...args)=>spawnSync(process.execPath,['scripts/eval-multiturn.mjs',...args],{cwd:root,env,encoding:'utf8'});
 try{
  const base=path.join(dir,'base.json');
  const ok=run('--live','--dry-run','--budget-usd=0.50','--out='+base,'--summary='+path.join(dir,'ok.md'));
  assert.equal(ok.status,0,ok.stderr);
  assert.match(fs.readFileSync(path.join(dir,'ok.md'),'utf8'),/Targets from #256 met/);
  const saved=JSON.parse(fs.readFileSync(base,'utf8'));
  const total=saved.cases.length,longRange=saved.cases.filter(c=>c.kind==='long-range');
  // Rescoring recomputes every check from the recorded calls, so a case with no calls fails for real.
  const rescored=(name,fail)=>{
   const copy=structuredClone(saved);
   for(const c of copy.cases)if(fail(c))c.calls=[];
   const input=path.join(dir,name+'.in.json');fs.writeFileSync(input,JSON.stringify(copy));
   const r=run('--rescore='+input,'--out='+path.join(dir,name+'.json'),'--summary='+path.join(dir,name+'.md'));
   return {r,md:fs.readFileSync(path.join(dir,name+'.md'),'utf8'),report:JSON.parse(fs.readFileSync(path.join(dir,name+'.json'),'utf8'))};
  };
  // 89% overall: fail just over 10% of the dialogues, none of them long-range.
  const others=saved.cases.filter(c=>c.kind!=='long-range'),k=Math.floor(total*0.11)+1,drop=new Set(others.slice(0,k).map(c=>c.id));
  const low=rescored('low',c=>drop.has(c.id));
  assert.ok(low.report.summary.rate<0.9&&low.report.summary.byKind['long-range'].rate===1,String(low.report.summary.rate));
  assert.equal(low.r.status,1);assert.match(low.md,/Targets from #256 missed:\*\* follow-ups overall/);assert.doesNotMatch(low.md,/long-range\)\s+\d/);
  // long-range below 70% (4 of 10 failed) while overall stays above 90%.
  const lrDrop=new Set(longRange.slice(0,Math.ceil(longRange.length*0.4)).map(c=>c.id));
  const lr=rescored('lr',c=>lrDrop.has(c.id));
  assert.ok(lr.report.summary.rate>=0.9&&lr.report.summary.byKind['long-range'].rate<0.7);
  assert.equal(lr.r.status,1);assert.match(lr.md,/missed:\*\* much earlier turns \(long-range\)/);
  const fine=rescored('fine',()=>false);
  assert.equal(fine.r.status,0,fine.r.stderr);
  // A partial run is not scored.
  assert.equal(run('--live','--dry-run','--budget-usd=0.50','--limit=2','--out='+path.join(dir,'p.json'),'--summary='+path.join(dir,'p.md')).status,0);
  assert.match(fs.readFileSync(path.join(dir,'p.md'),'utf8'),/not checked on a partial/);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('a live run needs a budget, and the dry run prints the summary by reference kind with no key',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'live-mt-')),env={...process.env,NODE_NO_WARNINGS:'1'};delete env.DEEPSEEK_API_KEY;
 const run=(...args)=>spawnSync(process.execPath,['scripts/eval-multiturn.mjs',...args],{cwd:root,env,encoding:'utf8'});
 try{
  assert.notEqual(run('--live','--out='+path.join(dir,'x.json')).status,0,'no --budget-usd, no live run');
  const r=run('--live','--dry-run','--budget-usd=0.50','--public','--out='+path.join(dir,'report.json'),'--summary='+path.join(dir,'summary.md'));
  assert.equal(r.status,0,r.stderr);
  const md=fs.readFileSync(path.join(dir,'summary.md'),'utf8');
  assert.match(md,/strict pass rate 100\.0%/);
  assert.match(md,/\| all \| \d+ \| \d+ \| 100\.0% \|/);
  assert.match(md,/\| long-range \(很早之前\) \| \d+ \|/);
  assert.match(md,/\| ordinal \| \d+ \|/);
  const report=JSON.parse(fs.readFileSync(path.join(dir,'report.json'),'utf8'));
  assert.equal(report.syntheticWallet,true);
  for(const c of report.cases){assert.equal(c.calls,undefined,'call arguments are not published');assert.ok(Array.isArray(c.toolCalls));}
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('a missed weekly run is reported: freshness decision, issue open/update/close, and the daily workflow wiring (#353)',async()=>{
 const {freshness,check}=await import('../scripts/check-live-multiturn-fresh.mjs');
 const now=Date.parse('2026-11-24T12:00:00Z'),day=864e5,at=d=>new Date(now-d*day).toISOString();
 assert.equal(freshness({runs:[{created_at:at(3),conclusion:'success'}],workflowCreatedAt:at(30),now}).stale,false);
 assert.equal(freshness({runs:[{created_at:at(9),conclusion:'success'}],workflowCreatedAt:at(30),now}).stale,true);
 assert.equal(freshness({runs:[{created_at:at(1),conclusion:'skipped'},{created_at:at(9),conclusion:'failure'}],workflowCreatedAt:at(30),now}).stale,true,'skipped runs do not count');
 assert.equal(freshness({runs:[],workflowCreatedAt:at(2),now}).stale,false,'a new workflow gets its first week');
 const never=freshness({runs:[],workflowCreatedAt:at(9),now});assert.equal(never.stale,true);assert.equal(never.reason,'never-ran');
 const calls=[],fake=(runs,open)=>a=>{calls.push(a.join(' '));
  if(a[1]&&a[1].endsWith('/runs?per_page=10'))return JSON.stringify({workflow_runs:runs});
  if(a[0]==='api')return JSON.stringify({created_at:at(30)});
  if(a[0]==='issue'&&a[1]==='list')return JSON.stringify(open?[{number:7}]:[]);
  return '';};
 const go=(runs,open,extra={})=>{calls.length=0;return check({repo:'o/r',now,log(){},run:fake(runs,open),...extra});};
 assert.equal(go([],false).action,'create');assert.ok(calls.some(c=>c.startsWith('issue create')));
 assert.equal(go([],true).action,'comment');assert.ok(calls.some(c=>c.startsWith('issue comment 7')));
 assert.equal(go([{created_at:at(1),conclusion:'success'}],true).action,'close');assert.ok(calls.some(c=>c.startsWith('issue close 7')));
 assert.equal(go([{created_at:at(1),conclusion:'success'}],false).action,'none');
 assert.equal(go([],false,{dryRun:true}).action,'create');assert.ok(!calls.some(c=>/^(issue (create|comment|close)|label)/.test(c)),'a dry run changes nothing');
 const daily=fs.readFileSync(path.join(root,'.github/workflows/live-evals.yml'),'utf8');
 assert.match(daily,/multiturn-fresh:[\s\S]*?github\.event_name == 'schedule'[\s\S]*?check-live-multiturn-fresh\.mjs --max-days=8/);
 assert.doesNotMatch(daily.slice(daily.indexOf('multiturn-fresh:'),daily.indexOf('  live-eval:')),/secrets\.|environment:/,'the check holds no model key');
});

test('a provider refusal stops the live run, counts no failure and exits 2 (#713)',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'live-mt-'));
 // A made-up key and a stubbed fetch: no network, no spend.
 const config=path.join(dir,'model.env');fs.writeFileSync(config,'DEEPSEEK_API_KEY=not-a-real-key\n');
 const run=status=>{
  const preload=path.join(dir,`refuse-${status}.mjs`);
  fs.writeFileSync(preload,`globalThis.fetch=async()=>new Response('{"error":{"message":"provider text"}}',{status:${status},headers:{'content-type':'application/json'}});\n`);
  const out=path.join(dir,`report-${status}.json`),summary=path.join(dir,`summary-${status}.md`);
  const r=spawnSync(process.execPath,['--import',pathToFileURL(preload).href,'scripts/eval-multiturn.mjs','--live','--budget-usd=0.50','--limit=2','--public','--out='+out,'--summary='+summary],{cwd:root,env:{...process.env,NODE_NO_WARNINGS:'1',CARDYBARA_MODEL_CONFIG:config,CARDYBARA_AGENT:''},encoding:'utf8'});
  return {r,report:JSON.parse(fs.readFileSync(out,'utf8')),md:fs.readFileSync(summary,'utf8')};
 };
 try{
  const refused=run(402);
  assert.equal(refused.r.status,2,refused.r.stderr);
  assert.equal(refused.report.targets,undefined,'a refused run is not scored');
  assert.match(refused.md,/not checked on a partial or provider-refused run/);
  const {before,...stopped}=refused.report.stopped;
  assert.deepEqual(stopped,{reason:'infrastructure',category:'provider_balance',httpStatus:402,remaining:2});
  assert.ok(before);
  assert.deepEqual(refused.report.cases,[]);
  assert.equal(refused.report.summary.n,0);
  assert.match(refused.md,/provider refused the request \(provider_balance, HTTP 402\); 2 dialogues not run/);
  assert.doesNotMatch(refused.md+JSON.stringify(refused.report),/provider text|budget cap was reached/);
  const rejected=run(400);
  assert.equal(rejected.r.status,0,rejected.r.stderr);
  assert.equal(rejected.report.stopped,undefined);
  assert.equal(rejected.report.summary.n,2);
  assert.equal(rejected.report.summary.passed,0,'a request the provider rejects may be our fault: still a failure');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('#714: a missed points_accounts call publishes its programme and region from the fixed lists, nothing else',async()=>{
 const {publicReport}=await import('../evals/multiturn/summary.mjs');
 const r=publicReport({cases:[{id:'x',checks:{expectedTool:true,expectedArguments:false},calls:[{name:'points_accounts',args:{programme:'Membership Rewards',region:'US',cardName:'secret card',points:123}}]},{id:'y',checks:{expectedTool:true,expectedArguments:true},calls:[{name:'points_accounts',args:{programme:'Membership Rewards'}}]},{id:'z',checks:{expectedTool:true,expectedArguments:false},calls:[{name:'points_accounts',args:{programme:'free text',region:'ZZ'}}]}]});
 assert.deepEqual(r.cases[0].pointsAccountsArgs,[{programme:'Membership Rewards',region:'US'}]);
 assert.equal(r.cases[1].pointsAccountsArgs,undefined);
 assert.deepEqual(r.cases[2].pointsAccountsArgs,[{programme:null,region:null}]);
 assert.doesNotMatch(JSON.stringify(r),/secret card|123/);
});
