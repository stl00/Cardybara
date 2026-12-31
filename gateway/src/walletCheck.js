// The wallet check's results (stl00/Cardybara#1618, docs/WALLET_CHECK.md), run by the hourly alert Cron Trigger (worker.js). A
// browser where the check was switched on sends one content-free line per check (src/walletCheckReport.js); the route keeps it only as a
// data point (metrics.js). Here a failed rule opens or updates one GitHub issue, a later healthy check of the same or a
// newer version closes it, and the versions the live site has served are noted, so that the weekly report can say which
// of them were never checked. Only versions, fixed rule codes and counts reach an issue or a report.
import {sqlRows,githubClient,cloudflareReady} from './alerts.js';
import {RULES,VERSION,countsOf} from '../../src/walletCheckReport.js';

export const CHECK_TITLE='Wallet check: a rule failed on a real wallet';
export const CHECK_LABELS=['P0','bug','owner-reported'];
export const CHECK_DOCS_URL='https://github.com/stl00/Cardybara/blob/main/docs/WALLET_CHECK.md';
export const LIVE_ORIGIN='https://cardybara.dev';
export const VERSIONS_KEY='wallet-check-versions';
const HOUR=3600e3,DAY=24*HOUR,KEEP_MS=35*DAY,MAX_VERSIONS=400;
/** A live version without a finished check after this long is "not run". */
export const NOT_RUN_MS=24*HOUR;
const STANDS_MS=20*HOUR;
/** A new issue at most this often: the route has no sign-in, so whoever forges checks cannot fill the work queue. */
const NEW_ISSUE_MS=24*HOUR;

export const CHECKS_SQL="SELECT timestamp, blob2 AS version, blob3 AS finished, blob4 AS counts, _sample_interval AS n FROM cardybara_agent_metrics WHERE blob1 = 'wallet_check' AND timestamp > NOW() - INTERVAL '35' DAY ORDER BY timestamp DESC LIMIT 1000 FORMAT JSON";
/** Rows of CHECKS_SQL to [{at, version, finished, counts}], newest first. A row of any other shape is dropped. */
export function parseChecks(rows){
 return (rows||[]).flatMap(r=>{
  const at=Date.parse(String(r?.timestamp||'').replace(' ','T')+'Z'),counts=countsOf(r?.counts),finished=r?.finished==='yes';
  if(!Number.isFinite(at)||!VERSION.test(r?.version||'')||finished!==Object.keys(counts).length>0)return [];
  return [{at,version:r.version,finished,counts}];
 }).sort((a,b)=>b.at-a.at);
}
export function compareVersions(a,b){
 const x=a.split('.').map(Number),y=b.split('.').map(Number);
 return x[0]-y[0]||x[1]-y[1]||x[2]-y[2];
}
export const failedRules=check=>RULES.filter(r=>check.counts[r]>0);
/** The checks of versions the site can have served: none newer than the newest noted one, or an invented version would outrank every real one. */
export const believable=(checks,versions)=>checks.filter(c=>versions.some(v=>compareVersions(c.version,v.version)<=0));
/**
 * The check that decides: the latest finished one of the newest version that has one, null when there is none. `live` is the
 * version served now: after a rollback, a check of a newer version says nothing about what people use. A failure stands
 * until a healthy check of the next day or a newer version, so a second browser an hour later cannot hide it.
 */
export function decidingCheck(checks,live=null){
 const finished=checks.filter(c=>c.finished&&(!live||compareVersions(c.version,live)<=0)).sort((a,b)=>compareVersions(b.version,a.version)||b.at-a.at),[last]=finished;
 if(!last||failedRules(last).length)return last||null;
 return finished.find(c=>c.version===last.version&&last.at-c.at<STANDS_MS&&failedRules(c).length)||last;
}

const VERSION_LINE=/^Product version: (\d+\.\d+\.\d+)$/m;
/** The issue text: version, rule codes and counts, nothing else about the wallet or the device. */
export function checkBody(check){
 const failed=failedRules(check);
 return [`Product version: ${check.version}`,'',...(failed.length?failed.map(r=>`- ${r}: ${check.counts[r]}`):['- every rule holds']),'',
  `Codes and counts only: the wallet stays on its device. What each code means and how to look into it: ${CHECK_DOCS_URL}`].join('\n');
}

/**
 * Pure decision for the deciding check against the check's own issues (open and closed, newest first):
 * {action: 'open'|'comment'|'close'|'none', number?, body?, text?}: `text` is the issue's new text, so that it names the newest version that failed. One check acts once: an issue updated after it already shows it.
 */
export function decide(check,issues,now=check?.at){
 if(!check)return {action:'none'};
 const own=issues.filter(i=>!i.pull_request&&i.title===CHECK_TITLE),open=own.find(i=>i.state==='open'),after=v=>check.at>(Date.parse(v||'')||0);
 const failedOn=VERSION_LINE.exec(open?.body||'')?.[1];
 if(!failedRules(check).length){
  if(!open||!after(open.created_at))return {action:'none'};
  // An older version (a rollback, a tab left open) says nothing about the version that failed.
  if(failedOn&&compareVersions(check.version,failedOn)<0)return {action:'none'};
  return {action:'close',number:open.number,body:'Healthy again.\n\n'+checkBody(check)};
 }
 if(open)return after(open.updated_at)?{action:'comment',number:open.number,body:'Still failing.\n\n'+checkBody(check),...(failedOn&&compareVersions(check.version,failedOn)<0?{}:{text:checkBody(check)})}:{action:'none'};
 // Kept for later, not dropped: the check still decides when the day is over.
 if(own.some(i=>now-Date.parse(i.created_at)<NEW_ISSUE_MS))return {action:'none'};
 // Closed by hand after this check, for example by the pull request that fixes it: only a new check may open it again.
 return own.some(i=>!after(i.closed_at))?{action:'none'}:{action:'open',body:checkBody(check)};
}

