#!/usr/bin/env node
// Synthetic check of the live web wallet (stl00/Cardybara#1527; docs/RELEASE.md, "Live site check"): opens
// https://cardybara.dev in headless Chrome at phone size with a made-up two-card wallet and fails when a key page does not
// render, or the browser reports an uncaught exception, a console.error or an error-level log.
//
//   node scripts/web-live-check.mjs [--url <origin>] [--shots <dir>]    check only; prints the result
//
// It never signs in, syncs, calls the assistant or reads real data: the profile is new and temporary, the wallet below is
// synthetic, the page's requests to other origins are answered inside the page, and Chrome can resolve no other host.
//
// One failure may be a slow machine (#505), so a failed attempt is repeated after a pause in a new Chrome. Two failures in
// a row are "broken" (exit 1). When Chrome itself could not run, the check says nothing about the site (exit 2).
//
// .github/workflows/web-live.yml runs it after each production deploy and on a schedule, with REPO set: then "broken"
// opens the incident TITLE, or comments on the open one at most once a day, and a healthy run closes it. It never rolls
// back. Only a check of LIVE writes; --dry-run and pull_request events never do (scripts/ops-heartbeat.mjs, isDryRun).
import {execFileSync} from 'node:child_process';
import {mkdirSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {withPhone} from '../tests/helpers/mobile-chrome.mjs';
import {COMMENT_EVERY_MS, LABELS, isDryRun, openIncident} from './ops-heartbeat.mjs';

export const LIVE = 'https://cardybara.dev';
export const TITLE = 'Web alert: live site broken';
export const DOCS_URL = 'https://github.com/stl00/Cardybara/blob/main/docs/RELEASE.md#live-site-check';
const RETRY_MS = 60000, RENDER_MS = 20000, SETTLE_MS = 400, MAX_PROBLEMS = 10, MAX_CHARS = 400;

// The pages opened, in order, and a card name the page must show ('' where the wallet's cards are not listed). Keep to what a
// redesign leaves alone: a scheduled run uses the script on `main`, which is ahead of the live build until its deploy is done.
export const PAGES = [['overview', 'Sapphire Reserve'], ['wallet', 'Sapphire Reserve'], ['credits', 'Sapphire Reserve'], ['rewards', ''], ['advisor', ''], ['catalog', 'Sapphire Reserve'], ['settings', '']];

// Runs in the page before its own code. Dates follow today, so a page that breaks on a certain day breaks here too.
const SETUP = `(()=>{const real=window.fetch.bind(window);
  window.fetch=async(url,init)=>new URL(url?.url||url,location.href).origin===location.origin?real(url,init):new Response('{}',{status:400,headers:{'Content-Type':'application/json'}});
  const day=n=>new Date(Date.now()+n*86400000).toISOString();
  const set=(k,v)=>localStorage.setItem(k,typeof v==='string'?v:JSON.stringify(v));
  set('cardybara-language','zh-CN');set('cardybara.webGuideSeen','1');
  set('cardybara-wallet-cards-v1',[{id:'synthetic-a',bank:'Amex US',name:'The Platinum Card',tail:'1111',currency:'USD',identitySource:'manual'},{id:'synthetic-b',bank:'Chase',name:'Sapphire Reserve',tail:'2222',currency:'USD',identitySource:'manual'}]);
  set('cardybara-card-edits-v1',[{cardId:'synthetic-a',feeDate:{month:3,day:15}},{cardId:'synthetic-b',feeDate:{month:8,day:1},bill:{statement:80,minimum:10,due:day(5).slice(0,10),at:day(-1)}}]);
})();`;

// Cloudflare adds its Web Analytics script to the live HTML and the site's own Content-Security-Policy blocks it, which Chrome
// logs as an error. Only that blocked load is ignored. Remove this once the zone's Web Analytics is off.
const BLOCKED_BEACON = /^log: Loading the script 'https:\/\/static\.cloudflareinsights\.com\/beacon\.min\.js[^']*' violates the following Content Security Policy directive/;
export const realErrors = errors => errors.filter(e => !BLOCKED_BEACON.test(e));

const CHROME_GONE = /Chrome exited|Chrome failed to start|pipe closed/;

/** One visit in a new Chrome: {state: 'ok' | 'broken' | 'unchecked', problems: [text]}. */
export async function visit({origin = LIVE, shot = '', renderMs = RENDER_MS, phone = withPhone} = {}) {
  const problems = [];
  let started = false;
  try {
    await phone(async c => {
      started = true;
      let at = 'first load';
      const shows = (page, text) => c.until(`(()=>{const e=document.querySelector('.app-content.page-${page}');return e&&e.getBoundingClientRect().height>0&&e.innerText.trim().length>20&&e.innerText.includes(${JSON.stringify(text)})})()`, 'the page to render', renderMs);
      try {
        for (const [page, text] of PAGES) {
          at = page;
          const {errorText} = await c.page('Page.navigate', {url: `${origin}/#${page}`});
          if (errorText) throw Error(errorText);
          await shows(page, text);
          await c.pause(SETTLE_MS);
        }
        // A returning user gets the page from the service worker, not from the network.
        at = 'reload under the service worker';
        if (!await c.evaluate(`Promise.race([navigator.serviceWorker.ready.then(()=>true),new Promise(r=>setTimeout(()=>r(false),${renderMs}))])`)) throw Error('the service worker did not start');
        await c.evaluate(`location.hash='overview';window.__beforeReload=true`);
        await c.page('Page.reload');
        await c.until(`!window.__beforeReload&&navigator.serviceWorker.controller`, 'a page controlled by the service worker', renderMs);
        await shows(...PAGES[0]);
        await c.pause(SETTLE_MS);
      } catch (e) {
        if (CHROME_GONE.test(e.message)) throw e;
        problems.push(`${at}: ${e.message}`);
      }
      problems.push(...realErrors(c.errors));
      if (problems.length && shot) await c.shot(shot).catch(() => {});
    }, {origin, init: SETUP, args: [`--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE ${new URL(origin).hostname}`]});
  } catch (e) {
    // Problems already seen stay true if Chrome then dies while closing.
    if (!problems.length) return {state: started && !CHROME_GONE.test(e.message) ? 'broken' : 'unchecked', problems: [e.message]};
  }
  return {state: problems.length ? 'broken' : 'ok', problems};
}

