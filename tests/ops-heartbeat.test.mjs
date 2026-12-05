// Outside heartbeat for the gateway's hourly cron (#845). Pure decision plus an in-memory `gh`; no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {decide,newestReport,check,isDryRun,MARKER,WEEKLY_TITLE,WEEKLY_LABEL,TITLE,LABELS,DOCS_URL,MAX_DAYS} from '../scripts/ops-heartbeat.mjs';
import {TITLE as WEEKLY_SOURCE_TITLE,LABEL as WEEKLY_SOURCE_LABEL,reportBody,previousWeek} from '../gateway/src/weekly.js';
import {LABELS as ALERT_LABELS} from '../gateway/src/alerts.js';

const DAY=86400000;
const NOW=Date.parse('2026-12-05T09:23:00Z');
const report=(daysAgo,week='2026-W48')=>({body:`<!-- weekly-report:${week} -->\n## Week ${week}`,created_at:new Date(NOW-daysAgo*DAY).toISOString()});

test('copies of the weekly report title, label and marker match gateway/src/weekly.js', ()=>{
 assert.equal(WEEKLY_TITLE,WEEKLY_SOURCE_TITLE);
 assert.equal(WEEKLY_LABEL,WEEKLY_SOURCE_LABEL);
 assert.deepEqual(LABELS,ALERT_LABELS);
 const body=reportBody(previousWeek(NOW),{turns:0,errors:0,repaired:0,fallbacks:0,errorCodes:[],modelCalls:0,push:{runs:0,sent:0,failed:0,expired:0},routes:[],versions:[],cumulative:0,monthTurns:0},{micros:0,budgetMicros:0,month:'2026-12',monthTurns:0});
 assert.equal(body.match(MARKER)?.[1],'2026-W48');
});

test('never posted: no action, even when other comments exist', ()=>{
 assert.deepEqual(decide({comments:[],now:NOW}),{action:'none',reason:'never_posted'});
 assert.equal(decide({comments:[{body:'a human note',created_at:'2026-11-01T00:00:00Z'}],now:NOW}).action,'none');
});

test('newest 3 days old: no action; closes an open heartbeat incident', ()=>{
 assert.equal(decide({comments:[report(17,'2026-W46'),report(3)],now:NOW}).action,'none');
 const d=decide({comments:[report(17,'2026-W46'),report(3)],open:{number:9,updated_at:new Date(NOW-DAY).toISOString()},now:NOW});
 assert.equal(d.action,'close');
 assert.equal(d.report.week,'2026-W48');
});

test('newest 10 days old: opens an incident whose body holds only dates, the week key and the docs link', ()=>{
 const d=decide({comments:[report(10,'2026-W47'),report(24,'2026-W45')],now:NOW});
 assert.equal(d.action,'open');
 assert.equal(d.report.week,'2026-W47');
 assert.ok(d.body.includes('2026-W47')&&d.body.includes('2026-11-25')&&d.body.includes('2026-12-05')&&d.body.includes(DOCS_URL));
 // Nothing but those values and fixed prose: strip them and no digits remain other than MAX_DAYS.
 const rest=d.body.replace(DOCS_URL,'').replace('2026-W47','').replace('2026-11-25','').replace('2026-12-05','').replace(String(MAX_DAYS),'');
 assert.doesNotMatch(rest,/\d/);
 assert.doesNotMatch(d.body,/<!-- weekly-report:/,'the incident must never look like a weekly report itself');
});

test('exactly 9 days is still fresh; just over 9 days is stale', ()=>{
 assert.equal(decide({comments:[report(9)],now:NOW}).action,'none');
 assert.equal(decide({comments:[report(9.01)],now:NOW}).action,'open');
});

test('already open and updated today: no duplicate comment; updated yesterday: one comment', ()=>{
 const today={number:9,updated_at:new Date(NOW-2*3600*1000).toISOString()};
 assert.deepEqual(decide({comments:[report(10)],open:today,now:NOW}).action,'none');
 const yesterday={number:9,updated_at:new Date(NOW-DAY).toISOString()};
 const d=decide({comments:[report(10)],open:yesterday,now:NOW});
 assert.equal(d.action,'comment');
 assert.match(d.body,/^Still no weekly report\./);
});

test('newestReport picks the latest comment by time, not by order', ()=>{
 assert.equal(newestReport([report(3,'2026-W48'),report(10,'2026-W47')]).week,'2026-W48');
 assert.equal(newestReport([{body:'<!-- weekly-report:2026-W48 -->',created_at:'not a date'}]),null);
});

function fakeGh({weekly=[],comments={},incidents=[]}){
 const calls=[];
 const run=args=>{
  calls.push(args);
  const s=args.join(' ');
  if(args[0]==='issue'&&args[1]==='list'&&s.includes('--label '+WEEKLY_LABEL))return JSON.stringify(weekly);
  if(args[0]==='issue'&&args[1]==='list'&&s.includes('--label agent-incident'))return JSON.stringify(incidents);
  if(args[0]==='api'){const n=Number(s.match(/issues\/(\d+)\/comments/)[1]);return JSON.stringify([comments[n]||[]]);}
  return '';
 };
 return {run,calls,writes:()=>calls.filter(a=>a[0]==='issue'&&a[1]!=='list')};
}

