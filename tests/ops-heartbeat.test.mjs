// Outside heartbeat for the gateway's hourly cron (#845). Pure decision plus an in-memory `gh`; no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {decide,newestReport,check,isDryRun,MARKER,WEEKLY_TITLE,WEEKLY_LABEL,TITLE,LABELS,DOCS_URL,MAX_DAYS,
 decideUndeployed,checkUndeployed,deployedCommit,prNumber,isGatewayFile,GATEWAY_DIR,GATEWAY_FILES,UNDEPLOYED_TITLE,UNDEPLOYED_DAYS,readVersion,needsVersion,GATEWAY_ORIGIN,WEEKLY_COMMIT,includesWeeklyCode,
 decideWebDeploy,checkWebDeploy,WEB_TITLE,WEB_THRESHOLD_HOURS,WEB_DOCS_URL,
 decideNightly,checkNightly,readNightlyRuns,isolated,NIGHTLY_TITLE,NIGHTLY_STALE_HOURS,
 decideLiveEval,checkLiveEval,readLiveEvalRuns,LIVE_TITLE,LIVE_JOB,LIVE_REPORT_STEP,LIVE_STALE_HOURS,LIVE_WEEKLY,LIVE_WEEKLY_TITLE} from '../scripts/ops-heartbeat.mjs';
import {TITLE as WEEKLY_SOURCE_TITLE,LABEL as WEEKLY_SOURCE_LABEL,reportBody,previousWeek} from '../gateway/src/weekly.js';
import {buildGateway} from '../scripts/build-gateway.mjs';
import {LABELS as ALERT_LABELS} from '../gateway/src/alerts.js';

const DAY=86400000;
const NOW=Date.parse('2026-12-05T09:23:00Z');
const report=(daysAgo,week='2026-W48')=>({body:`<!-- weekly-report:${week} -->\n## Week ${week}`,created_at:new Date(NOW-daysAgo*DAY).toISOString()});

test('copies of the weekly report title, label and marker match gateway/src/weekly.js', ()=>{
 assert.equal(WEEKLY_TITLE,WEEKLY_SOURCE_TITLE);
 assert.equal(WEEKLY_LABEL,WEEKLY_SOURCE_LABEL);
 assert.deepEqual(LABELS,ALERT_LABELS);
 const body=reportBody(previousWeek(NOW),{turns:0,errors:0,repaired:0,fallbacks:0,errorCodes:[],modelCalls:0,push:{runs:0,sent:0,failed:0,expired:0},routes:[],versions:[],cumulative:0,monthTurns:0},{micros:0,budgetMicros:0,month:'2026-12',monthTurns:0});
 assert.equal(body.match(MARKER)?.[1],'2026-W48');
});

test('never posted: no action, even when other comments exist', ()=>{
 assert.deepEqual(decide({comments:[],now:NOW}),{action:'none',reason:'never_posted'});
 assert.equal(decide({comments:[{body:'a human note',created_at:'2026-11-01T00:00:00Z'}],now:NOW}).action,'none');
});

test('newest 3 days old: no action; closes an open heartbeat incident', ()=>{
 assert.equal(decide({comments:[report(17,'2026-W46'),report(3)],now:NOW}).action,'none');
 const d=decide({comments:[report(17,'2026-W46'),report(3)],open:{number:9,updated_at:new Date(NOW-DAY).toISOString()},now:NOW});
 assert.equal(d.action,'close');
 assert.equal(d.report.week,'2026-W48');
});

test('newest 10 days old: opens an incident whose body holds only dates, the week key and the docs link', ()=>{
 const d=decide({comments:[report(10,'2026-W47'),report(24,'2026-W45')],now:NOW});
 assert.equal(d.action,'open');
 assert.equal(d.report.week,'2026-W47');
 assert.ok(d.body.includes('2026-W47')&&d.body.includes('2026-11-25')&&d.body.includes('2026-12-05')&&d.body.includes(DOCS_URL));
 // Nothing but those values and fixed prose: strip them and no digits remain other than MAX_DAYS.
 const rest=d.body.replace(DOCS_URL,'').replace('2026-W47','').replace('2026-11-25','').replace('2026-12-05','').replace(String(MAX_DAYS),'');
 assert.doesNotMatch(rest,/\d/);
 assert.doesNotMatch(d.body,/<!-- weekly-report:/,'the incident must never look like a weekly report itself');
});

test('exactly 9 days is still fresh; just over 9 days is stale', ()=>{
 assert.equal(decide({comments:[report(9)],now:NOW}).action,'none');
 assert.equal(decide({comments:[report(9.01)],now:NOW}).action,'open');
});

test('already open and updated today: no duplicate comment; updated yesterday: one comment', ()=>{
 const today={number:9,updated_at:new Date(NOW-2*3600*1000).toISOString()};
 assert.deepEqual(decide({comments:[report(10)],open:today,now:NOW}).action,'none');
 const yesterday={number:9,updated_at:new Date(NOW-DAY).toISOString()};
 const d=decide({comments:[report(10)],open:yesterday,now:NOW});
 assert.equal(d.action,'comment');
 assert.match(d.body,/^Still no weekly report\./);
});

test('newestReport picks the latest comment by time, not by order', ()=>{
 assert.equal(newestReport([report(3,'2026-W48'),report(10,'2026-W47')]).week,'2026-W48');
 assert.equal(newestReport([{body:'<!-- weekly-report:2026-W48 -->',created_at:'not a date'}]),null);
});

function fakeGh({weekly=[],comments={},incidents=[]}){
 const calls=[];
 const run=args=>{
  calls.push(args);
  const s=args.join(' ');
  if(args[0]==='issue'&&args[1]==='list'&&s.includes('--label '+WEEKLY_LABEL))return JSON.stringify(weekly);
  if(args[0]==='issue'&&args[1]==='list'&&s.includes('--label agent-incident'))return JSON.stringify(incidents);
  if(args[0]==='api'){const n=Number(s.match(/issues\/(\d+)\/comments/)[1]);return JSON.stringify([comments[n]||[]]);}
  return '';
 };
 return {run,calls,writes:()=>calls.filter(a=>a[0]==='issue'&&a[1]!=='list')};
}

test('check: never posted makes no write (today\'s path)', ()=>{
 const g=fakeGh({});
 const d=check({repo:'o/r',now:NOW,run:g.run,log:()=>{}});
 assert.equal(d.action,'none');
 assert.deepEqual(g.writes(),[]);
});

test('check: a stale report opens one incident with both labels; a closed weekly issue still counts', ()=>{
 const g=fakeGh({weekly:[{number:5,title:WEEKLY_TITLE},{number:6,title:'Assistant weekly report draft'}],comments:{5:[report(12)],6:[report(1)]}});
 const d=check({repo:'o/r',now:NOW,run:g.run,log:()=>{}});
 assert.equal(d.action,'open');
 const [w]=g.writes();
 assert.deepEqual(w.slice(0,7),['issue','create','--repo','o/r','--title',TITLE,'--label']);
 assert.ok(w.includes('agent-incident')&&w.includes('P1'));
});

test('check: a fresh report closes the open incident; dry run writes nothing', ()=>{
 const state={weekly:[{number:5,title:WEEKLY_TITLE}],comments:{5:[report(2)]},incidents:[{number:11,title:TITLE,updatedAt:new Date(NOW-3*DAY).toISOString()},{number:12,title:'Assistant alert: errors',updatedAt:'2026-12-01T00:00:00Z'}]};
 const dry=fakeGh(state);
 assert.equal(check({repo:'o/r',now:NOW,run:dry.run,log:()=>{},dryRun:true}).action,'close');
 assert.deepEqual(dry.writes(),[]);
 const g=fakeGh(state);
 check({repo:'o/r',now:NOW,run:g.run,log:()=>{}});
 assert.deepEqual(g.writes().map(a=>a.slice(0,3)),[['issue','close','11']]);
});

test('isDryRun: the flag, or any pull_request event whatever the flags', ()=>{
 assert.equal(isDryRun({argv:['node','s','--dry-run'],env:{}}),true);
 assert.equal(isDryRun({argv:['node','s'],env:{GITHUB_EVENT_NAME:'pull_request'}}),true);
 assert.equal(isDryRun({argv:['node','s'],env:{GITHUB_EVENT_NAME:'schedule'}}),false);
 assert.equal(isDryRun({argv:['node','s'],env:{GITHUB_EVENT_NAME:'workflow_dispatch'}}),false);
});

