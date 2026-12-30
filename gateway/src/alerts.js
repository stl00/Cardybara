// Hourly alert check (stl00/Cardybara#259), run by the Worker's `scheduled` handler (a Cron Trigger on this same
// Worker, not a second one: it needs the UsageLedger and KV bindings, which a second Worker could reach only through
// cross-script Durable Object bindings, and it shares the version id it reports).
//
// It reads the last hours of the metrics dataset through the Analytics Engine SQL API, the month-to-date spend and the
// day's use per client (numbers without ids) from the UsageLedger, and compares them with thresholds (defaults below, overridable in KV `settings.alerts`). A breach opens
// one GitHub issue per signal (labels agent-incident and P1) or comments on the open one; the next healthy check
// comments and closes it. Issue bodies hold aggregates only: never a client id, a question or a per-turn number.
// docs/GATEWAY.md ("Alerts and switches") describes the signals and the flow.
import {readConfig,withSettings,callLedger,SETTINGS_KEY,LIMIT_CODES} from './gateway.js';
import {PURGE_PER_TABLE,PURGED_TABLES} from './purge.js';
import {commitLabel} from './release.js';
import {countItems,itemsCountable,slotSettings} from './plaid.js';
import {PROVIDERS} from '../../extension-next/providers.js';
import {HEALTH_OUTCOMES} from '../../extension-next/health-core.js';

export const DEFAULT_THRESHOLDS={
 // Month-to-date spend as a percentage of the monthly budget.
 budgetPercent:80,
 // Spend of everyone in the UTC day as a percentage of the daily budget (#1585).
 budgetDayPercent:80,
 // Heavy use (#1585): a client's day, or an account's month, reaches this percentage of its own spend line.
 heavyUsePercent:50,
 // Error rate over the last hour, as a percentage, with at least minTurns turns in that hour.
 errorPercent:5,
 // Repair or fallback rate of the last hour (or of 24 hours, 7 days or 28 days when the hour is quiet, #823), as a
 // multiple of its mean over the baseline before it, with at least minTurns turns in both; minRatePercent keeps a mean
 // of zero from turning one repair into an incident.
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
 // Mail (#860): sign-in code mails sent this UTC calendar month (account points' mails_sent) reach mailMonthlyPercent of
 // mailMonthlyIncluded, the mails a month that Workers Paid includes for Email Sending (docs/GATEWAY.md "Price and limits").
 mailMonthlyPercent:80,
 mailMonthlyIncluded:3000,
 // Plaid slots (#861): Items used (every Item created, plaid_items_created plus plaidItemsBefore, never fewer than the
 // plaid_items rows) reach plaidSlotsPercent of plaidItemLimit, the Items
 // the Plaid plan allows (20 on the trial, PLAID_PLAN.md; raise it here when the plan changes).
 plaidSlotsPercent:80,
 plaidItemLimit:20,
 // Latency (#901): p95 of duration_ms over the turns of the last hour (or 24 hours or 7 days when the hour is quiet)
 // breaches when it is at least latencyP95FloorMs and at least latencyP95Ratio times the p95 of the baseline before it,
 // with at least minTurns turns in both. The ratio is the p95 ceiling scripts/assistant-baseline.mjs proposes (1.5 times
 // observed); the floor keeps a fast baseline (4 s to 6 s) from becoming an incident while the answer is still quick.
 latencyP95FloorMs:15000,
 latencyP95Ratio:1.5,
 // Abuse (#916): refusals that point at guessing or forging in the last hour (invalid_credentials, code_invalid,
 // account_locked, too_many_codes, rate_limited on the account routes) reach this count. Any webhook_invalid on the Plaid
 // routes breaches on its own.
 abuseHourly:50,
 // Sync refused (#1065): wallet PUT pushes refused as invalid_document (any one breaches) or too_large (at least syncTooLarge)
 // in the first window (last hour, 24 hours, 7 days) with at least syncMinPushes pushes (below it in all three: unknown).
 syncTooLarge:3,
 syncMinPushes:1,
 // Bank reads (#1132): per bank, structure_changed plus partial reach bankReadPercent of the reads of the last 24 hours
 // that reached the page (ok, partial, structure_changed, no_data), with at least bankReadMinReads of them.
 bankReadPercent:30,
 bankReadMinReads:5,
};
// Upper bounds of settings.alerts values; any other key is at most 100.
const THRESHOLD_MAX={minTurns:100000,minHourlyTurns:100000,mailMonthlyIncluded:100000,plaidItemLimit:100000,latencyP95FloorMs:600000,abuseHourly:1000000,bankReadMinReads:100000};
export const SIGNALS=['budget','budget_day','heavy_use','stopped','stopped_total','errors','repair','fallback','latency','silence','push','accounts','purge','mail','plaid_slots','abuse','sync_refused','bank_reads','blind'];
export const LABELS=['agent-incident','P1'];
export const DOCS_URL='https://github.com/stl00/Cardybara/blob/main/docs/GATEWAY.md#alerts-and-switches';
const TITLE='Assistant alert: ';
const MEANING={budget:'monthly budget used',budget_day:'daily budget used by everyone together, this UTC day',heavy_use:'people who used a large share of their own daily or monthly line',stopped:'people stopped at their own line, this UTC day',stopped_total:'people stopped because everyone together reached the daily or monthly budget, this UTC day: ordinary users are affected',errors:'error rate, last hour (or 24 hours or 7 days when the hour is too quiet)',repair:'repair rate vs its prior mean, last hour vs 7 days (or 24 hours vs 7 days, 7 days vs 28 days, 28 days vs 84 days when the hour is too quiet)',fallback:'fallback rate vs its prior mean, last hour vs 7 days (or 24 hours vs 7 days, 7 days vs 28 days, 28 days vs 84 days when the hour is too quiet)',latency:'p95 answer duration vs the p95 of its baseline, last hour vs 7 days (or 24 hours vs 7 days, 7 days vs 28 days when the hour is too quiet)',silence:'no turns recorded, last 3 hours',push:'push sender stalled, last hour',accounts:'server errors on account, Plaid and web push subscription routes, last hour (or 24 hours or 7 days when the hour is too quiet)',purge:'hourly purge of expired account rows failing (last 3 hours) or falling behind (last 24 hours)',mail:'sign-in code mails sent this month (UTC) vs the included monthly Email Sending quota',plaid_slots:'Plaid Items used (every Item created, removed ones included, as the trial counts them) vs the plan\'s Item limit, or a plaid_limit refusal in the last 24 hours',abuse:'sign-in and code refusals or rate limiting on the account routes, or a forged Plaid webhook, last hour',sync_refused:'wallet sync pushes refused as invalid_document (the gateway\'s wallet schema is behind a client: undeployed gateway change) or too_large (a wallet over WALLET_MAX_BYTES), last hour (or 24 hours or 7 days when the hour has no pushes)',bank_reads:'a bank\'s share of structure_changed and partial reads, last 24 hours (the connector\'s read-health reports; the bank page probably changed)',blind:'alert check could not read its sources'};

