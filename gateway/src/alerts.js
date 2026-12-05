// Hourly alert check (stl00/Cardybara#259), run by the Worker's `scheduled` handler (a Cron Trigger on this same
// Worker, not a second one: it needs the UsageLedger and KV bindings, which a second Worker could reach only through
// cross-script Durable Object bindings, and it shares the version id it reports).
//
// It reads the last hours of the metrics dataset through the Analytics Engine SQL API, the month-to-date spend from the
// UsageLedger, and compares them with thresholds (defaults below, overridable in KV `settings.alerts`). A breach opens
// one GitHub issue per signal (labels agent-incident and P1) or comments on the open one; the next healthy check
// comments and closes it. Issue bodies hold aggregates only: never a client id, a question or a per-turn number.
// docs/GATEWAY.md ("Alerts and switches") describes the signals and the flow.
import {readConfig,withSettings,callLedger,SETTINGS_KEY} from './gateway.js';

export const DEFAULT_THRESHOLDS={
 // Month-to-date spend as a percentage of the monthly budget.
 budgetPercent:80,
 // Error rate over the last hour, as a percentage, with at least minTurns turns in that hour.
 errorPercent:5,
 // Repair or fallback rate of the last hour, as a multiple of its mean over the 7 days before, with at least minTurns
 // turns; minRatePercent keeps a mean of zero from turning one repair into an incident.
 rateMultiple:2,
 minRatePercent:5,
 minTurns:20,
 // Silence: the last 3 hours had no turns while the 7 days before averaged at least this many turns per hour.
 minHourlyTurns:5,
 // Push: the oldest overdue reminder, in hours, that every sender run of the last hour left unsent (#570).
 pushOverdueHours:1,
 // Accounts (#616): share of 5xx responses over the account, Plaid and web push subscription routes in the last hour, with at least
 // accountMinRequests requests in that hour (below it the state is unknown). 4xx answers (wrong code, wrong password) never count.
 accountErrorPercent:5,
 accountMinRequests:20,
 // Blind (#822): hours in a row that the check had GITHUB_TOKEN but could not read its sources (no SQL token or account
 // id, every metrics query failing, or the UsageLedger unreadable). Below it the state is unknown.
 blindHours:6,
};
export const SIGNALS=['budget','errors','repair','fallback','silence','push','accounts','blind'];
export const LABELS=['agent-incident','P1'];
export const DOCS_URL='https://github.com/stl00/Cardybara/blob/main/docs/GATEWAY.md#alerts-and-switches';
const TITLE='Assistant alert: ';
const MEANING={budget:'monthly budget used',errors:'error rate, last hour (or 24 hours or 7 days when the hour is too quiet)',repair:'repair rate vs 7-day mean',fallback:'fallback rate vs 7-day mean',silence:'no turns recorded, last 3 hours',push:'push sender stalled, last hour',accounts:'server errors on account, Plaid and web push subscription routes, last hour (or 24 hours or 7 days when the hour is too quiet)',blind:'alert check could not read its sources'};

/** Defaults with each valid number of settings.alerts applied; an invalid one is ignored and named in `invalid`. */
export function readThresholds(settings){
 const t={...DEFAULT_THRESHOLDS},invalid=[],given=settings&&typeof settings==='object'&&settings.alerts&&typeof settings.alerts==='object'&&!Array.isArray(settings.alerts)?settings.alerts:{};
 for(const key of Object.keys(DEFAULT_THRESHOLDS)){
  if(!(key in given))continue;
  const v=given[key],max=key==='minTurns'||key==='minHourlyTurns'?100000:100;
  if(typeof v==='number'&&Number.isFinite(v)&&v>0&&v<=max&&(key!=='minTurns'||Number.isInteger(v)))t[key]=v;else invalid.push(key);
 }
 return {thresholds:t,invalid};
}