/** Up to two visits: one good visit is healthy, two broken ones in a row are broken, anything else is unchecked. */
export async function checkSite({once, retryMs = RETRY_MS, pause = ms => new Promise(r => setTimeout(r, ms)), log = console.log}) {
  const visits = [];
  for (let n = 1; n <= 2; n++) {
    if (n > 1) { log(`Trying again in ${retryMs / 1000} s.`); await pause(retryMs); }
    const v = await once(n);
    visits.push(v);
    log(`Visit ${n}: ${v.state}${v.problems.map(p => '\n  ' + p).join('')}`);
    if (v.state === 'ok') return {state: 'ok', problems: []};
  }
  return {state: visits.every(v => v.state === 'broken') ? 'broken' : 'unchecked', problems: visits.at(-1).problems};
}

const plain = text => String(text).replace(/\s+/g, ' ').replaceAll('`', "'").slice(0, MAX_CHARS);

export function brokenBody({problems, now, runUrl = ''}) {
  return [`Two visits in a row to ${LIVE} in headless Chrome at phone size, with a synthetic wallet, failed (${new Date(now).toISOString()}${runUrl ? `, ${runUrl}` : ''}). The last visit found:`, '',
    '```text', ...problems.slice(0, MAX_PROBLEMS).map(plain), ...(problems.length > MAX_PROBLEMS ? [`and ${problems.length - MAX_PROBLEMS} more`] : []), '```', '',
    'Open the site to confirm: when a deploy is stuck, the check on `main` can be newer than the live build and look for something it does not have yet. If a recent deploy broke it, put the previous build back (about a minute; nothing rolls back by itself):', '',
    '```sh', 'node scripts/web-rollback.mjs status', 'node scripts/web-rollback.mjs rollback', '```', '',
    `If the site did not answer at all, look at Cloudflare first. What to do: ${DOCS_URL}`].join('\n');
}

/** Pure decision. open: the open incident ({number, updated_at}) or null. Returns {action, reason, body?}. */
export function decide({result, open = null, now = Date.now(), runUrl = ''}) {
  if (result.state === 'unchecked') return {action: 'none', reason: 'could_not_check'};
  if (result.state === 'ok') return open ? {action: 'close', reason: 'healthy', body: `Healthy again: every checked page of ${LIVE} renders with no error (${new Date(now).toISOString()}${runUrl ? `, ${runUrl}` : ''}). If production was rolled back it stays pinned until \`node scripts/web-rollback.mjs resume\`. ${DOCS_URL}`} : {action: 'none', reason: 'healthy'};
  const body = brokenBody({problems: result.problems, now, runUrl});
  if (!open) return {action: 'open', reason: 'broken', body};
  const updated = Date.parse(open.updated_at || '');
  if (Number.isFinite(updated) && now - updated < COMMENT_EVERY_MS) return {action: 'none', reason: 'broken_commented_today'};
  return {action: 'comment', reason: 'broken', body: 'Still broken.\n\n' + body};
}

const gh = args => execFileSync('gh', args, {encoding: 'utf8', maxBuffer: 64 * 1024 * 1024});

export function report({repo, result, dryRun = false, now = Date.now(), runUrl = '', run = gh, log = console.log}) {
  const open = openIncident({repo, run, title: TITLE});
  const d = decide({result, open, now, runUrl});
  log(`live site: ${d.action} (${d.reason})${dryRun ? ' [dry run]' : ''}`);
  if (dryRun) return d;
  if (d.action === 'open') run(['issue', 'create', '--repo', repo, '--title', TITLE, '--label', LABELS[0], '--label', LABELS[1], '--body', d.body]);
  else if (d.action === 'comment') run(['issue', 'comment', String(open.number), '--repo', repo, '--body', d.body]);
  else if (d.action === 'close') run(['issue', 'close', String(open.number), '--repo', repo, '--reason', 'completed', '--comment', d.body]);
  return d;
}

export const EXIT = {ok: 0, broken: 1, unchecked: 2};

export async function main(argv = process.argv.slice(2), env = process.env) {
  const value = name => { const i = argv.indexOf(name); return i < 0 ? '' : argv[i + 1] || ''; };
  const origin = new URL(value('--url') || LIVE).origin, shots = value('--shots') && resolve(value('--shots'));
  if (shots) mkdirSync(shots, {recursive: true});
  const result = await checkSite({once: n => visit({origin, shot: shots && join(shots, `visit-${n}.png`)})});
  console.log(`${origin}: ${{ok: 'healthy', broken: 'BROKEN', unchecked: 'could not be checked'}[result.state]}`);
  const runUrl = env.GITHUB_RUN_ID ? `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}` : '';
  if (env.REPO && origin === LIVE) report({repo: env.REPO, result, dryRun: isDryRun({argv, env}), runUrl});
  return EXIT[result.state];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(code => { process.exitCode = code; }, e => { console.error(e); process.exitCode = 2; });
}
