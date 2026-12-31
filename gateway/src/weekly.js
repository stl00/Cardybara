// Weekly assistant operations digest (stl00/Cardybara#774), run from the hourly alert Cron Trigger (worker.js), not a
// trigger or Worker of its own. Once per ISO week it comments on the one open issue titled `Assistant weekly report`
// (label `infra`, opened when none is open) with the previous ISO week's aggregates: agent turns, error, repair and
// fallback rates, the top error codes, model calls per turn, month-to-date spend from the UsageLedger, push sender
// counts, account/Plaid/web push requests and 5xx per fixed route name, their 4xx refusal codes per family (#915), purge runs of expired account rows (#844), sign-in code mails
// sent in the week and month to date against the included monthly quota (#860), Plaid Items held against the plan's
// Item limit by status and plaid_limit refusals in the week (#861), agent turns per client channel and build (#881), the KV switches at the time of the run and agent answer latency p50/p95 for
// the week and the week before (#882), calls per assistant tool (#902), Worker version ids, the running version and its commit tag (#854), and the cumulative agent
// turns since 2026-11-17 (with a one-time line when they cross 50, the trigger for the target re-read in #715).
//
// The comment carries the week key (`<!-- weekly-report:2026-W48 -->`); a run that finds it among the issue's latest
// comments does nothing. A missing token or an unreadable source is logged and nothing is posted; the next hourly run
// tries again. Only numbers, fixed route names, error codes matching ^[a-z_]{1,40}$, version ids and commit tags matching
// ^[0-9a-f]{7,40}(-dirty)?$, client channels (extension, web, other), client builds of metrics.js CLIENT_BUILD, switch key
// names, tool names of the switch rule and model names in ALLOWED_MODELS (an invalid switch shows as `invalid`) reach the body:
// never a client id, question, answer, card or address. docs/GATEWAY.md ("Weekly report") describes it.
import {readConfig,withSettings,callLedger,SETTINGS_KEY,LIMIT_CODES} from './gateway.js';
import {readThresholds,itemsByStatus,cloudflareApi,githubApi,bankReadCounts} from './alerts.js';
import {HEALTH_OUTCOMES} from '../../extension-next/health-core.js';
import {countItems,itemsCountable,slotSettings} from './plaid.js';
import {checkLines,readCheckWeek} from './walletCheck.js';
import {walletMaxBytes} from './accounts.js';
import {ROUTE_NAMES,CLIENT_CHANNELS,CLIENT_BUILD,ACCOUNT_ERRORS} from './metrics.js';
import {PURGED_TABLES} from './purge.js';
import {describeVersion} from './release.js';
import {parseSwitches} from './switches.js';

export const TITLE='Assistant weekly report';
export const LABEL='infra';
export const SINCE='2026-11-17';
export const THRESHOLD=50;
export const DOCS_URL='https://github.com/stl00/Cardybara/blob/main/docs/GATEWAY.md#weekly-report';
export const SWITCHES_DOCS_URL='https://github.com/stl00/Cardybara/blob/main/docs/GATEWAY.md#kv-switches';
/**
 * Every tool the agent knows now, wallet and public: a disabled name outside it is stale (#882). Loaded with a dynamic
 * import, only when the report runs: the agent's modules must never load at Worker startup (tests/gateway-startup).
 */
export async function currentTools(){
 const {agentTools}=await import('../../src/walletAgent.js');
 return agentTools.map(t=>t.function.name);
}
const DAY=86400000;
const CODE=/^[a-z_]{1,40}$/,VERSION=/^[0-9a-f][0-9a-f-]{7,39}$/;

/** The ISO week key (`2026-W48`) of a UTC date. */
export function isoWeek(ms){
 const d=new Date(ms),day=(d.getUTCDay()+6)%7;// Monday 0
 const thursday=Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate())-day*DAY+3*DAY;
 const year=new Date(thursday).getUTCFullYear(),week=1+Math.floor((thursday-Date.UTC(year,0,1))/(7*DAY));
 return year+'-W'+String(week).padStart(2,'0');
}
/** The ISO week before the one `now` is in: {key, start, end} (start Monday 00:00 UTC, end the next Monday, exclusive). */
export function previousWeek(now){
 const d=new Date(now),day=(d.getUTCDay()+6)%7;
 const end=Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate())-day*DAY,start=end-7*DAY;
 return {key:isoWeek(start),start,end};
}
const marker=key=>`<!-- weekly-report:${key} -->`;
const at=ms=>`toDateTime('${new Date(ms).toISOString().slice(0,19).replace('T',' ')}')`;
const between=(start,end)=>`timestamp >= ${at(start)} AND timestamp < ${at(end)}`;

