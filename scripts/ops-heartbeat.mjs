#!/usr/bin/env node
// Outside heartbeat for the gateway's hourly Cron Trigger (#845). Every alert, `blind` included, is raised by that
// trigger (gateway/src/alerts.js), so if it stops running nothing is raised. Its only regular write to GitHub is the
// weekly report comment (gateway/src/weekly.js, #774), so the daily `ops-heartbeat.yml` workflow reads the newest
// `<!-- weekly-report:YYYY-Www -->` comment and:
//   - never posted: does nothing, unless GET /v1/version shows a tagged Worker uploaded more than MAX_DAYS ago whose commit
//     includes the weekly report code (WEEKLY_COMMIT): then it opens the same incident with reason `never_posted` (#964);
//   - newest at most MAX_DAYS old: does nothing, and comments on and closes an open heartbeat incident;
//   - newest older than MAX_DAYS: opens `Assistant alert: heartbeat` (labels agent-incident and P1, the title scheme
//     of alerts.js), or comments on the open one at most once a day.
// The body holds only dates, the week key and the docs link. Uses the workflow's GITHUB_TOKEN through `gh`; no key,
// no spend. --dry-run prints the decision and changes nothing; on a `pull_request` event (GITHUB_EVENT_NAME) the script
// always runs as a dry run, whatever the flags, so a pull request can never open, comment on or close an issue.
//
// TITLE and the marker are copied from gateway/src/weekly.js instead of imported: importing it pulls in the whole
// gateway (and `jose`), which would make this daily job need `npm ci`. tests/ops-heartbeat.test.mjs holds the copies
// equal to weekly.js.
//
// The same run also raises `Assistant alert: undeployed` (#855) when `main` holds gateway changes that the running Worker
// does not: see decideUndeployed below and docs/GATEWAY.md ("Heartbeat").
//
// It also raises `Web alert: undeployed` (#1030) when commits on `main` older than WEB_THRESHOLD_HOURS have no successful
// web production deploy: see decideWebDeploy below and docs/RELEASE.md ("Web rollback").
//
// It also raises `CI alert: nightly` (#1092) when the newest two completed scheduled `ci.yml` runs on `main` both failed,
// or none completed for more than NIGHTLY_STALE_HOURS: see decideNightly below and docs/GATEWAY.md ("Heartbeat").
//
// And `Live eval alert: not running` (#1102) when the daily live eval cannot run or stops running: see decideLiveEval. The weekly multi-turn eval gets the same signal, `Live multi-turn eval alert: not running` (#1144).
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

export const WEEKLY_TITLE='Assistant weekly report';
export const WEEKLY_LABEL='infra';
export const MARKER=/<!-- weekly-report:(\d{4}-W\d{2}) -->/;
export const TITLE='Assistant alert: heartbeat';
export const LABELS=['agent-incident','P1'];
export const DOCS_URL='https://github.com/stl00/Cardybara/blob/main/docs/GATEWAY.md#heartbeat';
export const MAX_DAYS=9;
// The merge commit of PR #821 (issue #774), which added the weekly report. A Worker whose commit has it as an ancestor
// can post a report, so being older than MAX_DAYS with none posted is an incident.
export const WEEKLY_COMMIT='dd6fea88d4ac6f6a27d74d301f6d700e1e93fcf3';
// At most one comment a day; 23 hours, as alerts.js, so the drift of a daily schedule cannot skip a day.
export const COMMENT_EVERY_MS=23*3600*1000;
const DAY=86400000;

/** The newest weekly-report comment among `comments` ([{body, created_at}]): {week, at, body} or null. */
export function newestReport(comments=[]){
 let best=null;
 for(const c of comments){
  const m=typeof c?.body==='string'?c.body.match(MARKER):null,at=Date.parse(c?.created_at||'');
  if(m&&Number.isFinite(at)&&(!best||at>best.at))best={week:m[1],at,body:c.body};
 }
 return best;
}

const day=ms=>new Date(ms).toISOString().slice(0,10);
export function neverPostedBody(version,now){
 return `The gateway Worker (commit ${String(version.commit).slice(0,12)}, uploaded ${day(Date.parse(version.uploadedAt))}) has been running more than ${MAX_DAYS} days with the weekly report code, as of this check on ${day(now)}, and no weekly report comment exists. Likely cause: the alert tokens are not set (run scripts/gateway-set-alert-secrets.sh, see docs/GATEWAY.md) or the cron is not running. This is an owner/ops step, not a code fix. What to check: ${DOCS_URL}`;
}
export function incidentBody(report,now){
 return `The newest weekly report comment (week ${report.week}) was posted on ${day(report.at)}, more than ${MAX_DAYS} days before this check on ${day(now)}. The gateway's hourly Cron Trigger may have stopped, and with it every alert. What to check: ${DOCS_URL}`;
}
export function healthyBody(report,now){
 return `Healthy again: a weekly report comment (week ${report.week}) was posted on ${day(report.at)}; checked on ${day(now)}. ${DOCS_URL}`;
}

/**
 * Pure decision. comments: the weekly-report issues' comments; open: the open heartbeat incident ({number,
 * updated_at}) or null. version: readVersion's result (only used when no report exists); includesWeekly: true when the
 * version's commit has WEEKLY_COMMIT as an ancestor. Returns {action: 'none'|'open'|'comment'|'close', reason, report?, body?}.
 */
