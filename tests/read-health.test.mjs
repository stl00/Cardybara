// #1132: the connector's content-free read-health reports. The real worker (extension-next/background.js) runs on a fake
// chrome with every fetch captured; the gateway, alert check and weekly report run on fakes. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {HEALTH_KEYS,HEALTH_OUTCOMES,HEALTH_READS,HEALTH_DURATIONS,HEALTH_PATH,HEALTH_SETTING,healthProblems,healthReport,outcomeOf} from '../extension-next/health-core.js';
import {APP_ORIGIN} from '../extension-next/bridge.js';
import {GATEWAY_ORIGIN} from '../extension-next/model-client.js';
import {handle,UsageLedger} from '../gateway/src/gateway.js';
import {metricsPoint} from '../gateway/src/metrics.js';
import {evaluate,incidentBody,applyIncidents,bankReadCounts,DEFAULT_THRESHOLDS} from '../gateway/src/alerts.js';
import {reportBody,bankReadLines,queries,previousWeek} from '../gateway/src/weekly.js';
import {checkWeb} from '../scripts/check-web.mjs';

const read=f=>readFileSync(new URL('../'+f,import.meta.url),'utf8');
const REPORT={bank:'Chase',connector:'1.0.7',recipe:1,outcome:'ok',read:['statement'],duration:'lt10s'};
const CARD={id:'card-chase-1234',bank:'Chase',tail:'1234',currency:'USD'};
const manifest={...JSON.parse(read('extension-next/manifest.json')),version:'1.0.7'};

test('the allow-list: exactly six keys and enumerated values; anything else is refused',()=>{
 assert.deepEqual(HEALTH_KEYS,['bank','connector','recipe','outcome','read','duration']);
 assert.deepEqual(HEALTH_OUTCOMES,['ok','partial','structure_changed','needs_login','cancelled','no_data']);
 assert.deepEqual(healthProblems(REPORT),[]);
 for(const extra of ['card','tail','amount','userId','deviceId','session','url','text'])assert.deepEqual(healthProblems({...REPORT,[extra]:'x'}),['unknown_key'],extra);
 for(const bad of [{bank:'Some Bank'},{connector:'1234.5 balance'},{recipe:'1'},{outcome:'timeout'},{read:['balance']},{read:['points','points']},{duration:'12s'}])assert.notDeepEqual(healthProblems({...REPORT,...bad}),[],JSON.stringify(bad));
 assert.notDeepEqual(healthProblems(null),[]);
});

test('outcome codes: a signed-in page that gives nothing is structure_changed only with evidence that it should have',()=>{
 assert.equal(outcomeOf({status:'no_data'}),'no_data');
 assert.equal(outcomeOf({status:'no_data'},true),'structure_changed');
 assert.equal(outcomeOf({status:'no_data',identified:2}),'structure_changed');
 assert.equal(outcomeOf({status:'needs_confirmation'},true),'needs_login');
 assert.equal(outcomeOf({status:'tab_closed'},true),'cancelled');
 assert.equal(outcomeOf({status:'load_error',diagnostic:{code:'reading_paused'}}),null);
 assert.equal(healthReport({bank:'Chase',status:'updated',received:1,startedAt:0,finishedAt:45000,sections:{reward:{count:1},offer:{count:0}}},{connector:'1.0.7',recipe:3}).duration,'30_60s');
});