test('script run as a pull_request event without --dry-run makes no write', ()=>{
 // The CLI path: check() with the guard's answer; a stale report would otherwise open an incident.
 const g=fakeGh({weekly:[{number:5,title:WEEKLY_TITLE}],comments:{5:[report(12)]}});
 const d=check({repo:'o/r',now:NOW,run:g.run,log:()=>{},dryRun:isDryRun({argv:['node','s'],env:{GITHUB_EVENT_NAME:'pull_request'}})});
 assert.equal(d.action,'open');
 assert.deepEqual(g.writes(),[]);
});

/** The YAML block of one job, from its key to the next job key (two-space indent) or the end. */
function job(y,name){
 const m=y.match(new RegExp('\\n  '+name+':\\n([\\s\\S]*?)(?=\\n  [a-z][a-z-]*:\\n|$)'));
 assert.ok(m,'job '+name);
 return m[1];
}

test('workflow: daily schedule and workflow_dispatch, GITHUB_TOKEN with issues: write and no other write', ()=>{
 const y=readFileSync(new URL('../.github/workflows/ops-heartbeat.yml',import.meta.url),'utf8');
 assert.match(y,/schedule:\s*\n\s*- cron: '[^']+'/);
 assert.match(y,/workflow_dispatch:/);
 assert.match(y,/issues: write/);
 assert.equal(y.match(/^\s+issues: write$/gm).length,1,'only one job may write issues');
 assert.doesNotMatch(y.replace(/issues: write/g,''),/: write/);
 assert.doesNotMatch(y,/secrets\./);
 assert.match(y,/node scripts\/ops-heartbeat\.mjs/);
 assert.doesNotMatch(y,/npm (ci|install)/);
});

test('workflow: a pull_request touching the heartbeat runs only the read-only dry-run job', ()=>{
 const y=readFileSync(new URL('../.github/workflows/ops-heartbeat.yml',import.meta.url),'utf8');
 assert.match(y,/pull_request:\s*\n\s*paths:\s*\n\s*- \.github\/workflows\/ops-heartbeat\.yml\s*\n\s*- scripts\/ops-heartbeat\.mjs/);
 assert.doesNotMatch(y,/pull_request_target/);
 const write=job(y,'heartbeat'),dry=job(y,'dry-run');
 assert.match(write,/if: github\.event_name != 'pull_request'/);
 assert.match(write,/issues: write/);
 assert.match(dry,/if: github\.event_name == 'pull_request'/);
 assert.match(dry,/issues: read/);
 assert.doesNotMatch(dry,/: write/);
 assert.match(dry,/node scripts\/ops-heartbeat\.mjs --dry-run/);
});

// --- Undeployed gateway changes (#855) ---