// A turn, as in the alert check: an agent request that ended with an answer or an error code.
const TURN="blob1 = 'agent' AND double11 = 0 AND (double12 = 1 OR blob6 != '')";
const ROUTES="blob1 IN ('account', 'plaid', 'webpush')";
const latencySql=w=>`SELECT SUM(_sample_interval) AS turns, quantileWeighted(0.5, double7, _sample_interval) AS p50, quantileWeighted(0.95, double7, _sample_interval) AS p95 FROM cardybara_agent_metrics WHERE ${TURN} AND ${w} FORMAT JSON`;
const tokensSql=w=>`SELECT blob5 AS model, SUM(_sample_interval * double5) AS input, SUM(_sample_interval * double6) AS output FROM cardybara_agent_metrics WHERE blob1 = 'agent' AND ${w} GROUP BY model ORDER BY input DESC LIMIT 50 FORMAT JSON`;
/** The SQL of one report, every count weighted by _sample_interval. */
export function queries(week,now){
 const w=between(week.start,week.end),month=new Date(now),monthStart=Date.UTC(month.getUTCFullYear(),month.getUTCMonth(),1);
 return {
  turns:`SELECT SUM(_sample_interval) AS turns, SUM(_sample_interval * IF(blob6 != '', 1, 0)) AS errors, SUM(_sample_interval * double8) AS repaired, SUM(_sample_interval * double9) AS fallbacks FROM cardybara_agent_metrics WHERE ${TURN} AND ${w} FORMAT JSON`,
  // Model calls of every agent request (a turn that asked for wallet tools spans several requests), divided by turns.
  modelCalls:`SELECT SUM(_sample_interval * double2) AS model_calls FROM cardybara_agent_metrics WHERE blob1 = 'agent' AND ${w} FORMAT JSON`,
  errorCodes:`SELECT blob6 AS code, SUM(_sample_interval) AS count FROM cardybara_agent_metrics WHERE ${TURN} AND blob6 != '' AND ${w} GROUP BY code ORDER BY count DESC LIMIT 20 FORMAT JSON`,
  push:`SELECT SUM(_sample_interval) AS runs, SUM(_sample_interval * double2) AS sent, SUM(_sample_interval * double4) AS failed, SUM(_sample_interval * double5) AS expired FROM cardybara_agent_metrics WHERE blob1 = 'push' AND ${w} FORMAT JSON`,
  // Purge runs (#844): double1..double4 rows deleted per table of PURGED_TABLES, double5 failed tables, double6 capped tables.
  purge:`SELECT SUM(_sample_interval) AS runs, ${PURGED_TABLES.map((t,i)=>`SUM(_sample_interval * double${i+1}) AS ${t}`).join(', ')}, SUM(_sample_interval * IF(double5 > 0, 1, 0)) AS failed_runs, SUM(_sample_interval * IF(double6 > 0, 1, 0)) AS capped_runs FROM cardybara_agent_metrics WHERE blob1 = 'purge' AND ${w} FORMAT JSON`,
  routes:`SELECT blob1 AS family, blob2 AS name, SUM(_sample_interval) AS requests, SUM(_sample_interval * IF(double1 >= 500, 1, 0)) AS server_errors FROM cardybara_agent_metrics WHERE ${ROUTES} AND ${w} GROUP BY family, name ORDER BY family, name LIMIT 100 FORMAT JSON`,
  versions:`SELECT blob2 AS version, SUM(_sample_interval) AS requests FROM cardybara_agent_metrics WHERE blob1 IN ('agent', 'chat') AND ${w} GROUP BY version ORDER BY requests DESC LIMIT 20 FORMAT JSON`,
  // Agent turns per client channel (blob8) and build (blob9, #881). Points from before #881 have neither: their channel
  // reads as `other` and their build as `unknown`.
  // Tool use (#902): the distinct tool_counts blobs (blob7) of the week's turns with the turns that wrote each. Read apart
  // from the strict queries (readToolRows): a failure only turns the line into n/a.
  tools:`SELECT blob7 AS tool_counts, SUM(_sample_interval) AS turns FROM cardybara_agent_metrics WHERE ${TURN} AND blob7 != '' AND ${w} GROUP BY tool_counts ORDER BY turns DESC LIMIT 1000 FORMAT JSON`,
  // Tokens per model (#938): prompt (double5) and completion (double6) tokens of every agent request of the week and of
  // the week before, tool-request rounds included (every request is spend), divided by turns in code. Read apart from the
  // strict queries (readTokenRows): a failure only turns the line into n/a.
  tokens:tokensSql(w),
  tokensPrev:tokensSql(between(week.start-7*DAY,week.start)),
  clients:`SELECT blob8 AS channel, blob9 AS build, SUM(_sample_interval) AS turns FROM cardybara_agent_metrics WHERE ${TURN} AND ${w} GROUP BY channel, build ORDER BY turns DESC LIMIT 200 FORMAT JSON`,
  cumulative:`SELECT SUM(_sample_interval) AS turns FROM cardybara_agent_metrics WHERE ${TURN} AND ${between(Date.parse(SINCE+'T00:00:00Z'),week.end)} FORMAT JSON`,
  monthTurns:`SELECT SUM(_sample_interval) AS turns FROM cardybara_agent_metrics WHERE ${TURN} AND ${between(monthStart,now)} FORMAT JSON`,
  // Sign-in code mails (#860): double3 = mails_sent of account points, in the week and from the start of the month.
  mailsWeek:`SELECT SUM(_sample_interval * double3) AS mails FROM cardybara_agent_metrics WHERE blob1 = 'account' AND ${w} FORMAT JSON`,
  mailsMonth:`SELECT SUM(_sample_interval * double3) AS mails FROM cardybara_agent_metrics WHERE blob1 = 'account' AND ${between(monthStart,now)} FORMAT JSON`,
  // Agent answer latency (#882): duration_ms (double7) of the week's turns and of the week before, quantiles weighted
  // by _sample_interval.
  latency:latencySql(between(week.start,week.end)),
  latencyPrev:latencySql(between(week.start-7*DAY,week.start)),
  // Refusals (#915): 4xx answers of the account, Plaid and web push points with an error code (blob3), per family. Read
  // apart from the strict queries (readRefusalRows): a failure only turns the line into n/a.
  refusals:`SELECT blob1 AS family, blob3 AS code, SUM(_sample_interval) AS count FROM cardybara_agent_metrics WHERE ${ROUTES} AND double1 >= 400 AND double1 < 500 AND blob3 != '' AND ${w} GROUP BY family, code ORDER BY count DESC LIMIT 200 FORMAT JSON`,
  // Stored wallet size (#1066): double4 = wallet_bytes of the successful wallet pushes (sync_push points) of the week. Read
  // apart from the strict queries (readWalletRows): a failure only turns the line into n/a.
  walletSize:`SELECT SUM(_sample_interval) AS writes, MAX(double4) AS largest, quantileWeighted(0.95, double4, _sample_interval) AS p95 FROM cardybara_agent_metrics WHERE blob1 = 'account' AND blob2 = 'sync_push' AND double4 > 0 AND ${w} FORMAT JSON`,
  // Bank reads (#1132): the connector's read-health points of the week per bank and outcome. Read apart from the strict
  // queries (readBankReadRows): a failure only turns the line into n/a.
  bankReads:`SELECT blob2 AS bank, blob4 AS outcome, SUM(_sample_interval) AS count FROM cardybara_agent_metrics WHERE blob1 = 'health' AND ${w} GROUP BY bank, outcome FORMAT JSON`,
  // Plaid slots (#861): the 429 plaid_limit answers of POST /v2/plaid/link (Plaid points, blob3 the error code).
  plaidLimit:`SELECT SUM(_sample_interval) AS refusals FROM cardybara_agent_metrics WHERE blob1 = 'plaid' AND blob3 = 'plaid_limit' AND ${w} FORMAT JSON`,
 };
}