test('the worker: every health request of a fixture run holds only allowed keys and values; switch off sends none',async t=>{
 const sent=[],store={},on={},listener=name=>({addListener:f=>(on[name]??=[]).push(f)});
 const realFetch=globalThis.fetch;
 globalThis.fetch=async(url,init={})=>{if(String(url).endsWith(HEALTH_PATH))sent.push({url:String(url),init});return new Response(null,{status:204});};
 // What the reader returns for the page; the test changes it to simulate a page change.
 let page={status:'updated',patches:()=>[{id:CARD.id,fields:{balance:0},locale:'en-US',capturedAt:new Date().toISOString()}]};
 const bankUrl='https://secure.chase.com/web/auth/dashboard#/dashboard/overview';
 globalThis.chrome={
  runtime:{id:'abcdefghijklmnopabcdefghijklmnop',getURL:p=>'chrome-extension://abcdefghijklmnopabcdefghijklmnop/'+p,getManifest:()=>manifest,onMessage:listener('message'),onConnectExternal:listener('connect'),onMessageExternal:listener('external'),sendMessage:async()=>{}},
  permissions:{contains:async()=>false},
  storage:{local:{get:async k=>({[k]:store[k]}),set:async s=>Object.assign(store,structuredClone(s)),remove:async k=>{delete store[k];},setAccessLevel:async()=>{}},onChanged:listener('storage')},
  alarms:{onAlarm:listener('alarm'),create:async()=>{},clear:async()=>{}},
  notifications:{onClicked:listener('click'),create:async()=>{}},
  tabs:{onUpdated:listener('updated'),onRemoved:listener('removed'),query:async()=>[],create:async()=>({id:20,url:bankUrl}),get:async id=>({id,url:id===20?bankUrl:APP_ORIGIN+'/',status:'complete'}),update:async()=>({}),reload:async()=>{},sendMessage:async()=>{}},
  scripting:{executeScript:async o=>o.files?[{documentId:'d1'}]:o.args?.length===4&&Array.isArray(o.args[1])?[{documentId:'d1',result:{status:page.status,patches:page.patches?.()||[]}}]:o.func?.name==='renderedBankPage'?[{result:{href:bankUrl,ready:true}}]:o.func?.name==='capturePage'?[{documentId:'d1',result:{error:'no_financial_text'}}]:[{documentId:'d1',result:[]}]},
 };
 chrome.storage.session=chrome.storage.local;
 t.after(()=>{globalThis.fetch=realFetch;delete globalThis.chrome;});
 await import('../extension-next/background.js?read-health');
 const ask=m=>new Promise(resolve=>on.external[0](m,{origin:APP_ORIGIN,url:APP_ORIGIN+'/',frameId:0,tab:{id:7},documentLifecycle:'active'},resolve));
 let n=0;
 const run=async()=>{
  const id='run-'+(++n);
  assert.equal((await ask({type:'refresh',requestId:id,banks:['Chase'],cards:[CARD]})).ok,true);
  for(let i=0;i<200;i++){await new Promise(r=>setTimeout(r,10));const s=(await ask({type:'hello',requestId:'h'+i})).state;if(s.run.id===id&&s.run.status==='complete'){await new Promise(r=>setTimeout(r,20));return s;}}
  assert.fail('run did not finish');
 };
 const outcome=()=>JSON.parse(sent.at(-1).init.body).outcome;

 const first=await run();
 assert.equal(first.healthReports,true);
 assert.equal(sent.length,1);
 assert.ok(['ok','partial'].includes(outcome()),outcome());
 // The same page after a simulated change: signed in, nothing read, though this bank was read before.
 page={status:'no_data'};await run();
 assert.equal(sent.length,2);assert.equal(outcome(),'structure_changed');
 page={status:'needs_login'};await run();
 assert.equal(outcome(),'needs_login');
 // Stopping the waiting run does not report that read a second time.
 assert.equal((await ask({type:'cancel',requestId:'stop'})).ok,true);
 await new Promise(r=>setTimeout(r,30));
 assert.equal(sent.length,3);

 for(const {url,init} of sent){
  assert.equal(url,GATEWAY_ORIGIN+HEALTH_PATH);
  assert.equal(init.credentials,'omit');
  assert.deepEqual(Object.keys(init.headers),['Content-Type']);
  const body=JSON.parse(init.body);
  assert.deepEqual(Object.keys(body),HEALTH_KEYS);
  assert.equal(body.bank,'Chase');assert.equal(body.connector,'1.0.7');assert.ok(Number.isInteger(body.recipe));
  assert.ok(HEALTH_OUTCOMES.includes(body.outcome));assert.ok(HEALTH_DURATIONS.includes(body.duration));assert.ok(body.read.every(r=>HEALTH_READS.includes(r)));
  assert.doesNotMatch(init.body,/1234|card-/);
 }

 const off=await ask({type:'health-reports',requestId:'off',enabled:false});
 assert.equal(off.state.healthReports,false);assert.equal(store[HEALTH_SETTING],false);
 const before=sent.length;
 page={status:'no_data'};await run();
 assert.equal(sent.length,before,'switch off sends nothing');
});