test('check: never posted makes no write (today\'s path)', ()=>{
 const g=fakeGh({});
 const d=check({repo:'o/r',now:NOW,run:g.run,log:()=>{}});
 assert.equal(d.action,'none');
 assert.deepEqual(g.writes(),[]);
});

test('check: a stale report opens one incident with both labels; a closed weekly issue still counts', ()=>{
 const g=fakeGh({weekly:[{number:5,title:WEEKLY_TITLE},{number:6,title:'Assistant weekly report draft'}],comments:{5:[report(12)],6:[report(1)]}});
 const d=check({repo:'o/r',now:NOW,run:g.run,log:()=>{}});
 assert.equal(d.action,'open');
 const [w]=g.writes();
 assert.deepEqual(w.slice(0,7),['issue','create','--repo','o/r','--title',TITLE,'--label']);
 assert.ok(w.includes('agent-incident')&&w.includes('P1'));
});

test('check: a fresh report closes the open incident; dry run writes nothing', ()=>{
 const state={weekly:[{number:5,title:WEEKLY_TITLE}],comments:{5:[report(2)]},incidents:[{number:11,title:TITLE,updatedAt:new Date(NOW-3*DAY).toISOString()},{number:12,title:'Assistant alert: errors',updatedAt:'2026-12-01T00:00:00Z'}]};
 const dry=fakeGh(state);
 assert.equal(check({repo:'o/r',now:NOW,run:dry.run,log:()=>{},dryRun:true}).action,'close');
 assert.deepEqual(dry.writes(),[]);
 const g=fakeGh(state);
 check({repo:'o/r',now:NOW,run:g.run,log:()=>{}});
 assert.deepEqual(g.writes().map(a=>a.slice(0,3)),[['issue','close','11']]);
});

test('isDryRun: the flag, or any pull_request event whatever the flags', ()=>{
 assert.equal(isDryRun({argv:['node','s','--dry-run'],env:{}}),true);
 assert.equal(isDryRun({argv:['node','s'],env:{GITHUB_EVENT_NAME:'pull_request'}}),true);
 assert.equal(isDryRun({argv:['node','s'],env:{GITHUB_EVENT_NAME:'schedule'}}),false);
 assert.equal(isDryRun({argv:['node','s'],env:{GITHUB_EVENT_NAME:'workflow_dispatch'}}),false);
});

test('script run as a pull_request event without --dry-run makes no write', ()=>{
 // The CLI path: check() with the guard's answer; a stale report would otherwise open an incident.
 const g=fakeGh({weekly:[{number:5,title:WEEKLY_TITLE}],comments:{5:[report(12)]}});
 const d=check({repo:'o/r',now:NOW,run:g.run,log:()=>{},dryRun:isDryRun({argv:['node','s'],env:{GITHUB_EVENT_NAME:'pull_request'}})});
 assert.equal(d.action,'open');
 assert.deepEqual(g.writes(),[]);
});

/** The YAML block of one job, from its key to the next job key (two-space indent) or the end. */
function job(y,name){
 const m=y.match(new RegExp('\\n  '+name+':\\n([\\s\\S]*?)(?=\\n  [a-z][a-z-]*:\\n|$)'));
 assert.ok(m,'job '+name);
 return m[1];
}

test('workflow: daily schedule and workflow_dispatch, GITHUB_TOKEN with issues: write and no other write', ()=>{
 const y=readFileSync(new URL('../.github/workflows/ops-heartbeat.yml',import.meta.url),'utf8');
 assert.match(y,/schedule:\s*\n\s*- cron: '[^']+'/);
 assert.match(y,/workflow_dispatch:/);
 assert.match(y,/issues: write/);
 assert.equal(y.match(/^\s+issues: write$/gm).length,1,'only one job may write issues');
 assert.doesNotMatch(y.replace(/issues: write/g,''),/: write/);
 assert.doesNotMatch(y,/secrets\./);
 assert.match(y,/node scripts\/ops-heartbeat\.mjs/);
 assert.doesNotMatch(y,/npm (ci|install)/);
});

test('workflow: a pull_request touching the heartbeat runs only the read-only dry-run job', ()=>{
 const y=readFileSync(new URL('../.github/workflows/ops-heartbeat.yml',import.meta.url),'utf8');
 assert.match(y,/pull_request:\s*\n\s*paths:\s*\n\s*- \.github\/workflows\/ops-heartbeat\.yml\s*\n\s*- scripts\/ops-heartbeat\.mjs/);
 assert.doesNotMatch(y,/pull_request_target/);
 const write=job(y,'heartbeat'),dry=job(y,'dry-run');
 assert.match(write,/if: github\.event_name != 'pull_request'/);
 assert.match(write,/issues: write/);
 assert.match(dry,/if: github\.event_name == 'pull_request'/);
 assert.match(dry,/issues: read/);
 assert.doesNotMatch(dry,/: write/);
 assert.match(dry,/node scripts\/ops-heartbeat\.mjs --dry-run/);
});