// --- Metrics queries. _sample_interval corrects for Analytics Engine sampling, as in the docs' example queries.
// A turn is an agent request that ended: an answer was sent (double12) or an error code was set (blob6); a request
// that only asked the extension for wallet tools (double11) is part of a turn that is still running.
const TURN="blob1 = 'agent' AND double11 = 0 AND (double12 = 1 OR blob6 != '')";
export const HOUR_SQL=`SELECT SUM(_sample_interval) AS turns, SUM(_sample_interval * IF(blob6 != '', 1, 0)) AS errors, SUM(_sample_interval * double8) AS repaired, SUM(_sample_interval * double9) AS fallbacks FROM cardybara_agent_metrics WHERE ${TURN} AND timestamp > NOW() - INTERVAL '1' HOUR FORMAT JSON`;
export const WEEK_SQL=`SELECT SUM(_sample_interval) AS turns, SUM(_sample_interval * double8) AS repaired, SUM(_sample_interval * double9) AS fallbacks FROM cardybara_agent_metrics WHERE ${TURN} AND timestamp > NOW() - INTERVAL '169' HOUR AND timestamp <= NOW() - INTERVAL '1' HOUR FORMAT JSON`;
// Longer windows for the absolute-rate signals (#773): when the last hour has fewer than minTurns turns, `errors` is
// judged over the last 24 hours, then the last 7 days, with the same turn definition and the same minimum.
export const WINDOWS=['1h','24h','7d'];
const WINDOW_HOURS={'24h':24,'7d':168};
export const ERRORS_WINDOW_SQL=Object.fromEntries(Object.entries(WINDOW_HOURS).map(([w,h])=>[w,`SELECT SUM(_sample_interval) AS turns, SUM(_sample_interval * IF(blob6 != '', 1, 0)) AS errors FROM cardybara_agent_metrics WHERE ${TURN} AND timestamp > NOW() - INTERVAL '${h}' HOUR FORMAT JSON`]));
export const SILENCE_SQL=`SELECT SUM(_sample_interval) AS turns FROM cardybara_agent_metrics WHERE ${TURN} AND timestamp > NOW() - INTERVAL '3' HOUR FORMAT JSON`;

// Push sender runs (#569): one point per run that was not skipped, blob1 = 'push'. double2 = sent, double4 = failed,
// double7 = age in seconds of the oldest reminder that was due. MIN(age) above the threshold means every run of the hour
// left something overdue; `stuck` counts runs that sent nothing and failed at least once.
// Account, Plaid and web push subscription routes (#571, #615, #625): one point per request, blob1 = 'account', 'plaid'
// or 'webpush' (not 'push', which is the sender run below), blob2 a fixed route name, double1 the status. A 5xx is a status of 500 or more; a 4xx is the caller's error and is not counted.
const ACCOUNTS="blob1 IN ('account', 'plaid', 'webpush')";
const accountsSqlFor=h=>`SELECT SUM(_sample_interval) AS requests, SUM(_sample_interval * IF(double1 >= 500, 1, 0)) AS server_errors FROM cardybara_agent_metrics WHERE ${ACCOUNTS} AND timestamp > NOW() - INTERVAL '${h}' HOUR FORMAT JSON`;
const accountsRoutesSqlFor=h=>`SELECT blob1 AS family, blob2 AS name, SUM(_sample_interval) AS server_errors FROM cardybara_agent_metrics WHERE ${ACCOUNTS} AND double1 >= 500 AND timestamp > NOW() - INTERVAL '${h}' HOUR GROUP BY family, name ORDER BY server_errors DESC LIMIT 5 FORMAT JSON`;
export const ACCOUNTS_SQL=accountsSqlFor(1);
export const ACCOUNTS_ROUTES_SQL=accountsRoutesSqlFor(1);
// The same over the last 24 hours and 7 days (#773), used when the hour has fewer than accountMinRequests requests.
export const ACCOUNTS_WINDOW_SQL=Object.fromEntries(Object.entries(WINDOW_HOURS).map(([w,h])=>[w,accountsSqlFor(h)]));
export const ACCOUNTS_ROUTES_WINDOW_SQL=Object.fromEntries(Object.entries(WINDOW_HOURS).map(([w,h])=>[w,accountsRoutesSqlFor(h)]));

const PUSH="blob1 = 'push'";
export const PUSH_SQL=`SELECT SUM(_sample_interval) AS runs, SUM(_sample_interval * IF(double2 = 0 AND double4 > 0, 1, 0)) AS stuck, MIN(double7) AS min_age FROM cardybara_agent_metrics WHERE ${PUSH} AND timestamp > NOW() - INTERVAL '1' HOUR FORMAT JSON`;
export const PUSH_RECENT_SQL=`SELECT SUM(_sample_interval) AS runs FROM cardybara_agent_metrics WHERE ${PUSH} AND timestamp > NOW() - INTERVAL '3' HOUR FORMAT JSON`;