/** Defaults with each valid number of settings.alerts applied; an invalid one is ignored and named in `invalid`. */
export function readThresholds(settings){
 const t={...DEFAULT_THRESHOLDS},invalid=[],given=settings&&typeof settings==='object'&&settings.alerts&&typeof settings.alerts==='object'&&!Array.isArray(settings.alerts)?settings.alerts:{};
 for(const key of Object.keys(DEFAULT_THRESHOLDS)){
  if(!(key in given))continue;
  const v=given[key],max=THRESHOLD_MAX[key]||100;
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
// Longer windows for the relative-rate signals (#823): when the last hour has fewer than minTurns turns, `repair` and
// `fallback` are judged over the last 24 hours against the 7 days before, then the last 7 days against the 28 days
// before, then the last 28 days against the 84 days before; the same turn definition, minimum and thresholds, and the
// baseline needs minTurns turns too. Analytics Engine keeps 90 days, so the 84-day baseline of the 28-day window only
// holds the 62 days that are still kept.
export const RATE_WINDOWS=['1h','24h','7d','28d'];
const RATE_WINDOW_HOURS={'24h':[24,168],'7d':[168,672],'28d':[672,2016]};
const rateSqlFor=(from,to)=>`SELECT SUM(_sample_interval) AS turns, SUM(_sample_interval * double8) AS repaired, SUM(_sample_interval * double9) AS fallbacks FROM cardybara_agent_metrics WHERE ${TURN} AND timestamp > NOW() - INTERVAL '${from}' HOUR${to?` AND timestamp <= NOW() - INTERVAL '${to}' HOUR`:''} FORMAT JSON`;
export const RATE_WINDOW_SQL=Object.fromEntries(Object.entries(RATE_WINDOW_HOURS).map(([w,[h]])=>[w,rateSqlFor(h)]));
export const RATE_BASELINE_SQL=Object.fromEntries(Object.entries(RATE_WINDOW_HOURS).map(([w,[h,b]])=>[w,rateSqlFor(h+b,h)]));
// Latency (#901): p95 of duration_ms (double7) over the same turns, quantiles weighted by _sample_interval as in the
// weekly report (#882). The last hour is judged against the 7 days before it, the last 24 hours against the 7 days before
// them, the last 7 days against the 28 days before; the first window with at least minTurns turns decides.
export const LATENCY_WINDOWS=['1h','24h','7d'];
const LATENCY_WINDOW_HOURS={'1h':[1,168],'24h':[24,168],'7d':[168,672]};
const latencySqlFor=(from,to)=>`SELECT SUM(_sample_interval) AS turns, quantileWeighted(0.95, double7, _sample_interval) AS p95 FROM cardybara_agent_metrics WHERE ${TURN} AND timestamp > NOW() - INTERVAL '${from}' HOUR${to?` AND timestamp <= NOW() - INTERVAL '${to}' HOUR`:''} FORMAT JSON`;
export const LATENCY_SQL=Object.fromEntries(Object.entries(LATENCY_WINDOW_HOURS).map(([w,[h]])=>[w,latencySqlFor(h)]));
export const LATENCY_BASELINE_SQL=Object.fromEntries(Object.entries(LATENCY_WINDOW_HOURS).map(([w,[h,b]])=>[w,latencySqlFor(h+b,h)]));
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

// Purge runs (#844): one point per hourly purge of expired account rows, blob1 = 'purge'. double1..double4 are the rows
// deleted from each table of PURGED_TABLES (in that order), double5 the tables whose statement failed. A table that
// deleted PURGE_PER_TABLE rows hit the cap: its backlog did not fit in that run.
const PURGE="blob1 = 'purge'";
export const PURGE_FAILED_SQL=`SELECT SUM(_sample_interval) AS runs, SUM(_sample_interval * IF(double5 > 0, 1, 0)) AS failed_runs FROM cardybara_agent_metrics WHERE ${PURGE} AND timestamp > NOW() - INTERVAL '3' HOUR FORMAT JSON`;
export const PURGE_CAPPED_SQL=`SELECT SUM(_sample_interval) AS runs, ${PURGED_TABLES.map((t,i)=>`SUM(_sample_interval * IF(double${i+1} >= ${PURGE_PER_TABLE}, 1, 0)) AS capped_${t}`).join(', ')} FROM cardybara_agent_metrics WHERE ${PURGE} AND timestamp > NOW() - INTERVAL '24' HOUR FORMAT JSON`;

// Mail (#860): account points (blob1 = 'account') carry double3 = mails_sent, the sign-in code mails the request sent or
// tried to send. Summed from the start of the current UTC calendar month; points written before #860 read 0.
const at=ms=>`toDateTime('${new Date(ms).toISOString().slice(0,19).replace('T',' ')}')`;
/** The UTC calendar month `now` is in: {month: 'YYYY-MM', start} (start the first day 00:00 UTC, in ms). */
export function monthOf(now){
 const d=new Date(now);
 return {month:d.toISOString().slice(0,7),start:Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),1)};
}
export const mailSql=now=>`SELECT SUM(_sample_interval * double3) AS mails FROM cardybara_agent_metrics WHERE blob1 = 'account' AND timestamp >= ${at(monthOf(now).start)} FORMAT JSON`;

