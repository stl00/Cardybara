#!/usr/bin/env node
// Outside heartbeat for the gateway's hourly Cron Trigger (#845). Every alert, `blind` included, is raised by that
// trigger (gateway/src/alerts.js), so if it stops running nothing is raised. Its only regular write to GitHub is the
// weekly report comment (gateway/src/weekly.js, #774), so the daily `ops-heartbeat.yml` workflow reads the newest
// `<!-- weekly-report:YYYY-Www -->` comment and:
//   - never posted: does nothing (the owner has not set the alert tokens yet; the heartbeat is not armed);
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
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

export const WEEKLY_TITLE='Assistant weekly report';
export const WEEKLY_LABEL='infra';
export const MARKER=/<!-- weekly-report:(\d{4}-W\d{2}) -->/;
export const TITLE='Assistant alert: heartbeat';
export const LABELS=['agent-incident','P1'];
export const DOCS_URL='https://github.com/stl00/Cardybara/blob/main/docs/GATEWAY.md#heartbeat';
export const MAX_DAYS=9;
// At most one comment a day; 23 hours, as alerts.js, so the drift of a daily schedule cannot skip a day.
export const COMMENT_EVERY_MS=23*3600*1000;
const DAY=86400000;

/** The newest weekly-report comment among `comments` ([{body, created_at}]): {week, at} or null. */
export function newestReport(comments=[]){
 let best=null;
 for(const c of comments){
  const m=typeof c?.body==='string'?c.body.match(MARKER):null,at=Date.parse(c?.created_at||'');
  if(m&&Number.isFinite(at)&&(!best||at>best.at))best={week:m[1],at};
 }
 return best;
}

const day=ms=>new Date(ms).toISOString().slice(0,10);
export function incidentBody(report,now){
 return `The newest weekly report comment (week ${report.week}) was posted on ${day(report.at)}, more than ${MAX_DAYS} days before this check on ${day(now)}. The gateway's hourly Cron Trigger may have stopped, and with it every alert. What to check: ${DOCS_URL}`;
}
export function healthyBody(report,now){
 return `Healthy again: a weekly report comment (week ${report.week}) was posted on ${day(report.at)}; checked on ${day(now)}. ${DOCS_URL}`;
}

/**
 * Pure decision. comments: the weekly-report issues' comments; open: the open heartbeat incident ({number,
 * updated_at}) or null. Returns {action: 'none'|'open'|'comment'|'close', reason, report?, body?}.
 */
export function decide({comments=[],open=null,now=Date.now()}){
 const report=newestReport(comments);
 if(!report)return {action:'none',reason:'never_posted'};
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

const gh=args=>execFileSync('gh',args,{encoding:'utf8'});
const json=s=>JSON.parse(s||'[]');

/** Reads the comments of every `Assistant weekly report` issue (open or closed; the Worker opens a new one when none is open). */
export function readComments({repo,run=gh}){
 const issues=json(run(['issue','list','--repo',repo,'--state','all','--label',WEEKLY_LABEL,'--search','"'+WEEKLY_TITLE+'" in:title','--limit','20','--json','number,title']))
  .filter(i=>i.title===WEEKLY_TITLE);
 const comments=[];
 for(const i of issues)comments.push(...json(run(['api','--paginate','--slurp','repos/'+repo+'/issues/'+i.number+'/comments?per_page=100'])).flat());
 return comments;
}

export function check({repo,dryRun=false,now=Date.now(),run=gh,log=console.log}){
 const comments=readComments({repo,run});
 const open=json(run(['issue','list','--repo',repo,'--state','open','--label',LABELS[0],'--limit','100','--json','number,title,updatedAt']))
  .filter(i=>i.title===TITLE).map(i=>({number:i.number,updated_at:i.updatedAt}))[0]||null;
 const d=decide({comments,open,now});
 log('heartbeat: '+d.action+' ('+d.reason+(d.report?', newest week '+d.report.week+' on '+day(d.report.at):'')+')'+(dryRun?' [dry run]':''));
 if(dryRun)return d;
 if(d.action==='open')run(['issue','create','--repo',repo,'--title',TITLE,'--label',LABELS[0],'--label',LABELS[1],'--body',d.body]);
 else if(d.action==='comment')run(['issue','comment',String(open.number),'--repo',repo,'--body',d.body]);
 else if(d.action==='close')run(['issue','close',String(open.number),'--repo',repo,'--reason','completed','--comment',d.body]);
 return d;
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
 const arg=n=>(process.argv.find(a=>a.startsWith('--'+n+'='))||'').split('=')[1];
 const repo=arg('repo')||process.env.REPO;
 if(!repo){console.error('need --repo=owner/name or REPO');process.exit(2);}
 check({repo,dryRun:isDryRun()});
}