function env(points){
 const storage=new Map(),ledger=new UsageLedger({storage:{get:async k=>storage.get(k),put:async(k,v)=>{typeof k==='string'?storage.set(k,v):Object.entries(k).forEach(([a,b])=>storage.set(a,b));},delete:async k=>storage.delete(k)}});
 return {PROVIDER_KEY:'synthetic-provider-key',CLIENT_SALT:'synthetic-salt-0123456789',ALLOWED_ORIGINS:'chrome-extension://*,https://cardybara.dev',RATE_LIMITER:{limit:async()=>({success:true})},
  USAGE:{idFromName:()=>'global',get:()=>({fetch:(u,i)=>ledger.fetch(new Request(u,i))})},INVITES:{get:async()=>null},AGENT_METRICS:{writeDataPoint:p=>points.push(p)}};
}
const EXTENSION='chrome-extension://abcdefghijklmnopabcdefghijklmnop';
const post=(body,origin=EXTENSION)=>new Request('https://gateway.example'+HEALTH_PATH,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','CF-Connecting-IP':'203.0.113.9'},body:JSON.stringify(body)});

test('gateway: counts an accepted report, refuses an unknown key, stores and logs no address or id',async()=>{
 const points=[],logs=[],e=env(points),deps={log:l=>logs.push(l)};
 const ok=await handle(post(REPORT),e,deps);
 assert.equal(ok.status,204);
 assert.deepEqual(points,[{indexes:['health'],blobs:['health','Chase','1.0.7','ok','statement','lt10s'],doubles:[1]}]);
 assert.equal((await handle(post({...REPORT,deviceId:'abc'}),e,deps)).status,400);
 assert.equal((await handle(post({...REPORT,outcome:'oops'}),e,deps)).status,400);
 assert.equal((await handle(post({...REPORT,bank:'x'.repeat(600)}),e,deps)).status,413);
 assert.equal((await handle(post(REPORT,'https://cardybara.dev'),e,deps)).status,403);
 assert.equal((await handle(post(REPORT,'https://evil.example'),e,deps)).status,403);
 assert.equal(points.length,1,'refused reports are not counted');
 assert.doesNotMatch(JSON.stringify([points,logs]),/203\.0\.113|abcdefghijklmnop|deviceId/);
 for(const line of logs)assert.doesNotMatch(line,/Chase|structure|statement/);
 assert.equal(metricsPoint({record:{route:'connector_health',status:204},request:{method:'OPTIONS'},metrics:{}},1),null);
});

const rows=list=>list.map(([bank,outcome,n])=>({bank,outcome,n:String(n)}));
const verdicts=list=>evaluate({bankReads:bankReadCounts(rows(list))}).filter(r=>r.signal==='bank_reads');

test('alert: per-bank share of structure_changed and partial, with a minimum sample; dry-run incident body',async()=>{
 assert.equal(DEFAULT_THRESHOLDS.bankReadMinReads,5);
 const [amex,chase]=verdicts([['Chase','structure_changed',3],['Chase','ok',2],['Chase','needs_login',40],['Amex US','structure_changed',4],['Evil Bank','structure_changed',99]]);
 assert.deepEqual([amex.bank,amex.state],['Amex US','unknown'],'four reads are under the minimum');
 assert.deepEqual([chase.bank,chase.state,chase.figures.sharePercent],['Chase','breach',60]);
 assert.equal(verdicts([['Chase','ok',8],['Chase','partial',1]])[0].state,'ok');
 assert.deepEqual(verdicts([]).map(r=>r.state),['unknown']);
 const body=incidentBody(chase,'v','2026-01-01T00:00:00.000Z');
 assert.match(body,/structure_changed: 3/);assert.match(body,/bank: Chase/);assert.doesNotMatch(body,/Evil/);
 const created=[],closed=[];
 const gh={open:async()=>[{number:9,title:'Assistant alert: bank_reads Amex US'}],create:async(title,b)=>created.push([title,b]),comment:async()=>{},close:async n=>closed.push(n)};
 const done=await applyIncidents([amex,chase],{gh,version:'v',at:'2026-01-01T00:00:00.000Z'});
 assert.deepEqual(done,['bank_reads Chase:opened']);
 assert.equal(created[0][0],'Assistant alert: bank_reads Chase');
 assert.deepEqual(closed,[],'an unknown bank keeps its incident');
});

test('weekly report: a Bank reads row per bank, n/a when unreadable',()=>{
 const banks=bankReadCounts(rows([['Chase','ok',9],['Chase','partial',1],['SC HK','needs_login',2],['nope','ok',1]]));
 assert.deepEqual(bankReadLines(banks),['Bank reads (connector read-health reports):','- Chase: 10 reads, ok 9, partial 1, structure_changed 0, needs_login 0, cancelled 0, no_data 0','- SC HK: 2 reads, ok 0, partial 0, structure_changed 0, needs_login 2, cancelled 0, no_data 0']);
 assert.deepEqual(bankReadLines(null),['Bank reads (connector read-health reports): n/a']);
 assert.deepEqual(bankReadLines({}),['Bank reads (connector read-health reports): none']);
 const now=Date.parse('2026-01-07T00:00:00Z'),week=previousWeek(now);
 assert.match(queries(week,now).bankReads,/blob1 = 'health'/);
 const figures={turns:0,errors:0,repaired:0,fallbacks:0,modelCalls:0,errorCodes:[],push:{},routes:[],versions:[],cumulative:0,bankReads:banks};
 assert.match(reportBody(week,figures,{micros:0,budgetMicros:0,month:'2026-01',monthTurns:0},null),/- Chase: 10 reads/);
});

test('red line: the web wallet sends no report, and the docs name the exception',()=>{
 assert.match(read('CLAUDE.md'),/one exception to no analytics, owner 2026-12-13, #1126/);
 assert.match(read('PRIVACY.md'),/## Read-health reports[\s\S]*on by default[\s\S]*turns it off[\s\S]*does not store the network address/);
 assert.match(read('extension-next/privacy.html'),/## Read-health reports/);
 for(const f of ['src/platform/web.js','src/platform/connector.js','src/HealthReportSettings.jsx','src/main.jsx'])assert.doesNotMatch(read(f),/v1\/connector\/health|health-core/,f);
 const dir=mkdtempSync(join(tmpdir(),'cby-health-'));
 try{
  mkdirSync(join(dir,'assets'));
  writeFileSync(join(dir,'assets/a.js'),'fetch(g+"'+HEALTH_PATH+'")');
  assert.match(checkWeb(dir).join(),/a\.js: the web wallet sends no read-health report/);
 }finally{rmSync(dir,{recursive:true});}
});