// Abuse (#916): refusal codes (blob3) of the last hour. ABUSE_CODES are the account routes' answers that mean guessing or
// flooding; a webhook_invalid on the Plaid routes is a forged or mis-signed webhook. Only these fixed codes are read.
export const ABUSE_CODES=['invalid_credentials','code_invalid','account_locked','too_many_codes','rate_limited'];
export const WEBHOOK_CODE='webhook_invalid';
export const ABUSE_SQL=`SELECT blob1 AS family, blob3 AS code, SUM(_sample_interval) AS n FROM cardybara_agent_metrics WHERE ((blob1 = 'account' AND blob3 IN (${ABUSE_CODES.map(c=>`'${c}'`).join(', ')})) OR (blob1 = 'plaid' AND blob3 = '${WEBHOOK_CODE}')) AND timestamp > NOW() - INTERVAL '1' HOUR GROUP BY family, code FORMAT JSON`;

// Sync refused (#1065): wallet PUT points (blob1 = 'account', blob2 = 'sync_push', the ACCOUNT_NAMES word of PUT
// /v2/account/wallet) of the last 7 days, summed per window: all pushes, those refused 422 invalid_document and those
// refused 413 too_large (blob3). Nothing new is recorded; the codes are already in ACCOUNT_ERRORS.
export const SYNC_CODES=['invalid_document','too_large'];
const SYNC_WINDOW_HOURS={'1h':1,'24h':24,'7d':168};
const syncSum=(w,cond)=>`SUM(_sample_interval * IF(${cond}${cond?' AND ':''}timestamp > NOW() - INTERVAL '${SYNC_WINDOW_HOURS[w]}' HOUR, 1, 0))`;
export const SYNC_REFUSED_SQL=`SELECT ${Object.keys(SYNC_WINDOW_HOURS).flatMap(w=>[`${syncSum(w,'')} AS pushes_${w}`,...SYNC_CODES.map(c=>`${syncSum(w,`blob3 = '${c}'`)} AS ${c}_${w}`)]).join(', ')} FROM cardybara_agent_metrics WHERE blob1 = 'account' AND blob2 = 'sync_push' AND timestamp > NOW() - INTERVAL '168' HOUR FORMAT JSON`;

// Bank reads (#1132): the connector's read-health points (blob1 = 'health') of the last 24 hours per bank and outcome.
export const BANK_READS_SQL="SELECT blob2 AS bank, blob4 AS outcome, SUM(_sample_interval) AS n FROM cardybara_agent_metrics WHERE blob1 = 'health' AND timestamp > NOW() - INTERVAL '24' HOUR GROUP BY bank, outcome FORMAT JSON";
/** Rows of {bank, outcome, n} to {bank:{outcome:n}}; only registry banks and fixed outcome codes survive. */
export function bankReadCounts(rows){
 const out={};
 for(const r of rows||[]){
  const n=Number(r?.n??r?.count);
  if(!Object.hasOwn(PROVIDERS,r?.bank)||!HEALTH_OUTCOMES.includes(r?.outcome)||!(Number.isFinite(n)&&n>0))continue;
  (out[r.bank]??=Object.fromEntries(HEALTH_OUTCOMES.map(o=>[o,0])))[r.outcome]+=n;
 }
 return out;
}
// Plaid slots (#861): Plaid route points (blob1 = 'plaid') carry the error code in blob3; `plaid_limit` is the 429 that
// POST /v2/plaid/link answers when the plan's Items are used up.
export const PLAID_LIMIT_SQL="SELECT SUM(_sample_interval) AS refusals FROM cardybara_agent_metrics WHERE blob1 = 'plaid' AND blob3 = 'plaid_limit' AND timestamp > NOW() - INTERVAL '24' HOUR FORMAT JSON";

// The two APIs the alert check and the weekly report (weekly.js) call. Only under LOCAL_DEV=1 (never set in the
// top-level env of wrangler.jsonc) may a var point one at a loopback stand-in, for the workerd smoke (#991). Any other
// value, host or scheme leaves the real host.
const LOOPBACK=/^http:\/\/(127\.0\.0\.1|localhost):\d{1,5}$/;
const apiBase=(env,name,real)=>env.LOCAL_DEV==='1'&&typeof env[name]==='string'&&LOOPBACK.test(env[name])?env[name]:real;
export const cloudflareApi=env=>apiBase(env,'LOCAL_CLOUDFLARE_API_URL','https://api.cloudflare.com');
export const githubApi=env=>apiBase(env,'LOCAL_GITHUB_API_URL','https://api.github.com');