async function sqlRows(env,fetch,query){
 const r=await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env.CF_ACCOUNT_ID)}/analytics_engine/sql`,{method:'POST',headers:{Authorization:'Bearer '+env.ANALYTICS_SQL_TOKEN},body:query});
 if(!r.ok){await r.body?.cancel().catch(()=>{});throw Error('sql_failed');}
 const data=(await r.json())?.data;
 return Array.isArray(data)?data:[];
}
async function sqlRow(env,fetch,query){return (await sqlRows(env,fetch,query))[0]||{};}
async function sql(env,fetch,query){
 const row=await sqlRow(env,fetch,query);
 const n=v=>{const x=Number(v);return Number.isFinite(x)&&x>=0?x:0;};
 return {turns:n(row.turns),errors:n(row.errors),repaired:n(row.repaired),fallbacks:n(row.fallbacks)};
}

async function pushSql(env,fetch){
 const num=v=>{const x=Number(v);return Number.isFinite(x)&&x>=0?x:0;};
 const [h,r]=await Promise.all([sqlRow(env,fetch,PUSH_SQL),sqlRow(env,fetch,PUSH_RECENT_SQL)]);
 const age=h.min_age==null||h.min_age===''?null:num(h.min_age);
 return {push:{runs:num(h.runs),stuck:num(h.stuck),minAge:age},pushRecent:{runs:num(r.runs)}};
}

async function accountsWindowSql(env,fetch,query,routesQuery){
 const num=v=>{const x=Number(v);return Number.isFinite(x)&&x>=0?x:0;};
 const [h,rows]=await Promise.all([sqlRow(env,fetch,query),sqlRows(env,fetch,routesQuery)]);
 // Route names are a fixed list written by the gateway; keep only plain words so nothing else can reach an incident body.
 const routes=rows.filter(r=>/^(account|plaid|webpush)$/.test(r.family)&&/^[a-z_]{1,24}$/.test(r.name)).map(r=>({route:r.family+'/'+r.name,serverErrors:num(r.server_errors)}));
 return {requests:num(h.requests),serverErrors:num(h.server_errors),routes};
}
async function accountsLongerSql(env,fetch){
 const [day,week]=await Promise.all(['24h','7d'].map(w=>accountsWindowSql(env,fetch,ACCOUNTS_WINDOW_SQL[w],ACCOUNTS_ROUTES_WINDOW_SQL[w])));
 return {'24h':day,'7d':week};
}
async function errorsLongerSql(env,fetch){
 const [day,week]=await Promise.all(['24h','7d'].map(w=>sql(env,fetch,ERRORS_WINDOW_SQL[w])));
 return {'24h':day,'7d':week};
}

/**
 * Turns the numbers into one verdict per signal: {signal, state:'breach'|'ok'|'unknown', figures}. `unknown` (too few
 * turns, or the source could not be read) neither opens nor closes an incident. hour/week are query results or null,
 * spend is {micros,budgetMicros} or null. errorsLonger/accountsLonger are {'24h','7d'} results (or null) for the
 * fallback windows of `errors` and `accounts` (#773); a verdict decided on one carries `window` ('1h'|'24h'|'7d').
 */
export function evaluate({hour,week,spend,recent,push,pushRecent,accounts,errorsLonger,accountsLonger},t=DEFAULT_THRESHOLDS){
 const out=[];
 if(spend&&spend.budgetMicros>0){
  const pct=100*spend.micros/spend.budgetMicros;
  out.push({signal:'budget',state:pct>=t.budgetPercent?'breach':'ok',figures:{usedPercent:round(pct),thresholdPercent:t.budgetPercent}});
 }else out.push({signal:'budget',state:'unknown',figures:{}});
 out.push(silence(recent,week,t));
 out.push(pushSender(push,pushRecent,t));
 out.push(accountRoutes(accounts,accountsLonger,t));
 out.push(errorRate(hour,errorsLonger,t));
 const enough=hour&&hour.turns>=t.minTurns;
 if(!enough){for(const s of ['repair','fallback'])out.push({signal:s,state:'unknown',figures:{turnsLastHour:hour?hour.turns:null,minTurns:t.minTurns}});return out;}
 for(const [signal,key] of [['repair','repaired'],['fallback','fallbacks']]){
  const rate=100*hour[key]/hour.turns,mean=week&&week.turns>0?100*week[key]/week.turns:null;
  if(mean==null){out.push({signal,state:'unknown',figures:{turnsLastHour:hour.turns}});continue;}
  const breach=rate>=t.minRatePercent&&rate>=t.rateMultiple*mean;
  out.push({signal,state:breach?'breach':'ok',figures:{ratePercent:round(rate),weekMeanPercent:round(mean),multiple:t.rateMultiple,turnsLastHour:hour.turns,turnsPriorWeek:week.turns}});
 }
 return out;
}
// Count names per window, so an incident body says which window decided and how many turns or requests it had.
const IN_WINDOW={'1h':'LastHour','24h':'Last24Hours','7d':'Last7Days'};
// The first of the last hour, 24 hours and 7 days whose `count` reaches `min`, or null when none does (or one is unreadable).
function pickWindow(hour,longer,count,min){
 const rows={'1h':hour,'24h':longer?.['24h'],'7d':longer?.['7d']};
 for(const w of WINDOWS){const row=rows[w];if(!row)return {window:null,rows};if(row[count]>=min)return {window:w,row,rows};}
 return {window:null,rows};
}
// errors: error rate over the first window with at least minTurns turns; repair and fallback stay hourly.
function errorRate(hour,longer,t){
 const {window,row,rows}=pickWindow(hour,longer,'turns',t.minTurns);
 if(!window){
  const figures={turnsLastHour:hour?hour.turns:null,minTurns:t.minTurns};
  for(const w of ['24h','7d'])if(rows[w])figures['turns'+IN_WINDOW[w]]=rows[w].turns;
  return {signal:'errors',state:'unknown',figures};
 }
 const pct=100*row.errors/row.turns;
 return {signal:'errors',state:pct>=t.errorPercent?'breach':'ok',window,figures:{window,errorPercent:round(pct),thresholdPercent:t.errorPercent,['turns'+IN_WINDOW[window]]:row.turns}};
}
// recent: turns in the last 3 hours; week: the 7 days before the last hour (168 hours), so its hourly mean is turns/168.
function silence(recent,week,t){
 if(!recent)return {signal:'silence',state:'unknown',figures:{}};
 if(recent.turns>0)return {signal:'silence',state:'ok',figures:{turnsLast3Hours:recent.turns}};
 const mean=week?week.turns/168:null;
 if(mean==null||mean<t.minHourlyTurns)return {signal:'silence',state:'unknown',figures:{turnsLast3Hours:0,priorWeekHourlyMean:mean==null?null:round(mean),minHourlyTurns:t.minHourlyTurns}};
 return {signal:'silence',state:'breach',figures:{turnsLast3Hours:0,priorWeekHourlyMean:round(mean),minHourlyTurns:t.minHourlyTurns}};
}
// push: runs, stuck runs and the smallest oldest-overdue age (seconds) of the last hour; pushRecent: runs in the last 3
// hours. Silence of the sender is `unknown` here (the `silence` signal is for chat turns), as is an unreadable source.
function pushSender(push,pushRecent,t){
 const figures={runsLastHour:push?push.runs:null,runsLast3Hours:pushRecent?pushRecent.runs:null};
 if(!push||!pushRecent||push.runs<=0)return {signal:'push',state:'unknown',figures};
 const limit=Math.round(t.pushOverdueHours*3600),minAge=push.minAge==null?0:push.minAge;
 const overdue=minAge>=limit&&limit>0,allFailed=push.stuck>=push.runs;
 return {signal:'push',state:overdue||allFailed?'breach':'ok',figures:{runsLastHour:push.runs,runsSentNothingAndFailed:push.stuck,smallestOldestOverdueMinutes:Math.round(minAge/60),thresholdMinutes:Math.round(limit/60)}};
}
// accounts: requests and 5xx responses over the account, Plaid and web push subscription routes in the first of the last
// hour, 24 hours and 7 days with at least accountMinRequests requests, plus that window's routes with the most 5xx.
function accountRoutes(accounts,longer,t){
 const {window,row,rows}=pickWindow(accounts,longer,'requests',t.accountMinRequests);
 if(!window){
  const figures={requestsLastHour:accounts?accounts.requests:null,minRequests:t.accountMinRequests};
  for(const w of ['24h','7d'])if(rows[w])figures['requests'+IN_WINDOW[w]]=rows[w].requests;
  return {signal:'accounts',state:'unknown',figures};
 }
 const pct=100*row.serverErrors/row.requests,n=IN_WINDOW[window];
 const figures={window,serverErrorPercent:round(pct),thresholdPercent:t.accountErrorPercent,['requests'+n]:row.requests,['serverErrors'+n]:row.serverErrors};
 if(row.routes&&row.routes.length)figures.routesWithServerErrors=row.routes.map(r=>r.route+'='+r.serverErrors).join(', ');
 return {signal:'accounts',state:pct>=t.accountErrorPercent?'breach':'ok',window,figures};
}
const round=v=>Math.round(v*100)/100;

// --- Blind (#822). The start of the current blind streak, an ISO time, in the KV binding under this key. It is written
// when a streak starts and deleted when it ends, never every hour.
export const BLIND_SINCE_KEY='alerts:blind-since';
/**
 * The `blind` verdict. reasons: source names this run could not read (empty when it read them); kv: the INVITES binding.
 * A breach needs the streak to have lasted blindHours; a shorter one is unknown. A KV failure leaves it unknown.
 */
export async function blindVerdict(reasons,{kv,now,thresholds=DEFAULT_THRESHOLDS,say=()=>{}}){
 try{
  const stored=await kv.get(BLIND_SINCE_KEY),since=Date.parse(stored||'');
  if(!reasons.length){
   if(stored!=null)await kv.delete(BLIND_SINCE_KEY);
   return {signal:'blind',state:'ok',figures:{sources:'readable'}};
  }
  let start=since;
  if(!Number.isFinite(start)||start>now){start=now;await kv.put(BLIND_SINCE_KEY,new Date(now).toISOString());}
  const hours=(now-start)/3600e3,figures={sources:reasons.join(', '),blindHours:round(hours),thresholdHours:thresholds.blindHours};
  return {signal:'blind',state:hours>=thresholds.blindHours?'breach':'unknown',figures};
 }catch{say('blind_state_unreadable');return {signal:'blind',state:'unknown',figures:{}};}
}

// --- GitHub. Fine-grained token, issues write on this repository only (GITHUB_TOKEN, a Worker secret).
function github(env,fetch){
 const repo=/^[\w.-]+\/[\w.-]+$/.test(env.GITHUB_REPO||'')?env.GITHUB_REPO:'stl00/Cardybara';
 const call=async(path,init={})=>{
  const r=await fetch('https://api.github.com/repos/'+repo+path,{...init,headers:{Authorization:'Bearer '+env.GITHUB_TOKEN,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'cardybara-gateway-alerts',...(init.body?{'Content-Type':'application/json'}:{})}});
  if(!r.ok){await r.body?.cancel().catch(()=>{});throw Error('github_'+r.status);}
  return r.json();
 };
 return {
  open:()=>call('/issues?state=open&labels='+LABELS[0]+'&per_page=100'),
  create:(title,body)=>call('/issues',{method:'POST',body:JSON.stringify({title,body,labels:LABELS})}),
  comment:(number,body)=>call(`/issues/${number}/comments`,{method:'POST',body:JSON.stringify({body})}),
  close:number=>call('/issues/'+number,{method:'PATCH',body:JSON.stringify({state:'closed',state_reason:'completed'})}),
 };
}

const figures=f=>Object.entries(f).map(([k,v])=>`- ${k}: ${v}`).join('\n');
export function incidentBody(result,version,at){
 return `Signal: ${MEANING[result.signal]}\nChecked: ${at}\nWorker version: ${version||'unknown'}\n\n${figures(result.figures)}\n\nAggregates only. What the signal means and how to act: ${DOCS_URL}`;
}
const titleOf=signal=>TITLE+signal;

// A breach decided on the 24h or 7d window comments on its open incident at most once a day (#773): not when the
// issue was updated less than this long ago. 23 hours, not 24, so the drift of an hourly cron cannot skip a whole day.
export const LONG_WINDOW_COMMENT_MS=23*3600*1000;

/**
 * Applies the verdicts to GitHub: a breach opens an incident for its signal or comments on the open one (at most once a
 * day when it was decided on a 24h or 7d window); an `ok` on a signal with an open incident comments and closes it.
 * Returns what it did, as names only.
 */
export async function applyIncidents(results,{gh,version,at}){
 const open=await gh.open(),done=[];
 for(const r of results){
  const existing=open.find(i=>!i.pull_request&&i.title===titleOf(r.signal));
  if(r.state==='breach'){
   // `blind` comments at most once a day too (#822): a dead token would otherwise post 24 comments a day.
   const daily=r.signal==='blind'||(r.window&&r.window!=='1h');
   if(existing&&daily&&recentlyUpdated(existing,at))continue;
   if(existing){await gh.comment(existing.number,'Still breached.\n\n'+incidentBody(r,version,at));done.push(r.signal+':commented');}
   else{await gh.create(titleOf(r.signal),incidentBody(r,version,at));done.push(r.signal+':opened');}
  }else if(r.state==='ok'&&existing){
   await gh.comment(existing.number,'Healthy again.\n\n'+incidentBody(r,version,at));await gh.close(existing.number);done.push(r.signal+':closed');
  }
 }
 return done;
}

function recentlyUpdated(issue,at){
 const last=Date.parse(issue.updated_at||''),now=Date.parse(at);
 return Number.isFinite(last)&&Number.isFinite(now)&&now-last<LONG_WINDOW_COMMENT_MS;
}

/** The scheduled handler's work. deps: {fetch, now, log}. Never throws; a source that fails leaves its signals unknown. */
export async function runAlerts(env,{fetch=(...a)=>globalThis.fetch(...a),now=Date.now,log=l=>console.log(l)}={}){
 const say=o=>log(JSON.stringify({alerts:o}));
 try{
  if(!env.GITHUB_TOKEN){say('github_token_missing');return {skipped:'github_token_missing'};}
  const base=readConfig(env);
  let settings=null;try{settings=await env.INVITES.get(SETTINGS_KEY,{type:'json'});}catch{}
  const {thresholds,invalid}=readThresholds(settings);
  for(const key of invalid)say({ignored:'alerts.'+key});
  const config=await withSettings(base,env);
  const blind=[];
  let spend=null,hour=null,week=null,recent=null,push=null,pushRecent=null,accounts=null,accountsLonger=null,errorsLonger=null;
  try{
   const month=new Date(now()).toISOString().slice(0,7);
   const {micros}=await callLedger(env,'month',{month});
   if(Number.isFinite(micros)&&config.monthlyBudgetMicros>0)spend={micros,budgetMicros:config.monthlyBudgetMicros};
  }catch{say('ledger_unreadable');blind.push('ledger_unreadable');}
  if(env.ANALYTICS_SQL_TOKEN&&env.CF_ACCOUNT_ID){
   const failed=[];
   try{[hour,week,recent]=await Promise.all([sql(env,fetch,HOUR_SQL),sql(env,fetch,WEEK_SQL),sql(env,fetch,SILENCE_SQL)]);}catch{say('metrics_unreadable');failed.push(1);hour=week=recent=null;}
   try{errorsLonger=await errorsLongerSql(env,fetch);}catch{say('errors_window_metrics_unreadable');failed.push(1);errorsLonger=null;}
   try{({push,pushRecent}=await pushSql(env,fetch));}catch{say('push_metrics_unreadable');failed.push(1);push=pushRecent=null;}
   try{accounts=await accountsWindowSql(env,fetch,ACCOUNTS_SQL,ACCOUNTS_ROUTES_SQL);}catch{say('accounts_metrics_unreadable');failed.push(1);accounts=null;}
   try{accountsLonger=await accountsLongerSql(env,fetch);}catch{say('accounts_window_metrics_unreadable');failed.push(1);accountsLonger=null;}
   // Every metrics query failing is blind; one failed query among readable ones is not.
   if(failed.length===5)blind.push('metrics_unreadable');
  }else{
   say('sql_token_missing');
   if(!env.ANALYTICS_SQL_TOKEN)blind.push('sql_token_missing');
   if(!env.CF_ACCOUNT_ID)blind.push('account_id_missing');
  }
  const results=evaluate({hour,week,spend,recent,push,pushRecent,accounts,accountsLonger,errorsLonger},thresholds);
  results.push(await blindVerdict(blind,{kv:env.INVITES,now:now(),thresholds,say}));
  const done=await applyIncidents(results,{gh:github(env,fetch),version:env.CF_VERSION_METADATA?.id,at:new Date(now()).toISOString()});
  say({states:Object.fromEntries(results.map(r=>[r.signal,r.state])),done});
  return {results,done};
 }catch(e){say({failed:String(e?.message||'error').slice(0,40)});return {failed:true};}
}