const num=v=>{const x=Number(v);return Number.isFinite(x)&&x>=0?x:0;};
const latencyOf=r=>({turns:num(r.turns),p50:num(r.p50),p95:num(r.p95)});
export const TOP_BUILDS=5;
/**
 * Turns per channel: the TOP_BUILDS most frequent builds, then the rest as `other` and the unrecognised as `unknown`.
 * Only a fixed channel word and a build of the CLIENT_BUILD shape survive; anything else counts as other / unknown.
 */
export function clientMix(rows){
 const per=new Map();
 for(const r of rows||[]){
  const channel=CLIENT_CHANNELS.includes(r?.channel)?r.channel:'other';
  const build=typeof r?.build==='string'&&r.build!=='unknown'&&CLIENT_BUILD.test(r.build)?r.build:'unknown';
  const m=per.get(channel)||new Map();m.set(build,(m.get(build)||0)+num(r?.turns));per.set(channel,m);
 }
 return CLIENT_CHANNELS.filter(c=>per.has(c)).map(channel=>{
  const m=per.get(channel),unknown=m.get('unknown')||0;
  const known=[...m].filter(([b])=>b!=='unknown').sort((a,b)=>b[1]-a[1]||(a[0]<b[0]?-1:1));
  const builds=known.slice(0,TOP_BUILDS).map(([build,turns])=>({build,turns}));
  const other=known.slice(TOP_BUILDS).reduce((t,[,n])=>t+n,0);
  if(other>0)builds.push({build:'other',turns:other});
  if(unknown>0)builds.push({build:'unknown',turns:unknown});
  return {channel,builds};
 }).filter(c=>c.builds.some(b=>b.turns>0));
}
async function sqlRows(env,fetch,query){
 const r=await fetch(`${cloudflareApi(env)}/client/v4/accounts/${encodeURIComponent(env.CF_ACCOUNT_ID)}/analytics_engine/sql`,{method:'POST',headers:{Authorization:'Bearer '+env.ANALYTICS_SQL_TOKEN},body:query});
 if(!r.ok){await r.body?.cancel().catch(()=>{});throw Error('sql_failed');}
 const data=(await r.json())?.data;
 if(!Array.isArray(data))throw Error('sql_failed');
 return data;
}

export const TOOL_ROWS=12;
/**
 * Tool use of the week (#902): rows of {tool_counts: 'name:count,...', turns} to [{tool, turns, calls, disabled}], by calls.
 * turns = weighted turns that ran the tool, calls = its count summed over those turns weighted the same. Only names in
 * `tools` (currentTools()) are kept; any other name (or a malformed pair) folds into one `other` row, so free text never
 * reaches the report. disabled: the names of KV disabledTools, marked on their rows. At most TOOL_ROWS rows.
 */