/** Whether the metrics can be asked at all. */
export const cloudflareReady=env=>!!(env.ANALYTICS_SQL_TOKEN&&env.CF_ACCOUNT_ID);
export async function sqlRows(env,fetch,query){
 const r=await fetch(`${cloudflareApi(env)}/client/v4/accounts/${encodeURIComponent(env.CF_ACCOUNT_ID)}/analytics_engine/sql`,{method:'POST',headers:{Authorization:'Bearer '+env.ANALYTICS_SQL_TOKEN},body:query});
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

async function purgeSql(env,fetch){
 const num=v=>{const x=Number(v);return Number.isFinite(x)&&x>=0?x:0;};
 const [r3,r24]=await Promise.all([sqlRow(env,fetch,PURGE_FAILED_SQL),sqlRow(env,fetch,PURGE_CAPPED_SQL)]);
 return {recent:{runs:num(r3.runs),failedRuns:num(r3.failed_runs)},day:{runs:num(r24.runs),capped:Object.fromEntries(PURGED_TABLES.map(t=>[t,num(r24['capped_'+t])]))}};
}

// A missing row or an empty sum is {mails:null}, which evaluate() reads as unknown.
async function mailMonthSql(env,fetch,now){
 const row=await sqlRow(env,fetch,mailSql(now)),x=row.mails==null||row.mails===''?NaN:Number(row.mails);
 return {mails:Number.isFinite(x)&&x>=0?x:null,month:monthOf(now).month};
}

// Counts per fixed code; any other family or code in a row is dropped, so nothing but ACCOUNT_ERRORS words and numbers
// can reach an incident body. No row is 0 (a quiet hour), a failed query throws and reads as unknown.
async function abuseSql(env,fetch){
 const num=v=>{const x=Number(v);return Number.isFinite(x)&&x>=0?x:0;};
 const rows=await sqlRows(env,fetch,ABUSE_SQL);
 const codes=Object.fromEntries(ABUSE_CODES.map(c=>[c,0]));let webhook=0;
 for(const r of rows){
  if(r.family==='account'&&ABUSE_CODES.includes(r.code))codes[r.code]+=num(r.n);
  else if(r.family==='plaid'&&r.code===WEBHOOK_CODE)webhook+=num(r.n);
 }
 return {codes,webhook};
}

// No wallet PUT point is 0 pushes in every window (unknown, not ok); a failed query throws and reads as unknown.
async function syncRefusedSql(env,fetch){
 const num=v=>{const x=Number(v);return Number.isFinite(x)&&x>=0?x:0;};
 const row=await sqlRow(env,fetch,SYNC_REFUSED_SQL);
 return Object.fromEntries(Object.keys(SYNC_WINDOW_HOURS).map(w=>[w,{pushes:num(row['pushes_'+w]),...Object.fromEntries(SYNC_CODES.map(c=>[c,num(row[c+'_'+w])]))}]));
}

// No plaid points in the window is 0 refusals, not unknown: most days nobody links a card.
async function plaidLimitSql(env,fetch){
 const x=Number((await sqlRow(env,fetch,PLAID_LIMIT_SQL)).refusals);
 return Number.isFinite(x)&&x>=0?x:0;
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
async function rateLongerSql(env,fetch){
 const ws=Object.keys(RATE_WINDOW_HOURS);
 const rows=await Promise.all(ws.flatMap(w=>[sql(env,fetch,RATE_WINDOW_SQL[w]),sql(env,fetch,RATE_BASELINE_SQL[w])]));
 return Object.fromEntries(ws.map((w,i)=>[w,{current:rows[2*i],baseline:rows[2*i+1]}]));
}
// A missing or empty p95 is null, which latencyRegression reads as unknown.
async function latencySql(env,fetch){
 const one=async q=>{const row=await sqlRow(env,fetch,q),t=Number(row.turns),p=row.p95==null||row.p95===''?NaN:Number(row.p95);return {turns:Number.isFinite(t)&&t>=0?t:0,p95:Number.isFinite(p)&&p>=0?p:null};};
 const rows=await Promise.all(LATENCY_WINDOWS.flatMap(w=>[one(LATENCY_SQL[w]),one(LATENCY_BASELINE_SQL[w])]));
 return Object.fromEntries(LATENCY_WINDOWS.map((w,i)=>[w,{current:rows[2*i],baseline:rows[2*i+1]}]));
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
 * rateLonger is {'24h','7d','28d'} of {current,baseline} results (or null) for `repair` and `fallback` (#823).
 * purge is {recent:{runs,failedRuns}, day:{runs,capped:{table:runs}}} (or null) for the purge of expired rows (#844).
 * mail is {mails, month} (or null; mails null when the row is missing) for the month-to-date sign-in code mails (#860).
 * plaid is {items, refusals} (or null) for the Plaid slots (#861): items is countItems' result or null (no DB, no Plaid
 * keys, or unreadable), refusals the plaid_limit answers of the last 24 hours or null when unreadable.
 * abuse is {codes:{code:count}, webhook} (or null when unreadable) for the abuse signal (#916).
 * syncRefused is {'1h','24h','7d'} of {pushes, invalid_document, too_large} (or null when unreadable) for sync_refused (#1065).
 * usage is {date, day:{micros,clients,top,stopped}, accounts:[micros], lines:{dayBudgetMicros,clientDayMicros,accountMonthMicros}}
 * (or null when unreadable) for budget_day, heavy_use, stopped and stopped_total (#1585).
 * latency is {'1h','24h','7d'} of {current,baseline} rows {turns, p95} (p95 in ms or null), or null when unreadable (#901).
 */
export function evaluate({hour,week,spend,usage,recent,push,pushRecent,accounts,errorsLonger,accountsLonger,rateLonger,purge,mail,plaid,latency,abuse,syncRefused,bankReads},t=DEFAULT_THRESHOLDS){
 const out=[];
 if(spend&&spend.budgetMicros>0){
  const pct=100*spend.micros/spend.budgetMicros;
  out.push({signal:'budget',state:pct>=t.budgetPercent?'breach':'ok',figures:{usedPercent:round(pct),thresholdPercent:t.budgetPercent}});
 }else out.push({signal:'budget',state:'unknown',figures:{}});
 out.push(...clientUse(usage,spend,t));
 out.push(silence(recent,week,t));
 out.push(pushSender(push,pushRecent,t));
 out.push(accountRoutes(accounts,accountsLonger,t));
 out.push(purgeRuns(purge));
 out.push(mailQuota(mail,t));
 out.push(plaidSlots(plaid,t));
 out.push(abuseRuns(abuse,t));
 out.push(syncRefusedRuns(syncRefused,t));
 out.push(...bankReadShares(bankReads,t));
 out.push(errorRate(hour,errorsLonger,t));
 for(const [signal,key] of [['repair','repaired'],['fallback','fallbacks']])out.push(relativeRate(signal,key,hour,week,rateLonger,t));
 out.push(latencyRegression(latency,t));
 return out;
}
// budget_day, heavy_use, stopped, stopped_total (#1585). Figures are counts and percentages: the ledger's summary holds no
// client or account id, so none can reach an incident body. `window` is the day, so an open incident is commented once a day.
const TOTAL_LIMITS=['daily_budget','monthly_budget'];
const OWN_LIMITS=Object.keys(LIMIT_CODES).filter(l=>!TOTAL_LIMITS.includes(l));
// Share of a monthly line at which it may refuse a call, whose worst case is reserved first. With nobody refused yet today a
// spent month then reads unknown, not healthy, so an open incident is not closed at midnight and opened again each day.
const SPENT_PERCENT=95;
function clientUse(usage,spend,t){
 if(!usage)return ['budget_day','heavy_use','stopped','stopped_total'].map(signal=>({signal,state:'unknown',figures:{}}));
 const {date,day,accounts,lines}=usage,out=[],verdict=(signal,breach,figures)=>out.push({signal,state:breach?'breach':'ok',window:'day',figures:{day:date,...figures}});
 if(lines.dayBudgetMicros>0){
  const pct=100*day.micros/lines.dayBudgetMicros;
  verdict('budget_day',pct>=t.budgetDayPercent,{usedPercent:round(pct),thresholdPercent:t.budgetDayPercent,clients:day.clients});
 }else out.push({signal:'budget_day',state:'unknown',figures:{}});
 const share=(n,line)=>line>0?100*n/line:0,heavy=(top,line)=>top.filter(n=>share(n,line)>=t.heavyUsePercent).length;
 const clients=heavy(day.top,lines.clientDayMicros),months=heavy(accounts,lines.accountMonthMicros);
 verdict('heavy_use',clients+months>0,{clientsOverDailyThreshold:clients,accountsOverMonthlyThreshold:months,highestPercentOfDailyLine:round(share(day.top[0]||0,lines.clientDayMicros)),highestPercentOfMonthlyLine:round(share(accounts[0]||0,lines.accountMonthMicros)),thresholdPercent:t.heavyUsePercent});
 for(const [signal,limits] of [['stopped',OWN_LIMITS],['stopped_total',TOTAL_LIMITS]]){
  const counts=Object.fromEntries(limits.map(l=>[l,day.stopped[l]||0]));
  const spent=signal==='stopped'?share(accounts[0]||0,lines.accountMonthMicros)>=SPENT_PERCENT:!!spend&&spend.budgetMicros>0&&100*spend.micros/spend.budgetMicros>=SPENT_PERCENT;
  if(spent&&!limits.some(l=>counts[l]>0))out.push({signal,state:'unknown',figures:{}});
  else verdict(signal,limits.some(l=>counts[l]>0),counts);
 }
 return out;
}
// Count names per window, so an incident body says which window decided and how many turns or requests it had.
const IN_WINDOW={'1h':'LastHour','24h':'Last24Hours','7d':'Last7Days','28d':'Last28Days'};
// The baseline of each repair/fallback window (#823): the 7 days before the hour or the 24 hours, the 28 days before
// the 7 days, the 84 days before the 28 days. The hourly figures keep their names (weekMeanPercent, turnsPriorWeek).
const PRIOR={'1h':'PriorWeek','24h':'Prior7Days','7d':'Prior28Days','28d':'Prior84Days'};
// repair/fallback: the rate over the first of the last hour, 24 hours, 7 days and 28 days with at least minTurns turns,
// against its mean over that window's baseline, which needs minTurns turns too (below it the verdict is unknown).
function relativeRate(signal,key,hour,week,longer,t){
 const rows={'1h':hour&&{current:hour,baseline:week},'24h':longer?.['24h'],'7d':longer?.['7d'],'28d':longer?.['28d']};
 let window=null;
 for(const w of RATE_WINDOWS){const row=rows[w];if(!row||!row.current)break;if(row.current.turns>=t.minTurns){window=w;break;}}
 if(!window){
  const figures={turnsLastHour:hour?hour.turns:null,minTurns:t.minTurns};
  for(const w of ['24h','7d','28d'])if(rows[w]?.current)figures['turns'+IN_WINDOW[w]]=rows[w].current.turns;
  return {signal,state:'unknown',figures};
 }
 const {current,baseline}=rows[window],turnsKey='turns'+IN_WINDOW[window],priorKey='turns'+PRIOR[window];
 if(!baseline||baseline.turns<t.minTurns){
  const figures={window,[turnsKey]:current.turns,minTurns:t.minTurns};
  if(baseline)figures[priorKey]=baseline.turns;
  return {signal,state:'unknown',window,figures};
 }
 const rate=100*current[key]/current.turns,mean=100*baseline[key]/baseline.turns;
 const breach=rate>=t.minRatePercent&&rate>=t.rateMultiple*mean;
 const meanKey=window==='1h'?'weekMeanPercent':'baselineMeanPercent';
 return {signal,state:breach?'breach':'ok',window,figures:{window,ratePercent:round(rate),[meanKey]:round(mean),multiple:t.rateMultiple,[turnsKey]:current.turns,[priorKey]:baseline.turns}};
}
// latency (#901): the p95 duration over the first of the last hour, 24 hours and 7 days with at least minTurns turns,
// against the p95 of that window's baseline, which needs minTurns turns too. Breach needs both the floor and the ratio.
function latencyRegression(latency,t){
 let window=null;
 for(const w of LATENCY_WINDOWS){const row=latency?.[w];if(!row||!row.current)break;if(row.current.turns>=t.minTurns){window=w;break;}}
 if(!window){
  const figures={turnsLastHour:latency?.['1h']?.current?latency['1h'].current.turns:null,minTurns:t.minTurns};
  for(const w of ['24h','7d'])if(latency?.[w]?.current)figures['turns'+IN_WINDOW[w]]=latency[w].current.turns;
  return {signal:'latency',state:'unknown',figures};
 }
 const {current,baseline}=latency[window],turnsKey='turns'+IN_WINDOW[window],priorKey='turns'+PRIOR[window];
 if(!baseline||baseline.turns<t.minTurns||current.p95==null||baseline.p95==null){
  const figures={window,[turnsKey]:current.turns,minTurns:t.minTurns};
  if(baseline)figures[priorKey]=baseline.turns;
  return {signal:'latency',state:'unknown',window,figures};
 }
 const breach=current.p95>=t.latencyP95FloorMs&&current.p95>=t.latencyP95Ratio*baseline.p95;
 return {signal:'latency',state:breach?'breach':'ok',window,figures:{window,p95Ms:Math.round(current.p95),baselineP95Ms:Math.round(baseline.p95),floorMs:t.latencyP95FloorMs,ratio:t.latencyP95Ratio,[turnsKey]:current.turns,[priorKey]:baseline.turns}};
}
// The first of the last hour, 24 hours and 7 days whose `count` reaches `min`, or null when none does (or one is unreadable).
function pickWindow(hour,longer,count,min){
 const rows={'1h':hour,'24h':longer?.['24h'],'7d':longer?.['7d']};
 for(const w of WINDOWS){const row=rows[w];if(!row)return {window:null,rows};if(row[count]>=min)return {window:w,row,rows};}
 return {window:null,rows};
}
// errors: error rate over the first window with at least minTurns turns.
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
// purge: breach when every purge run of the last 3 hours had a failed table, or when one table hit the per-run cap in
// every run of the last 24 hours. No purge point in the last 24 hours (before the deploy, or the trigger stopped) or an
// unreadable source is unknown; so is a healthy day without a run in the last 3 hours.
function purgeRuns(purge){
 if(!purge||!purge.day||purge.day.runs<=0)return {signal:'purge',state:'unknown',figures:{runsLast3Hours:purge?.recent?purge.recent.runs:null,runsLast24Hours:purge?.day?purge.day.runs:null}};
 const {recent,day}=purge;
 const capped=PURGED_TABLES.filter(t=>day.capped[t]>=day.runs);
 const failing=recent.runs>0&&recent.failedRuns>=recent.runs;
 const figures={runsLast3Hours:recent.runs,runsWithFailedTablesLast3Hours:recent.failedRuns,runsLast24Hours:day.runs,tablesCappedInEveryRunLast24Hours:capped.length?capped.join(', '):'none',perTableCap:PURGE_PER_TABLE};
 if(failing||capped.length)return {signal:'purge',state:'breach',figures};
 return {signal:'purge',state:recent.runs>0?'ok':'unknown',figures};
}
// mail: month-to-date mails at or above mailMonthlyPercent of mailMonthlyIncluded. An unreadable query or a missing row is
// unknown. Figures are counts and percentages only.
function mailQuota(mail,t){
 const figures={includedPerMonth:t.mailMonthlyIncluded,thresholdPercent:t.mailMonthlyPercent};
 if(!mail||mail.mails==null)return {signal:'mail',state:'unknown',figures};
 const pct=100*mail.mails/t.mailMonthlyIncluded;
 return {signal:'mail',state:pct>=t.mailMonthlyPercent?'breach':'ok',figures:{month:mail.month,mailsMonthToDate:round(mail.mails),usedPercent:round(pct),...figures}};
}
// plaid_slots (#861): breach when the Items held reach plaidSlotsPercent of plaidItemLimit, or when any plaid_limit
// refusal was recorded in the last 24 hours. No count (no DB, no Plaid keys, unreadable) is unknown; so is a count under
// the threshold whose refusals could not be read. Figures are counts and fixed status names only.
const ITEM_STATUSES=['ok','login_required','pending_disconnect','error','revoked'];
export const itemsByStatus=items=>ITEM_STATUSES.map(s=>`${s} ${items.byStatus[s]||0}`).concat(items.other?[`other ${items.other}`]:[]).join(', ');
function plaidSlots(plaid,t){
 const refusals=plaid&&typeof plaid.refusals==='number'?plaid.refusals:null,items=plaid?.items;
 const figures={itemLimit:t.plaidItemLimit,thresholdPercent:t.plaidSlotsPercent,plaidLimitRefusalsLast24Hours:refusals==null?'unreadable':round(refusals)};
 if(!items)return {signal:'plaid_slots',state:'unknown',figures};
 // Used: every Item created (the trial counts removed ones too), never fewer than held; a count without it is held only.
 const used=Number.isInteger(items.used)?items.used:items.held,pct=100*used/t.plaidItemLimit;
 const all={itemsUsed:used,itemsHeld:items.held,usedPercent:round(pct),...figures,itemsByStatus:itemsByStatus(items)};
 if(pct>=t.plaidSlotsPercent||refusals>0)return {signal:'plaid_slots',state:'breach',figures:all};
 return {signal:'plaid_slots',state:refusals==null?'unknown':'ok',figures:all};
}
// abuse (#916): the last hour's account refusals that point at guessing or flooding, summed, at or above abuseHourly; or
// any forged Plaid webhook. An unreadable query is unknown. Figures are counts per fixed code and the threshold only.
function abuseRuns(abuse,t){
 if(!abuse||!abuse.codes)return {signal:'abuse',state:'unknown',figures:{thresholdPerHour:t.abuseHourly}};
 const total=ABUSE_CODES.reduce((a,c)=>a+(abuse.codes[c]||0),0),webhook=abuse.webhook||0;
 const figures={accountRefusalsLastHour:round(total),...Object.fromEntries(ABUSE_CODES.map(c=>[c,round(abuse.codes[c]||0)])),[WEBHOOK_CODE]:round(webhook),thresholdPerHour:t.abuseHourly};
 return {signal:'abuse',state:total>=t.abuseHourly||webhook>0?'breach':'ok',figures};
}
// sync_refused (#1065): the first of the last hour, 24 hours and 7 days with at least syncMinPushes wallet pushes decides:
// breach on any invalid_document or at least syncTooLarge too_large. None of the three has enough pushes, or an unreadable
// query, is unknown. Figures are counts per fixed code and the thresholds only.
function syncRefusedRuns(sync,t){
 const rows=sync&&{'1h':sync['1h'],'24h':sync['24h'],'7d':sync['7d']};
 const window=rows&&WINDOWS.find(w=>rows[w]&&rows[w].pushes>=t.syncMinPushes);
 if(!window){
  const figures={minPushes:t.syncMinPushes};
  if(rows)for(const w of WINDOWS)if(rows[w])figures['pushes'+IN_WINDOW[w]]=round(rows[w].pushes);
  return {signal:'sync_refused',state:'unknown',figures};
 }
 const row=rows[window],n=IN_WINDOW[window];
 const figures={window,['pushes'+n]:round(row.pushes),['invalid_document'+n]:round(row.invalid_document||0),['too_large'+n]:round(row.too_large||0),tooLargeThreshold:t.syncTooLarge};
 return {signal:'sync_refused',state:(row.invalid_document||0)>0||(row.too_large||0)>=t.syncTooLarge?'breach':'ok',window,figures};
}
// bank_reads (#1132): one verdict per bank that reported in the last 24 hours, each with its own incident; a bank below
// the minimum is unknown, so it neither opens nor closes one. No report at all, or an unreadable query, is one unknown.
function bankReadShares(banks,t){
 const names=Object.keys(banks||{}).sort();
 if(!names.length)return [{signal:'bank_reads',state:'unknown',figures:{minReads:t.bankReadMinReads}}];
 return names.map(bank=>{
  const c=banks[bank],reads=c.ok+c.partial+c.structure_changed+c.no_data;
  const figures={bank,window:'24h',readsLast24Hours:round(reads),structure_changed:round(c.structure_changed),partial:round(c.partial),minReads:t.bankReadMinReads,thresholdPercent:t.bankReadPercent};
  if(reads<t.bankReadMinReads)return {signal:'bank_reads',bank,state:'unknown',window:'24h',figures};
  const pct=100*(c.structure_changed+c.partial)/reads;
  return {signal:'bank_reads',bank,state:pct>=t.bankReadPercent?'breach':'ok',window:'24h',figures:{...figures,sharePercent:round(pct)}};
 });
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

// --- GitHub. Fine-grained token, issues write on this repository only (GITHUB_TOKEN, a Worker secret). `labels` are what a
// new issue gets and what the search asks for; the wallet check (walletCheck.js) has its own.
export function githubClient(env,fetch,labels=LABELS){
 const repo=/^[\w.-]+\/[\w.-]+$/.test(env.GITHUB_REPO||'')?env.GITHUB_REPO:'stl00/Cardybara';
 const call=async(path,init={})=>{
  const r=await fetch(githubApi(env)+'/repos/'+repo+path,{...init,headers:{Authorization:'Bearer '+env.GITHUB_TOKEN,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'cardybara-gateway-alerts',...(init.body?{'Content-Type':'application/json'}:{})}});
  if(!r.ok){await r.body?.cancel().catch(()=>{});throw Error('github_'+r.status);}
  return r.json();
 };
 return {
  open:()=>call('/issues?state=open&labels='+labels[0]+'&per_page=100'),
  // Open and closed, the last changed first, by the last label alone: triage may take another one off.
  all:()=>call('/issues?state=all&labels='+labels.at(-1)+'&sort=updated&direction=desc&per_page=100'),
  create:(title,body)=>call('/issues',{method:'POST',body:JSON.stringify({title,body,labels})}),
  comment:(number,body)=>call(`/issues/${number}/comments`,{method:'POST',body:JSON.stringify({body})}),
  edit:(number,body)=>call('/issues/'+number,{method:'PATCH',body:JSON.stringify({body})}),
  close:number=>call('/issues/'+number,{method:'PATCH',body:JSON.stringify({state:'closed',state_reason:'completed'})}),
 };
}

const figures=f=>Object.entries(f).map(([k,v])=>`- ${k}: ${v}`).join('\n');
// version: CF_VERSION_METADATA ({id, tag}); a bare id string is read as an untagged version. The id comes from
// Cloudflare and is printed as before; the tag is shown only when it has the commit shape (release.js).
export function incidentBody(result,version,at){
 const v=typeof version==='string'?{id:version}:version||{};
 return `Signal: ${MEANING[result.signal]}\nChecked: ${at}\nWorker version: ${v.id||'unknown'} (${commitLabel(v.tag)})\n\n${figures(result.figures)}\n\nAggregates only. What the signal means and how to act: ${DOCS_URL}`;
}
// A per-bank verdict (#1132) has its own incident: the title ends in the bank's registry name.
const nameOf=r=>r.bank?r.signal+' '+r.bank:r.signal;
const titleOf=r=>TITLE+nameOf(r);

// A breach decided on the day, 24h, 7d or 28d window comments on its open incident at most once a day (#773): not when the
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
  const existing=open.find(i=>!i.pull_request&&i.title===titleOf(r));
  if(r.state==='breach'){
   // `blind` comments at most once a day too (#822): a dead token would otherwise post 24 comments a day.
   const daily=r.signal==='blind'||(r.window&&r.window!=='1h');
   if(existing&&daily&&recentlyUpdated(existing,at))continue;
   if(existing){await gh.comment(existing.number,'Still breached.\n\n'+incidentBody(r,version,at));done.push(nameOf(r)+':commented');}
   else{await gh.create(titleOf(r),incidentBody(r,version,at));done.push(nameOf(r)+':opened');}
  }else if(r.state==='ok'&&existing){
   await gh.comment(existing.number,'Healthy again.\n\n'+incidentBody(r,version,at));await gh.close(existing.number);done.push(nameOf(r)+':closed');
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
  let spend=null,usage=null,hour=null,week=null,recent=null,push=null,pushRecent=null,accounts=null,accountsLonger=null,errorsLonger=null,rateLonger=null,purge=null,mail=null,plaidRefusals=null,plaidItems=null,latency=null,abuse=null,syncRefused=null,bankReads=null;
  try{
   const month=new Date(now()).toISOString().slice(0,7);
   const {micros}=await callLedger(env,'month',{month});
   if(Number.isFinite(micros)&&config.monthlyBudgetMicros>0)spend={micros,budgetMicros:config.monthlyBudgetMicros};
  }catch{say('ledger_unreadable');blind.push('ledger_unreadable');}
  try{
   // The UTC day the last hour was in: the first check after midnight judges the whole day before, so its last hour is not missed.
   const date=new Date(now()-3600e3).toISOString().slice(0,10),today=new Date(now()).toISOString().slice(0,10);
   usage={...await callLedger(env,'usage',{today,date}),date,lines:{dayBudgetMicros:config.dailyBudgetMicros,clientDayMicros:config.clientDayMicros,accountMonthMicros:config.accountMonthMicros}};
  }catch{say('usage_unreadable');usage=null;if(!blind.length)blind.push('usage_unreadable');}
  if(env.ANALYTICS_SQL_TOKEN&&env.CF_ACCOUNT_ID){
   const failed=[];
   try{[hour,week,recent]=await Promise.all([sql(env,fetch,HOUR_SQL),sql(env,fetch,WEEK_SQL),sql(env,fetch,SILENCE_SQL)]);}catch{say('metrics_unreadable');failed.push(1);hour=week=recent=null;}
   try{errorsLonger=await errorsLongerSql(env,fetch);}catch{say('errors_window_metrics_unreadable');failed.push(1);errorsLonger=null;}
   try{rateLonger=await rateLongerSql(env,fetch);}catch{say('rate_window_metrics_unreadable');failed.push(1);rateLonger=null;}
   try{({push,pushRecent}=await pushSql(env,fetch));}catch{say('push_metrics_unreadable');failed.push(1);push=pushRecent=null;}
   try{accounts=await accountsWindowSql(env,fetch,ACCOUNTS_SQL,ACCOUNTS_ROUTES_SQL);}catch{say('accounts_metrics_unreadable');failed.push(1);accounts=null;}
   try{accountsLonger=await accountsLongerSql(env,fetch);}catch{say('accounts_window_metrics_unreadable');failed.push(1);accountsLonger=null;}
   try{purge=await purgeSql(env,fetch);}catch{say('purge_metrics_unreadable');failed.push(1);purge=null;}
   try{mail=await mailMonthSql(env,fetch,now());}catch{say('mail_metrics_unreadable');failed.push(1);mail=null;}
   try{plaidRefusals=await plaidLimitSql(env,fetch);}catch{say('plaid_limit_metrics_unreadable');failed.push(1);plaidRefusals=null;}
   try{latency=await latencySql(env,fetch);}catch{say('latency_metrics_unreadable');failed.push(1);latency=null;}
   try{abuse=await abuseSql(env,fetch);}catch{say('abuse_metrics_unreadable');failed.push(1);abuse=null;}
   try{syncRefused=await syncRefusedSql(env,fetch);}catch{say('sync_refused_metrics_unreadable');failed.push(1);syncRefused=null;}
   try{bankReads=bankReadCounts(await sqlRows(env,fetch,BANK_READS_SQL));}catch{say('bank_reads_metrics_unreadable');failed.push(1);bankReads=null;}
   // Every metrics query failing (all thirteen groups) is blind; one failed query among readable ones is not.
   if(failed.length===13)blind.push('metrics_unreadable');
  }else{
   say('sql_token_missing');
   if(!env.ANALYTICS_SQL_TOKEN)blind.push('sql_token_missing');
   if(!env.CF_ACCOUNT_ID)blind.push('account_id_missing');
  }
  // Plaid slots (#861): one aggregate count from D1, never a Plaid API call. Without a DB or Plaid keys it stays unknown.
  if(itemsCountable(env)){try{plaidItems=await countItems(env,{before:slotSettings(settings).before});}catch{say('plaid_items_unreadable');plaidItems=null;}}
  const plaid={items:plaidItems,refusals:plaidRefusals};
  const results=evaluate({hour,week,spend,usage,recent,push,pushRecent,accounts,accountsLonger,errorsLonger,rateLonger,purge,mail,plaid,latency,abuse,syncRefused,bankReads},thresholds);
  results.push(await blindVerdict(blind,{kv:env.INVITES,now:now(),thresholds,say}));
  const done=await applyIncidents(results,{gh:githubClient(env,fetch),version:env.CF_VERSION_METADATA,at:new Date(now()).toISOString()});
  say({states:Object.fromEntries(results.map(r=>[nameOf(r),r.state])),done});
  return {results,done};
 }catch(e){say({failed:String(e?.message||'error').slice(0,40)});return {failed:true};}
}