const EMPTY_FIGURES={turns:0,errors:0,repaired:0,fallbacks:0,errorCodes:[],modelCalls:0,push:{runs:0,sent:0,failed:0,expired:0},routes:[],versions:[],cumulative:0,monthTurns:0};
const EMPTY_SPEND={micros:0,budgetMicros:0,month:'2026-12',monthTurns:0};
const DEPLOYED='0123456789ab';
/** A real weekly report body (gateway/src/weekly.js) posted daysAgo, running a Worker with the given version tag. */
const tagged=(daysAgo,tag=DEPLOYED,week='2026-W48')=>({body:reportBody({...previousWeek(NOW),key:week},EMPTY_FIGURES,EMPTY_SPEND,{id:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',...(tag?{tag}:{})}),created_at:new Date(NOW-daysAgo*DAY).toISOString()});
const commitAt=(sha,daysAgo,files,subject='Change something (#900)')=>({sha,at:NOW-daysAgo*DAY,message:subject+'\n\nDetails that never reach an issue.',files});
const undeployed=(comments,comparison,open=null)=>decideUndeployed({report:newestReport(comments),comparison,open,now:NOW});

test('the bundle path list equals the gateway bundle inputs (a UI-only change never counts, a new shared module is never missed)', async t=>{
 const dir=mkdtempSync(join(tmpdir(),'cardybara-heartbeat-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const {metafile}=await buildGateway(join(dir,'worker.js'));
 const inputs=Object.keys(metafile.inputs).filter(f=>!f.startsWith('node_modules/'));
 assert.deepEqual(inputs.filter(f=>!f.startsWith(GATEWAY_DIR)).sort(),[...GATEWAY_FILES].sort(),
  'update GATEWAY_FILES in scripts/ops-heartbeat.mjs to the non-gateway/ inputs of scripts/build-gateway.mjs');
 assert.ok(inputs.every(isGatewayFile));
 assert.equal(isGatewayFile('src/App.jsx'),false);
 assert.equal(isGatewayFile('src/data/logos.json'),false);
 assert.equal(isGatewayFile('gateway/wrangler.jsonc'),true);
});

test('deployedCommit reads the running commit from a real report body; untagged and old reports have none', ()=>{
 assert.deepEqual(deployedCommit(tagged(1).body),{commit:DEPLOYED});
 assert.deepEqual(deployedCommit(tagged(1,DEPLOYED+'-dirty').body),{commit:DEPLOYED});
 assert.deepEqual(deployedCommit(tagged(1,null).body),{reason:'untagged'});
 assert.deepEqual(deployedCommit(tagged(1,'not a tag').body),{reason:'untagged'});
 assert.deepEqual(deployedCommit(report(1).body),{reason:'no_running_version'});
 assert.equal(prNumber('Fix the thing (#851)\n\nbody (#2)'),851);
 assert.equal(prNumber('Direct push'),null);
});

test('undeployed: up to date (nothing on main after the deployed commit, or only recent changes) does nothing', ()=>{
 assert.deepEqual(undeployed([tagged(2)],{status:'identical',commits:[]}).action,'none');
 const d=undeployed([tagged(2)],{status:'ahead',commits:[commitAt('c1',3,['gateway/src/worker.js'])]});
 assert.equal(d.action,'none','merged 1 day before the report: inside the 7-day window');
 assert.equal(d.reason,'deployed');
});

test('undeployed: a gateway commit merged 7+ days before the report opens one incident with ids, PR numbers, dates and the link only', ()=>{
 const comparison={status:'ahead',commits:[commitAt('a1b2c3d4e5f6a7b8',12,['src/walletAgent.js','src/App.jsx'],'Teach the agent (#846)'),commitAt('bbbbbbbbbbbbcccc',11,['src/App.jsx'])]};
 const d=undeployed([tagged(3)],comparison);
 assert.equal(d.action,'open');
 assert.deepEqual(d.stale.map(c=>[c.sha,c.pr]),[['a1b2c3d4e5f6a7b8',846]]);
 assert.ok(d.body.includes('a1b2c3d4e5f6')&&d.body.includes('#846')&&d.body.includes('2026-11-23')&&d.body.includes(DEPLOYED)&&d.body.includes(DOCS_URL));
 assert.doesNotMatch(d.body,/Teach the agent|Details/,'no commit message text');
 assert.doesNotMatch(d.body,/bbbbbbbbbbbb/,'the UI-only commit is not listed');
 assert.doesNotMatch(d.body,/<!-- weekly-report:/);
 // Nothing but those values and fixed prose remains.
 const rest=d.body.replace(DOCS_URL,'').replace('a1b2c3d4e5f6','').replace('#846','').replace('2026-11-23','').replace(DEPLOYED,'').replace('2026-W48','').replace('2026-12-02','').replace(String(UNDEPLOYED_DAYS),'');
 assert.doesNotMatch(rest,/\d/);
});

test('undeployed: a UI-only commit, however old, is ignored', ()=>{
 const d=undeployed([tagged(3)],{status:'ahead',commits:[commitAt('u1',30,['src/App.jsx','src/data/logos.json','docs/GATEWAY.md'])]});
 assert.equal(d.action,'none');
});

test('undeployed: measured from the report, not today; a commit merged after the cutoff is ignored', ()=>{
 // Report posted 3 days ago; commit merged 9 days ago = 6 days before the report: under 7, ignored.
 assert.equal(undeployed([tagged(3)],{status:'ahead',commits:[commitAt('c1',9,['gateway/src/agent.js'])]}).action,'none');
 // Exactly 7 days before the report counts.
 assert.equal(undeployed([tagged(3)],{status:'ahead',commits:[commitAt('c1',10,['gateway/src/agent.js'])]}).action,'open');
});

test('undeployed: no report, an untagged report, an old report without the line, or a commit not on main is silent', ()=>{
 const old={status:'ahead',commits:[commitAt('c1',30,['gateway/src/agent.js'])]};
 const open={number:7,updated_at:new Date(NOW-3*DAY).toISOString()};
 for(const [comments,comparison,reason] of [[[],old,'never_posted'],[[tagged(1,null)],old,'untagged'],[[report(1)],old,'no_running_version'],[[tagged(1)],null,'commit_not_on_main'],[[tagged(1)],{...old,status:'diverged'},'commit_not_on_main']]){
  assert.deepEqual([undeployed(comments,comparison).action,undeployed(comments,comparison,open).action,undeployed(comments,comparison).reason],['none','none',reason]);
 }
});

test('undeployed: open and updated today gets no comment; updated yesterday gets one; recovery closes it', ()=>{
 const stale={status:'ahead',commits:[commitAt('c1',30,['gateway/src/agent.js'])]};
 assert.equal(undeployed([tagged(3)],stale,{number:7,updated_at:new Date(NOW-3600*1000).toISOString()}).action,'none');
 const c=undeployed([tagged(3)],stale,{number:7,updated_at:new Date(NOW-DAY).toISOString()});
 assert.equal(c.action,'comment');
 assert.match(c.body,/^Still undeployed\./);
 // The next report shows a newer commit that includes them.
 const closed=undeployed([tagged(10),tagged(1,'fedcba987654','2026-W49')],{status:'identical',commits:[]},{number:7,updated_at:new Date(NOW-DAY).toISOString()});
 assert.equal(closed.action,'close');
 assert.match(closed.body,/^Healthy again: .*fedcba987654/);
});

function fakeRepo({comments=[],compare=null,files={},incidents=[]}){
 const calls=[];
 const run=args=>{
  calls.push(args);
  const s=args.join(' ');
  if(args[0]==='issue'&&args[1]==='list'&&s.includes('--label '+WEEKLY_LABEL))return JSON.stringify([{number:5,title:WEEKLY_TITLE}]);
  if(args[0]==='issue'&&args[1]==='list')return JSON.stringify(incidents);
  if(args[0]==='api'&&s.includes('/issues/5/comments'))return JSON.stringify([comments]);
  if(args[0]==='api'&&s.includes('/compare/')){if(!compare)throw Error('gh: Not Found (HTTP 404)');return JSON.stringify([compare]);}
  if(args[0]==='api'&&s.includes('/commits/')){const sha=s.match(/commits\/(\w+)/)[1];return JSON.stringify([{files:(files[sha]||[]).map(filename=>({filename}))}]);}
  return '';
 };
 return {run,calls,writes:()=>calls.filter(a=>a[0]==='issue'&&a[1]!=='list')};
}
const ghCommit=(sha,daysAgo,subject='Change (#901)')=>({sha,commit:{message:subject,committer:{date:new Date(NOW-daysAgo*DAY).toISOString()}}});

test('checkUndeployed: a stale gateway commit opens the incident; files are read only for commits before the cutoff', ()=>{
 const g=fakeRepo({comments:[tagged(2)],compare:{status:'ahead',commits:[ghCommit('old1',20),ghCommit('new1',4)]},files:{old1:['gateway/src/alerts.js']}});
 const d=checkUndeployed({repo:'o/r',now:NOW,run:g.run,log:()=>{}});
 assert.equal(d.action,'open');
 assert.ok(g.calls.some(a=>a.join(' ').includes('repos/o/r/compare/'+DEPLOYED+'...main')));
 assert.equal(g.calls.filter(a=>a.join(' ').includes('/commits/new1')).length,0);
 const [w]=g.writes();
 assert.deepEqual(w.slice(0,6),['issue','create','--repo','o/r','--title',UNDEPLOYED_TITLE]);
 assert.ok(w.includes('agent-incident')&&w.includes('P1'));
});

test('checkUndeployed: a deployed commit GitHub does not know is silent; dry run and pull_request never write', ()=>{
 const missing=fakeRepo({comments:[tagged(2)],compare:null,incidents:[{number:7,title:UNDEPLOYED_TITLE,updatedAt:'2026-11-01T00:00:00Z'}]});
 assert.equal(checkUndeployed({repo:'o/r',now:NOW,run:missing.run,log:()=>{}}).reason,'commit_not_on_main');
 assert.deepEqual(missing.writes(),[]);
 const state={comments:[tagged(2)],compare:{status:'ahead',commits:[ghCommit('old1',20)]},files:{old1:['gateway/src/alerts.js']}};
 const logs=[];
 const dry=fakeRepo(state);
 assert.equal(checkUndeployed({repo:'o/r',now:NOW,run:dry.run,log:l=>logs.push(l),dryRun:isDryRun({argv:['node','s'],env:{GITHUB_EVENT_NAME:'pull_request'}})}).action,'open');
 assert.deepEqual(dry.writes(),[]);
 assert.match(logs[0],/^undeployed: open \(undeployed, running commit 0123456789ab, week 2026-W48, 1 stale gateway commit\(s\): old1\) \[dry run\]$/);
});

test('checkUndeployed: recovery closes the open incident with Healthy again', ()=>{
 const g=fakeRepo({comments:[tagged(2,'fedcba987654')],compare:{status:'identical',commits:[]},incidents:[{number:7,title:UNDEPLOYED_TITLE,updatedAt:'2026-12-01T00:00:00Z'},{number:9,title:TITLE,updatedAt:'2026-12-01T00:00:00Z'}]});
 assert.equal(checkUndeployed({repo:'o/r',now:NOW,run:g.run,log:()=>{}}).action,'close');
 const [w]=g.writes();
 assert.deepEqual(w.slice(0,3),['issue','close','7']);
 assert.match(w[w.indexOf('--comment')+1],/^Healthy again/);
});

test('workflow: the CLI runs both checks on the same comments', ()=>{
 const src=readFileSync(new URL('../scripts/ops-heartbeat.mjs',import.meta.url),'utf8');
 assert.match(src,/check\(\{repo,dryRun,comments,version\}\);\s*\n\s*checkUndeployed\(\{repo,dryRun,comments,version\}\);/);
});

// --- /v1/version fallback (#963) ---

const VER='fedcba987654';
const reply=(status,body)=>async()=>({ok:status>=200&&status<300,status,json:async()=>{if(body===undefined)throw Error('not json');return body;}});
const versionOf=(f)=>readVersion({origin:'http://gw.test/',fetchImpl:f});
const stateWith=(comments,days)=>({comments,compare:{status:'ahead',commits:[ghCommit('g1',days)]},files:{g1:['gateway/src/alerts.js']}});
const run963=async(comments,fetchImpl,days,{incidents=[],dryRun=false}={})=>{
 const g=fakeRepo({...stateWith(comments,days),incidents}),logs=[];
 const version=needsVersion(comments)?await versionOf(fetchImpl):undefined;
 const d=checkUndeployed({repo:'o/r',now:NOW,run:g.run,log:l=>logs.push(l),comments,version,dryRun});
 return {d,g,logs};
};

test('readVersion: one unauthenticated GET; every failure is a reason, never a throw', async()=>{
 const seen=[];
 const ok=await versionOf(async(u,o)=>{seen.push([u,o]);return reply(200,{commit:VER,versionId:'x',uploadedAt:null})();});
 assert.deepEqual(ok,{commit:VER});
 assert.equal(seen.length,1);
 assert.equal(seen[0][0],'http://gw.test/v1/version');
 assert.equal(seen[0][1].method,'GET');
 assert.equal(Object.keys(seen[0][1].headers).some(h=>/auth|cookie/i.test(h)),false);
 assert.ok(seen[0][1].signal,'has a timeout');
 assert.equal(GATEWAY_ORIGIN,'https://cardybara-gateway.cardybara.workers.dev');
 assert.deepEqual(await versionOf(reply(404,{error:1})),{reason:'version_unavailable'});
 assert.deepEqual(await versionOf(async()=>{throw Error('network');}),{reason:'version_unavailable'});
 assert.deepEqual(await versionOf(reply(200,undefined)),{reason:'version_unavailable'});
 assert.deepEqual(await versionOf(reply(200,{commit:null})),{reason:'untagged'});
 assert.deepEqual(await versionOf(reply(200,{commit:'not a sha; rm -rf'})),{reason:'version_unavailable'});
});

test('needsVersion: only when no report gives a commit', ()=>{
 assert.equal(needsVersion([]),true);
 assert.equal(needsVersion([tagged(1,null)]),true);
 assert.equal(needsVersion([report(1)]),true);
 assert.equal(needsVersion([tagged(1)]),false);
});

test('no report, version commit, gateway change merged 8 days ago: opens undeployed and says the commit came from /v1/version', async()=>{
 const {d,g,logs}=await run963([],reply(200,{commit:VER}),8);
 assert.equal(d.action,'open');
 assert.equal(d.commit,VER);
 const [w]=g.writes();
 assert.deepEqual(w.slice(0,6),['issue','create','--repo','o/r','--title',UNDEPLOYED_TITLE]);
 const body=w[w.indexOf('--body')+1];
 assert.match(body,/\/v1\/version/);
 assert.doesNotMatch(body,/weekly report of week/);
 assert.ok(body.includes(VER)&&body.includes('2026-11-27')&&body.includes(DOCS_URL));
 assert.ok(g.calls.some(a=>a.join(' ').includes('/compare/'+VER+'...main')));
 assert.match(logs[0],/from \/v1\/version/);
});

test('version fallback measures from today: merged 3 days ago is none; an untagged or old report also falls back', async()=>{
 assert.equal((await run963([],reply(200,{commit:VER}),3)).d.action,'none');
 assert.equal((await run963([tagged(1,null)],reply(200,{commit:VER}),8)).d.action,'open');
 assert.equal((await run963([report(1)],reply(200,{commit:VER}),8)).d.action,'open');
});

test('version 404, network error, commit null, commit not on main: none with the logged reason, never a write', async()=>{
 const open=[{number:7,title:UNDEPLOYED_TITLE,updatedAt:'2026-11-01T00:00:00Z'}];
 for(const [f,reason] of [[reply(404,{}),'version_unavailable'],[async()=>{throw Error('x');},'version_unavailable'],[reply(200,{commit:null}),'untagged']]){
  for(const incidents of [[],open]){
   const {d,g,logs}=await run963([],f,30,{incidents});
   assert.equal(d.action,'none');
   assert.equal(d.reason,reason);
   assert.deepEqual(g.writes(),[]);
   assert.equal(logs[0],`undeployed: none (${reason})`);
  }
 }
 const g=fakeRepo({comments:[],compare:null,incidents:open}),logs=[];
 const d=checkUndeployed({repo:'o/r',now:NOW,run:g.run,log:l=>logs.push(l),comments:[],version:{commit:VER}});
 assert.equal(d.reason,'commit_not_on_main');
 assert.deepEqual(g.writes(),[]);
 assert.match(logs[0],/^undeployed: none \(commit_not_on_main, running commit fedcba987654, from \/v1\/version\)$/);
});

test('a report that gives a commit wins: /v1/version is not even asked', async()=>{
 const comments=[tagged(2)];
 assert.equal(needsVersion(comments),false);
 let asked=0;
 const g=fakeRepo(stateWith(comments,20));
 const version=needsVersion(comments)?await versionOf(async()=>{asked++;return reply(200,{commit:VER})();}):undefined;
 const d=checkUndeployed({repo:'o/r',now:NOW,run:g.run,log:()=>{},comments,version});
 assert.equal(asked,0);
 assert.equal(d.commit,DEPLOYED);
 // Even if a version were passed, the report's commit is used.
 const d2=checkUndeployed({repo:'o/r',now:NOW,run:fakeRepo(stateWith(comments,20)).run,log:()=>{},comments,version:{commit:VER}});
 assert.equal(d2.commit,DEPLOYED);
 assert.match(d2.body,/weekly report of week/);
});

test('an open undeployed incident is closed with Healthy again when /v1/version shows a commit that includes the changes', async()=>{
 const incidents=[{number:7,title:UNDEPLOYED_TITLE,updatedAt:'2026-12-01T00:00:00Z'}];
 const g=fakeRepo({comments:[],compare:{status:'identical',commits:[]},incidents});
 const d=checkUndeployed({repo:'o/r',now:NOW,run:g.run,log:()=>{},comments:[],version:{commit:VER}});
 assert.equal(d.action,'close');
 const [w]=g.writes();
 assert.deepEqual(w.slice(0,3),['issue','close','7']);
 assert.match(w[w.indexOf('--comment')+1],/^Healthy again: .*\/v1\/version.*fedcba987654/);
});

test('dry run with the version fallback writes nothing', async()=>{
 const {d,g,logs}=await run963([],reply(200,{commit:VER}),8,{dryRun:true});
 assert.equal(d.action,'open');
 assert.deepEqual(g.writes(),[]);
 assert.match(logs[0],/\[dry run\]$/);
});

// --- never posted, long-running Worker (#964) ---

const upAgo=d=>new Date(NOW-d*DAY).toISOString();
const runNever=({uploadedAt,commit=VER,status='ahead',incidents=[],dryRun=false,compareFails=false})=>{
 const g=fakeGh({incidents});
 const run=args=>{
  if(args[0]==='api'&&args[1].includes('/compare/')){g.calls.push(args);if(compareFails)throw Error('404');return JSON.stringify({status});}
  return g.run(args);
 };
 const logs=[];
 const version=commit?{commit,...(uploadedAt?{uploadedAt}:{})}:{reason:'version_unavailable'};
 const d=check({repo:'o/r',now:NOW,run,log:l=>logs.push(l),comments:[],version,dryRun});
 return {d,g,logs};
};

test('WEEKLY_COMMIT is the merge commit of #821 and is asked with the compare API', ()=>{
 assert.match(WEEKLY_COMMIT,/^[0-9a-f]{40}$/);
 const g=fakeGh({});
 assert.equal(includesWeeklyCode({repo:'o/r',commit:VER,run:()=>JSON.stringify({status:'ahead'})}),true);
 assert.equal(includesWeeklyCode({repo:'o/r',commit:VER,run:()=>JSON.stringify({status:'behind'})}),false);
 assert.equal(includesWeeklyCode({repo:'o/r',commit:VER,run:()=>{throw Error('x');}}),false);
 assert.ok(g);
});

test('never posted + tagged Worker uploaded 10 days ago with the weekly code: opens heartbeat (never_posted)', ()=>{
 const {d,g,logs}=runNever({uploadedAt:upAgo(10)});
 assert.equal(d.action,'open');
 assert.equal(d.reason,'never_posted');
 const [w]=g.writes();
 assert.deepEqual(w.slice(0,7),['issue','create','--repo','o/r','--title',TITLE,'--label']);
 assert.ok(w.includes('agent-incident')&&w.includes('P1'));
 const body=w[w.indexOf('--body')+1];
 assert.match(body,/no weekly report comment exists/);
 assert.match(body,/gateway-set-alert-secrets\.sh/);
 assert.match(body,/not a code fix/);
 assert.ok(body.includes(DOCS_URL));
 assert.ok(g.calls.some(a=>a[0]==='api'&&a[1].includes('/compare/'+WEEKLY_COMMIT+'...'+VER)));
 assert.match(logs[0],/^heartbeat: open \(never_posted\)/);
});

test('never posted: uploaded 5 days ago, uploadedAt missing, commit before the weekly code, version unavailable, compare failing: none', ()=>{
 for(const o of [{uploadedAt:upAgo(5)},{uploadedAt:undefined},{uploadedAt:upAgo(10),status:'behind'},{uploadedAt:upAgo(10),status:'diverged'},{commit:null},{uploadedAt:upAgo(10),compareFails:true}]){
  const {d,g,logs}=runNever(o);
  assert.equal(d.action,'none');
  assert.equal(d.reason,'never_posted');
  assert.deepEqual(g.writes(),[]);
  assert.equal(logs[0],'heartbeat: none (never_posted)');
 }
});

test('never posted: exactly 9 days is not yet due', ()=>{
 assert.equal(runNever({uploadedAt:upAgo(9)}).d.action,'none');
 assert.equal(runNever({uploadedAt:upAgo(9.01)}).d.action,'open');
});

test('never posted with an open incident: at most one comment a day', ()=>{
 const today=[{number:9,title:TITLE,updatedAt:upAgo(0.2)}],yesterday=[{number:9,title:TITLE,updatedAt:upAgo(1.1)}];
 const a=runNever({uploadedAt:upAgo(10),incidents:today});
 assert.equal(a.d.action,'none');
 assert.deepEqual(a.g.writes(),[]);
 const b=runNever({uploadedAt:upAgo(10),incidents:yesterday});
 assert.equal(b.d.action,'comment');
 assert.deepEqual(b.g.writes().map(x=>x.slice(0,3)),[['issue','comment','9']]);
 // Version unavailable while the incident is open: no write, no close.
 const c=runNever({commit:null,incidents:yesterday});
 assert.equal(c.d.action,'none');
 assert.deepEqual(c.g.writes(),[]);
});

test('open never_posted incident is closed by the first weekly report (Healthy again)', ()=>{
 const g=fakeGh({weekly:[{number:5,title:WEEKLY_TITLE}],comments:{5:[report(1)]},incidents:[{number:9,title:TITLE,updatedAt:upAgo(2)}]});
 const d=check({repo:'o/r',now:NOW,run:g.run,log:()=>{},version:{commit:VER,uploadedAt:upAgo(12)}});
 assert.equal(d.action,'close');
 assert.deepEqual(g.writes().map(a=>a.slice(0,3)),[['issue','close','9']]);
});

test('never posted dry run writes nothing', ()=>{
 const {d,g}=runNever({uploadedAt:upAgo(10),dryRun:true});
 assert.equal(d.action,'open');
 assert.deepEqual(g.writes(),[]);
});

test('readVersion keeps a valid uploadedAt and drops a bad one', async()=>{
 assert.deepEqual(await versionOf(reply(200,{commit:VER,uploadedAt:'2026-11-20T00:00:00.000Z'})),{commit:VER,uploadedAt:'2026-11-20T00:00:00.000Z'});
 assert.deepEqual(await versionOf(reply(200,{commit:VER,uploadedAt:'soon'})),{commit:VER});
});

// --- Undeployed web channel (#1030) ---

const HOUR=3600000;
const sha=n=>String(n).repeat(40);
const runUrl=n=>'https://github.com/o/r/actions/runs/'+n;
/** A commit on main merged hoursAgo; conclusion null means no workflow run. */
const web=(n,hoursAgo,conclusion='success')=>({sha:sha(n),at:NOW-hoursAgo*HOUR,deployed:conclusion==='success',run:conclusion?{conclusion,status:'completed',url:runUrl(n)}:null});
const incident=hoursAgo=>({number:12,updated_at:new Date(NOW-hoursAgo*HOUR).toISOString()});

test('web: all deployed is no action', ()=>{
 const d=decideWebDeploy({commits:[web(1,10),web(2,30)],now:NOW});
 assert.deepEqual([d.action,d.reason],['none','deployed']);
});

test('web: a commit with no run older than the threshold opens, listing only ids, dates, results and the docs', ()=>{
 const d=decideWebDeploy({commits:[web(1,WEB_THRESHOLD_HOURS+1,null),web(2,30)],now:NOW});
 assert.equal(d.action,'open');
 assert.deepEqual(d.stale.map(c=>c.sha),[sha(1)]);
 assert.ok(d.body.includes('- '+'1'.repeat(12)+', merged 2026-12-05: no workflow run'));
 assert.ok(d.body.includes('newest deployed commit: '+'2'.repeat(12)));
 assert.ok(d.body.includes('"Web rollback": '+WEB_DOCS_URL));
});

test('web: a failed production job opens and names the conclusion and run', ()=>{
 const d=decideWebDeploy({commits:[web(1,8,'failure'),web(2,30)],now:NOW});
 assert.equal(d.action,'open');
 assert.ok(d.body.includes('run failure, '+runUrl(1)));
});

test('web: an undeployed commit inside the threshold is no action; a later deploy covers an earlier failure', ()=>{
 assert.equal(decideWebDeploy({commits:[web(1,WEB_THRESHOLD_HOURS-1,null),web(2,30)],now:NOW}).action,'none');
 assert.equal(decideWebDeploy({commits:[web(1,8),web(2,9,'failure')],now:NOW}).action,'none');
});

test('web: healthy with an open incident closes it; no evidence either way never does', ()=>{
 const d=decideWebDeploy({commits:[web(1,1,null),web(2,30)],open:incident(30),now:NOW});
 assert.equal(d.action,'close');
 assert.match(d.body,/^Healthy again/);
 assert.equal(decideWebDeploy({commits:[web(1,1,null)],open:incident(30),now:NOW}).action,'none');
 assert.equal(decideWebDeploy({commits:[],open:incident(30),now:NOW}).action,'none');
});

test('web: an open incident gets at most one comment in 23 hours', ()=>{
 const commits=[web(1,8,'failure'),web(2,30)];
 assert.deepEqual(decideWebDeploy({commits,open:incident(22),now:NOW}).action,'none');
 const d=decideWebDeploy({commits,open:incident(24),now:NOW});
 assert.equal(d.action,'comment');
 assert.match(d.body,/^Still undeployed/);
});

/** In-memory `gh` for the web check. rows: newest first, [n, hoursAgo, run conclusion|null, production job conclusion]. */
function webRepo(rows,{incidents=[]}={}){
 const calls=[];
 const run=args=>{
  calls.push(args);
  if(args[0]==='issue')return args[1]==='list'?JSON.stringify(incidents):'';
  const path=args[1];
  if(path.startsWith('repos/o/r/commits?sha=main'))return JSON.stringify(rows.map(([n,h])=>({sha:sha(n),commit:{committer:{date:new Date(NOW-h*HOUR).toISOString()}}})));
  if(path.startsWith('repos/o/r/actions/workflows/web-deploy.yml/runs?branch=main&event=push'))return JSON.stringify({workflow_runs:rows.filter(r=>r[2]).map(([n,h,c])=>({id:n,head_sha:sha(n),status:'completed',conclusion:c,html_url:runUrl(n),created_at:new Date(NOW-h*HOUR).toISOString()}))});
  const m=path.match(/^repos\/o\/r\/actions\/runs\/(\d+)\/jobs\?filter=all/);
  assert.ok(m,'unexpected gh call '+path);
  const job=rows.find(r=>r[0]===Number(m[1]))[3];
  return JSON.stringify({jobs:job?[{name:'Build web',conclusion:'success'},{name:'Deploy production',conclusion:job}]:[]});
 };
 return {run,calls,writes:()=>calls.filter(a=>a[0]==='issue'&&a[1]!=='list')};
}

test('checkWebDeploy: only a successful Deploy production job counts; opens with the labels and stops reading there', ()=>{
 const g=webRepo([[1,7,null],[2,8,'success','skipped'],[3,9,'failure','failure'],[4,10,'success','success'],[5,11,'success','success']]);
 const d=checkWebDeploy({repo:'o/r',now:NOW,run:g.run,log:()=>{}});
 assert.deepEqual([d.action,d.commit,d.stale.map(c=>c.sha)],['open',sha(4),[sha(1),sha(2),sha(3)]]);
 const [w]=g.writes();
 assert.deepEqual(w.slice(0,10),['issue','create','--repo','o/r','--title',WEB_TITLE,'--label',LABELS[0],'--label',LABELS[1]]);
 assert.equal(g.calls.some(a=>a[1].includes('/runs/5/')),false);
});

test('checkWebDeploy: recovery closes only the web incident; a dry run writes nothing', ()=>{
 const incidents=[{number:7,title:UNDEPLOYED_TITLE,updatedAt:'2026-12-01T00:00:00Z'},{number:12,title:WEB_TITLE,updatedAt:'2026-12-01T00:00:00Z'}];
 const dry=webRepo([[1,7,'success','success']],{incidents}),logs=[];
 assert.equal(checkWebDeploy({repo:'o/r',now:NOW,run:dry.run,log:l=>logs.push(l),dryRun:true}).action,'close');
 assert.deepEqual(dry.writes(),[]);
 assert.equal(logs[0],'web: close (deployed, newest deployed commit '+'1'.repeat(12)+') [dry run]');
 const g=webRepo([[1,7,'success','success']],{incidents});
 checkWebDeploy({repo:'o/r',now:NOW,run:g.run,log:()=>{}});
 assert.deepEqual(g.writes()[0].slice(0,3),['issue','close','12']);
});

test('checkWebDeploy: an unreadable API throws instead of opening or closing', ()=>{
 const writes=[];
 assert.throws(()=>checkWebDeploy({repo:'o/r',now:NOW,run:a=>{if(a[0]==='issue'){writes.push(a);return '[]';}throw Error('HTTP 502');},log:()=>{}}),/502/);
 assert.deepEqual(writes,[]);
});

test('workflow: both jobs may read Actions runs, and the CLI keeps a web read failure from silencing the gateway checks', ()=>{
 const y=readFileSync(new URL('../.github/workflows/ops-heartbeat.yml',import.meta.url),'utf8');
 for(const name of ['heartbeat','dry-run'])assert.match(job(y,name),/actions: read/);
 const src=readFileSync(new URL('../scripts/ops-heartbeat.mjs',import.meta.url),'utf8');
 assert.match(src,/isolated\('web',\(\)=>checkWebDeploy\(\{repo,dryRun\}\)\)/);
});

// --- Nightly CI on main (#1092) ---

const nrun=(n,at,conclusion,failed=[])=>({sha:sha(n),at:Date.parse(at),conclusion,url:runUrl(n),failed});
const N_NOW=Date.parse('2026-12-08T09:41:00Z');
const night=(n,d,c,failed)=>nrun(n,'2026-12-0'+d+'T19:17:00Z',c,failed);

test('nightly: two failures in a row open; the body has dates, short SHAs, links and failed job and step names only', ()=>{
 const d=decideNightly({runs:[night(2,7,'failure',['Hosted chat checks > Run privacy negative controls']),night(1,6,'failure',['Verify'])],now:N_NOW});
 assert.equal(d.action,'open');
 assert.equal(d.reason,'failing');
 assert.ok(d.body.includes('2026-12-07, '+'2'.repeat(12)+', '+runUrl(2)+': failed Hosted chat checks > Run privacy negative controls'));
 assert.ok(d.body.includes('2026-12-06, '+'1'.repeat(12)));
 assert.ok(d.body.includes('docs/GATEWAY.md'));
});

test('nightly: the 2026-12-06..12-08 failures, shaped as synthetic input, open on the second failure and not on the first', ()=>{
 const first=night(1,6,'failure'),second=night(2,7,'failure'),third=night(3,8,'failure');
 // Heartbeat runs daily at 09:41 UTC; the second red night (12-07 19:17) is first seen on 12-08 09:41.
 assert.equal(decideNightly({runs:[first],now:Date.parse('2026-12-07T09:41:00Z')}).action,'none');
 assert.equal(decideNightly({runs:[second,first],now:Date.parse('2026-12-08T09:41:00Z')}).action,'open');
 assert.equal(decideNightly({runs:[third,second,first],now:Date.parse('2026-12-09T09:41:00Z'),open:{number:5,updated_at:'2026-12-08T09:42:00Z'}}).action,'comment');
});

test('nightly: one failure then success is nothing, and closes an open incident; one failure alone leaves an open one', ()=>{
 const runs=[night(2,7,'failure'),night(1,6,'success')];
 assert.deepEqual([decideNightly({runs,now:N_NOW}).action,decideNightly({runs,now:N_NOW}).reason],['none','one_failure']);
 assert.equal(decideNightly({runs,now:N_NOW,open:{number:5,updated_at:'2026-12-01T00:00:00Z'}}).action,'none');
 const ok=[night(2,7,'success'),night(1,6,'failure')];
 assert.equal(decideNightly({runs:ok,now:N_NOW}).action,'none');
 const c=decideNightly({runs:ok,now:N_NOW,open:{number:5,updated_at:'2026-12-01T00:00:00Z'}});
 assert.equal(c.action,'close');
 assert.match(c.body,/^Healthy again/);
});

test('nightly: newest run older than 72 hours opens; exactly 72 hours does not; a success that old still opens', ()=>{
 const old=nrun(1,'2026-12-05T09:41:00Z','success');
 assert.equal(NIGHTLY_STALE_HOURS,72);
 assert.equal(decideNightly({runs:[old],now:N_NOW}).action,'none');
 const d=decideNightly({runs:[old],now:N_NOW+1000});
 assert.deepEqual([d.action,d.reason],['open','stopped']);
 assert.ok(d.body.includes('more than 72 hours'));
 assert.equal(decideNightly({runs:[nrun(1,'2026-12-05T09:41:00Z','failure')],now:N_NOW+1000}).reason,'stopped');
});

test('nightly: cancelled and skipped runs are ignored; no runs at all is nothing', ()=>{
 const runs=[night(4,8,'cancelled'),night(3,8,'skipped'),night(2,7,'failure'),night(1,6,'failure')];
 assert.equal(decideNightly({runs,now:N_NOW}).action,'open');
 const flaky=[night(3,8,'cancelled'),night(2,7,'success'),night(1,6,'failure')];
 assert.equal(decideNightly({runs:flaky,now:N_NOW}).action,'none');
 assert.equal(decideNightly({runs:[night(3,8,'cancelled'),night(2,7,'skipped')],now:N_NOW}).action,'none');
 assert.deepEqual([decideNightly({runs:[],now:N_NOW}).action,decideNightly({runs:[],now:N_NOW,open:{number:5,updated_at:'2026-12-01T00:00:00Z'}}).action],['none','none']);
});

test('nightly: an open incident gets at most one comment in 23 hours', ()=>{
 const runs=[night(2,7,'failure'),night(1,6,'failure')];
 assert.equal(decideNightly({runs,now:N_NOW,open:{number:5,updated_at:new Date(N_NOW-22*HOUR).toISOString()}}).action,'none');
 assert.equal(decideNightly({runs,now:N_NOW,open:{number:5,updated_at:new Date(N_NOW-24*HOUR).toISOString()}}).action,'comment');
});

/** In-memory `gh` for the nightly check. runs: newest first, [n, date, conclusion, failed jobs: [[name,[failed steps]]]]. */
function nightlyRepo(rows,{incidents=[]}={}){
 const calls=[];
 const run=args=>{
  calls.push(args);
  if(args[0]==='issue')return args[1]==='list'?JSON.stringify(incidents):'';
  const path=args[1];
  if(path.startsWith('repos/o/r/actions/workflows/ci.yml/runs?branch=main&event=schedule&status=completed'))return JSON.stringify({workflow_runs:rows.map(([n,d,c])=>({id:n,head_sha:sha(n),conclusion:c,html_url:runUrl(n),created_at:'2026-12-0'+d+'T19:17:00Z'}))});
  const m=path.match(/^repos\/o\/r\/actions\/runs\/(\d+)\/jobs\?filter=latest/);
  assert.ok(m,'unexpected gh call '+path);
  const jobs=rows.find(r=>r[0]===Number(m[1]))[3]||[];
  return JSON.stringify({jobs:[{name:'Verify',conclusion:'success',steps:[]},...jobs.map(([name,steps])=>({name,conclusion:'failure',steps:[{name:'Set up job',conclusion:'success'},...steps.map(x=>({name:x,conclusion:'failure'}))]}))]});
 };
 return {run,calls,writes:()=>calls.filter(a=>a[0]==='issue'&&a[1]!=='list')};
}

test('checkNightly: opens with the labels and the failed job and step names; reads jobs only for the two newest failures', ()=>{
 const g=nightlyRepo([[3,8,'failure',[['Hosted chat',['Daily cap check']]]],[2,7,'failure',[['Build',[]]]],[1,6,'failure',[['Old',[]]]]]);
 const d=checkNightly({repo:'o/r',now:N_NOW,run:g.run,log:()=>{}});
 assert.equal(d.action,'open');
 const [w]=g.writes();
 assert.deepEqual(w.slice(0,10),['issue','create','--repo','o/r','--title',NIGHTLY_TITLE,'--label',LABELS[0],'--label',LABELS[1]]);
 assert.ok(w[11].includes('Hosted chat > Daily cap check'));
 assert.ok(w[11].includes('failed Build'));
 assert.equal(g.calls.some(a=>a[1].includes('/runs/1/')),false);
});

test('checkNightly: a dry run logs and writes nothing; a green newest run closes only the nightly incident', ()=>{
 const incidents=[{number:7,title:'Web alert: undeployed',updatedAt:'2026-12-01T00:00:00Z'},{number:12,title:NIGHTLY_TITLE,updatedAt:'2026-12-01T00:00:00Z'}];
 const logs=[];
 const dry=nightlyRepo([[2,7,'success'],[1,6,'failure',[['A',[]]]]],{incidents});
 assert.equal(checkNightly({repo:'o/r',now:N_NOW,run:dry.run,log:l=>logs.push(l),dryRun:true}).action,'close');
 assert.deepEqual(dry.writes(),[]);
 assert.equal(logs[0],'nightly: close (healthy) [dry run]');
 const g=nightlyRepo([[2,7,'success'],[1,6,'failure',[['A',[]]]]],{incidents});
 checkNightly({repo:'o/r',now:N_NOW,run:g.run,log:()=>{}});
 assert.deepEqual(g.writes()[0].slice(0,3),['issue','close','12']);
});

test('checkNightly: unreadable Actions throws instead of opening or closing', ()=>{
 const writes=[];
 assert.throws(()=>checkNightly({repo:'o/r',now:N_NOW,run:a=>{if(a[0]==='issue'){writes.push(a);return '[]';}throw Error('HTTP 502');},log:()=>{}}),/502/);
 assert.deepEqual(writes,[]);
 assert.equal(readNightlyRuns({repo:'o/r',run:()=>JSON.stringify({workflow_runs:[]})}).length,0);
});

test('isolated: one failing signal is logged, sets the exit code and does not stop the next; the CLI runs web, nightly and gateway each on their own', ()=>{
 const seen=[],errors=[];let failed=0;
 const o={error:m=>errors.push(m),setFailed:()=>{failed++;}};
 assert.equal(isolated('nightly',()=>{throw Error('HTTP 502');},o),false);
 assert.equal(isolated('web',()=>seen.push('web'),o),true);
 assert.deepEqual([seen,errors,failed],[['web'],['nightly: check failed: HTTP 502'],1]);
 const src=readFileSync(new URL('../scripts/ops-heartbeat.mjs',import.meta.url),'utf8');
 const cli=src.slice(src.indexOf('if(process.argv[1]'));
 const iw=cli.indexOf("isolated('web'"),inn=cli.indexOf("isolated('nightly'"),ig=cli.indexOf('readComments({repo})');
 assert.ok(iw>=0&&inn>iw&&ig>inn,'web and nightly are isolated and run before the gateway reads');
});

test('workflow: nightly adds no permission, and the header and docs describe the rule', ()=>{
 const y=readFileSync(new URL('../.github/workflows/ops-heartbeat.yml',import.meta.url),'utf8');
 assert.match(job(y,'heartbeat'),/actions: read\n\s+contents: read\n\s+issues: write/);
 assert.doesNotMatch(y,/secrets\./);
 assert.match(y,/CI alert: nightly/);
 const docs=readFileSync(new URL('../docs/GATEWAY.md',import.meta.url),'utf8');
 assert.ok(docs.includes('`'+NIGHTLY_TITLE+'`'));
 assert.match(docs,/more than 72 hours/);
});

// --- Daily live eval on main (#1102) ---

const lrun=(n,d,made)=>({...nrun(n,'2026-12-0'+d+'T09:43:00Z'),made,failed:'Fail on a regression or a run that could not be made'});
const old={number:5,updated_at:'2026-12-01T00:00:00Z'};
const live=o=>decideLiveEval({enabled:true,now:N_NOW,...o});

test('live-eval: two runs that could not be made open; one miss does not; a made run closes', ()=>{
 const d=live({runs:[lrun(2,8,false),lrun(1,7,false)]});
 assert.deepEqual([d.action,d.reason],['open','could_not_run']);
 assert.ok(d.body.includes('2026-12-08, '+'2'.repeat(12)+', '+runUrl(2)+': failed Fail on a regression'));
 assert.equal(live({runs:[lrun(2,8,false),lrun(1,7,true)]}).action,'none');
 assert.equal(live({runs:[lrun(2,8,false),lrun(1,7,true)],open:old}).action,'none');
 assert.equal(live({runs:[lrun(2,8,true),lrun(1,7,false)]}).action,'none');
 assert.equal(live({runs:[lrun(2,8,true),lrun(1,7,false)],open:old}).action,'close');
});

test('live-eval: more than 72 hours without a run opens; disabled and no runs do nothing', ()=>{
 assert.equal(LIVE_STALE_HOURS,72);
 const stale=[lrun(1,5,true)];
 assert.equal(live({runs:stale,now:stale[0].at+72*HOUR}).action,'none');
 assert.equal(live({runs:stale,now:stale[0].at+72*HOUR+1}).reason,'stopped');
 assert.equal(live({since:Date.parse('2026-12-01T00:00:00Z')}).reason,'stopped');
 assert.equal(live({}).action,'none');
 assert.deepEqual([live({enabled:false,runs:[lrun(2,8,false),lrun(1,7,false)]}).action,live({enabled:undefined}).reason],['none','disabled']);
});

test('live-eval: an open incident gets at most one comment in 23 hours', ()=>{
 const runs=[lrun(2,8,false),lrun(1,7,false)];
 assert.equal(live({runs,open:{number:5,updated_at:new Date(N_NOW-22*HOUR).toISOString()}}).action,'none');
 assert.equal(live({runs,open:{number:5,updated_at:new Date(N_NOW-24*HOUR).toISOString()}}).action,'comment');
});

/** In-memory `gh`. rows: newest first, [n, day, job conclusion, report step conclusion]. */
function liveRepo(rows){
 const calls=[];
 const run=args=>{
  calls.push(args);
  if(args[0]==='issue')return args[1]==='list'?'[]':'';
  const path=args[1];
  if(path.startsWith('repos/o/r/actions/workflows/live-evals.yml/runs?branch=main&event=schedule&status=completed'))return JSON.stringify({workflow_runs:rows.map(([n,d])=>({id:n,head_sha:sha(n),html_url:runUrl(n),created_at:'2026-12-0'+d+'T09:43:00Z'}))});
  const [,,job,report]=rows.find(r=>r[0]===Number(path.match(/runs\/(\d+)\/jobs/)[1]));
  return JSON.stringify({jobs:[{name:'Weekly multi-turn run check',conclusion:'success'},{name:LIVE_JOB,conclusion:job,steps:[{name:LIVE_REPORT_STEP,conclusion:report},{name:'Fail',conclusion:job==='failure'?'failure':'skipped'}]}]});
 };
 return {run,calls,writes:()=>calls.filter(a=>a[0]==='issue'&&a[1]!=='list')};
}

test('live-eval: a regression run counts as made; skipped and cancelled jobs are ignored', ()=>{
 const g=liveRepo([[5,8,'skipped'],[4,8,'cancelled'],[3,8,'failure','skipped'],[2,7,'failure','success'],[1,6,'failure','skipped']]);
 const {runs}=readLiveEvalRuns({repo:'o/r',run:g.run});
 assert.deepEqual(runs.map(r=>r.made),[false,true]);
 assert.equal(g.calls.some(a=>a[1].includes('/runs/1/')),false);
 assert.equal(live({runs}).action,'none');
});

test('checkLiveEval: opens with the labels; a dry run writes nothing; disabled makes no call', ()=>{
 const rows=[[2,8,'failure','skipped'],[1,7,'failure','skipped']];
 const g=liveRepo(rows);
 checkLiveEval({repo:'o/r',enabled:true,now:N_NOW,run:g.run,log:()=>{}});
 assert.deepEqual(g.writes()[0].slice(0,10),['issue','create','--repo','o/r','--title',LIVE_TITLE,'--label',LABELS[0],'--label',LABELS[1]]);
 const dry=liveRepo(rows);
 assert.equal(checkLiveEval({repo:'o/r',enabled:true,dryRun:true,now:N_NOW,run:dry.run,log:()=>{}}).action,'open');
 assert.deepEqual(dry.writes(),[]);
 const off=liveRepo(rows);
 checkLiveEval({repo:'o/r',enabled:false,run:off.run,log:()=>{}});
 assert.deepEqual(off.calls,[]);
});

test('live-eval: isolated in the CLI, both jobs get the variable, job and step names match live-evals.yml, docs name it', ()=>{
 const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
 const cli=read('scripts/ops-heartbeat.mjs').split('if(process.argv[1]')[1];
 const i=cli.indexOf("isolated('live-eval'");
 assert.ok(i>0&&i<cli.indexOf('readComments({repo})'));
 const y=read('.github/workflows/ops-heartbeat.yml');
 for(const name of ['heartbeat','dry-run'])assert.match(job(y,name),/LIVE_EVALS_ENABLED: \$\{\{ vars\.LIVE_EVALS_ENABLED \}\}/);
 const evals=read('.github/workflows/live-evals.yml');
 assert.ok(evals.includes('\n    name: '+LIVE_JOB+'\n'));
 assert.ok(evals.includes('- name: '+LIVE_REPORT_STEP+'\n'));
 for(const p of ['docs/GATEWAY.md','evals/README.md'])assert.ok(read(p).includes('`'+LIVE_TITLE+'`'),p);
});

// --- Weekly live multi-turn eval (#1144) ---

const wrun=(n,d,made)=>({...nrun(n,'2026-11-'+String(d).padStart(2,'0')+'T10:17:00Z'),made,failed:'Fail on a missed target or a run that could not be made'});
const W_NOW=Date.parse('2026-12-08T09:41:00Z');
const weekly=o=>decideLiveEval({enabled:true,now:W_NOW,spec:LIVE_WEEKLY,...o});
const wopen={number:9,updated_at:'2026-12-01T00:00:00Z'};

test('live-multiturn: healthy, stopped after 8 days, two runs that could not be made, recovery closes, disabled does nothing', ()=>{
 assert.equal(LIVE_WEEKLY.staleHours,8*24);
 const fresh=[{...wrun(1,1,true),at:W_NOW-7*24*HOUR}];
 assert.deepEqual([weekly({runs:fresh}).action,weekly({runs:fresh}).reason],['none','healthy']);
 assert.equal(weekly({runs:fresh,open:wopen}).action,'close','a run that made its report again closes it');
 const stale=[{...wrun(1,1,true),at:W_NOW-8*24*HOUR-1}];
 const s=weekly({runs:stale});
 assert.deepEqual([s.action,s.reason],['open','stopped']);
 assert.match(s.body,/live-multiturn\.yml.*for more than 8 days/);
 assert.equal(weekly({runs:[{...wrun(1,1,true),at:W_NOW-8*24*HOUR}]}).action,'none','exactly 8 days is still on time');
 const two=weekly({runs:[{...wrun(2,2,false),at:W_NOW-2*24*HOUR},{...wrun(1,1,false),at:W_NOW-9*24*HOUR}]});
 assert.deepEqual([two.action,two.reason],['open','could_not_run']);
 assert.ok(two.body.includes('live-multiturn.yml')&&two.body.includes(runUrl(2)));
 assert.equal(weekly({runs:[{...wrun(2,2,false),at:W_NOW-2*24*HOUR},{...wrun(1,1,true),at:W_NOW-9*24*HOUR}]}).action,'none','one miss is not enough');
 assert.equal(weekly({runs:[{...wrun(2,2,true),at:W_NOW-2*24*HOUR},{...wrun(1,1,false),at:W_NOW-9*24*HOUR}],open:wopen}).action,'close');
 assert.equal(weekly({enabled:false,runs:stale}).reason,'disabled');
 assert.equal(weekly({enabled:undefined,runs:stale}).action,'none');
});

/** In-memory `gh` for the weekly workflow. rows: newest first, [n, days ago, job conclusion, report step conclusion]. */
function weeklyRepo(rows,{openIssue=false}={}){
 const calls=[];
 const run=args=>{
  calls.push(args);
  if(args[0]==='issue')return args[1]==='list'?JSON.stringify(openIssue?[{number:9,title:LIVE_WEEKLY_TITLE,updatedAt:'2026-12-01T00:00:00Z'}]:[]):'';
  const path=args[1];
  if(path.startsWith('repos/o/r/actions/workflows/live-multiturn.yml/runs?branch=main&event=schedule&status=completed'))return JSON.stringify({workflow_runs:rows.map(([n,ago])=>({id:n,head_sha:sha(n),html_url:runUrl(n),created_at:new Date(W_NOW-ago*24*HOUR).toISOString()}))});
  const [,,job,report]=rows.find(r=>r[0]===Number(path.match(/runs\/(\d+)\/jobs/)[1]));
  return JSON.stringify({jobs:[{name:'Live multi-turn eval',conclusion:job,steps:[{name:'Open or update the regression issue',conclusion:report},{name:'Fail',conclusion:job==='failure'?'failure':'skipped'}]}]});
 };
 return {run,calls,writes:()=>calls.filter(a=>a[0]==='issue'&&a[1]!=='list')};
}

test('checkLiveEval weekly: a below-target run counts as made, exit 2 does not; issue title, labels, dry run, disabled', ()=>{
 const miss=weeklyRepo([[3,2,'failure','success'],[2,9,'failure','skipped']]);
 assert.equal(checkLiveEval({repo:'o/r',enabled:true,spec:LIVE_WEEKLY,now:W_NOW,run:miss.run,log:()=>{}}).action,'none','below target is the regression issue\'s business');
 const rows=[[2,2,'failure','skipped'],[1,9,'failure','skipped']];
 const g=weeklyRepo(rows);
 checkLiveEval({repo:'o/r',enabled:true,spec:LIVE_WEEKLY,now:W_NOW,run:g.run,log:()=>{}});
 assert.deepEqual(g.writes()[0].slice(0,10),['issue','create','--repo','o/r','--title',LIVE_WEEKLY_TITLE,'--label',LABELS[0],'--label',LABELS[1]]);
 const dry=weeklyRepo(rows);
 assert.equal(checkLiveEval({repo:'o/r',enabled:true,dryRun:true,spec:LIVE_WEEKLY,now:W_NOW,run:dry.run,log:()=>{}}).action,'open');
 assert.deepEqual(dry.writes(),[]);
 const back=weeklyRepo([[3,1,'success','success']],{openIssue:true});
 checkLiveEval({repo:'o/r',enabled:true,spec:LIVE_WEEKLY,now:W_NOW,run:back.run,log:()=>{}});
 assert.deepEqual(back.writes()[0].slice(0,3),['issue','close','9']);
 const off=weeklyRepo(rows);
 checkLiveEval({repo:'o/r',enabled:false,spec:LIVE_WEEKLY,run:off.run,log:()=>{}});
 assert.deepEqual(off.calls,[]);
});

test('live-multiturn: isolated in the CLI, job and step names match live-multiturn.yml, a pull_request event stays a dry run, docs name it', ()=>{
 const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
 const cli=read('scripts/ops-heartbeat.mjs').split('if(process.argv[1]')[1];
 assert.match(cli,/isolated\('live-multiturn',\(\)=>checkLiveEval\(\{repo,dryRun,enabled:process\.env\.LIVE_EVALS_ENABLED==='true',spec:LIVE_WEEKLY\}\)\)/);
 assert.ok(cli.indexOf("isolated('live-multiturn'")<cli.indexOf('readComments({repo})'));
 assert.equal(isDryRun({argv:['node','s'],env:{GITHUB_EVENT_NAME:'pull_request'}}),true);
 const wf=read('.github/workflows/live-multiturn.yml');
 assert.ok(wf.includes('\n    name: '+LIVE_WEEKLY.job+'\n'));
 assert.ok(wf.includes('- name: '+LIVE_WEEKLY.reportStep+'\n'));
 for(const p of ['docs/GATEWAY.md','evals/README.md'])assert.ok(read(p).includes('`'+LIVE_WEEKLY_TITLE+'`'),p);
});
