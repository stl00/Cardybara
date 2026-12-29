// Hourly alert check and KV switches (stl00/Cardybara#259). Synthetic query results and an in-memory GitHub only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluate,readThresholds,runAlerts,DEFAULT_THRESHOLDS,HOUR_SQL,WEEK_SQL,SILENCE_SQL,PUSH_SQL,PUSH_RECENT_SQL,ACCOUNTS_SQL,ACCOUNTS_ROUTES_SQL,ERRORS_WINDOW_SQL,ACCOUNTS_WINDOW_SQL,ACCOUNTS_ROUTES_WINDOW_SQL,RATE_WINDOW_SQL,RATE_BASELINE_SQL,RATE_WINDOWS,LONG_WINDOW_COMMENT_MS,LABELS,SIGNALS,BLIND_SINCE_KEY,PURGE_FAILED_SQL,PURGE_CAPPED_SQL,mailSql,monthOf,PLAID_LIMIT_SQL,ABUSE_SQL,ABUSE_CODES,SYNC_REFUSED_SQL,LATENCY_SQL,LATENCY_BASELINE_SQL,LATENCY_WINDOWS} from '../gateway/src/alerts.js';
import {parseSwitches,withoutDisabledTools,unavailableText} from '../gateway/src/switches.js';
import {callLedger,SETTINGS_KEY} from '../gateway/src/gateway.js';
import {localGateway} from '../gateway/src/local.mjs';
import {cloudGateway} from './helpers/agent-target.mjs';
import {runCloudTurn} from '../src/cloudChat.js';
import {buildWalletSummary} from '../src/walletSummary.js';
import worker from '../gateway/src/worker.js';
import {command} from '../scripts/gateway-settings.mjs';
import {readFileSync} from 'node:fs';
import {memoryD1} from '../gateway/src/local.mjs';
import {ITEM_COUNTS_SQL,countItems} from '../gateway/src/plaid.js';

const NOW=Date.parse('2026-11-10T12:00:00Z');
const spend=pct=>({micros:pct*1e4,budgetMicros:1e6});
const state=(results,signal)=>results.find(r=>r.signal===signal).state;

test('budget threshold: 80 percent of the monthly budget or more breaches',()=>{
 assert.equal(state(evaluate({spend:spend(79.9)}),'budget'),'ok');
 assert.equal(state(evaluate({spend:spend(80)}),'budget'),'breach');
 assert.equal(state(evaluate({spend:null}),'budget'),'unknown');
});
test('error rate: 5 percent over the last hour, and only with at least 20 turns',()=>{
 const hour=(turns,errors)=>({turns,errors,repaired:0,fallbacks:0});
 assert.equal(state(evaluate({hour:hour(100,4)}),'errors'),'ok');
 assert.equal(state(evaluate({hour:hour(100,5)}),'errors'),'breach');
 assert.equal(state(evaluate({hour:hour(19,19)}),'errors'),'unknown','too few turns to judge');
 assert.equal(state(evaluate({hour:hour(20,1)}),'errors'),'breach');
 assert.equal(state(evaluate({hour:null}),'errors'),'unknown');
});
test('repair and fallback rate: at least double the 7-day mean, with at least 20 turns',()=>{
 const week={turns:1000,repaired:100,fallbacks:20};// means 10% and 2%
 const hour=(repaired,fallbacks,turns=50)=>({turns,errors:0,repaired,fallbacks});
 assert.equal(state(evaluate({hour:hour(9,0),week}),'repair'),'ok');// 18%
 assert.equal(state(evaluate({hour:hour(10,0),week}),'repair'),'breach');// 20%
 assert.equal(state(evaluate({hour:hour(0,1),week}),'fallback'),'ok');// 2%
 assert.equal(state(evaluate({hour:hour(0,5),week}),'fallback'),'breach');// 10% vs 2%
 assert.equal(state(evaluate({hour:hour(10,5,19),week}),'repair'),'unknown');
 assert.equal(state(evaluate({hour:hour(10,5),week:null}),'repair'),'unknown');
 // A mean of zero must not make one repair an incident: the floor applies.
 assert.equal(state(evaluate({hour:hour(1,0),week:{turns:1000,repaired:0,fallbacks:0}}),'repair'),'ok');
 assert.equal(state(evaluate({hour:hour(5,0),week:{turns:1000,repaired:0,fallbacks:0}}),'repair'),'breach');
});
test('thresholds come from KV settings.alerts over the defaults; an invalid one is ignored',()=>{
 assert.deepEqual(readThresholds(null).thresholds,DEFAULT_THRESHOLDS);
 const {thresholds,invalid}=readThresholds({alerts:{budgetPercent:50,errorPercent:'high',minTurns:2.5,rateMultiple:3}});
 assert.equal(thresholds.budgetPercent,50);assert.equal(thresholds.rateMultiple,3);assert.equal(thresholds.errorPercent,5);assert.equal(thresholds.minTurns,20);
 assert.deepEqual(invalid.sort(),['errorPercent','minTurns']);
 assert.equal(state(evaluate({spend:spend(50)},thresholds),'budget'),'breach');
});

// A fake GitHub and SQL API behind one fetch.
function world({hour={turns:100,errors:0,repaired:0,fallbacks:0},week={turns:1000,repaired:0,fallbacks:0},recent={turns:100},push={runs:4,stuck:0,min_age:0},pushRecent={runs:12},accounts={requests:100,server_errors:0},accountRoutes=[],issues=[],errorsLonger={'24h':{turns:0,errors:0},'7d':{turns:0,errors:0}},accountsLonger={'24h':{requests:0,server_errors:0},'7d':{requests:0,server_errors:0}},accountRoutesLonger={'24h':[],'7d':[]},rateLonger=null,purge={runs:3,failed_runs:0},purgeDay={runs:24,capped_sessions:0,capped_email_codes:0,capped_passkey_challenges:0,capped_auth_limits:0},mail={mails:100},plaidLimit={refusals:0},latency=null,abuseRows=[],syncRow={}}={}){
 const w={syncRow,abuseRows,hour,week,recent,push,pushRecent,accounts,accountRoutes,issues,purge,purgeDay,mail,plaidLimit,errorsLonger,accountsLonger,accountRoutesLonger,rateLonger:rateLonger||Object.fromEntries(['24h','7d','28d'].map(k=>[k,{current:{turns:0,repaired:0,fallbacks:0},baseline:{turns:0,repaired:0,fallbacks:0}}])),latency:latency||Object.fromEntries(['1h','24h','7d'].map(k=>[k,{current:{turns:0,p95:null},baseline:{turns:0,p95:null}}])),calls:[],failSql:false,now:NOW};
 const longer=(table,body)=>{for(const k of ['1h','24h','7d','28d'])if(table[k]===body)return k;return null;};
 w.fetch=async(url,init={})=>{
  w.calls.push(url);
  if(url.includes('/analytics_engine/sql')){
   if(w.failSql)return new Response('x',{status:500});
   assert.equal(init.headers.Authorization,'Bearer synthetic-sql-token');
   if(init.body===ABUSE_SQL)return Response.json({data:w.abuseRows});
   if(init.body===SYNC_REFUSED_SQL)return Response.json({data:Object.keys(w.syncRow).length?[w.syncRow]:[]});
   if(init.body===ACCOUNTS_ROUTES_SQL)return Response.json({data:w.accountRoutes});
   let k;
   if((k=longer(ERRORS_WINDOW_SQL,init.body)))return Response.json({data:[w.errorsLonger[k]]});
   if((k=longer(RATE_WINDOW_SQL,init.body)))return Response.json({data:[w.rateLonger[k].current]});
   if((k=longer(RATE_BASELINE_SQL,init.body)))return Response.json({data:[w.rateLonger[k].baseline]});
   if((k=longer(LATENCY_SQL,init.body)))return Response.json({data:[w.latency[k].current]});
   if((k=longer(LATENCY_BASELINE_SQL,init.body)))return Response.json({data:[w.latency[k].baseline]});
   if((k=longer(ACCOUNTS_WINDOW_SQL,init.body)))return Response.json({data:[w.accountsLonger[k]]});
   if((k=longer(ACCOUNTS_ROUTES_WINDOW_SQL,init.body)))return Response.json({data:w.accountRoutesLonger[k]});
   const row=init.body===ACCOUNTS_SQL?w.accounts:init.body===HOUR_SQL?w.hour:init.body===WEEK_SQL?w.week:init.body===SILENCE_SQL?w.recent:init.body===PUSH_SQL?w.push:init.body===PUSH_RECENT_SQL?w.pushRecent:init.body===PURGE_FAILED_SQL?w.purge:init.body===PURGE_CAPPED_SQL?w.purgeDay:init.body===mailSql(w.now)?w.mail:init.body===PLAID_LIMIT_SQL?w.plaidLimit:assert.fail('unexpected query');
   if(row===null)return Response.json({data:[]});
   return Response.json({data:[row]});
  }
  assert.equal(init.headers.Authorization,'Bearer synthetic-github-token');
  const m=url.match(/\/repos\/stl00\/Cardybara(\/issues(?:\/(\d+))?(\/comments)?)(\?.*)?$/);
  if(!m)assert.fail('unexpected url '+url);
  const [, ,num,comments,query]=m;
  if(!num&&query)return Response.json(w.issues.filter(i=>i.state==='open'));
  const stamp=new Date(w.now).toISOString();
  if(!num&&init.method==='POST'){const b=JSON.parse(init.body);const i={number:w.issues.length+1,state:'open',comments:[],...b,updated_at:stamp};w.issues.push(i);return Response.json(i);}
  const issue=w.issues.find(i=>i.number===Number(num));
  issue.updated_at=stamp;
  if(comments){issue.comments.push(JSON.parse(init.body).body);return Response.json({});}
  Object.assign(issue,JSON.parse(init.body));return Response.json(issue);
 };
 return w;
}
async function alertEnv({spentUsd=0,settings,vars={},at=NOW}={}){
 // Spent two days earlier but counted in this month, so only the monthly budget is judged on it (#1585 judges the day).
 const day=new Date(at-2*86400e3).toISOString().slice(0,10),month=new Date(at).toISOString().slice(0,7);
 const g=localGateway({vars:{GITHUB_TOKEN:'synthetic-github-token',ANALYTICS_SQL_TOKEN:'synthetic-sql-token',CF_ACCOUNT_ID:'synthetic-account',CF_VERSION_METADATA:{id:'ver-test-1'},...vars}});
 if(spentUsd)await callLedger(g.env,'reserve',{code:'t01',day,month,tokens:1,micros:spentUsd*1e6,maxRequests:10,maxTokens:10,maxMicros:1e12});
 if(settings)await g.env.INVITES.put(SETTINGS_KEY,JSON.stringify(settings));
 return g.env;
}
const run=(env,w,logs=[])=>runAlerts(env,{fetch:w.fetch,now:()=>w.now,log:l=>logs.push(l)});