/** The versions noted so far, [{version, since}] oldest first. Throws when KV cannot be read. */
export async function readVersions(env){
 const v=await env.INVITES.get(VERSIONS_KEY,{type:'json'});
 return (Array.isArray(v)?v:[]).filter(x=>VERSION.test(x?.version||'')&&Number.isFinite(x.since));
}
/** Notes the version the live site serves now. Writes only when it changed. */
export async function noteLiveVersion(env,fetch,now){
 const origin=env.LOCAL_DEV==='1'?env.LOCAL_APP_URL:LIVE_ORIGIN;
 if(!origin)return null;
 const r=await fetch(origin+'/version.json',{headers:{'Cache-Control':'no-cache'}});
 if(!r.ok){await r.body?.cancel().catch(()=>{});throw Error('live_version');}
 const {version}=await r.json();
 if(!VERSION.test(version||''))throw Error('live_version');
 const known=await readVersions(env);
 if(known.at(-1)?.version===version)return version;
 // The version before the oldest one kept is kept too, since it may still have been live inside the window.
 const next=[...known,{version,since:now}],from=next.findLastIndex(x=>x.since<now-KEEP_MS);
 await env.INVITES.put(VERSIONS_KEY,JSON.stringify(next.slice(Math.max(0,from)).slice(-MAX_VERSIONS)));
 return version;
}

/** The hourly work. Never throws; an unreadable source changes nothing and is logged by name. */
export async function runWalletCheck(env,{fetch=(...a)=>globalThis.fetch(...a),now=Date.now,log=l=>console.log(l)}={}){
 const say=o=>log(JSON.stringify({walletCheck:o}));
 try{await noteLiveVersion(env,fetch,now());}catch{say('live_version_unreadable');}
 try{
  if(!env.GITHUB_TOKEN||!cloudflareReady(env))return {skipped:'tokens_missing'};
  const versions=await readVersions(env);
  if(!versions.length)say('live_version_unknown');
  const check=decidingCheck(believable(parseChecks(await sqlRows(env,fetch,CHECKS_SQL)),versions),versions.at(-1)?.version);
  if(!check)return {action:'none'};
  const gh=githubClient(env,fetch,CHECK_LABELS),d=decide(check,await gh.all(),now());
  if(d.action==='open')await gh.create(CHECK_TITLE,d.body);
  else if(d.action==='comment'){if(d.text)await gh.edit(d.number,d.text);await gh.comment(d.number,d.body);}
  else if(d.action==='close'){await gh.close(d.number);await gh.comment(d.number,d.body);}
  say({action:d.action});
  return {action:d.action};
 }catch(e){say({failed:String(e?.message||'error').slice(0,40)});return {failed:true};}
}

/** Checks and live versions of one week for the weekly report, or null when either cannot be read. */
export async function readCheckWeek(env,fetch,week,now){
 try{
  const versions=await readVersions(env),checks=believable(parseChecks(await sqlRows(env,fetch,CHECKS_SQL)),versions);
  return checkWeek(checks,versions,week,now);
 }catch{return null;}
}
/**
 * {finished, unfinished, latest, notRun, notFinished, short, live}: `notRun` are the versions that were live for 24 hours,
 * reached that age in the week, and have no check at all; `notFinished` have only unfinished ones; `short` counts the
 * versions replaced within 24 hours, which nobody can be expected to have opened. `live` is false when no version is known.
 */
export function checkWeek(checks,versions,{start,end},now){
 const inWeek=checks.filter(c=>c.at>=start&&c.at<end),notRun=[],notFinished=[];let short=0;
 versions.forEach((v,i)=>{
  const due=v.since+NOT_RUN_MS,until=versions[i+1]?.since??now;
  if(until<due){if(versions[i+1]&&until>=start&&until<end)short++;return;}
  if(due<start||due>=end)return;
  // Noted by the hourly run, so it can have been live up to an hour earlier. An earlier time it was live does not count.
  const own=checks.filter(c=>c.version===v.version&&c.at>=v.since-HOUR);
  if(!own.length)notRun.push(v.version);else if(!own.some(c=>c.finished))notFinished.push(v.version);
 });
 return {finished:inWeek.filter(c=>c.finished).length,unfinished:inWeek.filter(c=>!c.finished).length,latest:decidingCheck(inWeek,versions.at(-1)?.version),notRun,notFinished,short,live:versions.length>0};
}
/** The weekly report's lines. Without a finished check it says so; it never reads as healthy. */
export function checkLines(w){
 const title='Wallet check (real wallet, codes and counts only):';
 if(!w)return [title+' n/a'];
 const failed=w.latest?failedRules(w.latest):[];
 return [title,
  w.latest?`- ${w.finished} finished, latest on version ${w.latest.version}: ${failed.length?failed.map(r=>`${r} ${w.latest.counts[r]}`).join(', '):'every rule holds'}`:'- no finished check last week, so nothing is known about it',
  ...(w.unfinished?[`- ${w.unfinished} did not finish`]:[]),
  ...[...new Set(w.notRun)].map(v=>`- not run for version ${v}`),
  ...[...new Set(w.notFinished)].map(v=>`- not finished for version ${v}`),
  ...(w.short?[`- ${w.short} versions were replaced within 24 hours and are not judged`]:[]),
  ...(w.live?[]:['- the live versions are not known, so a missing check cannot be named'])];
}
