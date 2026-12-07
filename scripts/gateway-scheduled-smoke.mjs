#!/usr/bin/env node
// Runs the gateway's real `scheduled` handler in workerd, for both Cron Triggers (stl00/Cardybara#979):
//   node scripts/gateway-scheduled-smoke.mjs [--port 8797] [--log <file>]
// It starts its own `wrangler dev --env local --test-scheduled` on a throwaway state directory, seeded with synthetic
// rows only, calls /__scheduled for each cron, then checks the log and the local D1 and KV.
//
// Nothing leaves the machine: no alert token is set (and it refuses to run if a local env file has one), so the alert
// check and weekly report stop before any request, and the one push device is not due, so the sender sends nothing.
// The VAPID pair is generated for this run only; without one the sender would skip before listing KV.
import {spawn,execFileSync} from 'node:child_process';
import {existsSync,mkdtempSync,openSync,closeSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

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
const env={...process.env,CI:'1',WRANGLER_SEND_METRICS:'false'};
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
const log=()=>existsSync(logFile)?readFileSync(logFile,'utf8').replace(/\u001b\[[0-9;]*m/g,''):'';
// The Worker's own log lines are one JSON object each: {"alerts":...}, {"weekly":...}, {"purge":...}, {"push":...}.
const said=key=>log().split('\n').flatMap(line=>{try{const o=JSON.parse(line.trim());return o&&Object.hasOwn(o,key)?[o[key]]:[];}catch{return [];}});
async function waitFor(what,ready,seconds){
 for(const end=Date.now()+seconds*1000;Date.now()<end;await sleep(250)){
  if(server.exitCode!==null)throw Error(`wrangler dev exited while waiting for ${what}`);
  if(await ready())return;
 }
 throw Error(`timed out waiting for ${what}`);
}
async function runCron(cron,keys){
 const r=await fetch(`http://127.0.0.1:${port}/__scheduled?cron=${cron.replaceAll(' ','+')}`,{signal:AbortSignal.timeout(30000)});
 check(r.ok,`/__scheduled answered ${r.status} for "${cron}"`);
 await waitFor(`the ${keys.join(', ')} log lines of "${cron}"`,()=>keys.every(k=>said(k).length),30);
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
 const out=openSync(logFile,'w');
 server=spawn('npx',['--yes',WRANGLER,'dev','--config','gateway/wrangler.jsonc','--env','local','--port',String(port),'--ip','127.0.0.1','--test-scheduled','--persist-to',state,'--inspector-port','0',...Object.entries(vapid).flatMap(([k,v])=>['--var',`${k}:${v}`])],{cwd:root,env,detached:true,stdio:['ignore',out,out]});
 closeSync(out);
 for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>stop().then(()=>process.exit(1)));
 await waitFor('wrangler dev',async()=>{try{return (await fetch(`http://127.0.0.1:${port}/v1/version`,{signal:AbortSignal.timeout(2000)})).ok;}catch{return false;}},180);
 console.log('workerd is serving');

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
 const bad=log().split('\n').filter(l=>/uncaught|unhandled|exception|\[ERROR\]/i.test(l));
 check(!bad.length,`the wrangler log has no uncaught exception or error ${bad.slice(0,3).join(' | ')}`);

 const sessions=query('SELECT token_hash FROM sessions ORDER BY token_hash').map(r=>r.token_hash);
 check(JSON.stringify(sessions)==='["synthetic-fresh"]',`D1 lost the expired session and kept the fresh one ${JSON.stringify(sessions)}`);
 const kept=wrangler('kv','key','get',device,'--binding','INVITES','--text');
 check(kept.trim()===JSON.stringify(record),'the not-due push device is unchanged');
 const keys=JSON.parse(wrangler('kv','key','list','--binding','INVITES'));
 check(keys.length===1&&keys[0].name===device&&keys[0].metadata?.next===metadata.next&&keys[0].metadata?.exp===metadata.exp,'its KV metadata is unchanged and no other key was written');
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