test('a breach opens one labelled incident with aggregates only; the same signal is not opened twice',async()=>{
 const env=await alertEnv({spentUsd:8.5}),w=world(),logs=[];
 const first=await run(env,w,logs);
 assert.deepEqual(first.done,['budget:opened']);
 assert.equal(w.issues.length,1);
 const [issue]=w.issues;
 assert.deepEqual(issue.labels,LABELS);assert.deepEqual(LABELS,['agent-incident','P1']);
 assert.match(issue.title,/budget/);
 assert.match(issue.body,/usedPercent: 85/);assert.match(issue.body,/ver-test-1/);assert.match(issue.body,/docs\/GATEWAY\.md#alerts-and-switches/);
 assert.ok(!/t01|synthetic-(github|sql)-token|synthetic-account/.test(issue.body+logs.join('')),'no code id, token or account in the body or the log');
 const second=await run(env,w);
 assert.deepEqual(second.done,['budget:commented']);
 assert.equal(w.issues.length,1,'one open incident per signal');
 assert.equal(issue.comments.length,1);
});
test('the next healthy check comments and closes the incident',async()=>{
 const env=await alertEnv({spentUsd:8.5}),w=world();
 await run(env,w);
 // Raising the budget in KV makes the same spend healthy.
 await env.INVITES.put(SETTINGS_KEY,JSON.stringify({monthlyBudgetUsd:100}));
 const r=await run(env,w);
 assert.deepEqual(r.done,['budget:closed']);
 assert.equal(w.issues[0].state,'closed');assert.match(w.issues[0].comments.at(-1),/Healthy again/);
 assert.deepEqual((await run(env,w)).done,[],'nothing open, nothing to do');
});
test('too few turns neither opens nor closes an incident',async()=>{
 const env=await alertEnv(),w=world({hour:{turns:5,errors:5,repaired:5,fallbacks:5}});
 assert.deepEqual((await run(env,w)).done,[]);
 const open=world({hour:{turns:5,errors:0,repaired:0,fallbacks:0},issues:[{number:7,state:'open',title:'Assistant alert: errors',labels:LABELS,comments:[]}]});
 assert.deepEqual((await run(env,open)).done,[]);assert.equal(open.issues[0].state,'open');
});
test('error, repair and fallback breaches each open their own incident from the metrics queries',async()=>{
 const env=await alertEnv(),w=world({hour:{turns:100,errors:10,repaired:30,fallbacks:20},week:{turns:1000,repaired:100,fallbacks:20}});
 const r=await run(env,w);
 assert.deepEqual(r.done.sort(),['errors:opened','fallback:opened','repair:opened']);
 for(const i of w.issues)assert.ok(!/blob[0-9]|double[0-9]|index1/.test(i.body),'aggregates only');
});
test('an unreadable metrics source leaves its signals unknown; the budget is still checked',async()=>{
 const env=await alertEnv({spentUsd:9}),w=world();w.failSql=true;const logs=[];
 assert.deepEqual((await run(env,w,logs)).done,['budget:opened']);
 assert.ok(logs.some(l=>l.includes('metrics_unreadable')));
});
test('without the GitHub token the check does nothing and says so',async()=>{
 const env=await alertEnv({spentUsd:9,vars:{GITHUB_TOKEN:undefined}}),w=world(),logs=[];
 assert.deepEqual(await run(env,w,logs),{skipped:'github_token_missing'});assert.equal(w.calls.length,0);
});
test('the Worker has a scheduled handler that runs the check',async()=>{
 // The handler reads the real clock, so the spend must be in the current month.
 const env=await alertEnv({spentUsd:9,at:Date.now()}),w=world(),waits=[];
 const original=globalThis.fetch;globalThis.fetch=w.fetch;
 try{await worker.scheduled({},env,{waitUntil:p=>waits.push(p)});await Promise.all(waits);}finally{globalThis.fetch=original;}
 assert.equal(w.issues.length,1);
});

// --- Switches
test('parseSwitches keeps valid values and names the invalid ones',()=>{
 const models=['m-a','m-b'];
 assert.deepEqual(parseSwitches({disabledTools:['x_y','x_y','z'],forceModel:'m-b',assistantOff:true},models),{switches:{disabledTools:['x_y','z'],forceModel:'m-b',assistantOff:true},invalid:[]});
 const bad=parseSwitches({disabledTools:'x',forceModel:'m-c',assistantOff:'yes'},models);
 assert.deepEqual(bad.invalid,['disabledTools','forceModel','assistantOff']);
 assert.deepEqual(bad.switches,{disabledTools:[],forceModel:null,assistantOff:false});
 assert.deepEqual(parseSwitches({disabledTools:['Bad Name']},models).invalid,['disabledTools']);
 assert.deepEqual(parseSwitches(undefined,models).switches,{disabledTools:[],forceModel:null,assistantOff:false});
});
test('withoutDisabledTools removes tools and a tool_choice that names one',()=>{
 const t=n=>({type:'function',function:{name:n}});
 const out=withoutDisabledTools({tools:[t('a'),t('b')],tool_choice:{type:'function',function:{name:'a'}}},['a']);
 assert.deepEqual(out.tools.map(x=>x.function.name),['b']);assert.equal(out.tool_choice,'auto');
 const none=withoutDisabledTools({tools:[t('a')],tool_choice:'auto'},['a']);
 assert.ok(!('tools' in none)&&!('tool_choice' in none));
});

const DAY='2026-10-28',clock={t:Date.parse(DAY+'T12:00:00Z')};
const ctxFor=language=>({cards:[],events:[],day:DAY,language});
const say=content=>()=>({message:{role:'assistant',content}});
async function switchGateway(settings,{vars={},logs=[],replies=[say('synthetic answer')]}={}){
 clock.t=Date.parse(DAY+'T12:00:00Z');let n=0;
 const g=await cloudGateway({vars,log:l=>logs.push(l),now:()=>clock.t,request:(p,s,o)=>replies[Math.min(n++,replies.length-1)](p,s,o)});
 if(settings!==undefined)await g.env.INVITES.put(SETTINGS_KEY,typeof settings==='string'?settings:JSON.stringify(settings));
 return {...g,logs,turn:(language='zh-CN')=>runCloudTurn({question:'synthetic question',context:ctxFor(language),post:g.post}).catch(e=>{throw g.thrown()||e;})};
}
const toolNames=body=>(body.tools||[]).map(t=>t.function.name);

test('disabledTools removes the tool from the model\'s tool list',async()=>{
 const before=await switchGateway(undefined);await before.turn();
 const names=toolNames(before.providerRequests[0]);assert.ok(names.includes('list_cards'),'the tool is offered by default');
 const g=await switchGateway({disabledTools:['list_cards']});await g.turn();
 const after=toolNames(g.providerRequests[0]);
 assert.ok(!after.includes('list_cards'));assert.equal(after.length,names.length-1);
});
test('forceModel replaces the model, and must be in ALLOWED_MODELS',async()=>{
 const vars={ALLOWED_MODELS:'deepseek-flash,deepseek-pro'};
 const g=await switchGateway({forceModel:'deepseek-pro'},{vars});await g.turn();
 assert.equal(g.providerRequests[0].model,'deepseek-pro');
});
test('assistantOff answers "temporarily unavailable" in each language with no model call',async()=>{
 const g=await switchGateway({assistantOff:true});
 const texts={};
 for(const lang of ['zh-CN','zh-TW','en-US']){const r=await g.turn(lang);texts[lang]=r.answer;assert.equal(r.answer,unavailableText(lang));}
 assert.equal(g.providerRequests.length,0,'the provider is never called');
 assert.match(texts['zh-CN'],/暂时不可用/);assert.match(texts['zh-TW'],/暫時無法使用/);assert.match(texts['en-US'],/temporarily unavailable/);
 assert.equal(new Set(Object.values(texts)).size,3);
});
test('an invalid switch value is ignored and logged by key, never applied',async()=>{
 const logs=[];
 const g=await switchGateway({assistantOff:'true',forceModel:'not-allowed-model',disabledTools:'list_cards'},{logs});
 const r=await g.turn();
 assert.equal(r.answer,'synthetic answer','assistantOff:"true" is not on');
 assert.equal(g.providerRequests[0].model,'deepseek-flash');
 assert.ok(toolNames(g.providerRequests[0]).includes('list_cards'));
 const lines=logs.filter(l=>l.includes('"switch"')).map(l=>JSON.parse(l));
 assert.deepEqual(lines.map(l=>l.switch).sort(),['assistantOff','disabledTools','forceModel']);
 assert.ok(!logs.join('').includes('not-allowed-model'),'the bad value is not logged');
});
test('switches are cached briefly: a change shows after the cache time, not before',async()=>{
 const g=await switchGateway({assistantOff:true});
 assert.match((await g.turn('en-US')).answer,/temporarily unavailable/);
 await g.env.INVITES.put(SETTINGS_KEY,JSON.stringify({}));
 assert.match((await g.turn('en-US')).answer,/temporarily unavailable/,'still cached');
 clock.t+=31000;
 assert.equal((await g.turn('en-US')).answer,'synthetic answer');
});
test('a malformed settings value turns nothing on',async()=>{
 const g=await switchGateway('not json');
 assert.equal((await g.turn()).answer,'synthetic answer');
});

// --- Commands
test('gateway-settings sets, shows and clears the switches, and refuses an invalid value',async()=>{
 const kv=localGateway().env.INVITES,defaults={models:['deepseek-flash']};
 await command(kv,['set-caps','--monthly-usd','5']);
 await command(kv,['set-switch','disabledTools','list_cards,find_benefits'],{defaults});
 await command(kv,['set-switch','forceModel','deepseek-flash'],{defaults});
 await command(kv,['set-switch','assistantOff','on'],{defaults});
 const stored=JSON.parse(await kv.get(SETTINGS_KEY));
 assert.deepEqual(stored,{monthlyBudgetUsd:5,disabledTools:['list_cards','find_benefits'],forceModel:'deepseek-flash',assistantOff:true},'the caps stay');
 assert.match((await command(kv,['switches'],{defaults})).join('\n'),/"assistantOff":true/);
 await assert.rejects(()=>command(kv,['set-switch','forceModel','other-model'],{defaults}),/ALLOWED_MODELS/);
 await assert.rejects(()=>command(kv,['set-switch','assistantOff','maybe'],{defaults}),/on or off/);
 await assert.rejects(()=>command(kv,['set-switch','disabledTools','Bad Name'],{defaults}),/tool names/);
 await assert.rejects(()=>command(kv,['set-switch','nope','x'],{defaults}),/set-switch/);
 await command(kv,['clear-switch','assistantOff']);
 assert.equal('assistantOff' in JSON.parse(await kv.get(SETTINGS_KEY)),false);
 await assert.rejects(()=>command(kv,['clear-switch','monthlyBudgetUsd']),/clear-switch/);
});

// --- Silence (stl00/Cardybara#529)
test('silence: zero turns in 3 hours after a busy week breaches; any turn is ok; a quiet or unreadable week is unknown',()=>{
 const busy={turns:168*10,repaired:0,fallbacks:0};// 10 turns per hour
 assert.equal(state(evaluate({recent:{turns:0},week:busy}),'silence'),'breach');
 assert.equal(state(evaluate({recent:{turns:1},week:busy}),'silence'),'ok');
 assert.equal(state(evaluate({recent:{turns:0},week:{turns:168*5,repaired:0,fallbacks:0}}),'silence'),'breach','exactly minHourlyTurns breaches');
 assert.equal(state(evaluate({recent:{turns:0},week:{turns:168*5-1,repaired:0,fallbacks:0}}),'silence'),'unknown','a quiet prior week never raises it');
 assert.equal(state(evaluate({recent:{turns:0},week:null}),'silence'),'unknown');
 assert.equal(state(evaluate({recent:null,week:busy}),'silence'),'unknown','unreadable metrics');
 assert.ok(evaluate({}).some(r=>r.signal==='silence'));
});
test('an invalid minHourlyTurns in settings is ignored and named',()=>{
 for(const bad of [0,-1,'5',NaN,1e6]){
  const {thresholds,invalid}=readThresholds({alerts:{minHourlyTurns:bad}});
  assert.equal(thresholds.minHourlyTurns,5);assert.deepEqual(invalid,['minHourlyTurns']);
 }
 const ok=readThresholds({alerts:{minHourlyTurns:20}});
 assert.equal(ok.thresholds.minHourlyTurns,20);assert.deepEqual(ok.invalid,[]);
 assert.equal(state(evaluate({recent:{turns:0},week:{turns:168*10,repaired:0,fallbacks:0}},ok.thresholds),'silence'),'unknown');
});
test('a silence breach opens one incident with aggregates only and the next healthy check closes it',async()=>{
 const env=await alertEnv(),w=world({hour:{turns:0,errors:0,repaired:0,fallbacks:0},recent:{turns:0},week:{turns:168*10,repaired:0,fallbacks:0}});
 const first=await run(env,w);
 assert.deepEqual(first.done,['silence:opened']);
 const [issue]=w.issues;
 assert.equal(issue.title,'Assistant alert: silence');assert.deepEqual(issue.labels,['agent-incident','P1']);
 assert.match(issue.body,/turnsLast3Hours: 0/);assert.match(issue.body,/priorWeekHourlyMean: 10/);assert.match(issue.body,/minHourlyTurns: 5/);
 assert.deepEqual((await run(env,w)).done,['silence:commented']);assert.equal(w.issues.length,1);
 w.recent={turns:12};
 assert.deepEqual((await run(env,w)).done,['silence:closed']);
 assert.equal(w.issues[0].state,'closed');assert.match(w.issues[0].comments.at(-1),/Healthy again/);
});
test('unreadable metrics leave silence unknown and do not open or close it',async()=>{
 const env=await alertEnv(),w=world({issues:[{number:3,state:'open',title:'Assistant alert: silence',labels:LABELS,comments:[]}]});w.failSql=true;
 assert.deepEqual((await run(env,w)).done,[]);assert.equal(w.issues[0].state,'open');
});

// --- push sender (#570)
const pushRuns=(runs,stuck,minAge)=>({runs,stuck,minAge});
test('push: an hour where every run left a reminder overdue by an hour breaches; a clear run or fresh age is ok',()=>{
 const rec={runs:12};
 assert.equal(state(evaluate({push:pushRuns(4,0,3600),pushRecent:rec}),'push'),'breach','exactly the threshold');
 assert.equal(state(evaluate({push:pushRuns(4,0,3599),pushRecent:rec}),'push'),'ok');
 assert.equal(state(evaluate({push:pushRuns(4,0,0),pushRecent:rec}),'push'),'ok','a run with nothing overdue clears the hour');
 assert.equal(state(evaluate({push:pushRuns(3,3,0),pushRecent:rec}),'push'),'breach','every run sent nothing and failed');
 assert.equal(state(evaluate({push:pushRuns(4,3,0),pushRecent:rec}),'push'),'ok','one run that did not fail');
 assert.equal(state(evaluate({push:pushRuns(4,0,null),pushRecent:rec}),'push'),'ok');
});
test('push: no runs, or an unreadable source, is unknown, not ok',()=>{
 assert.equal(state(evaluate({push:pushRuns(0,0,null),pushRecent:{runs:0}}),'push'),'unknown','no push points in 3 hours');
 assert.equal(state(evaluate({push:pushRuns(0,0,null),pushRecent:{runs:5}}),'push'),'unknown');
 assert.equal(state(evaluate({push:null,pushRecent:null}),'push'),'unknown');
 assert.equal(state(evaluate({}),'push'),'unknown');
});
test('push: pushOverdueHours is a threshold; an invalid value is ignored and named',()=>{
 assert.equal(DEFAULT_THRESHOLDS.pushOverdueHours,1);
 const {thresholds,invalid}=readThresholds({alerts:{pushOverdueHours:2}});
 assert.equal(thresholds.pushOverdueHours,2);assert.deepEqual(invalid,[]);
 assert.equal(state(evaluate({push:pushRuns(4,0,3600),pushRecent:{runs:12}},thresholds),'push'),'ok');
 assert.equal(state(evaluate({push:pushRuns(4,0,7200),pushRecent:{runs:12}},thresholds),'push'),'breach');
 for(const bad of [0,-1,'1',NaN,101])assert.deepEqual(readThresholds({alerts:{pushOverdueHours:bad}}).invalid,['pushOverdueHours']);
});
test('push: the docs list the same default as the code',async()=>{
 const {readFile}=await import('node:fs/promises');
 const docs=await readFile(new URL('../docs/GATEWAY.md',import.meta.url),'utf8');
 const example=JSON.parse(docs.match(/\{"alerts":\{[^\n`]*\}\}/)[0]).alerts;
 assert.deepEqual(example,DEFAULT_THRESHOLDS);
});
test('a push breach opens one incident with aggregates only; it is commented on, then closed by a healthy check',async()=>{
 const env=await alertEnv(),w=world({push:{runs:4,stuck:2,min_age:5400}});
 const first=await run(env,w);
 assert.deepEqual(first.done,['push:opened']);
 const [issue]=w.issues;
 assert.equal(issue.title,'Assistant alert: push');assert.deepEqual(issue.labels,['agent-incident','P1']);
 assert.match(issue.body,/runsLastHour: 4/);assert.match(issue.body,/smallestOldestOverdueMinutes: 90/);assert.match(issue.body,/thresholdMinutes: 60/);
 assert.ok(!/synthetic-(github|sql)-token|synthetic-account/.test(issue.body));
 assert.deepEqual((await run(env,w)).done,['push:commented']);assert.equal(w.issues.length,1);
 w.push={runs:4,stuck:0,min_age:0};
 assert.deepEqual((await run(env,w)).done,['push:closed']);
 assert.equal(w.issues[0].state,'closed');assert.match(w.issues[0].comments.at(-1),/Healthy again/);
});
test('push: silence of the sender neither opens nor closes an incident; an unreadable push query leaves other signals working',async()=>{
 const env=await alertEnv({spentUsd:8.5}),w=world({push:{runs:0,stuck:0,min_age:null},pushRecent:{runs:0},issues:[{number:7,state:'open',title:'Assistant alert: push',labels:LABELS,comments:[]}]});
 assert.deepEqual((await run(env,w)).done,['budget:opened'],'the open push incident is left alone');
 assert.equal(w.issues.find(i=>i.number===7).state,'open');
 const w2=world();const orig=w2.fetch;w2.fetch=async(url,init)=>init?.body===PUSH_SQL?new Response('x',{status:500}):orig(url,init);
 assert.deepEqual((await run(await alertEnv({spentUsd:8.5}),w2)).done,['budget:opened']);
});

// --- account and Plaid routes (#616), web push subscription routes (#625)
const acc=(requests,serverErrors,routes=[])=>({requests,serverErrors,routes});
test('accounts: 5 percent 5xx over the account and Plaid routes breaches; fewer than 20 requests is unknown',()=>{
 assert.equal(state(evaluate({accounts:acc(100,4)}),'accounts'),'ok');
 assert.equal(state(evaluate({accounts:acc(100,5)}),'accounts'),'breach');
 assert.equal(state(evaluate({accounts:acc(20,1)}),'accounts'),'breach');
 assert.equal(state(evaluate({accounts:acc(19,19)}),'accounts'),'unknown','too few requests to judge');
 assert.equal(state(evaluate({accounts:null}),'accounts'),'unknown');
 assert.equal(state(evaluate({}),'accounts'),'unknown');
});
test('accounts: thresholds are overridable, invalid values are ignored, and the docs list the defaults',()=>{
 assert.equal(DEFAULT_THRESHOLDS.accountErrorPercent,5);assert.equal(DEFAULT_THRESHOLDS.accountMinRequests,20);
 const {thresholds,invalid}=readThresholds({alerts:{accountErrorPercent:10,accountMinRequests:50}});
 assert.deepEqual(invalid,[]);
 assert.equal(state(evaluate({accounts:acc(100,9)},thresholds),'accounts'),'ok');
 assert.equal(state(evaluate({accounts:acc(40,40)},thresholds),'accounts'),'unknown');
 for(const bad of [0,-1,'5',NaN,101])assert.deepEqual(readThresholds({alerts:{accountErrorPercent:bad}}).invalid,['accountErrorPercent']);
});
test('accounts: a 5xx burst opens one incident with counts and route names only, comments, then closes on recovery',async()=>{
 const env=await alertEnv(),w=world({accounts:{requests:200,server_errors:30},accountRoutes:[{family:'account',name:'sync_push',server_errors:20},{family:'plaid',name:'refresh',server_errors:10},{family:'plaid',name:'user@example.com',server_errors:1}]});
 assert.deepEqual((await run(env,w)).done,['accounts:opened']);
 const [issue]=w.issues;
 assert.equal(issue.title,'Assistant alert: accounts');assert.deepEqual(issue.labels,['agent-incident','P1']);
 assert.match(issue.body,/serverErrorPercent: 15/);assert.match(issue.body,/requestsLastHour: 200/);assert.match(issue.body,/account\/sync_push=20, plaid\/refresh=10/);
 assert.ok(!/@|synthetic-(github|sql)-token|synthetic-account/.test(issue.body),'only fixed route names and counts');
 assert.deepEqual((await run(env,w)).done,['accounts:commented']);assert.equal(w.issues.length,1);
 w.accounts={requests:200,server_errors:2};w.accountRoutes=[];
 assert.deepEqual((await run(env,w)).done,['accounts:closed']);
 assert.equal(w.issues[0].state,'closed');assert.match(w.issues[0].comments.at(-1),/Healthy again/);
});
test('accounts: too few requests or an unreadable query leaves an open incident alone and other signals working',async()=>{
 const open=[{number:9,state:'open',title:'Assistant alert: accounts',labels:LABELS,comments:[]}];
 const w=world({accounts:{requests:3,server_errors:3},issues:open});
 assert.deepEqual((await run(await alertEnv(),w)).done,[]);assert.equal(w.issues[0].state,'open');
 const w2=world({issues:[{...open[0]}]});const orig=w2.fetch;w2.fetch=async(url,init)=>init?.body===ACCOUNTS_SQL?new Response('x',{status:500}):orig(url,init);
 assert.deepEqual((await run(await alertEnv({spentUsd:8.5}),w2)).done,['budget:opened']);assert.equal(w2.issues[0].state,'open');
});

test('accounts: 5xx on the web push subscription routes breaches and names the route; the sender signal is separate',async()=>{
 for(const q of [ACCOUNTS_SQL,ACCOUNTS_ROUTES_SQL])assert.match(q,/blob1 IN \('account', 'plaid', 'webpush'\)/);
 for(const q of [PUSH_SQL,PUSH_RECENT_SQL]){assert.match(q,/blob1 = 'push'/);assert.ok(!q.includes('webpush'));}
 const env=await alertEnv(),w=world({accounts:{requests:40,server_errors:12},accountRoutes:[{family:'webpush',name:'subscribe',server_errors:12}]});
 const r=await run(env,w);
 assert.deepEqual(r.done,['accounts:opened']);
 assert.equal(state(r.results,'push'),'ok','the sender stall signal is unchanged');
 const [issue]=w.issues;
 assert.equal(issue.title,'Assistant alert: accounts');
 assert.match(issue.body,/web push subscription routes/);assert.match(issue.body,/serverErrorPercent: 30/);assert.match(issue.body,/webpush\/subscribe=12/);
});


// --- longer windows for errors and accounts when the hour is too quiet (#773)
const quietHour={turns:3,errors:0,repaired:0,fallbacks:0};
const verdict=(results,signal)=>results.find(r=>r.signal===signal);
test('errors: an hour below minTurns is judged on 24 hours, then 7 days; all below is unknown',()=>{
 const long=(day,week)=>({'24h':day,'7d':week});
 const d=evaluate({hour:quietHour,errorsLonger:long({turns:40,errors:4},{turns:90,errors:4})});
 assert.equal(state(d,'errors'),'breach');assert.equal(verdict(d,'errors').window,'24h');
 assert.equal(verdict(d,'errors').figures.window,'24h');assert.equal(verdict(d,'errors').figures.turnsLast24Hours,40);
 const ok=evaluate({hour:quietHour,errorsLonger:long({turns:40,errors:1},{turns:90,errors:9})});
 assert.equal(state(ok,'errors'),'ok','the first window with enough turns decides, not the worst one');
 const w=evaluate({hour:quietHour,errorsLonger:long({turns:10,errors:0},{turns:31,errors:31})});
 assert.equal(state(w,'errors'),'breach');assert.equal(verdict(w,'errors').window,'7d');assert.equal(verdict(w,'errors').figures.turnsLast7Days,31);
 const none=evaluate({hour:quietHour,errorsLonger:long({turns:10,errors:10},{turns:19,errors:19})});
 assert.equal(state(none,'errors'),'unknown');assert.equal(verdict(none,'errors').window,undefined);
 assert.deepEqual(verdict(none,'errors').figures,{turnsLastHour:3,minTurns:20,turnsLast24Hours:10,turnsLast7Days:19});
 assert.equal(state(evaluate({hour:quietHour,errorsLonger:null}),'errors'),'unknown','unreadable longer windows');
 assert.equal(state(evaluate({hour:null,errorsLonger:long({turns:40,errors:40},{turns:90,errors:90})}),'errors'),'unknown','an unreadable hour is never skipped');
 // A busy hour still decides on its own; repair and fallback stay hourly.
 const busy=evaluate({hour:{turns:100,errors:4,repaired:0,fallbacks:0},errorsLonger:long({turns:400,errors:400},{turns:900,errors:900})});
 assert.equal(state(busy,'errors'),'ok');assert.equal(verdict(busy,'errors').window,'1h');assert.equal(verdict(busy,'errors').figures.turnsLastHour,100);
 const q=evaluate({hour:quietHour,week:{turns:1000,repaired:0,fallbacks:0},errorsLonger:long({turns:40,errors:0},{turns:90,errors:0})});
 assert.equal(state(q,'repair'),'unknown');assert.equal(state(q,'fallback'),'unknown');
});
test('accounts: an hour below accountMinRequests is judged on 24 hours, then 7 days; all below is unknown',()=>{
 const long=(day,week)=>({'24h':day,'7d':week});
 const d=evaluate({accounts:acc(2,0),accountsLonger:long(acc(30,3,[{route:'plaid/refresh',serverErrors:3}]),acc(60,3))});
 assert.equal(state(d,'accounts'),'breach');
 assert.deepEqual(verdict(d,'accounts').figures,{window:'24h',serverErrorPercent:10,thresholdPercent:5,requestsLast24Hours:30,serverErrorsLast24Hours:3,routesWithServerErrors:'plaid/refresh=3'});
 const w=evaluate({accounts:acc(2,0),accountsLonger:long(acc(10,0),acc(25,2))});
 assert.equal(state(w,'accounts'),'breach');assert.equal(verdict(w,'accounts').figures.window,'7d');assert.equal(verdict(w,'accounts').figures.requestsLast7Days,25);
 assert.equal(state(evaluate({accounts:acc(2,0),accountsLonger:long(acc(10,0),acc(25,1))}),'accounts'),'ok');
 const none=evaluate({accounts:acc(2,2),accountsLonger:long(acc(10,10),acc(19,19))});
 assert.equal(state(none,'accounts'),'unknown');assert.equal(verdict(none,'accounts').figures.requestsLast7Days,19);
 assert.equal(verdict(evaluate({accounts:acc(100,1),accountsLonger:long(acc(400,400),acc(900,900))}),'accounts').window,'1h');
});
test('the longer windows use the same turn and route conditions as the hour, over 24 and 168 hours',()=>{
 const where=q=>q.match(/WHERE (.*) AND timestamp/)[1];
 for(const [k,h] of [['24h',24],['7d',168]]){
  assert.equal(where(ERRORS_WINDOW_SQL[k]),where(HOUR_SQL),'same TURN condition');
  assert.match(ERRORS_WINDOW_SQL[k],new RegExp(`INTERVAL '${h}' HOUR FORMAT JSON$`));
  assert.match(ERRORS_WINDOW_SQL[k],/SUM\(_sample_interval\) AS turns, SUM\(_sample_interval \* IF\(blob6 != '', 1, 0\)\) AS errors/);
  assert.equal(ACCOUNTS_WINDOW_SQL[k],ACCOUNTS_SQL.replace("'1' HOUR",`'${h}' HOUR`));
  assert.equal(ACCOUNTS_ROUTES_WINDOW_SQL[k],ACCOUNTS_ROUTES_SQL.replace("'1' HOUR",`'${h}' HOUR`));
 }
});
test('the docs carry the longer-window SQL with the same TURN condition as the code',async()=>{
 const {readFile}=await import('node:fs/promises');
 const docs=(await readFile(new URL('../docs/GATEWAY.md',import.meta.url),'utf8')).replace(/\s+/g,' ');
 const flat=q=>q.replace(/ FORMAT JSON$/,'').replace(/\s+/g,' ');
 for(const k of ['24h','7d']){assert.ok(docs.includes(flat(ERRORS_WINDOW_SQL[k]).replace(/'(24|168)' HOUR/,"'<24 or 168>' HOUR")),'errors '+k);}
 assert.ok(docs.includes(flat(ACCOUNTS_WINDOW_SQL['24h']).replace(/'24' HOUR/,"'<24 or 168>' HOUR")),'accounts');
});
test('a breach decided on 7 days opens with its window and count, then comments once a day across hourly runs',async()=>{
 const env=await alertEnv(),w=world({hour:quietHour,errorsLonger:{'24h':{turns:5,errors:5},'7d':{turns:31,errors:31}}});
 assert.deepEqual((await run(env,w)).done,['errors:opened']);
 const [issue]=w.issues;
 assert.match(issue.body,/window: 7d/);assert.match(issue.body,/turnsLast7Days: 31/);assert.match(issue.body,/errorPercent: 100/);
 const done=[];
 for(let h=1;h<=48;h++){w.now=NOW+h*3600e3;done.push(...(await run(env,w)).done);}
 assert.deepEqual(done,['errors:commented','errors:commented'],'one comment per day, not 48');
 assert.equal(issue.comments.length,2);assert.match(issue.comments[0],/Still breached[\s\S]*window: 7d/);
 assert.ok(LONG_WINDOW_COMMENT_MS<=24*3600e3);
});
test('an hourly breach still comments every hour',async()=>{
 const env=await alertEnv(),w=world({hour:{turns:100,errors:10,repaired:0,fallbacks:0}});
 assert.deepEqual((await run(env,w)).done,['errors:opened']);
 w.now=NOW+3600e3;assert.deepEqual((await run(env,w)).done,['errors:commented']);
 w.now=NOW+2*3600e3;assert.deepEqual((await run(env,w)).done,['errors:commented']);
 assert.match(w.issues[0].body,/window: 1h/);assert.match(w.issues[0].body,/turnsLastHour: 100/);
});
test('a quiet hour does not close an incident opened on 7 days; a window with enough healthy turns does',async()=>{
 const env=await alertEnv(),w=world({hour:quietHour,accounts:{requests:2,server_errors:0},accountsLonger:{'24h':{requests:5,server_errors:0},'7d':{requests:25,server_errors:5}}});
 assert.deepEqual((await run(env,w)).done,['accounts:opened']);
 assert.match(w.issues[0].body,/window: 7d/);assert.match(w.issues[0].body,/requestsLast7Days: 25/);
 // A quiet, healthy hour: the hour and 24 hours are below the minimum and the 7 days still breach.
 w.now+=3600e3;assert.deepEqual((await run(env,w)).done,[]);assert.equal(w.issues[0].state,'open');
 // The 7 days fall below the minimum too: unknown, still open.
 w.now+=3600e3;w.accountsLonger={'24h':{requests:5,server_errors:0},'7d':{requests:12,server_errors:0}};
 assert.deepEqual((await run(env,w)).done,[]);assert.equal(w.issues[0].state,'open');
 // 24 hours with enough healthy requests decides and closes it.
 w.now+=3600e3;w.accountsLonger={'24h':{requests:30,server_errors:0},'7d':{requests:40,server_errors:1}};
 assert.deepEqual((await run(env,w)).done,['accounts:closed']);
 assert.match(w.issues[0].comments.at(-1),/Healthy again[\s\S]*window: 24h/);
});
test('an unreadable longer window leaves errors and accounts unknown when the hour is quiet, and other signals working',async()=>{
 const w=world({hour:quietHour,accounts:{requests:2,server_errors:0},issues:[{number:4,state:'open',title:'Assistant alert: errors',labels:LABELS,comments:[]}]});
 const orig=w.fetch,longQ=new Set([...Object.values(ERRORS_WINDOW_SQL),...Object.values(ACCOUNTS_WINDOW_SQL)]);
 w.fetch=async(url,init)=>longQ.has(init?.body)?new Response('x',{status:500}):orig(url,init);
 const logs=[],r=await run(await alertEnv({spentUsd:8.5}),w,logs);
 assert.deepEqual(r.done,['budget:opened']);assert.equal(state(r.results,'errors'),'unknown');assert.equal(state(r.results,'accounts'),'unknown');
 assert.ok(logs.some(l=>l.includes('errors_window_metrics_unreadable')));assert.ok(logs.some(l=>l.includes('accounts_window_metrics_unreadable')));
});

// --- Blind (#822): the check cannot read its sources.
const hourly=async(env,w,hours,from=0)=>{const done=[];for(let h=from;h<=hours;h++){w.now=NOW+h*3600e3;done.push(...(await run(env,w)).done);}return done;};
test('blind: a missing SQL token for 5 hours opens nothing; at 6 hours it opens once, then comments at most once a day',async()=>{
 assert.ok(SIGNALS.includes('blind'));assert.equal(DEFAULT_THRESHOLDS.blindHours,6);
 const env=await alertEnv({vars:{ANALYTICS_SQL_TOKEN:undefined}}),w=world();
 assert.deepEqual(await hourly(env,w,5),[],'5 hours blind is not yet a breach');
 assert.equal(await env.INVITES.get(BLIND_SINCE_KEY),new Date(NOW).toISOString(),'the streak start is kept');
 assert.deepEqual(await hourly(env,w,6,6),['blind:opened']);
 const [issue]=w.issues;
 assert.equal(issue.title,'Assistant alert: blind');assert.deepEqual(issue.labels,LABELS);
 assert.match(issue.body,/sources: sql_token_missing/);assert.match(issue.body,/blindHours: 6/);assert.match(issue.body,/could not read its sources/);
 assert.deepEqual(await hourly(env,w,6+48,7),['blind:commented','blind:commented'],'one comment per day, not 48');
 assert.ok(issue.comments.every(c=>/Still breached[\s\S]*sql_token_missing/.test(c)));
});
test('blind: every metrics query failing for 6 hours breaches; one readable run closes it and clears the KV key',async()=>{
 const env=await alertEnv(),w=world();w.failSql=true;const logs=[];
 assert.deepEqual(await hourly(env,w,6),['blind:opened']);
 assert.match(w.issues[0].body,/sources: metrics_unreadable/);
 w.failSql=false;w.now+=3600e3;
 const r=await run(env,w,logs);
 assert.deepEqual(r.done,['blind:closed']);assert.equal(state(r.results,'blind'),'ok');
 assert.equal(w.issues[0].state,'closed');assert.match(w.issues[0].comments.at(-1),/Healthy again/);
 assert.equal(await env.INVITES.get(BLIND_SINCE_KEY),null,'the streak key is cleared');
});
test('blind: a single failed query among readable ones is not blind',async()=>{
 const env=await alertEnv(),w=world(),orig=w.fetch;
 w.fetch=async(url,init)=>init?.body===PUSH_SQL?new Response('x',{status:500}):orig(url,init);
 for(let h=0;h<=8;h++){w.now=NOW+h*3600e3;const r=await run(env,w);assert.equal(state(r.results,'blind'),'ok');assert.deepEqual(r.done,[]);}
 assert.equal(await env.INVITES.get(BLIND_SINCE_KEY),null,'no streak was written');
});
test('blind: an unreadable ledger for 6 hours breaches and names it; the KV key is written once per streak',async()=>{
 const env=await alertEnv(),w=world();let puts=0;
 const kv=env.INVITES,put=kv.put.bind(kv);kv.put=async(k,...a)=>{if(k===BLIND_SINCE_KEY)puts++;return put(k,...a);};
 env.USAGE={idFromName:()=>({}),get:()=>({fetch:async()=>{throw Error('ledger down');}})};
 assert.deepEqual(await hourly(env,w,6),['blind:opened']);
 assert.match(w.issues[0].body,/sources: ledger_unreadable/);assert.equal(puts,1);
});
test('blind: KV get or put throwing leaves blind unknown and every other verdict unchanged',async()=>{
 const verdicts=r=>Object.fromEntries(r.results.filter(x=>x.signal!=='blind').map(x=>[x.signal,x.state]));
 const base=await run(await alertEnv({spentUsd:8.5,vars:{ANALYTICS_SQL_TOKEN:undefined}}),world());
 for(const op of ['get','put']){
  const env=await alertEnv({spentUsd:8.5,vars:{ANALYTICS_SQL_TOKEN:undefined}}),w=world(),logs=[];
  const kv=env.INVITES,orig=kv[op].bind(kv);kv[op]=async(k,...a)=>{if(k===BLIND_SINCE_KEY)throw Error('kv down');return orig(k,...a);};
  const r=await run(env,w,logs);
  assert.equal(state(r.results,'blind'),'unknown',op);
  assert.deepEqual(verdicts(r),verdicts(base),op);assert.deepEqual(r.done,base.done,op);
  assert.ok(logs.some(l=>l.includes('blind_state_unreadable')),op);
 }
});
test('blind: the incident body never holds a token or account value',async()=>{
 const token='synthetic-sql-token';
 const env=await alertEnv({vars:{CF_ACCOUNT_ID:undefined,ANALYTICS_SQL_TOKEN:token}}),w=world(),logs=[];
 for(let h=0;h<=30;h++){w.now=NOW+h*3600e3;await run(env,w,logs);}
 const text=w.issues.map(i=>i.body+i.comments.join('')).join('')+logs.join('');
 assert.match(w.issues[0].body,/sources: account_id_missing/);
 assert.ok(!text.includes(token)&&!/synthetic-(github|sql)-token|synthetic-account/.test(text));
});

// --- Repair and fallback over longer windows against a longer baseline (#823).
const turns=(n,repaired=0,fallbacks=0)=>({turns:n,repaired,fallbacks});
const rateLong=(day,week,month)=>({'24h':day,'7d':week,'28d':month});
const cb=(current,baseline)=>({current,baseline});
const busyBase=turns(1000,100,20);// means 10% and 2%
test('repair and fallback: a quiet hour is judged on 24h vs 7d, then 7d vs 28d, then 28d vs 84d; all below is unknown',()=>{
 const low=cb(turns(5,5,5),busyBase);
 const day=evaluate({hour:quietHour,week:busyBase,rateLonger:rateLong(cb(turns(40,8,0),busyBase),cb(turns(90,0,0),busyBase),cb(turns(200,0,0),busyBase))});
 assert.equal(state(day,'repair'),'breach');assert.equal(verdict(day,'repair').window,'24h');
 assert.deepEqual(verdict(day,'repair').figures,{window:'24h',ratePercent:20,baselineMeanPercent:10,multiple:2,turnsLast24Hours:40,turnsPrior7Days:1000});
 assert.equal(state(day,'fallback'),'ok','the first window with enough turns decides');
 const week=evaluate({hour:quietHour,rateLonger:rateLong(low,cb(turns(31,0,4),busyBase),cb(turns(200,0,0),busyBase))});
 assert.equal(state(week,'fallback'),'breach');assert.equal(verdict(week,'fallback').window,'7d');
 assert.equal(verdict(week,'fallback').figures.turnsLast7Days,31);assert.equal(verdict(week,'fallback').figures.turnsPrior28Days,1000);
 assert.equal(state(week,'repair'),'ok');
 const month=evaluate({hour:quietHour,rateLonger:rateLong(low,low,cb(turns(25,6,0),busyBase))});
 assert.equal(state(month,'repair'),'breach');assert.equal(verdict(month,'repair').window,'28d');
 assert.equal(verdict(month,'repair').figures.turnsLast28Days,25);assert.equal(verdict(month,'repair').figures.turnsPrior84Days,1000);
 const none=evaluate({hour:quietHour,rateLonger:rateLong(low,low,cb(turns(19,19,19),busyBase))});
 for(const s of ['repair','fallback']){
  assert.equal(state(none,s),'unknown');assert.equal(verdict(none,s).window,undefined);
  assert.deepEqual(verdict(none,s).figures,{turnsLastHour:3,minTurns:20,turnsLast24Hours:5,turnsLast7Days:5,turnsLast28Days:19});
 }
 assert.equal(state(evaluate({hour:quietHour,rateLonger:null}),'repair'),'unknown','unreadable longer windows');
 assert.equal(state(evaluate({hour:null,rateLonger:rateLong(cb(turns(40,40,40),busyBase),low,low)}),'repair'),'unknown','an unreadable hour is never skipped');
 // A busy hour still decides on its own against the prior week.
 const busy=evaluate({hour:turns(50,9,0),week:busyBase,rateLonger:rateLong(cb(turns(400,400,0),busyBase),low,low)});
 assert.equal(state(busy,'repair'),'ok');assert.equal(verdict(busy,'repair').window,'1h');
 assert.deepEqual(verdict(busy,'repair').figures,{window:'1h',ratePercent:18,weekMeanPercent:10,multiple:2,turnsLastHour:50,turnsPriorWeek:1000});
});
test('repair and fallback: a baseline below minTurns is unknown, not ok, on every window',()=>{
 const thin=turns(19,0,0);
 for(const [w,input] of [
  ['1h',{hour:turns(50,0,0),week:thin}],
  ['24h',{hour:quietHour,rateLonger:rateLong(cb(turns(40,0,0),thin),null,null)}],
  ['7d',{hour:quietHour,rateLonger:rateLong(cb(turns(5),busyBase),cb(turns(40,0,0),thin),null)}],
  ['28d',{hour:quietHour,rateLonger:rateLong(cb(turns(5),busyBase),cb(turns(5),busyBase),cb(turns(40,0,0),thin))}],
 ]){
  const r=evaluate(input);
  for(const s of ['repair','fallback']){assert.equal(state(r,s),'unknown',w+' '+s);assert.equal(verdict(r,s).window,w);}
 }
 const r=evaluate({hour:quietHour,rateLonger:rateLong(cb(turns(40,0,0),thin),null,null)});
 assert.deepEqual(verdict(r,'repair').figures,{window:'24h',turnsLast24Hours:40,minTurns:20,turnsPrior7Days:19});
});
test('repair and fallback: 2x the baseline and at least minRatePercent breaches on each window; a zero mean with one repair does not',()=>{
 const zero=turns(1000,0,0),low=cb(turns(5),busyBase);
 const ws=['24h','7d','28d'];
 // The windows before w are below minTurns, w has the turns; the ones after it are never read.
 const on=(w,c,b)=>({hour:quietHour,rateLonger:Object.fromEntries(ws.map((k,i)=>[k,i<ws.indexOf(w)?low:k===w?cb(c,b):null]))});
 for(const w of ws){
  assert.equal(state(evaluate(on(w,turns(100,20,0),busyBase)),'repair'),'breach',w+' 20% vs 10%');
  assert.equal(state(evaluate(on(w,turns(100,19,0),busyBase)),'repair'),'ok',w+' 19% vs 10%');
 }
 for(const w of ['24h','7d','28d']){
  assert.equal(state(evaluate(on(w,turns(100,0,4),busyBase)),'fallback'),'ok',w+' 4% is below the 5% floor');
  assert.equal(state(evaluate(on(w,turns(100,0,5),busyBase)),'fallback'),'breach',w+' 5% vs 2%');
  assert.equal(state(evaluate(on(w,turns(100,1,0),zero)),'repair'),'ok',w+' a zero mean: one repair is 1%, below the floor');
  assert.equal(state(evaluate(on(w,turns(100,5,0),zero)),'repair'),'breach',w+' a zero mean: 5% breaches');
 }
});
test('repair and fallback: every window query uses the same TURN condition as HOUR_SQL, over the issue\'s hours',()=>{
 assert.deepEqual(RATE_WINDOWS,['1h','24h','7d','28d']);
 const where=q=>q.match(/WHERE (.*?) AND timestamp/)[1];
 const select=q=>q.match(/^SELECT (.*) FROM/)[1];
 assert.equal(select(RATE_WINDOW_SQL['24h']),select(WEEK_SQL),'same aggregates as the hourly baseline');
 for(const [k,h,b] of [['24h',24,168],['7d',168,672],['28d',672,2016]]){
  for(const q of [RATE_WINDOW_SQL[k],RATE_BASELINE_SQL[k]]){assert.equal(where(q),where(HOUR_SQL),'same TURN condition '+k);assert.equal(select(q),select(WEEK_SQL));}
  assert.match(RATE_WINDOW_SQL[k],new RegExp(`AND timestamp > NOW\\(\\) - INTERVAL '${h}' HOUR FORMAT JSON$`));
  assert.match(RATE_BASELINE_SQL[k],new RegExp(`AND timestamp > NOW\\(\\) - INTERVAL '${h+b}' HOUR AND timestamp <= NOW\\(\\) - INTERVAL '${h}' HOUR FORMAT JSON$`));
 }
});
test('the docs carry the repair and fallback window SQL with the same TURN condition as the code',async()=>{
 const {readFile}=await import('node:fs/promises');
 const docs=(await readFile(new URL('../docs/GATEWAY.md',import.meta.url),'utf8')).replace(/\s+/g,' ');
 const flat=q=>q.replace(/ FORMAT JSON$/,'').replace(/\s+/g,' ');
 assert.ok(docs.includes(flat(RATE_WINDOW_SQL['24h']).replace("'24' HOUR","'<W>' HOUR")),'window');
 assert.ok(docs.includes(flat(RATE_BASELINE_SQL['24h']).replace("'192' HOUR","'<W + B>' HOUR").replace("<= NOW() - INTERVAL '24' HOUR","<= NOW() - INTERVAL '<W>' HOUR")),'baseline');
});
test('repair: a 7-day breach opens with its window, rate, mean and both counts, then comments once a day; a quiet hour does not close it',async()=>{
 const low=cb(turns(5),busyBase);
 const env=await alertEnv(),w=world({hour:quietHour,rateLonger:rateLong(low,cb(turns(40,12,0),busyBase),cb(turns(100,12,0),busyBase))});
 assert.deepEqual((await run(env,w)).done,['repair:opened']);
 const [issue]=w.issues;
 assert.equal(issue.title,'Assistant alert: repair');
 for(const re of [/window: 7d/,/ratePercent: 30/,/baselineMeanPercent: 10/,/turnsLast7Days: 40/,/turnsPrior28Days: 1000/])assert.match(issue.body,re);
 assert.ok(!/blob[0-9]|double[0-9]/.test(issue.body),'aggregates only');
 const done=[];
 for(let h=1;h<=48;h++){w.now=NOW+h*3600e3;done.push(...(await run(env,w)).done);}
 assert.deepEqual(done,['repair:commented','repair:commented'],'one comment per day, not 48');
 assert.match(issue.comments[0],/Still breached[\s\S]*window: 7d/);
 // Every window below the minimum: unknown, the incident stays open.
 w.now+=3600e3;w.rateLonger=rateLong(low,low,low);
 assert.deepEqual((await run(env,w)).done,[]);assert.equal(issue.state,'open');
 // A baseline too thin to judge: unknown, still open.
 w.now+=3600e3;w.rateLonger=rateLong(cb(turns(40,0,0),turns(3)),low,low);
 assert.deepEqual((await run(env,w)).done,[]);assert.equal(issue.state,'open');
 // A 24-hour window with enough healthy turns and a full baseline decides and closes it.
 w.now+=3600e3;w.rateLonger=rateLong(cb(turns(40,4,0),busyBase),low,low);
 assert.deepEqual((await run(env,w)).done,['repair:closed']);
 assert.match(issue.comments.at(-1),/Healthy again[\s\S]*window: 24h/);
});
test('an unreadable repair/fallback window leaves them unknown when the hour is quiet, and other signals working',async()=>{
 const w=world({hour:quietHour,issues:[{number:4,state:'open',title:'Assistant alert: repair',labels:LABELS,comments:[]}]});
 const orig=w.fetch,longQ=new Set([...Object.values(RATE_WINDOW_SQL),...Object.values(RATE_BASELINE_SQL)]);
 w.fetch=async(url,init)=>longQ.has(init?.body)?new Response('x',{status:500}):orig(url,init);
 const logs=[],r=await run(await alertEnv({spentUsd:8.5}),w,logs);
 assert.deepEqual(r.done,['budget:opened']);assert.equal(state(r.results,'repair'),'unknown');assert.equal(state(r.results,'fallback'),'unknown');
 assert.equal(state(r.results,'blind'),'ok','one failed query group is not blind');
 assert.ok(logs.some(l=>l.includes('rate_window_metrics_unreadable')));
});

// --- Purge (#844): the hourly purge of expired account rows.
const purgeOf=(recent,day)=>({recent,day:{runs:day.runs,capped:{sessions:0,email_codes:0,passkey_challenges:0,auth_limits:0,...day.capped}}});
test('purge: ok, breach on failed tables in every run of 3 hours, breach on one table capped in every run of 24 hours, unknown without points',()=>{
 assert.ok(SIGNALS.includes('purge'));
 const verdict=purge=>evaluate({purge}).find(r=>r.signal==='purge');
 assert.equal(verdict(purgeOf({runs:3,failedRuns:0},{runs:24})).state,'ok');
 // One failed run among three is not a breach; every run failing is.
 assert.equal(verdict(purgeOf({runs:3,failedRuns:2},{runs:24})).state,'ok');
 const failing=verdict(purgeOf({runs:3,failedRuns:3},{runs:24}));
 assert.equal(failing.state,'breach');assert.equal(failing.figures.runsWithFailedTablesLast3Hours,3);
 // A table at the cap in some runs is catching up; in every run of the day it is falling behind.
 assert.equal(verdict(purgeOf({runs:3,failedRuns:0},{runs:24,capped:{sessions:23,auth_limits:12}})).state,'ok');
 const capped=verdict(purgeOf({runs:3,failedRuns:0},{runs:24,capped:{sessions:24}}));
 assert.equal(capped.state,'breach');assert.equal(capped.figures.tablesCappedInEveryRunLast24Hours,'sessions');assert.equal(capped.figures.perTableCap,500);
 // Two tables each capped in some runs do not add up to one table capped in every run.
 assert.equal(verdict(purgeOf({runs:3,failedRuns:0},{runs:24,capped:{sessions:12,email_codes:12}})).state,'ok');
 // No purge points (before the deploy), or an unreadable query: unknown.
 assert.equal(verdict(purgeOf({runs:0,failedRuns:0},{runs:0})).state,'unknown');
 assert.equal(verdict(null).state,'unknown');
 assert.equal(evaluate({}).find(r=>r.signal==='purge').state,'unknown');
});
test('purge: a failing run opens an incident with counts and fixed table names only, and a healthy run closes it',async()=>{
 const env=await alertEnv(),w=world({purge:{runs:3,failed_runs:3}}),logs=[];
 assert.deepEqual((await run(env,w,logs)).done,['purge:opened']);
 const [issue]=w.issues;
 assert.equal(issue.title,'Assistant alert: purge');assert.deepEqual(issue.labels,LABELS);
 assert.match(issue.body,/hourly purge of expired account rows/);assert.match(issue.body,/runsWithFailedTablesLast3Hours: 3/);assert.match(issue.body,/tablesCappedInEveryRunLast24Hours: none/);
 assert.ok(!/blob[0-9]|double[0-9]|synthetic-/.test(issue.body),'aggregates only');
 w.purge={runs:3,failed_runs:0};w.now+=3600e3;
 assert.deepEqual((await run(env,w)).done,['purge:closed']);assert.equal(issue.state,'closed');
});
test('purge: a table capped in every run of the day opens an incident naming the table',async()=>{
 const env=await alertEnv(),w=world({purgeDay:{runs:24,capped_sessions:0,capped_email_codes:0,capped_passkey_challenges:0,capped_auth_limits:24}});
 assert.deepEqual((await run(env,w)).done,['purge:opened']);
 assert.match(w.issues[0].body,/tablesCappedInEveryRunLast24Hours: auth_limits/);
});
test('purge: no points or an unreadable purge query is unknown; it opens and closes nothing and is not blind on its own',async()=>{
 const issues=[{number:4,state:'open',title:'Assistant alert: purge',labels:LABELS,comments:[]}];
 const quiet=world({purge:{runs:0,failed_runs:0},purgeDay:{runs:0},issues});
 const r1=await run(await alertEnv(),quiet);
 assert.equal(state(r1.results,'purge'),'unknown');assert.deepEqual(r1.done,[]);assert.equal(issues[0].state,'open');
 const w=world({issues}),orig=w.fetch,logs=[];
 w.fetch=async(url,init)=>init?.body===PURGE_FAILED_SQL||init?.body===PURGE_CAPPED_SQL?new Response('x',{status:500}):orig(url,init);
 const r2=await run(await alertEnv(),w,logs);
 assert.equal(state(r2.results,'purge'),'unknown');assert.deepEqual(r2.done,[]);
 assert.equal(state(r2.results,'blind'),'ok','one failed query group is not blind');
 assert.ok(logs.some(l=>l.includes('purge_metrics_unreadable')));
});
test('blind: every metrics query but the purge one failing is not blind; all eight failing is',async()=>{
 const purgeQ=new Set([PURGE_FAILED_SQL,PURGE_CAPPED_SQL]);
 const env=await alertEnv(),w=world(),orig=w.fetch;
 w.fetch=async(url,init)=>url.includes('/analytics_engine/sql')&&!purgeQ.has(init?.body)?new Response('x',{status:500}):orig(url,init);
 for(let h=0;h<=8;h++){w.now=NOW+h*3600e3;const r=await run(env,w);assert.equal(state(r.results,'blind'),'ok');assert.equal(state(r.results,'purge'),'ok');}
 assert.equal(await env.INVITES.get(BLIND_SINCE_KEY),null,'no streak was written');
 // Only the purge query failing as well makes it blind.
 const env2=await alertEnv(),w2=world();w2.failSql=true;
 const r=await run(env2,w2);assert.equal(state(r.results,'blind'),'unknown');assert.match(r.results.find(x=>x.signal==='blind').figures.sources,/metrics_unreadable/);
});

// --- Mail (#860): month-to-date sign-in code mails against the included Email Sending quota.
test('mail: below the threshold is ok, at or above it breaches, a missing row or an unreadable query is unknown',()=>{
 assert.ok(SIGNALS.includes('mail'));
 assert.equal(DEFAULT_THRESHOLDS.mailMonthlyPercent,80);assert.equal(DEFAULT_THRESHOLDS.mailMonthlyIncluded,3000);
 const verdict=(mail,t)=>evaluate({mail},t).find(r=>r.signal==='mail');
 assert.equal(verdict({mails:2399,month:'2026-11'}).state,'ok');
 const at=verdict({mails:2400,month:'2026-11'});
 assert.equal(at.state,'breach');assert.equal(at.figures.usedPercent,80);assert.equal(at.figures.mailsMonthToDate,2400);assert.equal(at.figures.includedPerMonth,3000);
 assert.equal(verdict({mails:3500,month:'2026-11'}).state,'breach');
 assert.equal(verdict({mails:null,month:'2026-11'}).state,'unknown','missing row');
 assert.equal(verdict(null).state,'unknown','unreadable');
 assert.equal(evaluate({}).find(r=>r.signal==='mail').state,'unknown');
 // Overridable like the others; the included count may be larger than 100.
 const {thresholds,invalid}=readThresholds({alerts:{mailMonthlyPercent:50,mailMonthlyIncluded:10000}});
 assert.deepEqual(invalid,[]);assert.equal(thresholds.mailMonthlyIncluded,10000);
 assert.equal(verdict({mails:5000,month:'2026-11'},thresholds).state,'breach');assert.equal(verdict({mails:4999,month:'2026-11'},thresholds).state,'ok');
 for(const bad of [0,-1,'3000',NaN,100001])assert.deepEqual(readThresholds({alerts:{mailMonthlyIncluded:bad}}).invalid,['mailMonthlyIncluded']);
 for(const bad of [0,101])assert.deepEqual(readThresholds({alerts:{mailMonthlyPercent:bad}}).invalid,['mailMonthlyPercent']);
});
test('mail: the query sums account points from the start of the UTC calendar month',()=>{
 assert.deepEqual(monthOf(Date.parse('2026-12-01T00:30:00Z')),{month:'2026-12',start:Date.parse('2026-12-01T00:00:00Z')});
 assert.equal(mailSql(Date.parse('2026-11-30T23:59:00Z')),"SELECT SUM(_sample_interval * double3) AS mails FROM cardybara_agent_metrics WHERE blob1 = 'account' AND timestamp >= toDateTime('2026-11-01 00:00:00') FORMAT JSON");
});
test('mail: a breach opens an incident with counts only and a month back under the threshold closes it; a missing row is unknown and not blind',async()=>{
 const env=await alertEnv(),w=world({mail:{mails:2500}});
 assert.deepEqual((await run(env,w)).done,['mail:opened']);
 const [issue]=w.issues;
 assert.equal(issue.title,'Assistant alert: mail');
 assert.match(issue.body,/mailsMonthToDate: 2500/);assert.match(issue.body,/usedPercent: 83.33/);assert.match(issue.body,/month: 2026-11/);
 assert.ok(!/@|blob[0-9]|double[0-9]|synthetic-/.test(issue.body),'aggregates only');
 w.mail={mails:10};w.now+=3600e3;
 assert.deepEqual((await run(env,w)).done,['mail:closed']);
 const empty=world({mail:null}),r=await run(await alertEnv(),empty);
 assert.equal(state(r.results,'mail'),'unknown');assert.equal(state(r.results,'blind'),'ok');
 const bad=world(),orig=bad.fetch,logs=[];
 bad.fetch=async(url,init)=>init?.body===mailSql(bad.now)?new Response('x',{status:500}):orig(url,init);
 const r2=await run(await alertEnv(),bad,logs);
 assert.equal(state(r2.results,'mail'),'unknown');assert.equal(state(r2.results,'blind'),'ok','one failed query group is not blind');
 assert.ok(logs.some(l=>l.includes('mail_metrics_unreadable')));
});
test('blind: every metrics query but the mail one failing is not blind',async()=>{
 const env=await alertEnv(),w=world(),orig=w.fetch;
 w.fetch=async(url,init)=>url.includes('/analytics_engine/sql')&&init?.body!==mailSql(w.now)?new Response('x',{status:500}):orig(url,init);
 const r=await run(env,w);assert.equal(state(r.results,'blind'),'ok');assert.equal(state(r.results,'mail'),'ok');
});

// --- Plaid slots (#861): Items held against the plan's Item limit, and plaid_limit refusals.
const items=(byStatus,other=0)=>({held:Object.values(byStatus).reduce((a,b)=>a+b,0)+other,byStatus:{ok:0,login_required:0,pending_disconnect:0,error:0,revoked:0,...byStatus},other});
test('plaid_slots: under the threshold ok, at or above it breach, a recent plaid_limit refusal breach, no count unknown',()=>{
 assert.ok(SIGNALS.includes('plaid_slots'));
 assert.equal(DEFAULT_THRESHOLDS.plaidSlotsPercent,80);assert.equal(DEFAULT_THRESHOLDS.plaidItemLimit,20);
 const verdict=(plaid,t)=>evaluate({plaid},t).find(r=>r.signal==='plaid_slots');
 const under=verdict({items:items({ok:14,login_required:1}),refusals:0});
 assert.equal(under.state,'ok');assert.equal(under.figures.itemsHeld,15);assert.equal(under.figures.usedPercent,75);
 assert.equal(under.figures.itemsByStatus,'ok 14, login_required 1, pending_disconnect 0, error 0, revoked 0');
 const at=verdict({items:items({ok:12,login_required:2,error:1,revoked:1}),refusals:0});
 assert.equal(at.state,'breach');assert.equal(at.figures.itemsHeld,16);assert.equal(at.figures.usedPercent,80);
 assert.equal(verdict({items:items({ok:20}),refusals:0}).state,'breach');
 // The trial may count removed Items: a refusal breaches even with few Items held.
 const refused=verdict({items:items({ok:3}),refusals:1});
 assert.equal(refused.state,'breach');assert.equal(refused.figures.plaidLimitRefusalsLast24Hours,1);
 // No DB, no Plaid keys, or an unreadable count: unknown, even with a refusal.
 assert.equal(verdict({items:null,refusals:0}).state,'unknown');
 assert.equal(verdict({items:null,refusals:2}).state,'unknown');
 assert.equal(verdict(null).state,'unknown');
 assert.equal(evaluate({}).find(r=>r.signal==='plaid_slots').state,'unknown');
 // Under the threshold with the refusal query unreadable: unknown; at or above it: still a breach.
 assert.equal(verdict({items:items({ok:3}),refusals:null}).state,'unknown');
 assert.equal(verdict({items:items({ok:18}),refusals:null}).state,'breach');
 // Overridable like the others; an upgraded plan may allow more than 100 Items.
 const {thresholds,invalid}=readThresholds({alerts:{plaidItemLimit:200,plaidSlotsPercent:90}});
 assert.deepEqual(invalid,[]);
 assert.equal(verdict({items:items({ok:179}),refusals:0},thresholds).state,'ok');assert.equal(verdict({items:items({ok:180}),refusals:0},thresholds).state,'breach');
 for(const bad of [0,-1,'20',100001])assert.deepEqual(readThresholds({alerts:{plaidItemLimit:bad}}).invalid,['plaidItemLimit']);
 for(const bad of [0,101])assert.deepEqual(readThresholds({alerts:{plaidSlotsPercent:bad}}).invalid,['plaidSlotsPercent']);
});
test('plaid_slots: the refusal query reads Plaid points with the plaid_limit code over the last 24 hours',()=>{
 assert.match(PLAID_LIMIT_SQL,/blob1 = 'plaid' AND blob3 = 'plaid_limit' AND timestamp > NOW\(\) - INTERVAL '24' HOUR/);
 assert.match(PLAID_LIMIT_SQL,/SUM\(_sample_interval\)/);
});

const PLAID_MIGRATION=['0001_accounts','0002_passkeys','0003_plaid','0004_plaid_created'].map(f=>readFileSync(new URL(`../gateway/migrations/${f}.sql`,import.meta.url),'utf8')).join('\n');
const SYN_USER='u_synthetic_0861',SYN_INST='Synthetic Bank 0861';
async function plaidDb(statuses){
 const db=memoryD1();await db.exec(PLAID_MIGRATION);
 let i=0;
 for(const status of statuses){
  i++;
  await db.prepare('INSERT INTO plaid_items (item_id, user_id, access_token_enc, institution_id, institution_name, account_keys, cursor, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
   .bind(`item_synthetic_${i}`,SYN_USER,'v1.synthetic.sealed','ins_synthetic_0861',SYN_INST,'[]','',status,1700000000).run();
 }
 return db;
}
const PLAID_KEYS={PLAID_CLIENT_ID:'synthetic-plaid-client',PLAID_SECRET:'synthetic-plaid-secret'};
const IDENTIFIERS=/item_synthetic|u_synthetic|Synthetic Bank|ins_synthetic|synthetic-plaid|v1\.synthetic/;
test('plaid_slots: the D1 count returns only status names and numbers',async()=>{
 const db=await plaidDb([...Array(13).fill('ok'),'login_required','login_required','error','revoked','pending_disconnect']);
 const rows=(await db.prepare(ITEM_COUNTS_SQL).all()).results;
 for(const r of rows){assert.deepEqual(Object.keys(r).sort(),['n','status']);assert.equal(typeof r.n,'number');}
 assert.ok(!IDENTIFIERS.test(JSON.stringify(rows)));
 const counted=await countItems({DB:db});
 assert.deepEqual(counted,{held:18,byStatus:{ok:13,login_required:2,pending_disconnect:1,error:1,revoked:1},other:0,created:0,before:0,used:18});
 // An unexpected stored status is counted as other, never echoed.
 await db.prepare('UPDATE plaid_items SET status = ? WHERE item_id = ?').bind('Synthetic Bank 0861 weird',`item_synthetic_1`).run();
 const other=await countItems({DB:db});
 assert.equal(other.other,1);assert.equal(other.held,18);assert.ok(!IDENTIFIERS.test(JSON.stringify(other)));
 // The same statement on real SQLite, where available.
 let DatabaseSync;try{({DatabaseSync}=await import('node:sqlite'));}catch{return;}
 const sqlite=new DatabaseSync(':memory:');sqlite.exec(PLAID_MIGRATION);
 sqlite.prepare('INSERT INTO plaid_items (item_id, user_id, access_token_enc, institution_id, institution_name, account_keys, cursor, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run('item_synthetic_a',SYN_USER,'x','ins_synthetic_0861',SYN_INST,'[]','','ok',1);
 sqlite.prepare('INSERT INTO plaid_items (item_id, user_id, access_token_enc, institution_id, institution_name, account_keys, cursor, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run('item_synthetic_b',SYN_USER,'x','ins_synthetic_0861',SYN_INST,'[]','','error',1);
 const real={prepare:sql=>{const st=sqlite.prepare(sql);return {all:async()=>({results:st.all().map(r=>({...r}))})};}};
 assert.deepEqual(await countItems({DB:real}),{held:2,byStatus:{ok:1,login_required:0,pending_disconnect:0,error:1,revoked:0},other:0,created:0,before:0,used:2});
 // Items created count even after removal; the real statement counts the created table.
 sqlite.prepare('INSERT INTO plaid_items_created (id, created_at) VALUES (?, ?)').run('c1',1);
 sqlite.prepare('INSERT INTO plaid_items_created (id, created_at) VALUES (?, ?)').run('c2',1);
 sqlite.prepare('INSERT INTO plaid_items_created (id, created_at) VALUES (?, ?)').run('c3',1);
 assert.equal((await countItems({DB:real},{before:4})).used,7);
});
test('plaid_slots: a breach opens an incident with counts only, and freeing slots closes it; no DB or no Plaid keys is unknown',async()=>{
 const db=await plaidDb([...Array(15).fill('ok'),'login_required']);
 const env=await alertEnv();Object.assign(env,{DB:db,...PLAID_KEYS});
 const w=world(),logs=[];
 assert.deepEqual((await run(env,w,logs)).done,['plaid_slots:opened']);
 const [issue]=w.issues;
 assert.equal(issue.title,'Assistant alert: plaid_slots');assert.deepEqual(issue.labels,LABELS);
 assert.match(issue.body,/itemsHeld: 16/);assert.match(issue.body,/usedPercent: 80/);assert.match(issue.body,/itemLimit: 20/);
 assert.match(issue.body,/itemsByStatus: ok 15, login_required 1, pending_disconnect 0, error 0, revoked 0/);
 assert.match(issue.body,/plaidLimitRefusalsLast24Hours: 0/);assert.match(issue.body,/itemsUsed: 16/);assert.match(issue.body,/removed ones included/);
 assert.ok(!IDENTIFIERS.test(issue.body+logs.join('')),'no item id, user id, institution or key');
 assert.ok(!/blob[0-9]|double[0-9]/.test(issue.body));
 // Two test users disconnect: back under 80%.
 await db.prepare('DELETE FROM plaid_items WHERE item_id = ?').bind('item_synthetic_1').run();
 await db.prepare('DELETE FROM plaid_items WHERE item_id = ?').bind('item_synthetic_2').run();
 w.now+=3600e3;
 assert.deepEqual((await run(env,w)).done,['plaid_slots:closed']);assert.equal(issue.state,'closed');
 // A refusal in the last 24 hours opens it again with few Items held.
 w.plaidLimit={refusals:2};w.now+=3600e3;
 assert.deepEqual((await run(env,w)).done,['plaid_slots:opened']);assert.match(w.issues[1].body,/plaidLimitRefusalsLast24Hours: 2/);
 // No DB, or no Plaid keys: unknown, nothing opened, not blind.
 const noDb=await alertEnv();Object.assign(noDb,PLAID_KEYS);
 const r1=await run(noDb,world({plaidLimit:{refusals:3}}));
 assert.equal(state(r1.results,'plaid_slots'),'unknown');assert.deepEqual(r1.done,[]);assert.equal(state(r1.results,'blind'),'ok');
 const noKeys=await alertEnv();noKeys.DB=db;
 assert.equal(state((await run(noKeys,world())).results,'plaid_slots'),'unknown');
 // A count that fails: unknown and logged.
 const broken=await alertEnv(),logs2=[];Object.assign(broken,PLAID_KEYS,{DB:{prepare:()=>({all:async()=>{throw Error('d1 down');}})}});
 assert.equal(state((await run(broken,world(),logs2)).results,'plaid_slots'),'unknown');assert.ok(logs2.some(l=>l.includes('plaid_items_unreadable')));
});
test('plaid_slots: an unreadable refusal query is logged and is one failed group, not blind',async()=>{
 const env=await alertEnv();Object.assign(env,{DB:await plaidDb(['ok','ok']),...PLAID_KEYS});
 const w=world(),orig=w.fetch,logs=[];
 w.fetch=async(url,init)=>init?.body===PLAID_LIMIT_SQL?new Response('x',{status:500}):orig(url,init);
 const r=await run(env,w,logs);
 assert.equal(state(r.results,'plaid_slots'),'unknown');assert.equal(state(r.results,'blind'),'ok');
 assert.ok(logs.some(l=>l.includes('plaid_limit_metrics_unreadable')));
});

// --- Latency (#901): p95 of duration_ms against the p95 of its baseline, with the quiet-hour windows of repair/fallback.
const lat=(turns,p95)=>({turns,p95});
const latWorld=(rows={})=>Object.fromEntries(LATENCY_WINDOWS.map(k=>[k,rows[k]===undefined?{current:lat(5,1000),baseline:lat(500,4000)}:rows[k]]));
const latVerdict=(latency,t)=>evaluate({latency},t).find(r=>r.signal==='latency');
test('latency: defaults, signal and thresholds from KV settings.alerts',()=>{
 assert.ok(SIGNALS.includes('latency'));
 assert.deepEqual(LATENCY_WINDOWS,['1h','24h','7d']);
 assert.equal(DEFAULT_THRESHOLDS.latencyP95FloorMs,15000);assert.equal(DEFAULT_THRESHOLDS.latencyP95Ratio,1.5);assert.equal(DEFAULT_THRESHOLDS.minTurns,20);
 const {thresholds,invalid}=readThresholds({alerts:{latencyP95FloorMs:120000,latencyP95Ratio:2}});
 assert.equal(thresholds.latencyP95FloorMs,120000);assert.equal(thresholds.latencyP95Ratio,2);assert.deepEqual(invalid,[]);
 assert.deepEqual(readThresholds({alerts:{latencyP95FloorMs:600001,latencyP95Ratio:-1}}).invalid.sort(),['latencyP95FloorMs','latencyP95Ratio']);
});
test('latency: a slow busy hour breaches; above the floor but within the ratio, or within the ratio but below the floor, stays ok',()=>{
 const slow=latVerdict(latWorld({'1h':{current:lat(40,24000),baseline:lat(800,8000)}}));
 assert.equal(slow.state,'breach');assert.equal(slow.window,'1h');
 assert.deepEqual(slow.figures,{window:'1h',p95Ms:24000,baselineP95Ms:8000,floorMs:15000,ratio:1.5,turnsLastHour:40,turnsPriorWeek:800});
 // Baseline-normal: slow in absolute terms, but the baseline was as slow.
 assert.equal(latVerdict(latWorld({'1h':{current:lat(40,24000),baseline:lat(800,20000)}})).state,'ok');
 // Three times the baseline but still a quick answer: the floor keeps it ok.
 assert.equal(latVerdict(latWorld({'1h':{current:lat(40,12000),baseline:lat(800,4000)}})).state,'ok');
 // Exactly at both thresholds breaches.
 assert.equal(latVerdict(latWorld({'1h':{current:lat(20,15000),baseline:lat(20,10000)}})).state,'breach');
 // Thresholds from settings apply.
 assert.equal(latVerdict(latWorld({'1h':{current:lat(40,24000),baseline:lat(800,8000)}}),{...DEFAULT_THRESHOLDS,latencyP95Ratio:4}).state,'ok');
});
test('latency: a quiet hour is judged on 24 hours, then 7 days, with the window named',()=>{
 const day=latVerdict(latWorld({'24h':{current:lat(30,30000),baseline:lat(200,9000)}}));
 assert.equal(day.state,'breach');assert.equal(day.window,'24h');
 assert.deepEqual(day.figures,{window:'24h',p95Ms:30000,baselineP95Ms:9000,floorMs:15000,ratio:1.5,turnsLast24Hours:30,turnsPrior7Days:200});
 const week=latVerdict(latWorld({'24h':{current:lat(8,90000),baseline:lat(200,9000)},'7d':{current:lat(60,18000),baseline:lat(300,6000)}}));
 assert.equal(week.state,'breach');assert.equal(week.figures.turnsLast7Days,60);assert.equal(week.figures.turnsPrior28Days,300);
 // A busy hour decides on its own, even when a longer window would breach.
 assert.equal(latVerdict(latWorld({'1h':{current:lat(25,5000),baseline:lat(500,4000)},'24h':{current:lat(300,90000),baseline:lat(500,4000)}})).window,'1h');
});
test('latency: too few turns in every window, or in the chosen baseline, or no p95, is unknown, never ok',()=>{
 const none=latVerdict(latWorld({'24h':{current:lat(19,90000),baseline:lat(500,1000)},'7d':{current:lat(19,90000),baseline:lat(500,1000)}}));
 assert.equal(none.state,'unknown');assert.deepEqual(none.figures,{turnsLastHour:5,minTurns:20,turnsLast24Hours:19,turnsLast7Days:19});
 const thinBase=latVerdict(latWorld({'1h':{current:lat(40,90000),baseline:lat(19,1000)}}));
 assert.equal(thinBase.state,'unknown');assert.equal(thinBase.window,'1h');assert.equal(thinBase.figures.turnsPriorWeek,19);
 assert.equal(latVerdict(latWorld({'1h':{current:lat(40,null),baseline:lat(500,1000)}})).state,'unknown','no p95');
 assert.equal(latVerdict(null).state,'unknown','unreadable');
 assert.equal(latVerdict(latWorld({'1h':null})).state,'unknown','an unreadable hour is never skipped');
});
test('latency: every window query is the TURN condition of HOUR_SQL with a weighted p95 of double7, over the issue\'s hours',()=>{
 const where=q=>q.match(/WHERE (.*?) AND timestamp/)[1];
 for(const [k,h,b] of [['1h',1,168],['24h',24,168],['7d',168,672]]){
  for(const q of [LATENCY_SQL[k],LATENCY_BASELINE_SQL[k]]){assert.equal(where(q),where(HOUR_SQL),'same TURN condition '+k);assert.match(q,/^SELECT SUM\(_sample_interval\) AS turns, quantileWeighted\(0\.95, double7, _sample_interval\) AS p95 FROM cardybara_agent_metrics /);}
  assert.match(LATENCY_SQL[k],new RegExp(`AND timestamp > NOW\\(\\) - INTERVAL '${h}' HOUR FORMAT JSON$`));
  assert.match(LATENCY_BASELINE_SQL[k],new RegExp(`AND timestamp > NOW\\(\\) - INTERVAL '${h+b}' HOUR AND timestamp <= NOW\\(\\) - INTERVAL '${h}' HOUR FORMAT JSON$`));
 }
 // The hourly baseline is the same 7 days before the hour as WEEK_SQL.
 assert.equal(LATENCY_BASELINE_SQL['1h'].match(/timestamp > .*$/)[0],WEEK_SQL.match(/timestamp > .*$/)[0]);
});
test('latency: the docs carry the window SQL and the thresholds',async()=>{
 const docs=readFileSync(new URL('../docs/GATEWAY.md',import.meta.url),'utf8').replace(/\s+/g,' ');
 const flat=q=>q.replace(/ FORMAT JSON$/,'').replace(/\s+/g,' ');
 assert.ok(docs.includes(flat(LATENCY_SQL['24h']).replace("'24' HOUR","'<W>' HOUR")),'window');
 assert.ok(docs.includes(flat(LATENCY_BASELINE_SQL['24h']).replace("'192' HOUR","'<W + B>' HOUR").replace("<= NOW() - INTERVAL '24' HOUR","<= NOW() - INTERVAL '<W>' HOUR")),'baseline');
 for(const k of Object.keys(DEFAULT_THRESHOLDS))assert.ok(docs.includes(`"${k}":${DEFAULT_THRESHOLDS[k]}`),'settings.alerts example names '+k);
});
test('latency: a 24-hour breach opens an aggregates-only incident, comments once a day, and a quiet hour does not close it',async()=>{
 const env=await alertEnv(),w=world({latency:latWorld({'24h':{current:lat(30,30000),baseline:lat(200,9000)}})});
 const r=await run(env,w);
 assert.deepEqual(r.done,['latency:opened']);
 const [issue]=w.issues;
 assert.equal(issue.title,'Assistant alert: latency');
 assert.match(issue.body,/window: 24h/);assert.match(issue.body,/p95Ms: 30000/);assert.match(issue.body,/baselineP95Ms: 9000/);assert.match(issue.body,/turnsLast24Hours: 30/);
 assert.ok(!/blob[0-9]|double[0-9]|synthetic/.test(issue.body),'aggregates only');
 w.now+=3600e3;assert.deepEqual((await run(env,w)).done,[],'a 24-hour window comments at most once a day');
 w.now+=LONG_WINDOW_COMMENT_MS;assert.deepEqual((await run(env,w)).done,['latency:commented']);
 w.now+=3600e3;w.latency=latWorld({'24h':{current:lat(3,30000),baseline:lat(200,9000)},'7d':{current:lat(10,1000),baseline:lat(200,1000)}});
 assert.deepEqual((await run(env,w)).done,[],'unknown neither closes nor comments');assert.equal(issue.state,'open');
 w.now+=3600e3;w.latency=latWorld({'1h':{current:lat(40,5000),baseline:lat(500,4000)}});
 assert.deepEqual((await run(env,w)).done,['latency:closed']);assert.match(issue.comments.at(-1),/Healthy again/);
});
test('latency: an unreadable latency query is unknown, logged, and one failed group, not blind; every query failing is blind',async()=>{
 const issues=[{number:9,state:'open',title:'Assistant alert: latency',labels:LABELS,comments:[]}];
 const w=world({issues}),orig=w.fetch,logs=[],latQ=new Set([...Object.values(LATENCY_SQL),...Object.values(LATENCY_BASELINE_SQL)]);
 w.fetch=async(url,init)=>latQ.has(init?.body)?new Response('x',{status:500}):orig(url,init);
 const r=await run(await alertEnv(),w,logs);
 assert.equal(state(r.results,'latency'),'unknown');assert.equal(state(r.results,'blind'),'ok');assert.deepEqual(r.done,[]);assert.equal(issues[0].state,'open');
 assert.ok(logs.some(l=>l.includes('latency_metrics_unreadable')));
 // Only the latency group readable is not blind; all ten groups failing is.
 const w2=world(),orig2=w2.fetch;
 w2.fetch=async(url,init)=>url.includes('/analytics_engine/sql')&&!latQ.has(init?.body)?new Response('x',{status:500}):orig2(url,init);
 assert.equal(state((await run(await alertEnv(),w2)).results,'blind'),'ok');
 const w3=world();w3.failSql=true;
 const r3=await run(await alertEnv(),w3);
 assert.equal(state(r3.results,'latency'),'unknown');assert.match(r3.results.find(x=>x.signal==='blind').figures.sources,/metrics_unreadable/);
});

// --- Abuse (#916): refusal codes of the last hour that point at guessing, flooding or forged webhooks.
const abuseRows=(codes={},webhook=0)=>[...Object.entries(codes).map(([code,n])=>({family:'account',code,n})),...(webhook?[{family:'plaid',code:'webhook_invalid',n:webhook}]:[])];
const abuseRun=async(rows,{settings}={})=>{const env=await alertEnv({settings}),w=world({abuseRows:rows}),logs=[],r=await run(env,w,logs);return {env,w,logs,r,v:r.results.find(x=>x.signal==='abuse')};};
test('abuse: below the threshold ok, at it breach, one webhook_invalid alone breach, no rows ok',async()=>{
 assert.ok(SIGNALS.includes('abuse'));assert.equal(DEFAULT_THRESHOLDS.abuseHourly,50);
 assert.match(ABUSE_SQL,/blob1 = 'account' AND blob3 IN \('invalid_credentials', 'code_invalid', 'account_locked', 'too_many_codes', 'rate_limited'\)/);
 assert.match(ABUSE_SQL,/blob1 = 'plaid' AND blob3 = 'webhook_invalid'/);
 assert.match(ABUSE_SQL,/SUM\(_sample_interval\)/);assert.match(ABUSE_SQL,/INTERVAL '1' HOUR/);
 const under=(await abuseRun(abuseRows({invalid_credentials:30,code_invalid:19}))).v;
 assert.equal(under.state,'ok');assert.equal(under.figures.accountRefusalsLastHour,49);
 const at=(await abuseRun(abuseRows({invalid_credentials:30,code_invalid:10,rate_limited:10}))).v;
 assert.equal(at.state,'breach');assert.equal(at.figures.accountRefusalsLastHour,50);assert.equal(at.figures.rate_limited,10);
 assert.equal((await abuseRun(abuseRows({},1))).v.state,'breach');
 assert.equal((await abuseRun([])).v.state,'ok');
 // Other codes and families never count.
 assert.equal((await abuseRun([{family:'account',code:'weak_password',n:500},{family:'plaid',code:'invalid_credentials',n:500},{family:'webpush',code:'webhook_invalid',n:5}])).v.state,'ok');
});
test('abuse: a breach opens one incident whose body holds only numbers and fixed ACCOUNT_ERRORS codes',async()=>{
 const {ACCOUNT_ERRORS}=await import('../gateway/src/metrics.js');
 const {w,r}=await abuseRun(abuseRows({invalid_credentials:40,account_locked:12},2));
 assert.deepEqual(r.done,['abuse:opened']);
 const body=w.issues[0].body,lines=body.split('\n').filter(l=>l.startsWith('- '));
 for(const l of lines){
  const m=l.match(/^- ([A-Za-z_]+): (\d+(?:\.\d+)?)$/);assert.ok(m,'numbers only: '+l);
  assert.ok(['accountRefusalsLastHour','thresholdPerHour'].includes(m[1])||ACCOUNT_ERRORS.includes(m[1]),'fixed name: '+m[1]);
 }
 for(const c of [...ABUSE_CODES,'webhook_invalid'])assert.ok(lines.some(l=>l.startsWith('- '+c+': ')),c);
 assert.match(body,/invalid_credentials: 40/);assert.match(body,/webhook_invalid: 2/);assert.match(body,/thresholdPerHour: 50/);
 assert.match(body,/Signal: sign-in and code refusals/);
});
test('abuse: a row with a free-text code or family is dropped, never printed',async()=>{
 const {w,v}=await abuseRun([{family:'account',code:'user@example.test',n:99},{family:'account',code:'invalid_credentials',n:'3'}]);
 assert.equal(v.state,'ok');assert.equal(v.figures.accountRefusalsLastHour,3);assert.deepEqual(w.issues,[]);
});
test('abuse: an unreadable query is unknown and counts toward blind with the others',async()=>{
 assert.equal(evaluate({}).find(r=>r.signal==='abuse').state,'unknown');
 const env=await alertEnv(),w=world(),logs=[],orig=w.fetch;
 w.fetch=async(url,init={})=>init.body===ABUSE_SQL?new Response('x',{status:500}):orig(url,init);
 const r=await run(env,w,logs);
 assert.equal(state(r.results,'abuse'),'unknown');assert.ok(logs.some(l=>l.includes('abuse_metrics_unreadable')));
 assert.equal(state(r.results,'errors'),'ok','one failed query among readable ones is not blind');
 // Every metrics query failing (twelve groups) is blind.
 const env2=await alertEnv(),w2=world();w2.failSql=true;const logs2=[];
 const r2=await run(env2,w2,logs2);
 assert.ok(logs2.some(l=>l.includes('abuse_metrics_unreadable')));
 assert.equal(await env2.INVITES.get(BLIND_SINCE_KEY)!==null,true,'all twelve groups failing starts a blind streak');
});
test('abuse: abuseHourly is settable in KV; an invalid value is ignored and named in invalid',async()=>{
 const {thresholds,invalid}=readThresholds({alerts:{abuseHourly:200}});assert.deepEqual(invalid,[]);assert.equal(thresholds.abuseHourly,200);
 assert.equal(evaluate({abuse:{codes:{invalid_credentials:150},webhook:0}},thresholds).find(r=>r.signal==='abuse').state,'ok');
 assert.equal(evaluate({abuse:{codes:{invalid_credentials:200},webhook:0}},thresholds).find(r=>r.signal==='abuse').state,'breach');
 for(const bad of [0,-5,'50',null,Infinity,1e7]){
  const r=readThresholds({alerts:{abuseHourly:bad}});assert.deepEqual(r.invalid,['abuseHourly']);assert.equal(r.thresholds.abuseHourly,50);
 }
 const {w,v,logs}=await abuseRun(abuseRows({invalid_credentials:60}),{settings:{alerts:{abuseHourly:'many'}}});
 assert.equal(v.state,'breach','the default 50 applies');assert.ok(logs.some(l=>l.includes('alerts.abuseHourly')));assert.equal(w.issues.length,1);
});
test('abuse: docs/GATEWAY.md has the abuse row and the blind row lists the new query group',async()=>{
 const docs=readFileSync(new URL('../docs/GATEWAY.md',import.meta.url),'utf8').replace(/\s+/g,' ');
 assert.match(docs,/\| `abuse` \| .*abuseHourly.*webhook_invalid.*\| .*unknown/);
 assert.match(docs,/`metrics_unreadable`: .*latency, abuse and sync_refused queries, all twelve groups/);
});

// --- Sync refused (#1065): wallet PUT pushes refused as invalid_document or too_large.
const syncRun=async(row,{settings}={})=>{const env=await alertEnv({settings}),w=world({syncRow:row}),logs=[],r=await run(env,w,logs);return {env,w,logs,r,v:r.results.find(x=>x.signal==='sync_refused')};};
test('sync_refused: any invalid_document breaches, zero refusals is ok, no metrics source is unknown',async()=>{
 assert.ok(SIGNALS.includes('sync_refused'));
 assert.match(SYNC_REFUSED_SQL,/blob1 = 'account' AND blob2 = 'sync_push'/);assert.match(SYNC_REFUSED_SQL,/blob3 = 'invalid_document'/);assert.match(SYNC_REFUSED_SQL,/blob3 = 'too_large'/);assert.match(SYNC_REFUSED_SQL,/SUM\(_sample_interval/);
 const bad=await syncRun({pushes_1h:10,invalid_document_1h:1,too_large_1h:0,pushes_24h:30,pushes_7d:90});
 assert.equal(bad.v.state,'breach');assert.equal(bad.v.window,'1h');assert.equal(bad.v.figures.invalid_documentLastHour,1);assert.deepEqual(bad.r.done,['sync_refused:opened']);
 const ok=await syncRun({pushes_1h:10,pushes_24h:30,pushes_7d:90});assert.equal(ok.v.state,'ok');assert.deepEqual(ok.w.issues,[]);
 // A row of zeros and no row at all: no pushes anywhere is unknown, never ok.
 assert.equal((await syncRun({})).v.state,'unknown');
 assert.equal(evaluate({}).find(r=>r.signal==='sync_refused').state,'unknown');
});
test('sync_refused: too_large breaches only at the threshold',async()=>{
 assert.equal(DEFAULT_THRESHOLDS.syncTooLarge,3);
 assert.equal((await syncRun({pushes_1h:10,too_large_1h:2,pushes_24h:10,pushes_7d:10})).v.state,'ok');
 assert.equal((await syncRun({pushes_1h:10,too_large_1h:3,pushes_24h:10,pushes_7d:10})).v.state,'breach');
 const {thresholds,invalid}=readThresholds({alerts:{syncTooLarge:10,syncMinPushes:'x'}});
 assert.equal(thresholds.syncTooLarge,10);assert.deepEqual(invalid,['syncMinPushes']);
});
test('sync_refused: a quiet hour uses the 24 hour, then the 7 day window',async()=>{
 const day=await syncRun({pushes_1h:0,pushes_24h:5,invalid_document_24h:2,pushes_7d:50,invalid_document_7d:2});
 assert.equal(day.v.state,'breach');assert.equal(day.v.window,'24h');assert.equal(day.v.figures.invalid_documentLast24Hours,2);
 const week=await syncRun({pushes_1h:0,pushes_24h:0,pushes_7d:50,too_large_7d:4});
 assert.equal(week.v.state,'breach');assert.equal(week.v.window,'7d');
 // A busy hour decides alone: an old refusal in the longer windows does not count.
 assert.equal((await syncRun({pushes_1h:4,pushes_24h:20,invalid_document_24h:3,pushes_7d:80,invalid_document_7d:3})).v.state,'ok');
});
test('sync_refused: the incident body has counts only and names the cause; a healthy run closes it',async()=>{
 const env=await alertEnv(),w=world({syncRow:{pushes_1h:6,invalid_document_1h:6,pushes_24h:6,invalid_document_24h:6,pushes_7d:6,invalid_document_7d:6}});
 const first=await run(env,w);assert.deepEqual(first.done,['sync_refused:opened']);
 const body=w.issues[0].body;
 assert.match(body,/Signal: wallet sync pushes refused as invalid_document.*undeployed gateway change.*too_large/);
 for(const l of body.split('\n').filter(l=>l.startsWith('- ')))assert.match(l,/^- (window: 1h|[A-Za-z_0-9]+: \d+)$/,l);
 w.syncRow={pushes_1h:6,pushes_24h:6,pushes_7d:6};
 const second=await run(env,w);assert.deepEqual(second.done,['sync_refused:closed']);
 assert.equal(w.issues[0].state,'closed');
});
test('sync_refused: an unreadable query is unknown and logged',async()=>{
 const env=await alertEnv(),w=world(),logs=[],orig=w.fetch;
 w.fetch=async(url,init={})=>init.body===SYNC_REFUSED_SQL?new Response('x',{status:500}):orig(url,init);
 const r=await run(env,w,logs);
 assert.equal(state(r.results,'sync_refused'),'unknown');assert.ok(logs.some(l=>l.includes('sync_refused_metrics_unreadable')));
});
test('sync_refused: docs/GATEWAY.md has the sync_refused row and thresholds',async()=>{
 const docs=readFileSync(new URL('../docs/GATEWAY.md',import.meta.url),'utf8').replace(/\s+/g,' ');
 assert.match(docs,/\| `sync_refused` \| .*invalid_document.*syncTooLarge.*\| .*unknown/);
 assert.match(docs,/"syncTooLarge":3,"syncMinPushes":1/);
});
