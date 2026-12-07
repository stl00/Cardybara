// The gateway smokes run under workerd in CI (#978), and the repository uses one wrangler version.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';

const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
const job = ci.slice(ci.indexOf('\n  gateway-workerd:\n'), ci.indexOf('\n  e2e:\n'));

test('the workerd job runs both smokes against wrangler dev with no secret and no login', () => {
  assert.ok(job.length > 100);
  assert.match(job, /\$WRANGLER dev --config gateway\/wrangler\.jsonc --env local --port 8798/);
  assert.match(job, /d1 migrations apply cardybara-accounts --local --env local/);
  assert.match(job, /cp gateway\/\.dev\.vars\.example gateway\/\.dev\.vars/);
  assert.match(job, /node scripts\/gateway-dev-smoke\.mjs http:\/\/127\.0\.0\.1:8798/);
  assert.match(job, /node scripts\/gateway-accounts-smoke\.mjs http:\/\/127\.0\.0\.1:8798 --mail-dir gateway\/\.wrangler\/tmp\/email/);
  assert.match(job, /uncaught\|unhandled\|exception/);
  assert.match(job, /node-version: '22'/);
  assert.ok(!/secrets\./.test(job) && !/CLOUDFLARE_/.test(job));
});

test('the local env gives one agent turn room under the daily budget', () => {
  const config = readFileSync(new URL('../gateway/wrangler.jsonc', import.meta.url), 'utf8');
  const local = config.slice(config.indexOf('"local": {'));
  assert.match(local, /"DAILY_BUDGET_USD": "1"/);
});

test('every wrangler pin in the repository is the same version', () => {
  const files = execFileSync('git', ['ls-files'], {encoding: 'utf8'}).split('\n').filter(f => f && !/package-lock\.json$/.test(f) && f !== 'tests/gateway-workerd-ci.test.mjs');
  const seen = new Set();
  for (const f of files) {
    let text;
    try { text = readFileSync(new URL('../' + f, import.meta.url), 'utf8'); } catch { continue; }
    for (const m of text.matchAll(/wrangler@(\d+\.\d+\.\d+)/g)) seen.add(m[1]);
  }
  assert.equal(seen.size, 1, [...seen].join(' '));
});

test('the workerd job runs both Cron Triggers of the gateway through the scheduled smoke (#979)', () => {
  assert.match(job, /node scripts\/gateway-scheduled-smoke\.mjs --log wrangler-scheduled\.log/);
  const smoke = readFileSync(new URL('../scripts/gateway-scheduled-smoke.mjs', import.meta.url), 'utf8');
  const config = readFileSync(new URL('../gateway/wrangler.jsonc', import.meta.url), 'utf8');
  const crons = JSON.parse(config.match(/"triggers": \{"crons": (\[[^\]]*\])\}/)[1]);
  for (const cron of crons) assert.ok(smoke.includes(`runCron('${cron}'`), `the smoke never runs "${cron}"`);
  assert.match(smoke, /'--test-scheduled'/);
});

test('the scheduled smoke also runs the token path, against the loopback mock only (#991)', () => {
  const smoke = readFileSync(new URL('../scripts/gateway-scheduled-smoke.mjs', import.meta.url), 'utf8');
  assert.match(smoke, /^ await withTokens\(\);$/m);
  assert.match(smoke, /LOCAL_GITHUB_API_URL:mock\.url,LOCAL_CLOUDFLARE_API_URL:mock\.url\},'gateway\/scripts\/loopback-only-worker\.mjs'/);
});