export function toolUsage(rows,tools,disabled=[]){
 const known=new Set(tools||[]),off=new Set(disabled),per=new Map();
 for(const r of rows||[]){
  const w=num(r?.turns);
  if(!(w>0)||typeof r?.tool_counts!=='string')continue;
  const seen=new Set();
  for(const pair of r.tool_counts.split(',')){
   const [name,count]=pair.split(':'),c=/^\d{1,6}$/.test(count||'')?Number(count):0;
   if(!c)continue;
   const key=known.has(name)?name:'other',e=per.get(key)||{turns:0,calls:0};
   e.calls+=w*c;if(!seen.has(key)){seen.add(key);e.turns+=w;}
   per.set(key,e);
  }
 }
 return [...per].map(([tool,e])=>({tool,turns:e.turns,calls:e.calls,disabled:off.has(tool)}))
  .sort((a,b)=>b.calls-a.calls||(a.tool<b.tool?-1:1)).slice(0,TOOL_ROWS);
}
/** The tool_counts rows of the week, or null when the query fails (the report still posts, the line reads n/a). */
export async function readToolRows(env,fetch,week,now){
 try{return await sqlRows(env,fetch,queries(week,now).tools);}catch{return null;}
}

/**
 * Token sums of one week (#938): rows of {model, input, output} to [{model, input, output}] sorted by model name. Only
 * names in `models` (ALLOWED_MODELS) are kept; any other value of blob5 folds into one `other` row, so free text never
 * reaches the report.
 */
export function tokenUsage(rows,models){
 const known=new Set(models||[]),per=new Map();
 for(const r of rows||[]){
  const key=typeof r?.model==='string'&&known.has(r.model)?r.model:'other',e=per.get(key)||{input:0,output:0};
  e.input+=num(r?.input);e.output+=num(r?.output);per.set(key,e);
 }
 return [...per].map(([model,e])=>({model,...e})).filter(e=>e.input>0||e.output>0).sort((a,b)=>a.model==='other'?1:b.model==='other'?-1:a.model<b.model?-1:1);
}
/** Both weeks' token sums, or null when either query fails (the report still posts, the line reads n/a). */
export async function readTokenRows(env,fetch,week,now,models){
 try{
  const q=queries(week,now),[a,b]=await Promise.all([sqlRows(env,fetch,q.tokens),sqlRows(env,fetch,q.tokensPrev)]);
  return {week:tokenUsage(a,models),before:tokenUsage(b,models)};
 }catch{return null;}
}

export const REFUSAL_CODES=5;
const REFUSAL_FAMILIES=Object.keys(ROUTE_NAMES);
/**
 * Refusal codes of the week (#915): rows of {family, code, count} to [{family, codes:[{code, count}], other}] for the three
 * families, in ROUTE_NAMES order. Per family the REFUSAL_CODES most frequent codes of ACCOUNT_ERRORS (count desc, then name);
 * the rest, the codes the gateway itself wrote as `other` and any code not in ACCOUNT_ERRORS fold into `other`.
 */
export function refusalUsage(rows){
 const per=new Map(REFUSAL_FAMILIES.map(f=>[f,{codes:new Map(),other:0}]));
 for(const r of rows||[]){
  const e=per.get(r?.family);if(!e)continue;
  const c=num(r.count);if(c<=0)continue;
  if(typeof r.code==='string'&&r.code!=='other'&&ACCOUNT_ERRORS.includes(r.code))e.codes.set(r.code,(e.codes.get(r.code)||0)+c);else e.other+=c;
 }
 return REFUSAL_FAMILIES.map(family=>{
  const {codes,other}=per.get(family),sorted=[...codes].sort((a,b)=>b[1]-a[1]||(a[0]<b[0]?-1:1));
  return {family,codes:sorted.slice(0,REFUSAL_CODES).map(([code,count])=>({code,count})),other:other+sorted.slice(REFUSAL_CODES).reduce((t,[,x])=>t+x,0)};
 });
}
export async function readRefusalRows(env,fetch,week,now){
 try{return await sqlRows(env,fetch,queries(week,now).refusals);}catch{return null;}
}

export async function readBankReadRows(env,fetch,week,now){
 try{return await sqlRows(env,fetch,queries(week,now).bankReads);}catch{return null;}
}
/**
 * `Bank reads (connector read-health reports):` then one row per bank, `- Chase: 12 reads, ok 10, partial 1, ...` (#1132).
 * banks: bankReadCounts' result, null when the query failed (`n/a`), empty for `none`. Registry names and fixed codes only.
 */
export function bankReadLines(banks){
 const title='Bank reads (connector read-health reports):';
 if(!banks)return [title+' n/a'];
 const names=Object.keys(banks).sort();
 if(!names.length)return [title+' none'];
 return [title,...names.map(bank=>`- ${bank}: ${n(HEALTH_OUTCOMES.reduce((t,o)=>t+banks[bank][o],0))} reads, ${HEALTH_OUTCOMES.map(o=>`${o} ${n(banks[bank][o])}`).join(', ')}`)];
}

export const WALLET_FLAG_PERCENT=75;
/** Row of the walletSize query to {writes, largest, p95} in bytes, or null for no writes (or an unreadable row). */
export function walletSize(rows){
 const r=rows?.[0],writes=num(r?.writes),largest=num(r?.largest);
 return writes>0&&largest>0?{writes,largest,p95:Math.min(num(r.p95),largest)}:null;
}
export async function readWalletRows(env,fetch,week,now){
 try{return await sqlRows(env,fetch,queries(week,now).walletSize);}catch{return null;}
}
/**
 * `Stored wallet size: largest 262144 bytes (50% of the 524288 byte cap), p95 131072 bytes (25%) over 12 wallet writes`
 * (#1066). size: walletSize' result, null for no writes, undefined for an unreadable query (n/a). The flag is added when
 * the largest wallet is at least WALLET_FLAG_PERCENT of the cap. Numbers only.
 */
