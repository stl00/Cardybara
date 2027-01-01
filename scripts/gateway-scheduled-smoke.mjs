#!/usr/bin/env node
// Runs the gateway's real `scheduled` handler in workerd, for both Cron Triggers (stl00/Cardybara#979, #991):
//   node scripts/gateway-scheduled-smoke.mjs [--port 8797] [--log <file>]
// It starts its own `wrangler dev --env local --test-scheduled` on a throwaway state directory, seeded with synthetic
// rows only, calls /__scheduled for each cron, then checks the log and the local D1 and KV.
//
// Nothing leaves the machine. First run: no alert token is set (and it refuses to run if a local env file has one), so
// the alert check and weekly report stop before any request, and the one push device is not due, so the sender sends
// nothing. The VAPID pair is generated for this run only; without one the sender would skip before listing KV.
// Second run (#991): synthetic placeholder tokens, with the GitHub and Analytics Engine base URLs pointed at
// gateway/scripts/mock-alert-apis.mjs, behind gateway/scripts/loopback-only-worker.mjs, which refuses any other fetch.
import {spawn,execFileSync} from 'node:child_process';
import {existsSync,mkdtempSync,openSync,closeSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {startMockApis} from '../gateway/scripts/mock-alert-apis.mjs';

const root=fileURLToPath(new URL('..',import.meta.url));
const option=name=>{const i=process.argv.indexOf(name);return i>0?process.argv[i+1]:undefined;};
const port=Number(option('--port')||8797);
const WRANGLER=process.env.WRANGLER||'wrangler@4.155.0';
const TOKENS=['GITHUB_TOKEN','ANALYTICS_SQL_TOKEN','CF_ACCOUNT_ID'];

for(const name of ['.dev.vars','.dev.vars.local','.env','.env.local']){
 const file=join(root,'gateway',name);
 if(!existsSync(file))continue;
 const found=TOKENS.filter(t=>new RegExp(`^\\s*(export\\s+)?${t}\\s*=`,'m').test(readFileSync(file,'utf8')));
 if(found.length){console.error(`gateway/${name} sets ${found.join(', ')}: remove it first, this smoke must not reach GitHub or Cloudflare.`);process.exit(1);}
}

const state=mkdtempSync(join(tmpdir(),'gateway-scheduled-'));
const logFile=resolve(option('--log')||join(state,'wrangler-dev.log'));
const env={...process.env,CI:'1',WRANGLER_SEND_METRICS:'false',CLOUDFLARE_CF_FETCH_ENABLED:'false'};
for(const name of [...TOKENS,'CLOUDFLARE_API_TOKEN','CLOUDFLARE_API_KEY','CLOUDFLARE_ACCOUNT_ID','CLOUDFLARE_INCLUDE_PROCESS_ENV'])delete env[name];
const local=['--local','--env','local','--config','gateway/wrangler.jsonc','--persist-to',state];
const wrangler=(...args)=>execFileSync('npx',['--yes',WRANGLER,...args,...local],{cwd:root,env,encoding:'utf8',stdio:['ignore','pipe','pipe']});
const query=sql=>JSON.parse(wrangler('d1','execute','cardybara-accounts','--json','--command',sql))[0].results;

const check=(ok,what)=>{if(!ok)throw Error(what);console.log('PASS '+what);};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const b64u=bytes=>Buffer.from(bytes).toString('base64url');

let server;
async function stop(){
 if(!server||server.exitCode!==null||server.signalCode!==null)return;
 const gone=new Promise(r=>server.once('exit',r));
 try{process.kill(-server.pid,'SIGTERM');}catch{}
 const force=setTimeout(()=>{try{process.kill(-server.pid,'SIGKILL');}catch{}},5000);
 await gone;clearTimeout(force);
}
// Both runs append to one log file; each reads only its own part.
let logFrom=0;
const log=()=>existsSync(logFile)?readFileSync(logFile,'utf8').slice(logFrom).replace(/\u001b\[[0-9;]*m/g,''):'';
// The Worker's own log lines are one JSON object each: {"alerts":...}, {"weekly":...}, {"purge":...}, {"push":...}.
const said=key=>log().split('\n').flatMap(line=>{try{const o=JSON.parse(line.trim());return o&&Object.hasOwn(o,key)?[o[key]]:[];}catch{return [];}});
async function waitFor(what,ready,seconds){
 for(const end=Date.now()+seconds*1000;Date.now()<end;await sleep(250)){
  if(server.exitCode!==null)throw Error(`wrangler dev exited while waiting for ${what}`);
  if(await ready())return;
 }
 throw Error(`timed out waiting for ${what}`);
}
async function start(vars,script){
 logFrom=existsSync(logFile)?readFileSync(logFile,'utf8').length:0;
 const out=openSync(logFile,logFrom?'a':'w');
 server=spawn('npx',['--yes',WRANGLER,'dev',...(script?[script]:[]),'--config','gateway/wrangler.jsonc','--env','local','--port',String(port),'--ip','127.0.0.1','--test-scheduled','--persist-to',state,'--inspector-port','0',...Object.entries(vars).flatMap(([k,v])=>['--var',`${k}:${v}`])],{cwd:root,env,detached:true,stdio:['ignore',out,out]});
 closeSync(out);
 await waitFor('wrangler dev',async()=>{try{return (await fetch(`http://127.0.0.1:${port}/v1/version`,{signal:AbortSignal.timeout(2000)})).ok;}catch{return false;}},180);
 console.log('workerd is serving');
}
const noException=()=>{
 const bad=log().split('\n').filter(l=>/uncaught|unhandled|exception|\[ERROR\]/i.test(l));
 check(!bad.length,`the wrangler log has no uncaught exception or error ${bad.slice(0,3).join(' | ')}`);
};
async function runCron(cron,keys){
 const seen=keys.map(k=>said(k).length);
 const r=await fetch(`http://127.0.0.1:${port}/__scheduled?cron=${cron.replaceAll(' ','+')}`,{signal:AbortSignal.timeout(30000)});
 check(r.ok,`/__scheduled answered ${r.status} for "${cron}"`);
 await waitFor(`the ${keys.join(', ')} log lines of "${cron}"`,()=>keys.every((k,i)=>said(k).length>seen[i]),30);
}

// The alert check and the weekly report with tokens, against the loopback mock (#991).
async function withTokens(){
 const mock=await startMockApis({issues:[{title:'Assistant alert: abuse',labels:['agent-incident','P1']}]});
 try{
  await start({GITHUB_TOKEN:'synthetic-github-token',ANALYTICS_SQL_TOKEN:'synthetic-sql-token',CF_ACCOUNT_ID:'synthetic-account',LOCAL_APP_URL:mock.url,LOCAL_GITHUB_API_URL:mock.url,LOCAL_CLOUDFLARE_API_URL:mock.url},'gateway/scripts/loopback-only-worker.mjs');
  const alerts=()=>mock.issues.filter(i=>i.title.startsWith('Assistant alert: '));
  const weekly=()=>mock.issues.filter(i=>i.title==='Assistant weekly report');
  const commentsOn=issue=>mock.comments.filter(c=>c.number===issue?.number).map(c=>c.body);

  await runCron('7 * * * *',['alerts','weekly','purge']);
  const first=said('alerts').at(-1);
  check(first?.states?.errors==='breach'&&first.states.accounts==='ok'&&first.states.abuse==='ok'&&first.states.blind==='ok'&&Object.values(first.states).filter(s=>s==='breach').length===1,`the alert check judged the synthetic rows: only errors breached ${JSON.stringify(said('alerts'))}`);
  check(JSON.stringify([...first.done].sort())==='["abuse:closed","errors:opened"]',`it opened one incident and closed the healthy one ${JSON.stringify(first.done)}`);
  const sql=mock.requests.filter(r=>r.path.endsWith('/client/v4/accounts/synthetic-account/analytics_engine/sql'));
  check(sql.length>0&&sql.every(r=>r.method==='POST'&&r.status===200&&r.headers.includes('authorization')),`${sql.length} SQL requests reached the mock with an Authorization header`);
  check(JSON.stringify(alerts().map(i=>[i.title,i.state]))==='[["Assistant alert: abuse","closed"],["Assistant alert: errors","open"]]',`exactly one alert issue was opened, for errors, and none for the clean accounts signal ${JSON.stringify(alerts().map(i=>i.title))}`);
  const checks=()=>mock.issues.filter(i=>i.title==='Wallet check: a rule failed on a real wallet');
  await waitFor('the wallet check to open its issue',()=>checks().length>0,30);
  check(checks().length===1&&checks()[0].labels.join()==='P0,bug,owner-reported'&&checks()[0].body.startsWith('Product version: 1.0.1\n\n- duplicate_card: 1\n'),`the wallet check opened one issue with the version, the code and the count ${JSON.stringify(checks().map(i=>i.body))}`);
  const [abuse,errors]=alerts();
  check(JSON.stringify(errors.labels)==='["agent-incident","P1"]'&&errors.body.includes('errorPercent: 25'),'its labels and figures arrived intact');
  check(commentsOn(abuse).length===1&&commentsOn(abuse)[0].startsWith('Healthy again.'),'the open incident of a healthy signal was commented on before it was closed');
  const posted=said('weekly').at(-1)?.posted;
  check(/^\d{4}-W\d{2}$/.test(posted||'')&&weekly().length===1&&commentsOn(weekly()[0]).length===1&&commentsOn(weekly()[0])[0].startsWith(`<!-- weekly-report:${posted} -->`),`the weekly report opened its issue and posted last week ${JSON.stringify(said('weekly'))}`);
  const report=commentsOn(weekly()[0])[0];
  check(report.includes('Agent turns: ')&&report.includes('Tool calls (turns / calls): none')&&report.includes('Switches: assistantOff off'),'the report read the ledger, KV and the tool list');

  // The next hour: the incident is commented on, not opened again, and the report finds its own comment.
  const before=mock.requests.length;
  await runCron('7 * * * *',['alerts','purge']);
  await waitFor('the weekly report to read its comments',()=>mock.requests.slice(before).some(r=>r.method==='GET'&&r.path.startsWith(`/repos/stl00/Cardybara/issues/${weekly()[0].number}/comments`)),30);
  // Time for a second post, or a late rejection, to arrive.
  await sleep(2000);
  await stop();
  check(JSON.stringify(said('alerts').at(-1).done)==='["errors:commented"]'&&alerts().length===2&&commentsOn(errors)[0]?.startsWith('Still breached.'),`the second run commented on the open incident ${JSON.stringify(said('alerts').at(-1).done)}`);
  check(weekly().length===1&&commentsOn(weekly()[0]).length===1&&said('weekly').length===1,'the second run did not post the week again');
  check(checks().length===1&&!commentsOn(checks()[0]).length,'the second run left the wallet check issue as it was: no new check');
  const refused=mock.requests.filter(r=>r.status>=300||r.path.split('?')[0]!=='/version.json'&&!r.headers.includes('authorization'));
  check(!refused.length,`the mock accepted every request ${JSON.stringify(refused.slice(0,3))}`);
  check(!said('egress_blocked').length,`no request was aimed off this machine ${JSON.stringify(said('egress_blocked').slice(0,3))}`);
  noException();
 }finally{
  await stop();
  await mock.close();
 }
}

try{
 const now=Math.floor(Date.now()/1000);
 wrangler('d1','migrations','apply','cardybara-accounts');
 query(`INSERT INTO sessions (token_hash,user_id,created_at,expires_at) VALUES ('synthetic-expired','synthetic-user',${now-7200},${now-3600}),('synthetic-fresh','synthetic-user',${now},${now+3600})`);
 // A push device as gateway/src/push.js stores it, with every fire time in the future. Never make it due: the
 // endpoint must be a real push service host, so sending would reach the public internet.
 const device='push:synthetic-device-not-due-000';
 const record={subscription:{endpoint:'https://fcm.googleapis.com/fcm/send/synthetic-not-real',keys:{p256dh:'A'.repeat(87),auth:'A'.repeat(22)}},times:[{at:now+30*86400,kind:'payment'},{at:now+60*86400,kind:'fee'}]};
 const metadata={next:record.times[0].at,exp:now+60*86400};
 wrangler('kv','key','put',device,JSON.stringify(record),'--binding','INVITES','--metadata',JSON.stringify(metadata));

 const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
 const vapid={VAPID_PRIVATE_KEY:b64u(await crypto.subtle.exportKey('pkcs8',pair.privateKey)),VAPID_PUBLIC_KEY:b64u(await crypto.subtle.exportKey('raw',pair.publicKey))};
 for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>stop().then(()=>process.exit(1)));
 await start(vapid);

 await runCron('7 * * * *',['alerts','weekly','purge']);
 check(!said('push').length,'the hourly cron did not run the push sender');
 await runCron('*/15 * * * *',['push']);
 // Time for a late rejection to reach the log.
 await sleep(2000);
 await stop();

 check(JSON.stringify(said('alerts'))==='["github_token_missing"]','the alert check ran once and was skipped for lack of tokens');
 check(JSON.stringify(said('weekly'))==='["github_token_missing"]','the weekly report ran once and was skipped for lack of tokens');
 const purge=said('purge');
 check(purge.length===1&&purge[0].sessions===1&&Object.values(purge[0]).every(Number.isInteger),`the purge ran once, removed one session and no table failed ${JSON.stringify(purge)}`);
 const push=said('push');
 check(push.length===1&&JSON.stringify(push[0])===JSON.stringify({due:0,sent:0,gone:0,failed:0,expired:0}),`the push sender listed KV and sent nothing ${JSON.stringify(push)}`);
 noException();

 const sessions=query('SELECT token_hash FROM sessions ORDER BY token_hash').map(r=>r.token_hash);
 check(JSON.stringify(sessions)==='["synthetic-fresh"]',`D1 lost the expired session and kept the fresh one ${JSON.stringify(sessions)}`);
 const kept=wrangler('kv','key','get',device,'--binding','INVITES','--text');
 check(kept.trim()===JSON.stringify(record),'the not-due push device is unchanged');
 const keys=JSON.parse(wrangler('kv','key','list','--binding','INVITES'));
 check(keys.length===1&&keys[0].name===device&&keys[0].metadata?.next===metadata.next&&keys[0].metadata?.exp===metadata.exp,'its KV metadata is unchanged and no other key was written');
 await withTokens();
 console.log('all steps passed');
}catch(e){
 console.error('FAIL '+e.message);
 if(e.stderr)console.error(String(e.stderr).slice(-2000));
 const text=log();if(text)console.error('--- wrangler dev log ---\n'+text.slice(-4000));
 process.exitCode=1;
}finally{
 await stop();
 rmSync(state,{recursive:true,force:true});
}
