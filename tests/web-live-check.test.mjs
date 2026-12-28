// #1527: when the live site check raises, repeats and closes its incident. No Chrome, no network, no GitHub.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {LIVE, TITLE, brokenBody, checkSite, decide, realErrors, report, visit} from '../scripts/web-live-check.mjs';

const NOW = Date.parse('2026-12-28T18:00:00Z');
const broken = {state: 'broken', problems: ['overview: timed out waiting for the page to render']};
const site = async (...states) => {
  const pauses = [], left = [...states];
  const result = await checkSite({once: async () => { const state = left.shift(); return {state, problems: state === 'ok' ? [] : [state + ' problem']}; }, pause: async ms => pauses.push(ms), log: () => {}});
  return {state: result.state, visits: states.length - left.length, pauses: pauses.length};
};

test('one failed visit is repeated; only two broken ones in a row are broken', async () => {
  assert.deepEqual(await site('ok', 'broken'), {state: 'ok', visits: 1, pauses: 0});
  assert.deepEqual(await site('broken', 'ok'), {state: 'ok', visits: 2, pauses: 1});
  assert.deepEqual(await site('broken', 'broken'), {state: 'broken', visits: 2, pauses: 1});
  for (const states of [['broken', 'unchecked'], ['unchecked', 'broken'], ['unchecked', 'unchecked']]) assert.equal((await site(...states)).state, 'unchecked');
});

test('a Chrome that cannot run says nothing about the site; a page that hangs is broken', async () => {
  const c = {errors: [], page: async () => ({}), until: async () => {}, pause: async () => {}, evaluate: async () => true, shot: async () => {}};
  const during = over => visit({phone: async fn => fn({...c, ...over})});
  assert.equal((await visit({phone: async () => { throw Error('chrome_not_found'); }})).state, 'unchecked');
  assert.equal((await during({until: async () => { throw Error('Runtime.evaluate: Chrome exited (SIGKILL)'); }})).state, 'unchecked');
  assert.deepEqual(await during({}), {state: 'ok', problems: []});
  assert.deepEqual(await during({until: async () => { throw Error('Runtime.evaluate: no answer in 30 s'); }}), {state: 'broken', problems: ['overview: Runtime.evaluate: no answer in 30 s']});
  assert.deepEqual(await during({page: async () => ({errorText: 'net::ERR_CONNECTION_REFUSED'})}), {state: 'broken', problems: ['overview: net::ERR_CONNECTION_REFUSED']});
  assert.deepEqual(await during({errors: ['exception: Error: boom']}), {state: 'broken', problems: ['exception: Error: boom']});
});

test("only Cloudflare's blocked analytics script is ignored", () => {
  const rest = ` violates the following Content Security Policy directive: "script-src 'self'". The action has been blocked. (${LIVE}/#overview)`;
  const beacon = "log: Loading the script 'https://static.cloudflareinsights.com/beacon.min.js/v1'" + rest;
  const other = "log: Loading the script 'https://example.com/x.js'" + rest;
  const loaded = 'log: Failed to load resource: net::ERR_NAME_NOT_RESOLVED (https://static.cloudflareinsights.com/beacon.min.js/v1)';
  assert.deepEqual(realErrors([beacon, other, loaded, 'exception: x']), [other, loaded, 'exception: x']);
});

test('the incident opens once, is commented on once a day and closes on a healthy run', () => {
  const open = hours => ({number: 7, updated_at: new Date(NOW - hours * 3600000).toISOString()});
  const on = (result, incident) => decide({result, open: incident, now: NOW}).action;
  assert.equal(on(broken, null), 'open');
  assert.equal(on(broken, open(1)), 'none');
  assert.equal(on(broken, open(24)), 'comment');
  assert.equal(on({state: 'ok', problems: []}, open(1)), 'close');
  assert.equal(on({state: 'ok', problems: []}, null), 'none');
  for (const incident of [null, open(24)]) assert.equal(on({state: 'unchecked', problems: ['chrome_not_found']}, incident), 'none');
});

test('the incident names the rollback command and keeps page text inside its code block', () => {
  const body = brokenBody({problems: ['a ``` b\n@someone', ...Array(20).fill('x'.repeat(5000))], now: NOW, runUrl: 'https://example.test/run'});
  assert.match(body, /node scripts\/web-rollback\.mjs rollback\n/);
  assert.match(body, /```text\na ''' b @someone\n/);
  assert.match(body, /and 11 more/);
  assert.ok(body.length < 8000);
});

test('a dry run writes nothing; otherwise the incident gets its title and labels', () => {
  const calls = [];
  const run = args => { calls.push(args); return '[]'; };
  report({repo: 'o/r', result: broken, dryRun: true, now: NOW, run, log: () => {}});
  assert.deepEqual(calls.map(a => a[1]), ['list']);
  report({repo: 'o/r', result: broken, now: NOW, run, log: () => {}});
  const create = calls.at(-1);
  assert.deepEqual(create.slice(0, 10), ['issue', 'create', '--repo', 'o/r', '--title', TITLE, '--label', 'agent-incident', '--label', 'P1']);
});

test('the workflows run it after each deploy and hourly, apart from the deploy job, and never roll back', () => {
  const read = f => readFileSync(new URL('../.github/workflows/' + f, import.meta.url), 'utf8');
  const deploy = read('web-deploy.yml'), live = read('web-live.yml');
  const job = deploy.slice(deploy.indexOf('\n  live-check:\n'));
  assert.match(job, /\n {4}needs: \[production\]\n/);
  assert.match(job, /\n {4}uses: \.\/\.github\/workflows\/web-live\.yml\n/);
  assert.match(job, /issues: write/);
  assert.match(job, /\n {4}if: \$\{\{ !cancelled\(\) && \(needs\.production\.result == 'success' \|\| needs\.production\.result == 'failure'\) \}\}\n/, 'not when production was skipped');
  assert.ok(!deploy.slice(0, deploy.indexOf('\n  live-check:\n')).includes('web-live-check'));
  assert.match(live, /\n {2}workflow_call:\n {2}schedule:\n/);
  const [real, dry] = live.slice(live.indexOf('\njobs:\n')).split('\n  dry-run:\n');
  assert.match(real, /if: github\.event_name != 'pull_request'/);
  assert.match(real, /cancel-in-progress: false/);
  assert.match(real, /DRY_RUN: \$\{\{ github\.ref != 'refs\/heads\/main' && '--dry-run' \|\| '' \}\}/);
  assert.match(dry, /if: github\.event_name == 'pull_request'/);
  assert.match(dry, /issues: read/);
  assert.match(dry, /web-live-check\.mjs --dry-run\n/);
  for (const text of [real, dry]) {
    assert.ok(!/web-rollback\.mjs (rollback|resume)|secrets\./.test(text));
    // The Chrome driver it reuses imports a package (`ws`).
    assert.ok(text.indexOf('- run: npm ci\n') > 0 && text.indexOf('- run: npm ci\n') < text.indexOf('web-live-check.mjs'));
  }
  for (const [, ref] of live.matchAll(/uses: (\S+)/g)) assert.match(ref, /@[0-9a-f]{40}$/);
  assert.match(readFileSync(new URL('../docs/RELEASE.md', import.meta.url), 'utf8'), /\n### Live site check\n/);
});