export function walletLine(size,cap){
 if(size===undefined)return 'Stored wallet size: n/a';
 if(!size)return 'Stored wallet size: no wallet writes';
 const pc=b=>n(100*b/cap),flag=100*size.largest>=WALLET_FLAG_PERCENT*cap?`; FLAG: the largest wallet is at least ${WALLET_FLAG_PERCENT}% of the cap, raise WALLET_MAX_BYTES or find what grew before pushes fail with too_large`:'';
 return `Stored wallet size: largest ${n(size.largest)} bytes (${pc(size.largest)}% of the ${n(cap)} byte cap), p95 ${n(size.p95)} bytes (${pc(size.p95)}%) over ${n(size.writes)} wallet writes${flag}`;
}

/** Reads the week's figures; throws when any query fails, so a partial report is never posted. */
export async function readFigures(env,fetch,week,now){
 const {tools:_tools,walletSize:_walletSize,refusals:_refusals,tokens:_tokens,tokensPrev:_tokensPrev,bankReads:_bankReads,...strict}=queries(week,now),rows=Object.fromEntries(await Promise.all(Object.entries(strict).map(async([k,v])=>[k,await sqlRows(env,fetch,v)])));
 const one=k=>rows[k][0]||{};
 const t=one('turns');
 // Only codes of the fixed shape reach the body; anything else is counted as `other`.
 const codes=new Map();
 for(const r of rows.errorCodes){const c=typeof r.code==='string'&&CODE.test(r.code)?r.code:'other';codes.set(c,(codes.get(c)||0)+num(r.count));}
 const allowed=new Set(Object.entries(ROUTE_NAMES).flatMap(([f,names])=>names.map(n=>f+'/'+n)));
 const routes=new Map();
 for(const r of rows.routes){const k=r.family+'/'+r.name;if(!allowed.has(k))continue;const e=routes.get(k)||{requests:0,serverErrors:0};e.requests+=num(r.requests);e.serverErrors+=num(r.server_errors);routes.set(k,e);}
 const p=one('push'),g=one('purge');
 return {
  turns:num(t.turns),errors:num(t.errors),repaired:num(t.repaired),fallbacks:num(t.fallbacks),modelCalls:num(one('modelCalls').model_calls),
  errorCodes:[...codes].sort((a,b)=>b[1]-a[1]||(a[0]<b[0]?-1:1)).slice(0,5).map(([code,count])=>({code,count})),
  push:{runs:num(p.runs),sent:num(p.sent),failed:num(p.failed),expired:num(p.expired)},
  purge:{runs:num(g.runs),rows:Object.fromEntries(PURGED_TABLES.map(t=>[t,num(g[t])])),failedRuns:num(g.failed_runs),cappedRuns:num(g.capped_runs)},
  routes:[...routes].sort(([a],[b])=>a<b?-1:1).map(([route,v])=>({route,...v})),
  versions:rows.versions.map(r=>r.version).filter(v=>typeof v==='string'&&VERSION.test(v)),
  cumulative:num(one('cumulative').turns),monthTurns:num(one('monthTurns').turns),
  mails:{week:num(one('mailsWeek').mails),month:num(one('mailsMonth').mails)},
  plaidLimit:num(one('plaidLimit').refusals),
  clients:clientMix(rows.clients),
  latency:{week:latencyOf(one('latency')),before:latencyOf(one('latencyPrev'))},
 };
}

const n=v=>String(Math.round(v*100)/100);
const pct=(part,whole)=>whole>0?n(100*part/whole)+'%':'n/a (no turns)';
/** `Clients: extension 0.9.3 12, unknown 4; web 1b73d31 9` (#881). */
export const clientsLine=clients=>'Clients: '+(clients?.length?clients.map(c=>c.channel+' '+c.builds.map(b=>b.build+' '+n(b.turns)).join(', ')).join('; '):'none');
/**
 * `Switches: assistantOff off, forceModel none, disabledTools none` (#882). switches: parseSwitches' result for the KV
 * settings read by the run, or null when KV could not be read. Only key names, on/off, tool names of the switch rule and
 * models in ALLOWED_MODELS reach it (parseSwitches drops anything else, shown as `invalid`, never its value).
 */
export function switchesLine(parsed,tools){
 if(!parsed)return 'Switches: n/a';
 const {switches:s,invalid}=parsed,bad=new Set(invalid),known=tools&&new Set(tools);
 const tool=name=>!known||known.has(name)?name:name+' (not a current tool)';
 const parts=[
  'assistantOff '+(bad.has('assistantOff')?'invalid':s.assistantOff?'on':'off'),
  'forceModel '+(bad.has('forceModel')?'invalid':s.forceModel||'none'),
  'disabledTools '+(bad.has('disabledTools')?'invalid':s.disabledTools.length?s.disabledTools.map(tool).join(', '):'none'),
 ];
 const pointer=s.assistantOff||s.disabledTools.length?` (see KV switches: ${SWITCHES_DOCS_URL}; clear with \`node scripts/gateway-settings.mjs clear-switch <name>\`)`:'';
 return 'Switches: '+parts.join(', ')+pointer;
}
/**
 * `Tool calls (turns / calls): plan_trip 3 / 3, find_benefits 12 / 15 (disabled), other 1 / 2` (#902). usage: toolUsage's
 * result, null when the query failed (`n/a`), empty for `none`. Only current tool names and `other` reach it.
 */
