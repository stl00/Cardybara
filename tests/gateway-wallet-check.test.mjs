// The gateway side of the wallet check (stl00/Cardybara#1618, docs/WALLET_CHECK.md): the route, the one issue, and the versions that
// were never checked. In-memory metrics, KV and GitHub only; nothing leaves the process.
import test from 'node:test';
import assert from 'node:assert/strict';
import {CHECK_PATH,RULES,countsText} from '../src/walletCheckReport.js';
import {handle} from '../gateway/src/gateway.js';
import {metricsPoint} from '../gateway/src/metrics.js';
import {localGateway} from '../gateway/src/local.mjs';
import {CHECKS_SQL,CHECK_LABELS,CHECK_TITLE,LIVE_ORIGIN,VERSIONS_KEY,checkLines,checkWeek,decide,noteLiveVersion,parseChecks,readCheckWeek,readVersions,runWalletCheck} from '../gateway/src/walletCheck.js';
import {reportBody} from '../gateway/src/weekly.js';

const HOUR=3600e3,NOW=Date.parse('2026-12-02T10:07:00Z'),ZERO=Object.fromEntries(RULES.map(r=>[r,0]));
const REPORT={version:'1.4.900',finished:true,counts:{...ZERO,duplicate_card:2}};

const post=(body,origin='https://cardybara.dev')=>new Request('https://gateway.example'+CHECK_PATH,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','CF-Connecting-IP':'203.0.113.9'},body:JSON.stringify(body)});
test('the route: a content-free line becomes one data point; anything else is refused and kept nowhere',async()=>{
 const points=[],logs=[],{env}=localGateway({vars:{CLIENT_SALT:'synthetic-salt-0123456789',ALLOWED_ORIGINS:'chrome-extension://*,https://cardybara.dev'},bindings:{AGENT_METRICS:{writeDataPoint:p=>points.push(p)}}}),deps={log:l=>logs.push(l)};
 assert.equal((await handle(post(REPORT),env,deps)).status,204);
 assert.deepEqual(points,[{indexes:['wallet_check'],blobs:['wallet_check','1.4.900','yes',countsText(REPORT.counts)],doubles:[]}]);
 assert.equal((await handle(post({version:'1.4.900',finished:false,counts:{}}),env,deps)).status,204);
 assert.deepEqual(points[1].blobs,['wallet_check','1.4.900','no','']);
 for(const bad of [{...REPORT,deviceId:'d-9001'},{...REPORT,counts:{...ZERO,tail_9001:1}},{...REPORT,version:'card 9001'},{...REPORT,finished:false}])assert.equal((await handle(post(bad),env,deps)).status,400,JSON.stringify(bad));
 assert.equal((await handle(post({...REPORT,version:'9001'.repeat(200)}),env,deps)).status,413);
 for(const origin of ['chrome-extension://abcdefghijklmnopabcdefghijklmnop','https://evil.example'])assert.equal((await handle(post(REPORT,origin),env,deps)).status,403,origin);
 assert.equal(points.length,2,'refused reports are not counted');
 assert.doesNotMatch(JSON.stringify([points,logs]),/203\.0\.113|9001|deviceId/);
 for(const line of logs)assert.doesNotMatch(line,/duplicate_card|1\.4\.900/);
 assert.equal(metricsPoint({record:{route:'wallet_check',status:204},request:{method:'OPTIONS'},metrics:{}},1),null);
});

const stamp=t=>new Date(t).toISOString().slice(0,19).replace('T',' ');
const row=(at,version,counts)=>({timestamp:stamp(at),version,finished:counts?'yes':'no',counts:counts?countsText({...ZERO,...counts}):'',n:1});
/** The metrics API, GitHub and the live site behind one fetch. */
function world({rows=[],live='1.4.900',issues=[]}={}){
 const w={rows,live,issues,calls:[],now:NOW};let n=100;
 w.fetch=async(url,init={})=>{
  const u=new URL(url),method=init.method||'GET';w.calls.push(method+' '+u.pathname);
  if(url===LIVE_ORIGIN+'/version.json')return w.live?Response.json({version:w.live}):new Response('x',{status:404});
  if(u.pathname.endsWith('/analytics_engine/sql')){if(w.failSql)return new Response('x',{status:500});assert.equal(init.body,CHECKS_SQL);return Response.json({data:w.rows});}
  const m=u.pathname.match(/^\/repos\/stl00\/Cardybara\/issues(?:\/(\d+))?(\/comments)?$/),at=new Date(w.now).toISOString();assert.ok(m,url);
  if(method==='GET'){assert.equal(u.searchParams.get('state'),'all');assert.equal(u.searchParams.get('labels'),CHECK_LABELS.at(-1));return Response.json(w.issues);}
  const b=JSON.parse(init.body);
  if(!m[1]){const i={number:n++,state:'open',comments:[],created_at:at,updated_at:at,closed_at:null,...b};w.issues.unshift(i);return Response.json(i);}
  const i=w.issues.find(x=>x.number===Number(m[1]));i.updated_at=at;
  if(m[2])i.comments.push(b.body);else{Object.assign(i,b);if(b.state)i.closed_at=at;}
  return Response.json(i);
 };
 return w;
}
const gatewayEnv=()=>{const {env}=localGateway({vars:{GITHUB_TOKEN:'synthetic-github-token',ANALYTICS_SQL_TOKEN:'synthetic-sql-token',CF_ACCOUNT_ID:'synthetic-account'}});delete env.LOCAL_DEV;return env;};
const hourly=(env,w,at)=>{w.now=at;return runWalletCheck(env,{fetch:w.fetch,now:()=>at,log:l=>(w.logs??=[]).push(l)});};

test('a failure opens one issue, a repeat updates it, and a healthy check of the same or a newer version closes it',async()=>{
 const env=gatewayEnv(),w=world({rows:[row(NOW-HOUR,'1.4.900',{duplicate_card:2,bad_value:1})]});
 assert.deepEqual(await hourly(env,w,NOW),{action:'open'});
 assert.equal(w.issues.length,1);const [i]=w.issues;
 assert.equal(i.title,CHECK_TITLE);assert.deepEqual(i.labels,['P0','bug','owner-reported']);
 assert.match(i.body,/^Product version: 1\.4\.900\n\n- duplicate_card: 2\n- bad_value: 1\n\n/);assert.doesNotMatch(i.body,/bill_mixed/);
 // The same check again changes nothing; the next failing one is one comment.
 assert.deepEqual(await hourly(env,w,NOW+HOUR),{action:'none'});
 w.rows.unshift(row(NOW+20*HOUR,'1.4.900',{duplicate_card:1}));
 assert.deepEqual(await hourly(env,w,NOW+21*HOUR),{action:'comment'});assert.deepEqual(await hourly(env,w,NOW+22*HOUR),{action:'none'});
 assert.equal(i.comments.length,1);assert.match(i.comments[0],/^Still failing\.[\s\S]*duplicate_card: 1/);
 // An unfinished check is no recovery, and neither is a healthy one of an older version.
 w.rows.unshift(row(NOW+23*HOUR,'1.4.900',null),row(NOW+23*HOUR,'1.4.899',{}));
 assert.deepEqual(await hourly(env,w,NOW+24*HOUR),{action:'none'});assert.equal(i.state,'open');
 w.live='1.4.901';w.rows.unshift(row(NOW+30*HOUR,'1.4.901',{}));
 assert.deepEqual(await hourly(env,w,NOW+31*HOUR),{action:'close'});
 assert.equal(i.state,'closed');assert.match(i.comments.at(-1),/^Healthy again\.[\s\S]*1\.4\.901[\s\S]*every rule holds/);
 assert.deepEqual(await hourly(env,w,NOW+32*HOUR),{action:'none'});assert.equal(w.issues.length,1);
});
test('closed by hand it stays closed until a new check fails; other issues are never touched',()=>{
 const at=NOW,check={at,version:'1.4.900',finished:true,counts:{...ZERO,bill_mixed:1}},iso=t=>new Date(t).toISOString();
 const other={number:1,title:'A person\'s bug',state:'open',created_at:iso(0),updated_at:iso(0)},closed={number:2,title:CHECK_TITLE,state:'closed',created_at:iso(at-HOUR),closed_at:iso(at+HOUR)};
 assert.equal(decide(check,[other]).action,'open');
 assert.equal(decide(check,[other,closed]).action,'none');
 assert.equal(decide({...check,at:at+2*HOUR},[other,closed]).action,'none','a second issue within a day waits');
 assert.equal(decide({...check,at:at+2*HOUR},[other,closed],at+24*HOUR).action,'open','and is opened when the day is over');
 assert.equal(decide({...check,counts:ZERO},[other]).action,'none');assert.equal(decide(null,[other]).action,'none');
});
test('forged checks open one issue a day, and a repeat on a newer version raises the bar for closing',async()=>{
 const env=gatewayEnv(),w=world({live:'1.4.920',rows:[]});
 for(let h=0;h<20;h++){w.rows.unshift(row(NOW+h*HOUR,`1.4.${900+h}`,h%2?{}:{bill_mixed:1}));await hourly(env,w,NOW+h*HOUR+1);}
 assert.equal(w.issues.length,1);
 const own=gatewayEnv(),v=world({live:'1.4.900',rows:[row(NOW-HOUR,'1.4.900',{bill_mixed:1})]});await hourly(own,v,NOW);
 v.live='1.4.905';v.rows.unshift(row(NOW+HOUR,'1.4.905',{bill_mixed:2}));assert.deepEqual(await hourly(own,v,NOW+2*HOUR),{action:'comment'});
 assert.match(v.issues[0].body,/^Product version: 1\.4\.905\n\n- bill_mixed: 2/);
 v.live='1.4.903';v.rows.unshift(row(NOW+3*HOUR,'1.4.903',{}));assert.deepEqual(await hourly(own,v,NOW+4*HOUR),{action:'none'},'rolled back: 905 is not repaired');
});
test('after a rollback the live version decides, and a second browser cannot hide a failure',async()=>{
 const env=gatewayEnv(),w=world({live:'1.4.902',rows:[row(NOW-HOUR,'1.4.902',{})]});
 assert.deepEqual(await hourly(env,w,NOW),{action:'none'});
 w.live='1.4.901';w.rows.unshift(row(NOW+HOUR,'1.4.901',{bill_mixed:4}),row(NOW-90*HOUR,'1.4.901',{}));
 assert.deepEqual(await hourly(env,w,NOW+2*HOUR),{action:'open'});assert.match(w.issues[0].body,/1\.4\.901[\s\S]*bill_mixed: 4/);
 w.issues[0].labels=['owner-reported'];w.rows.unshift(row(NOW+3*HOUR,'1.4.901',{}));
 assert.deepEqual(await hourly(env,w,NOW+4*HOUR),{action:'none'},'an hour later, healthy: maybe another browser');
 w.rows.unshift(row(NOW+26*HOUR,'1.4.901',{}));assert.deepEqual(await hourly(env,w,NOW+27*HOUR),{action:'close'});assert.equal(w.issues.length,1);
 const versions=await readVersions(env),week={start:NOW-24*HOUR,end:NOW+72*HOUR};
 assert.deepEqual(checkWeek(parseChecks([row(NOW-90*HOUR,'1.4.901',{})]),versions,week,NOW+60*HOUR).notRun,['1.4.901'],'checked only the first time it was live');
});
test('an invented version cannot hide a real failure, and an unreadable source changes nothing',async()=>{
 const env=gatewayEnv(),w=world({rows:[row(NOW,'99999.0.0',{}),row(NOW-HOUR,'1.4.900',{bill_mixed:1})]});
 assert.deepEqual(await hourly(env,w,NOW+HOUR),{action:'open'});
 w.failSql=true;assert.deepEqual(await hourly(env,w,NOW+2*HOUR),{failed:true});assert.equal(w.issues[0].state,'open');
 // Before any version is known nothing is judged, and it is said.
 const blank=world({live:null,rows:w.rows});assert.deepEqual(await hourly(gatewayEnv(),blank,NOW),{action:'none'});
 assert.match(blank.logs.join(),/live_version_unreadable/);assert.match(blank.logs.join(),/live_version_unknown/);
 const bare=gatewayEnv();delete bare.GITHUB_TOKEN;assert.deepEqual(await hourly(bare,world(),NOW),{skipped:'tokens_missing'});
 assert.deepEqual(parseChecks([{timestamp:'x',version:'1.4.900'},{timestamp:stamp(NOW),version:'9001 card',finished:'no',counts:''},{timestamp:stamp(NOW),version:'1.4.900',finished:'yes',counts:'card=1'}]),[]);
});

test('live versions are noted once each, and one of 24 hours without a check is not run',async()=>{
 const env=gatewayEnv(),w=world({live:'1.4.900'});
 for(const [h,v] of [[0,'1.4.900'],[1,'1.4.900'],[2,'1.4.901'],[50,'1.4.902']]){w.live=v;await noteLiveVersion(env,w.fetch,NOW+h*HOUR);}
 assert.deepEqual((await readVersions(env)).map(v=>[v.version,(v.since-NOW)/HOUR]),[['1.4.900',0],['1.4.901',2],['1.4.902',50]]);
 w.live='<html>';await assert.rejects(noteLiveVersion(env,w.fetch,NOW));assert.equal((await env.INVITES.get(VERSIONS_KEY,{type:'json'})).length,3);
 const week={start:NOW-24*HOUR,end:NOW+72*HOUR},versions=await readVersions(env),at=NOW+74*HOUR+60000,of=checks=>checkWeek(checks,versions,week,at);
 const none=of([]);
 assert.deepEqual([none.notRun,none.short],[['1.4.901'],1],'the first was replaced after two hours; the last is due next week');
 const text=checkLines(none).join('\n');
 assert.match(text,/- not run for version 1\.4\.901/);assert.match(text,/no finished check last week, so nothing is known/);assert.doesNotMatch(text,/holds|healthy|1\.4\.902/);
 const check=(v,h,counts)=>({at:NOW+h*HOUR,version:v,finished:!!counts,counts:counts?{...ZERO,...counts}:{}});
 assert.deepEqual(of([check('1.4.901',5,null)]).notFinished,['1.4.901']);assert.match(checkLines(of([check('1.4.901',5,null)])).join('\n'),/- 1 did not finish\n- not finished for version 1\.4\.901/);
 assert.match(checkLines(of([check('1.4.901',5,{})])).join('\n'),/- 1 finished, latest on version 1\.4\.901: every rule holds/);
 assert.match(checkLines(of([check('1.4.901',5,{bad_value:3})])).join('\n'),/bad_value 3/);
 assert.match(checkLines(checkWeek([],[],week,at)).join('\n'),/live versions are not known/);assert.match(checkLines(null)[0],/n\/a$/);
 w.rows=[row(NOW+5*HOUR,'1.4.901',{})];assert.equal((await readCheckWeek(env,w.fetch,week,at)).finished,1);
 w.failSql=true;assert.equal(await readCheckWeek(env,w.fetch,week,at),null);
});