export function neverPostedDue({version,includesWeekly,now=Date.now()}){
 const up=Date.parse(version?.uploadedAt||'');
 return !!version?.commit&&Number.isFinite(up)&&(now-up)/DAY>MAX_DAYS&&includesWeekly===true;
}
export function decide({comments=[],open=null,now=Date.now(),version,includesWeekly}){
 const report=newestReport(comments);
 if(!report){
  if(!neverPostedDue({version,includesWeekly,now}))return open?{action:'none',reason:'never_posted_not_due'}:{action:'none',reason:'never_posted'};
  const body=neverPostedBody(version,now);
  if(!open)return {action:'open',reason:'never_posted',body};
  const updated=Date.parse(open.updated_at||'');
  if(Number.isFinite(updated)&&now-updated<COMMENT_EVERY_MS)return {action:'none',reason:'never_posted_commented_today'};
  return {action:'comment',reason:'never_posted',body:'Still no weekly report.\n\n'+body};
 }
 const ageDays=(now-report.at)/DAY;
 if(ageDays<=MAX_DAYS)return open?{action:'close',reason:'fresh',report,body:healthyBody(report,now)}:{action:'none',reason:'fresh',report};
 if(!open)return {action:'open',reason:'stale',report,body:incidentBody(report,now)};
 const updated=Date.parse(open.updated_at||'');
 if(Number.isFinite(updated)&&now-updated<COMMENT_EVERY_MS)return {action:'none',reason:'stale_commented_today',report};
 return {action:'comment',reason:'stale',report,body:'Still no weekly report.\n\n'+incidentBody(report,now)};
}

/** A dry run when asked, and always on a pull_request event. */
export function isDryRun({argv=process.argv,env=process.env}={}){
 return argv.includes('--dry-run')||env.GITHUB_EVENT_NAME==='pull_request';
}

// 100 workflow runs are well over execFileSync's 1 MiB default.
const gh=args=>execFileSync('gh',args,{encoding:'utf8',maxBuffer:64*1024*1024});
const json=s=>JSON.parse(s||'[]');

/** Reads the comments of every `Assistant weekly report` issue (open or closed; the Worker opens a new one when none is open). */
export function readComments({repo,run=gh}){
 const issues=json(run(['issue','list','--repo',repo,'--state','all','--label',WEEKLY_LABEL,'--search','"'+WEEKLY_TITLE+'" in:title','--limit','20','--json','number,title']))
  .filter(i=>i.title===WEEKLY_TITLE);
 const comments=[];
 for(const i of issues)comments.push(...json(run(['api','--paginate','--slurp','repos/'+repo+'/issues/'+i.number+'/comments?per_page=100'])).flat());
 return comments;
}

/** The open incident titled `title` ({number, updated_at}) or null. */
export function openIncident({repo,run,title}){
 return json(run(['issue','list','--repo',repo,'--state','open','--label',LABELS[0],'--limit','100','--json','number,title,updatedAt']))
  .filter(i=>i.title===title).map(i=>({number:i.number,updated_at:i.updatedAt}))[0]||null;
}

/** True when WEEKLY_COMMIT is an ancestor of (or equal to) `commit`, by the compare API; false on any failure. */
export function includesWeeklyCode({repo,commit,run=gh}){
 try{
  const r=JSON.parse(run(['api','repos/'+repo+'/compare/'+WEEKLY_COMMIT+'...'+commit+'?per_page=1'])||'{}');
  return ['ahead','identical'].includes(r?.status);
 }catch{return false;}
}

export function check({repo,dryRun=false,now=Date.now(),run=gh,log=console.log,comments=readComments({repo,run}),version}){
 const open=openIncident({repo,run,title:TITLE});
 let includesWeekly;
 if(!newestReport(comments)&&version?.commit&&neverPostedDue({version,includesWeekly:true,now}))includesWeekly=includesWeeklyCode({repo,commit:version.commit,run});
 const d=decide({comments,open,now,version,includesWeekly});
 log('heartbeat: '+d.action+' ('+d.reason+(d.report?', newest week '+d.report.week+' on '+day(d.report.at):'')+')'+(dryRun?' [dry run]':''));
 if(dryRun)return d;
 if(d.action==='open')run(['issue','create','--repo',repo,'--title',TITLE,'--label',LABELS[0],'--label',LABELS[1],'--body',d.body]);
 else if(d.action==='comment')run(['issue','comment',String(open.number),'--repo',repo,'--body',d.body]);
 else if(d.action==='close')run(['issue','close',String(open.number),'--repo',repo,'--reason','completed','--comment',d.body]);
 return d;
}