export const toolsLine=usage=>'Tool calls (turns / calls): '+(!usage?'n/a':usage.length?usage.map(u=>`${u.tool} ${n(u.turns)} / ${n(u.calls)}${u.disabled?' (disabled)':''}`).join(', '):'none');
export const refusalsLine=usage=>'Refusals (account / plaid / webpush): '+(!usage?'n/a':usage.map(u=>{
 const parts=[...u.codes.map(c=>`${c.code} ${n(c.count)}`),...(u.other>0?[`other ${n(u.other)}`]:[])];
 return u.family+' '+(parts.length?parts.join(', '):'none');
}).join('; '));
const ms=v=>String(Math.round(v))+' ms';
const latencyPart=(l,minTurns)=>l&&l.turns>=minTurns?`p50 ${ms(l.p50)}, p95 ${ms(l.p95)} over ${n(l.turns)} turns`:`n/a (${n(l?.turns||0)} turns, under ${n(minTurns)})`;
/**
 * `Agent latency: p50 1200 ms, p95 4800 ms over 40 turns; week before ...` (#882), n/a below minTurns turns, then the
 * thresholds of the hourly `latency` alert by their settings.alerts names (#901), so the line and the alert read alike.
 */
export const latencyLine=(latency,minTurns=20,floorMs=15000,ratio=1.5)=>`Agent latency: ${latencyPart(latency?.week,minTurns)}; week before ${latencyPart(latency?.before,minTurns)}; alert latency at p95 >= ${ms(floorMs)} (latencyP95FloorMs) and >= ${n(ratio)}x baseline p95 (latencyP95Ratio), minTurns ${n(minTurns)}`;
const tokenPart=(usage,turns,minTurns)=>{
 if(!(turns>=minTurns))return `n/a (${n(turns||0)} turns, under ${n(minTurns)})`;
 const per=v=>String(Math.round(v/turns));
 return (usage.length?usage.map(u=>`${u.model} ${per(u.input)} / ${per(u.output)}`).join(', '):'none')+` over ${n(turns)} turns`;
};
/**
 * `Tokens per turn (in / out): deepseek-flash 5200 / 310 over 14 turns; week before 4800 / 300 over 9 turns` (#938).
 * usage: {week, before} of tokenUsage, null when the query failed (`n/a`); turns: this week's and the week before's turns;
 * n/a below minTurns turns. Only numbers, ALLOWED_MODELS names and `other` reach it.
 */
export const tokensLine=(usage,turns,minTurns=20)=>'Tokens per turn (in / out): '+(!usage?'n/a':`${tokenPart(usage.week,turns?.week,minTurns)}; week before ${tokenPart(usage.before,turns?.before,minTurns)}`);
const usd=micros=>'$'+(micros/1e6).toFixed(2);
/**
 * Use per person over the week (#1585), from the ledger's day summaries, which hold no ids. days: those summaries, or null when
 * the ledger could not be read. A person stopped on two days counts twice, because a day's ids are not kept to compare.
 */
export function clientUseLine(days){
 if(!days)return 'Use per person: n/a';
 if(!days.length)return 'Use per person: no day recorded';
 const sum=f=>days.reduce((a,d)=>a+f(d),0);
 return `Use per person: ${usd(sum(d=>d.micros))} in all over ${days.length} of 7 days recorded, highest by one person in a day ${usd(Math.max(0,...days.map(d=>d.top[0]||0)))}; people stopped, summed per day: ${Object.keys(LIMIT_CODES).map(l=>`${l} ${n(sum(d=>d.stopped[l]||0))}`).join(', ')}`;
}
/**
 * The comment for one week. f: readFigures' result; spend: {micros, budgetMicros, month} (budgetMicros 0 when unset).
 * running: CF_VERSION_METADATA ({id, tag}) of the Worker that runs the report; describeVersion filters both.
 * Only numbers and the strings readFigures already filtered reach it. mailIncluded: the included mails a month (the
 * alert threshold mailMonthlyIncluded, #860). f.plaidItems: countItems' result read when the report runs, or null (no DB,
 * no Plaid keys, unreadable); plaidItemLimit: the alert threshold of the same name (#861). f.switches: parseSwitches'
 * result or null (KV unreadable), f.tokenUsage: readTokenRows' result or null; f.tools: currentTools() when a tool is disabled; minTurns: the alert threshold below which latency is n/a (#882);
 * latencyAlert: {floorMs, ratio}, the latency alert's latencyP95FloorMs and latencyP95Ratio (#901).
 */