// --- Undeployed gateway changes (#855) ---------------------------------------------------------------------------------
// The weekly report names the commit the running Worker was built from (`Running version: <id> (commit <sha>)`, #854,
// gateway/src/release.js). Commits on `main` after it that change a file the gateway bundle includes are not live. One
// merged at least UNDEPLOYED_DAYS before that report was posted opens `Assistant alert: undeployed`; measuring from the
// report, not from today, means a deploy made after the report cannot raise a false alarm. When no report gives a usable
// commit (none posted, `untagged`, or from before #854), the public GET /v1/version of the gateway (#962, #963) gives it
// instead, with today as the reference date. A report that names a commit always wins. Anything else (404 from an older
// Worker, network error, `commit: null`, a commit not found on `main`): log the reason and do nothing.
export const UNDEPLOYED_TITLE='Assistant alert: undeployed';
export const UNDEPLOYED_DAYS=7;
const BRANCH='main';
// A `-dirty` tag was built from that commit plus uncommitted changes; its commit is used, so later commits still count.
export const RUNNING=/^Running version: \S+ \((?:commit ([0-9a-f]{7,40})(?:-dirty)?|untagged)\)$/m;
// Files the gateway bundle includes: everything under gateway/ (sources, wrangler.jsonc, migrations) plus these modules
// that scripts/build-gateway.mjs pulls in from src/ and extension-next/. tests/ops-heartbeat.test.mjs builds the bundle
// and holds this list equal to its inputs, so a UI-only change never counts and a new shared module cannot be missed.
export const GATEWAY_DIR='gateway/';
export const GATEWAY_FILES=[
 'extension-next/agent-core.js','extension-next/bank-adapters.js','extension-next/build-scope.js','extension-next/completeness.js','extension-next/health-core.js','extension-next/providers.js',
 'extension-next/recipe-core.js','extension-next/recipes-packaged.js','extension-next/reminder-core.js','src/actionClaims.js','src/agentContext.js','src/agentData.js','src/agentSession.js',
 'src/answerGrounding.js','src/bankReadings.js','src/benefitAnswerJudge.js','src/benefitCatalogue.js','src/benefitRules.js','src/benefitSearch.js','src/benefitVocabulary.js','src/billSource.js',
 'src/biltHousing.js','src/cardDecision.js','src/cardEdits.js','src/cardMerge.js','src/cardMergePairs.js','src/cardName.js','src/cardProductChoice.js','src/changeLog.js','src/chatProtocol.js',
 'src/cloudProtocol.js','src/conversationState.js','src/costStore.js','src/costTracking.js','src/couponKnowledge.js','src/creditAnswer.js','src/creditApplicability.js','src/creditCategories.js',
 'src/creditClaims.js','src/creditCycle.js','src/creditFacts.js','src/creditLedger.js','src/creditQuery.js','src/currency.js','src/data/card-product-aliases.json','src/data/card-product-names.json',
 'src/data/card-products.json','src/data/credit-categories.json','src/data/earning-categories.json','src/data/knowledge/entities.json','src/data/knowledge/fixed-redemptions.json',
 'src/data/knowledge/manifest.json','src/data/knowledge/points-pooling.json','src/data/knowledge/rules.json','src/data/knowledge/sources.json','src/data/knowledge/taxonomy.json',
 'src/data/point-valuations.json','src/decisionAnswer.js','src/dueYear.js','src/feeDate.js','src/fieldReason.js','src/fixedRedemptions.js','src/heldCards.js','src/i18n-core.js','src/i18n/about.json',
 'src/i18n/account.json','src/i18n/app.json','src/i18n/assistant.json','src/i18n/banks.json','src/i18n/benefits.json','src/i18n/cards.json','src/i18n/closed-cards.json','src/i18n/common.json',
 'src/i18n/extension.json','src/i18n/handover.json','src/i18n/index.js','src/i18n/knowledge-rules.json','src/i18n/knowledge.json','src/i18n/onboarding.json','src/i18n/payments.json',
 'src/i18n/plaid.json','src/i18n/purchase.json','src/i18n/rewards.json','src/i18n/web.json','src/knowledge.js','src/live.js','src/manualBalances.js','src/manualBanks.js','src/namedProduct.js',
 'src/offSiteCard.js','src/offerReadings.js','src/paymentStates.js','src/personalBenefits.js','src/plaidCards.js','src/plaidClient.js','src/planBounds.js','src/pointValues.js','src/pointsPooling.js',
 'src/productCatalog.js','src/redemptionOptions.js','src/reminders.js','src/rewardAccounts.js','src/rewardReadings.js','src/sameCard.js','src/toolContext.js','src/toolContract.js',
 'src/toolOutputs.js','src/toolRegistry.js','src/transferRoutes.js','src/tripDates.js','src/walletAgent.js','src/walletCheckReport.js','src/walletDocument.js','src/walletRegistry.js',
 'src/walletStorage.js','src/walletSummary.js','src/walletSync.js','src/walletWire.js',
];
const FILE_SET=new Set(GATEWAY_FILES);
export const isGatewayFile=f=>typeof f==='string'&&(f.startsWith(GATEWAY_DIR)||FILE_SET.has(f));
const MAX_LISTED=20;

/** The deployed commit a report body names: {commit} or {reason: 'untagged'|'no_running_version'}. */
export function deployedCommit(body=''){
 const m=String(body).match(RUNNING);
 if(!m)return {reason:'no_running_version'};
 return m[1]?{commit:m[1]}:{reason:'untagged'};
}