export function reportBody(week,f,spend,running,mailIncluded=3000,plaidItemLimit=20,minTurns=20,latencyAlert={floorMs:15000,ratio:1.5},walletCap=524288){
 const lines=[marker(week.key),`## Week ${week.key} (${new Date(week.start).toISOString().slice(0,10)} to ${new Date(week.end-DAY).toISOString().slice(0,10)}, UTC)`,''];
 lines.push(`Agent turns: ${n(f.turns)}`);
 lines.push(`- error rate: ${pct(f.errors,f.turns)} (${n(f.errors)})`);
 lines.push(`- repair rate: ${pct(f.repaired,f.turns)} (${n(f.repaired)})`);
 lines.push(`- fallback rate: ${pct(f.fallbacks,f.turns)} (${n(f.fallbacks)})`);
 lines.push(`- model calls per turn: ${f.turns>0?n(f.modelCalls/f.turns):'n/a (no turns)'}`);
 lines.push('',latencyLine(f.latency,minTurns,latencyAlert.floorMs,latencyAlert.ratio));
 lines.push('','Top error codes:');
 if(f.errorCodes.length)for(const e of f.errorCodes)lines.push(`- ${e.code}: ${n(e.count)}`);else lines.push('- none');
 const perTurn=spend.monthTurns>0?`, ${usd(spend.micros/spend.monthTurns)} per turn over ${n(spend.monthTurns)} month-to-date turns`:', per turn n/a (no month-to-date turns)';
 lines.push('',`Spend (UsageLedger, month to date ${spend.month}): ${usd(spend.micros)} of ${spend.budgetMicros>0?usd(spend.budgetMicros):'no'} budget${perTurn}`);
 if('clientUse' in f)lines.push('',clientUseLine(f.clientUse));
 lines.push('',`Push sender: ${n(f.push.runs)} runs, ${n(f.push.sent)} sent, ${n(f.push.failed)} failed, ${n(f.push.expired)} expired`);
 const pg=f.purge||{runs:0,rows:{},failedRuns:0,cappedRuns:0};
 lines.push('',`Purge of expired account rows: ${n(pg.runs)} runs, rows deleted ${PURGED_TABLES.map(t=>`${t} ${n(pg.rows[t]||0)}`).join(', ')}; ${n(pg.failedRuns)} runs with a failed table, ${n(pg.cappedRuns)} runs at the per-table cap`);
 const ml=f.mails||{week:0,month:0};
 lines.push('',`Sign-in code mails: ${n(ml.week)} last week, ${n(ml.month)} month to date ${spend.month} of ${n(mailIncluded)} included (${n(100*ml.month/mailIncluded)}%)`);
 const pi=f.plaidItems,refusals=`${n(f.plaidLimit||0)} plaid_limit refusals last week`;
 lines.push('',pi?`Plaid Items: ${n(pi.used??pi.held)} used of ${n(plaidItemLimit)} limit (${n(100*(pi.used??pi.held)/plaidItemLimit)}%), ${n(pi.held)} held, by status ${itemsByStatus(pi)}; ${refusals}`:`Plaid Items: n/a (no DB or Plaid keys, or the count failed); ${refusals}`);
 lines.push('','Account, Plaid and web push routes (requests / 5xx):');
 if(f.routes.length)for(const r of f.routes)lines.push(`- ${r.route}: ${n(r.requests)} / ${n(r.serverErrors)}`);else lines.push('- no requests');
 lines.push('',clientsLine(f.clients));
 if('bankReads' in f)lines.push('',...bankReadLines(f.bankReads));
 if('walletCheck' in f)lines.push('',...checkLines(f.walletCheck));
 if('walletSize' in f)lines.push('',walletLine(f.walletSize,walletCap));
 if('refusals' in f)lines.push('',refusalsLine(f.refusals));
 if('tokenUsage' in f)lines.push('',tokensLine(f.tokenUsage,{week:f.turns,before:f.latency?.before?.turns},minTurns));
 if('toolUsage' in f)lines.push('',toolsLine(f.toolUsage));
 if('switches' in f)lines.push('',switchesLine(f.switches,f.tools));
 lines.push('',`Worker versions seen: ${f.versions.length?f.versions.join(', '):'none'}`);
 lines.push(`Running version: ${describeVersion(running)}`);
 lines.push('',`Cumulative agent turns since ${SINCE}: ${n(f.cumulative)}`);
 if(f.cumulative>=THRESHOLD&&f.cumulative-f.turns<THRESHOLD)lines.push(`${THRESHOLD}-turn threshold for the target re-read (#715) reached`);
 lines.push('',`Aggregates only, counts weighted by _sample_interval. What each line means: ${DOCS_URL}`);
 return lines.join('\n');
}

// --- GitHub: the alert check's token (Issues: write on this repository).
function github(env,fetch){
 const repo=/^[\w.-]+\/[\w.-]+$/.test(env.GITHUB_REPO||'')?env.GITHUB_REPO:'stl00/Cardybara';
 const call=async(path,init={})=>{
  const r=await fetch(githubApi(env)+'/repos/'+repo+path,{...init,headers:{Authorization:'Bearer '+env.GITHUB_TOKEN,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'cardybara-gateway-alerts',...(init.body?{'Content-Type':'application/json'}:{})}});
  if(!r.ok){await r.body?.cancel().catch(()=>{});throw Error('github_'+r.status);}
  return r.json();
 };
 return {
  find:async()=>{
   for(let page=1;page<=5;page++){
    const list=await call(`/issues?state=open&labels=${LABEL}&per_page=100&page=${page}`);
    const hit=list.find(i=>!i.pull_request&&i.title===TITLE);
    if(hit||list.length<100)return hit||null;
   }
   return null;
  },
  // The last page of up to 10 comments: the latest ones.
  latestComments:async issue=>{
   const count=num(issue.comments);
   if(!count)return [];
   return call(`/issues/${issue.number}/comments?per_page=10&page=${Math.ceil(count/10)}`);
  },
  create:()=>call('/issues',{method:'POST',body:JSON.stringify({title:TITLE,body:`Weekly assistant operations digest (#774): one comment per ISO week, posted by the gateway's hourly alert check. Aggregates only. What each line means: ${DOCS_URL}`,labels:[LABEL]})}),
  comment:(number,body)=>call(`/issues/${number}/comments`,{method:'POST',body:JSON.stringify({body})}),
 };
}