/** A squash merge's PR number from its subject line (`... (#123)`), or null. Nothing else of the message is kept. */
export function prNumber(message=''){
 const m=String(message).split('\n')[0].match(/\(#(\d{1,7})\)\s*$/);
 return m?Number(m[1]):null;
}

export const GATEWAY_ORIGIN='https://cardybara-gateway.cardybara.workers.dev';
export const VERSION_TIMEOUT_MS=5000;
const SHA=/^[0-9a-f]{7,40}$/;

/** True when the newest report gives no usable commit, so /v1/version is worth asking. */
export function needsVersion(comments=[]){
 const report=newestReport(comments);
 return !report||!deployedCommit(report.body).commit;
}

/**
 * One unauthenticated GET of `<origin>/v1/version` (no retry, short timeout). Returns {commit, uploadedAt?} or {reason:
 * 'version_unavailable'|'untagged'}; never throws.
 */
export async function readVersion({origin=GATEWAY_ORIGIN,fetchImpl=globalThis.fetch,timeoutMs=VERSION_TIMEOUT_MS}={}){
 try{
  const r=await fetchImpl(String(origin).replace(/\/+$/,'')+'/v1/version',{method:'GET',headers:{accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(timeoutMs)});
  if(!r.ok)return {reason:'version_unavailable'};
  const j=await r.json(),c=j?.commit;
  if(c===null||c===undefined)return {reason:'untagged'};
  if(typeof c!=='string'||!SHA.test(c))return {reason:'version_unavailable'};
  return Number.isFinite(Date.parse(j?.uploadedAt))?{commit:c,uploadedAt:j.uploadedAt}:{commit:c};
 }catch{return {reason:'version_unavailable'};}
}

const short=sha=>String(sha).slice(0,12);
/** `src`: the report ({week, at}) or {fromVersion: true, at}. */
function undeployedBody(src,commit,stale){
 const lines=[`${src.fromVersion?`The gateway's /v1/version (checked ${day(src.at)}, no weekly report gave the commit) shows it running commit ${short(commit)}. These commits on ${BRANCH} change files the gateway bundle includes, were merged at least ${UNDEPLOYED_DAYS} days before this check, and are not in it:`:`The weekly report of week ${src.week} (posted ${day(src.at)}) shows the gateway running commit ${short(commit)}. These commits on ${BRANCH} change files the gateway bundle includes, were merged at least ${UNDEPLOYED_DAYS} days before that report, and are not in it:`}`,''];
 for(const c of stale.slice(0,MAX_LISTED))lines.push(`- ${short(c.sha)}${c.pr?` (#${c.pr})`:''}, merged ${day(c.at)}`);
 if(stale.length>MAX_LISTED)lines.push(`- and ${stale.length-MAX_LISTED} more`);
 lines.push('',`Deploy the gateway, or comment here why a change is held back. What to do: ${DOCS_URL}`);
 return lines.join('\n');
}

/**
 * Pure decision for the undeployed signal. report: newestReport's result or null. comparison: null when the deployed
 * commit is not found, else {status, commits: [{sha, at, message, files}]} for the commits on main after it (files only
 * needed for those before the cutoff). open: the open undeployed incident or null.
 * Returns {action: 'none'|'open'|'comment'|'close', reason, commit?, stale?, body?}.
 */
export function decideUndeployed({report,comparison,open=null,now=Date.now(),version}){
 let {commit,reason}=report?deployedCommit(report.body):{reason:'never_posted'};
 let src=report;
 if(!commit&&version){
  if(!version.commit)return {action:'none',reason:version.reason||'version_unavailable'};
  commit=version.commit;src={fromVersion:true,at:now};
 }
 if(!commit)return {action:'none',reason};
 if(!comparison||!['ahead','identical'].includes(comparison.status))return {action:'none',reason:'commit_not_on_main',commit};
 const cutoff=src.at-UNDEPLOYED_DAYS*DAY;
 const stale=(comparison.commits||[]).filter(c=>Number.isFinite(c.at)&&c.at<=cutoff&&(c.files||[]).some(isGatewayFile))
  .map(c=>({sha:c.sha,at:c.at,pr:prNumber(c.message)}));
 if(!stale.length)return open?{action:'close',reason:'deployed',commit,stale,body:`Healthy again: ${src.fromVersion?`the gateway's /v1/version shows it running commit ${short(commit)}`:`the weekly report of week ${src.week} (posted ${day(src.at)}) shows the gateway running commit ${short(commit)}`}, which includes every gateway change merged at least ${UNDEPLOYED_DAYS} days before ${src.fromVersion?'this check':'it'}; checked on ${day(now)}. ${DOCS_URL}`}:{action:'none',reason:'deployed',commit,stale};
 const body=undeployedBody(src,commit,stale);
 if(!open)return {action:'open',reason:'undeployed',commit,stale,body};
 const updated=Date.parse(open.updated_at||'');
 if(Number.isFinite(updated)&&now-updated<COMMENT_EVERY_MS)return {action:'none',reason:'undeployed_commented_today',commit,stale};
 return {action:'comment',reason:'undeployed',commit,stale,body:'Still undeployed.\n\n'+body};
}

/**
 * Commits on main after `commit` ({status, commits}) or null when GitHub does not know the commit. Changed files are read
 * only for commits merged on or before `cutoff` (the only ones that can raise the alert).
 */
export function readComparison({repo,commit,cutoff,run=gh}){
 let pages;
 try{pages=json(run(['api','--paginate','--slurp','repos/'+repo+'/compare/'+commit+'...'+BRANCH+'?per_page=100']));}
 catch{return null;}
 if(!Array.isArray(pages)||!pages.length)return null;
 const status=pages[0]?.status,commits=[];
 for(const p of pages)for(const c of p?.commits||[]){
  const at=Date.parse(c?.commit?.committer?.date||'');
  const entry={sha:c.sha,at,message:c?.commit?.message||''};
  if(Number.isFinite(at)&&at<=cutoff){
   entry.files=json(run(['api','--paginate','--slurp','repos/'+repo+'/commits/'+c.sha])).flatMap(x=>x?.files||[]).map(f=>f.filename);
  }
  commits.push(entry);
 }
 return {status,commits};
}

/** `version`: readVersion's result, only read when needsVersion(comments); ignored when a report gives the commit. */
export function checkUndeployed({repo,dryRun=false,now=Date.now(),run=gh,log=console.log,comments=readComments({repo,run}),version}){
 const report=newestReport(comments);
 let {commit}=deployedCommit(report?.body),at=report?.at;
 if(!commit&&version?.commit){commit=version.commit;at=now;}
 const comparison=commit?readComparison({repo,commit,cutoff:at-UNDEPLOYED_DAYS*DAY,run}):null;
 const open=openIncident({repo,run,title:UNDEPLOYED_TITLE});
 const d=decideUndeployed({report,comparison,open,now,version});
 const fromVersion=!deployedCommit(report?.body).commit&&!!version?.commit;
 log('undeployed: '+d.action+' ('+d.reason+(d.commit?', running commit '+short(d.commit):'')+(fromVersion?', from /v1/version':report?', week '+report.week:'')+(d.stale?.length?', '+d.stale.length+' stale gateway commit(s): '+d.stale.map(c=>short(c.sha)).join(' '):'')+')'+(dryRun?' [dry run]':''));
 if(dryRun)return d;
 if(d.action==='open')run(['issue','create','--repo',repo,'--title',UNDEPLOYED_TITLE,'--label',LABELS[0],'--label',LABELS[1],'--body',d.body]);
 else if(d.action==='comment')run(['issue','comment',String(open.number),'--repo',repo,'--body',d.body]);
 else if(d.action==='close')run(['issue','close',String(open.number),'--repo',repo,'--reason','completed','--comment',d.body]);
 return d;
}

// --- Undeployed web channel (#1030) ------------------------------------------------------------------------------------
// Every green `main` commit deploys the web wallet by itself (web-deploy.yml). A workflow that stops starting runs (for
// example invalid YAML) or a `Deploy production` job that keeps failing is otherwise silent. A deploy ships everything
// before it, so only the commits after the newest successfully deployed one count. Reads GitHub's API only.
export const WEB_TITLE='Web alert: undeployed';
export const WEB_THRESHOLD_HOURS=6;
export const WEB_WORKFLOW='web-deploy.yml';
export const WEB_JOB='Deploy production';
export const WEB_DOCS_URL='https://github.com/stl00/Cardybara/blob/main/docs/RELEASE.md#web-rollback';
const HOUR=3600000;

const webLine=c=>`- ${short(c.sha)}, merged ${day(c.at)}: ${c.run?`run ${c.run.conclusion||c.run.status||'unknown'}, ${c.run.url}`:'no workflow run'}`;

/**
 * Pure decision for the web signal. commits: `main` newest first, [{sha, at, deployed, run: {conclusion, status, url}|null}],
 * at least down to the newest deployed one. open: the open web incident or null.
 * Returns {action: 'none'|'open'|'comment'|'close', reason, commit?, stale, body?}; commit is the newest deployed one.
 */
export function decideWebDeploy({commits=[],open=null,now=Date.now()}){
 const index=commits.findIndex(c=>c.deployed),commit=index<0?undefined:commits[index].sha;
 const cutoff=now-WEB_THRESHOLD_HOURS*HOUR;
 const stale=(index<0?commits:commits.slice(0,index)).filter(c=>Number.isFinite(c.at)&&c.at<=cutoff);
 if(!stale.length){
  // Nothing seen deployed and nothing old enough proves neither health nor failure.
  if(!commit)return {action:'none',reason:'no_commit_past_threshold',stale};
  return open?{action:'close',reason:'deployed',commit,stale,body:`Healthy again: every commit on ${BRANCH} older than ${WEB_THRESHOLD_HOURS} hours is in a successful web production deploy (newest deployed: ${short(commit)}); checked on ${day(now)}. ${WEB_DOCS_URL}`}:{action:'none',reason:'deployed',commit,stale};
 }
 const lines=[`These commits on ${BRANCH} were merged more than ${WEB_THRESHOLD_HOURS} hours before this check on ${day(now)} and have no successful \`${WEB_JOB}\` job (${commit?`newest deployed commit: ${short(commit)}`:`no deployed commit among the newest ${commits.length}`}):`,''];
 lines.push(...stale.slice(0,MAX_LISTED).map(webLine));
 if(stale.length>MAX_LISTED)lines.push(`- and ${stale.length-MAX_LISTED} more`);
 lines.push('',`What to do: docs/RELEASE.md, "Web rollback": ${WEB_DOCS_URL}`);
 const body=lines.join('\n');
 if(!open)return {action:'open',reason:'undeployed',commit,stale,body};
 const updated=Date.parse(open.updated_at||'');
 if(Number.isFinite(updated)&&now-updated<COMMENT_EVERY_MS)return {action:'none',reason:'undeployed_commented_today',commit,stale};
 return {action:'comment',reason:'undeployed',commit,stale,body:'Still undeployed.\n\n'+body};
}

/**
 * The newest 100 commits on `main`, newest first, down to the first with a successful production job (any attempt of a
 * push run). A failed read throws: an unreadable API must not look like a missing deploy or like health.
 */
export function readWebCommits({repo,run=gh}){
 const api=path=>JSON.parse(run(['api','repos/'+repo+'/'+path]));
 const list=api('commits?sha='+BRANCH+'&per_page=100');
 const runs=api('actions/workflows/'+WEB_WORKFLOW+'/runs?branch='+BRANCH+'&event=push&per_page=100').workflow_runs;
 const commits=[];
 for(const c of list){
  const mine=runs.filter(r=>r.head_sha===c.sha).sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at));
  const deployed=mine.some(r=>api('actions/runs/'+r.id+'/jobs?filter=all&per_page=100').jobs.some(j=>j.name===WEB_JOB&&j.conclusion==='success'));
  const [newest]=mine;
  commits.push({sha:c.sha,at:Date.parse(c?.commit?.committer?.date||''),deployed,run:newest?{conclusion:newest.conclusion,status:newest.status,url:newest.html_url}:null});
  if(deployed)break;
 }
 return commits;
}

export function checkWebDeploy({repo,dryRun=false,now=Date.now(),run=gh,log=console.log}){
 const commits=readWebCommits({repo,run});
 const open=openIncident({repo,run,title:WEB_TITLE});
 const d=decideWebDeploy({commits,open,now});
 log('web: '+d.action+' ('+d.reason+(d.commit?', newest deployed commit '+short(d.commit):'')+(d.stale.length?', '+d.stale.length+' undeployed commit(s): '+d.stale.map(c=>short(c.sha)).join(' '):'')+')'+(dryRun?' [dry run]':''));
 if(dryRun)return d;
 if(d.action==='open')run(['issue','create','--repo',repo,'--title',WEB_TITLE,'--label',LABELS[0],'--label',LABELS[1],'--body',d.body]);
 else if(d.action==='comment')run(['issue','comment',String(open.number),'--repo',repo,'--body',d.body]);
 else if(d.action==='close')run(['issue','close',String(open.number),'--repo',repo,'--reason','completed','--comment',d.body]);
 return d;
}

// --- Nightly CI on main (#1092) ----------------------------------------------------------------------------------------
// The scheduled run of ci.yml is the only place the extended checks (hosted chat checks, privacy negative controls) run
// on `main`. Rule: open when the newest TWO completed scheduled runs both failed (one red night alone may be a flaky
// runner), or when no scheduled run has completed for more than 72 hours (the nightly itself stopped). `cancelled` and
// `skipped` runs say nothing either way and are ignored. Close when the newest completed scheduled run succeeded.
export const NIGHTLY_TITLE='CI alert: nightly';
export const NIGHTLY_WORKFLOW='ci.yml';
export const NIGHTLY_STALE_HOURS=72;
export const NIGHTLY_DOCS_URL='https://github.com/stl00/Cardybara/blob/main/docs/GATEWAY.md#heartbeat';

const nightlyLine=r=>`- ${day(r.at)}, ${short(r.sha)}, ${r.url}: failed ${r.failed&&r.failed.length?r.failed.join('; '):'(no failed job or step names available)'}`;

/**
 * Pure decision for the nightly signal. runs: completed scheduled ci.yml runs on `main`, newest first,
 * [{sha, at, conclusion, url, failed: [job or step names]}]; other conclusions than success/failure are ignored.
 * Returns {action: 'none'|'open'|'comment'|'close', reason, body?}.
 */
export function decideNightly({runs=[],open=null,now=Date.now()}){
 const counted=runs.filter(r=>r&&(r.conclusion==='success'||r.conclusion==='failure')&&Number.isFinite(r.at)).sort((a,b)=>b.at-a.at);
 if(!counted.length)return {action:'none',reason:'no_runs'};
 const [newest,previous]=counted;
 let reason,lines;
 if(now-newest.at>NIGHTLY_STALE_HOURS*HOUR){
  reason='stopped';
  lines=[`No scheduled \`${NIGHTLY_WORKFLOW}\` run on ${BRANCH} has completed for more than ${NIGHTLY_STALE_HOURS} hours (newest: ${day(newest.at)}, ${short(newest.sha)}, ${newest.url}, ${newest.conclusion}); checked on ${day(now)}.`];
 }else if(newest.conclusion==='failure'&&previous&&previous.conclusion==='failure'){
  reason='failing';
  lines=[`The newest two completed scheduled \`${NIGHTLY_WORKFLOW}\` runs on ${BRANCH} both failed (checked on ${day(now)}):`,'',nightlyLine(newest),nightlyLine(previous)];
 }else if(newest.conclusion==='success'){
  return open?{action:'close',reason:'healthy',body:`Healthy again: the newest completed scheduled \`${NIGHTLY_WORKFLOW}\` run on ${BRANCH} succeeded (${day(newest.at)}, ${short(newest.sha)}, ${newest.url}); checked on ${day(now)}. ${NIGHTLY_DOCS_URL}`}:{action:'none',reason:'healthy'};
 }else return {action:'none',reason:open?'one_failure_incident_open':'one_failure'};
 lines.push('',`What to do: docs/GATEWAY.md, "Heartbeat": ${NIGHTLY_DOCS_URL}`);
 const body=lines.join('\n');
 if(!open)return {action:'open',reason,body};
 const updated=Date.parse(open.updated_at||'');
 if(Number.isFinite(updated)&&now-updated<COMMENT_EVERY_MS)return {action:'none',reason:reason+'_commented_today'};
 return {action:'comment',reason,body:'Still failing.\n\n'+body};
}

/** Newest completed scheduled runs of ci.yml on main, with the names of failed jobs and steps for the two newest failures. */
export function readNightlyRuns({repo,run=gh}){
 const api=path=>JSON.parse(run(['api','repos/'+repo+'/'+path]));
 const runs=api('actions/workflows/'+NIGHTLY_WORKFLOW+'/runs?branch='+BRANCH+'&event=schedule&status=completed&per_page=20').workflow_runs||[];
 const out=runs.map(r=>({id:r.id,sha:r.head_sha,at:Date.parse(r.created_at||''),conclusion:r.conclusion,url:r.html_url,failed:[]}));
 let looked=0;
 for(const r of out.filter(r=>r.conclusion==='success'||r.conclusion==='failure')){
  if(r.conclusion!=='failure'||looked>=2)break;
  looked++;
  for(const j of api('actions/runs/'+r.id+'/jobs?filter=latest&per_page=100').jobs||[]){
   if(j.conclusion!=='failure')continue;
   const steps=(j.steps||[]).filter(x=>x.conclusion==='failure').map(x=>x.name);
   r.failed.push(steps.length?j.name+' > '+steps.join(', '):j.name);
  }
 }
 return out;
}

export function checkNightly({repo,dryRun=false,now=Date.now(),run=gh,log=console.log}){
 const runs=readNightlyRuns({repo,run});
 const open=openIncident({repo,run,title:NIGHTLY_TITLE});
 const d=decideNightly({runs,open,now});
 log('nightly: '+d.action+' ('+d.reason+')'+(dryRun?' [dry run]':''));
 if(dryRun)return d;
 if(d.action==='open')run(['issue','create','--repo',repo,'--title',NIGHTLY_TITLE,'--label',LABELS[0],'--label',LABELS[1],'--body',d.body]);
 else if(d.action==='comment')run(['issue','comment',String(open.number),'--repo',repo,'--body',d.body]);
 else if(d.action==='close')run(['issue','close',String(open.number),'--repo',repo,'--reason','completed','--comment',d.body]);
 return d;
}

// --- Daily live eval on main (#1102) -----------------------------------------------------------------------------------
// live-evals.yml reports only a regression. A run that could not be made (exit 2: provider outage, missing key, spend
// cap, crash) leaves no report or issue, and a run that stops happening leaves nothing. Rule: a run "could not be made"
// when its `Live eval` job failed and the step that writes the regression issue was skipped. Open when the newest TWO
// made-or-not runs could not be made, or none has completed for more than 72 hours; close when the newest one was made
// (good or regression: a regression has its own `live-eval-regression` issue). Skipped and cancelled jobs are ignored.
// Does nothing unless the repository variable LIVE_EVALS_ENABLED is "true".
export const LIVE_TITLE='Live eval alert: not running';
export const LIVE_WORKFLOW='live-evals.yml';
export const LIVE_JOB='Live eval';
export const LIVE_REPORT_STEP='Open or update the regression issue';
export const LIVE_STALE_HOURS=72;
export const LIVE_DOCS_URL='https://github.com/stl00/Cardybara/blob/main/docs/GATEWAY.md#heartbeat';

// The weekly multi-turn eval (#1144) is watched the same way: live-multiturn.yml, job `Live multi-turn eval`, whose
// last report step opens, comments on or closes `Live multi-turn eval below target` (exit 0 or 1); exit 2 skips it.
// Stale after 8 days, the same limit as scripts/check-live-multiturn-fresh.mjs.
export const LIVE_DAILY={workflow:LIVE_WORKFLOW,job:LIVE_JOB,reportStep:LIVE_REPORT_STEP,title:LIVE_TITLE,staleHours:LIVE_STALE_HOURS};
export const LIVE_WEEKLY_TITLE='Live multi-turn eval alert: not running';
export const LIVE_WEEKLY={workflow:'live-multiturn.yml',job:'Live multi-turn eval',reportStep:'Open or update the regression issue',title:LIVE_WEEKLY_TITLE,staleHours:8*24};

const liveLine=r=>`- ${day(r.at)}, ${short(r.sha)}, ${r.url}: failed ${r.failed||'(no failed step name available)'}`;

/**
 * Pure decision for the live-eval signal. runs: completed scheduled live-evals.yml runs on `main` whose `Live eval` job
 * was neither skipped nor cancelled, [{sha, at, made, url, failed}]. since: the oldest listed run's time, used only when
 * no run counts. Returns {action: 'none'|'open'|'comment'|'close', reason, body?}.
 */
export function decideLiveEval({enabled,runs=[],since,open=null,now=Date.now(),spec=LIVE_DAILY}){
 if(!enabled)return {action:'none',reason:'disabled'};
 const counted=runs.filter(r=>r&&Number.isFinite(r.at)).sort((a,b)=>b.at-a.at);
 const [newest,previous]=counted;
 const last=newest?newest.at:since;
 if(!Number.isFinite(last))return {action:'none',reason:'no_runs'};
 let reason,lines;
 if(now-last>spec.staleHours*HOUR){
  reason='stopped';
  lines=[`No scheduled \`${spec.workflow}\` run on ${BRANCH} has run the live eval for more than ${spec.staleHours===LIVE_STALE_HOURS?LIVE_STALE_HOURS+' hours':spec.staleHours/24+' days'} (${newest?`newest: ${day(newest.at)}, ${short(newest.sha)}, ${newest.url}`:`none since ${day(since)}`}); checked on ${day(now)}.`];
 }else if(!newest)return {action:'none',reason:'no_runs'};
 else if(newest.made){
  return open?{action:'close',reason:'healthy',body:`Healthy again: the newest scheduled \`${spec.workflow}\` run on ${BRANCH} made its report (${day(newest.at)}, ${short(newest.sha)}, ${newest.url}); checked on ${day(now)}. ${LIVE_DOCS_URL}`}:{action:'none',reason:'healthy'};
 }else if(previous&&!previous.made){
  reason='could_not_run';
  lines=[`The newest two scheduled \`${spec.workflow}\` runs on ${BRANCH} could not be made (checked on ${day(now)}):`,'',liveLine(newest),liveLine(previous)];
 }else return {action:'none',reason:open?'one_miss_incident_open':'one_miss'};
 lines.push('',`What to do: docs/GATEWAY.md, "Heartbeat": ${LIVE_DOCS_URL}`);
 const body=lines.join('\n');
 if(!open)return {action:'open',reason,body};
 const updated=Date.parse(open.updated_at||'');
 if(Number.isFinite(updated)&&now-updated<COMMENT_EVERY_MS)return {action:'none',reason:reason+'_commented_today'};
 return {action:'comment',reason,body:'Still not running.\n\n'+body};
}

/** The two newest counted runs (newest first) and the oldest listed run's time. Reads jobs only until two count. */
export function readLiveEvalRuns({repo,run=gh,spec=LIVE_DAILY}){
 const api=path=>JSON.parse(run(['api','repos/'+repo+'/'+path]));
 const listed=api('actions/workflows/'+spec.workflow+'/runs?branch='+BRANCH+'&event=schedule&status=completed&per_page=20').workflow_runs||[];
 const runs=[];
 for(const r of listed){
  if(runs.length>=2)break;
  const job=(api('actions/runs/'+r.id+'/jobs?filter=latest&per_page=100').jobs||[]).find(j=>j.name===spec.job);
  if(!job||job.conclusion==='skipped'||job.conclusion==='cancelled')continue;
  const steps=job.steps||[],report=steps.find(x=>x.name===spec.reportStep);
  const made=job.conclusion==='success'||!!report&&report.conclusion!=='skipped';
  runs.push({sha:r.head_sha,at:Date.parse(r.created_at||''),made,url:r.html_url,failed:steps.find(x=>x.conclusion==='failure')?.name});
 }
 const since=listed.length?Date.parse(listed[listed.length-1].created_at||''):undefined;
 return {runs,since};
}

export function checkLiveEval({repo,enabled,spec=LIVE_DAILY,dryRun=false,now=Date.now(),run=gh,log=console.log}){
 const read=enabled?readLiveEvalRuns({repo,run,spec}):{runs:[]};
 const open=enabled?openIncident({repo,run,title:spec.title}):null;
 const d=decideLiveEval({enabled,...read,open,now,spec});
 log((spec===LIVE_WEEKLY?'live-multiturn: ':'live-eval: ')+d.action+' ('+d.reason+')'+(dryRun?' [dry run]':''));
 if(dryRun)return d;
 if(d.action==='open')run(['issue','create','--repo',repo,'--title',spec.title,'--label',LABELS[0],'--label',LABELS[1],'--body',d.body]);
 else if(d.action==='comment')run(['issue','comment',String(open.number),'--repo',repo,'--body',d.body]);
 else if(d.action==='close')run(['issue','close',String(open.number),'--repo',repo,'--reason','completed','--comment',d.body]);
 return d;
}

/** Runs one signal on its own: a throw is logged and sets the exit code, and never stops the next signal. Returns true when it ran. */
export function isolated(name,fn,{error=console.error,setFailed=()=>{process.exitCode=1;}}={}){
 try{fn();return true;}catch(e){error(name+': check failed: '+e.message);setFailed();return false;}
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
 const arg=n=>(process.argv.find(a=>a.startsWith('--'+n+'='))||'').split('=')[1];
 const repo=arg('repo')||process.env.REPO;
 if(!repo){console.error('need --repo=owner/name or REPO');process.exit(2);}
 const dryRun=isDryRun();
 // First and on its own, so neither the web nor the gateway signal can silence the other by failing.
 isolated('web',()=>checkWebDeploy({repo,dryRun}));
 isolated('nightly',()=>checkNightly({repo,dryRun}));
 isolated('live-eval',()=>checkLiveEval({repo,dryRun,enabled:process.env.LIVE_EVALS_ENABLED==='true'}));
 isolated('live-multiturn',()=>checkLiveEval({repo,dryRun,enabled:process.env.LIVE_EVALS_ENABLED==='true',spec:LIVE_WEEKLY}));
 const comments=readComments({repo});
 const version=needsVersion(comments)?await readVersion({origin:process.env.GATEWAY_ORIGIN||GATEWAY_ORIGIN}):undefined;
 check({repo,dryRun,comments,version});
 checkUndeployed({repo,dryRun,comments,version});
}