/** Run from the hourly scheduled handler. deps: {fetch, now, log}. Never throws. */
export async function runWeeklyReport(env,{fetch=(...a)=>globalThis.fetch(...a),now=Date.now,log=l=>console.log(l)}={}){
 const say=o=>log(JSON.stringify({weekly:o}));
 try{
  if(!env.GITHUB_TOKEN){say('github_token_missing');return {skipped:'github_token_missing'};}
  if(!env.ANALYTICS_SQL_TOKEN||!env.CF_ACCOUNT_ID){say('sql_token_missing');return {skipped:'sql_token_missing'};}
  const t=now(),week=previousWeek(t),gh=github(env,fetch);
  const issue=await gh.find();
  if(issue&&(await gh.latestComments(issue)).some(c=>typeof c?.body==='string'&&c.body.includes(marker(week.key))))return {skipped:'already_posted',week:week.key};
  let figures;
  try{figures=await readFigures(env,fetch,week,t);}catch{say('metrics_unreadable');return {skipped:'metrics_unreadable'};}
  let spend;
  try{
   const month=new Date(t).toISOString().slice(0,7),{micros}=await callLedger(env,'month',{month});
   const config=await withSettings(readConfig(env),env);
   if(!Number.isFinite(micros))throw Error('ledger');
   spend={micros,budgetMicros:config.monthlyBudgetMicros>0?config.monthlyBudgetMicros:0,month,monthTurns:figures.monthTurns};
  }catch{say('ledger_unreadable');return {skipped:'ledger_unreadable'};}
  // Use per person (#1585): read apart; a failure only blanks its line.
  const date=ms=>new Date(ms).toISOString().slice(0,10);
  try{figures.clientUse=(await callLedger(env,'days',{today:date(t),from:date(week.start),to:date(week.end)})).days;}catch{say('client_use_unreadable');figures.clientUse=null;}
  // Plaid Items held now (#861): one aggregate count from D1, never a Plaid API call; a failure only blanks that line.
  figures.plaidItems=null;
  // KV settings now: the alert thresholds and the switches (#882), parsed as a request would (parseSwitches against
  // ALLOWED_MODELS). A KV failure only blanks the switches line.
  let settings=null,kvFailed=false;try{settings=await env.INVITES.get(SETTINGS_KEY,{type:'json'});}catch{kvFailed=true;say('switches_unreadable');}
  figures.switches=kvFailed?null:parseSwitches(settings,readConfig(env).models);
  if(itemsCountable(env)){try{figures.plaidItems=await countItems(env,{before:slotSettings(settings).before});}catch{say('plaid_items_unreadable');}}
  if(figures.switches?.switches.disabledTools.length)figures.tools=await currentTools();
  // Tool use (#902): the tool_counts query is read apart, so a failure (or an unreadable tool list) only blanks its line.
  const toolRows=await readToolRows(env,fetch,week,t);
  figures.toolUsage=null;
  if(toolRows){try{
   const disabled=figures.switches&&!figures.switches.invalid.includes('disabledTools')?figures.switches.switches.disabledTools:[];
   figures.toolUsage=toolUsage(toolRows,figures.tools||await currentTools(),disabled);
  }catch{say('tools_unreadable');}}
  // Tokens per turn (#938): read apart too; a failure only blanks its line.
  figures.tokenUsage=await readTokenRows(env,fetch,week,t,readConfig(env).models);
  // Stored wallet size (#1066): read apart too; a failure only blanks its line (undefined = n/a, null = no writes).
  const walletRows=await readWalletRows(env,fetch,week,t);
  figures.walletSize=walletRows?walletSize(walletRows):undefined;
  // Bank reads (#1132): read apart too; a failure only blanks its line.
  const bankRows=await readBankReadRows(env,fetch,week,t);
  figures.bankReads=bankRows?bankReadCounts(bankRows):null;
  // Wallet check (#1618): read apart too; a failure only turns its line into n/a.
  figures.walletCheck=await readCheckWeek(env,fetch,week,t);
  // Refusal codes (#915): read apart too; a failure only blanks its line.
  const refusalRows=await readRefusalRows(env,fetch,week,t);
  figures.refusals=refusalRows?refusalUsage(refusalRows):null;
  const target=issue||await gh.create(),{thresholds}=readThresholds(settings);
  await gh.comment(target.number,reportBody(week,figures,spend,env.CF_VERSION_METADATA,thresholds.mailMonthlyIncluded,thresholds.plaidItemLimit,thresholds.minTurns,{floorMs:thresholds.latencyP95FloorMs,ratio:thresholds.latencyP95Ratio},walletMaxBytes(env)));
  say({posted:week.key});
  return {posted:week.key};
 }catch(e){say({failed:String(e?.message||'error').slice(0,40)});return {failed:true};}
}
