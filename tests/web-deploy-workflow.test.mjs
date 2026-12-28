// The web channel deploys itself (stl00/Cardybara#393, CLAUDE.md "One product, one connector"). These tests read
// .github/workflows/web-deploy.yml by indentation, like tests/ci-coverage.test.mjs, and fail when a red line breaks.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const dir = new URL('../.github/workflows/', import.meta.url);
const workflow = readFileSync(new URL('web-deploy.yml', dir), 'utf8');

function jobs(text) {
  const out = {};
  let job = null;
  for (const line of text.slice(text.indexOf('\njobs:\n')).split('\n')) {
    const head = /^ {2}([\w-]+):\s*$/.exec(line);
    if (head) { job = out[head[1]] = {needs: [], env: null, if: null, text: ''}; continue; }
    if (!job) continue;
    job.text += line + '\n';
    const needs = /^ {4}needs: \[(.*)\]$/.exec(line);
    if (needs) job.needs = needs[1].split(',').map(s => s.trim());
    const env = /^ {4}environment: (.+)$/.exec(line);
    if (env) job.env = env[1].trim();
    const cond = /^ {4}if: (.+)$/.exec(line);
    if (cond) job.if = cond[1].trim();
  }
  return out;
}
const all = jobs(workflow);
const MAIN_PUSH = "github.event_name == 'push' && github.ref == 'refs/heads/main'";

function stepScript(job, name) {
  const step = job.text.split(/^ {6}- /m).find(s => s.startsWith(`name: ${name}\n`));
  assert.ok(step, name);
  return step.split('        run: |\n')[1].replace(/^ {10}/gm, '');
}

function shell(script, {cwd, env} = {}) {
  const result = spawnSync('bash', ['-eo', 'pipefail', '-c', script], {
    cwd, env: {...process.env, ...env}, encoding: 'utf8',
  });
  assert.ifError(result.error);
  return result;
}

test('no workflow uses pull_request_target', () => {
  for (const file of readdirSync(dir).filter(f => /\.ya?ml$/.test(f))) {
    const text = readFileSync(new URL(file, dir), 'utf8').split('\n').filter(l => !l.trim().startsWith('#')).join('\n');
    assert.ok(!text.includes('pull_request_target'), file);
  }
  assert.match(workflow, /^ {2}pull_request:\s*$/m);
});

// GitHub rejects a whole workflow file that is not valid YAML and runs none of its jobs. The easy way to get there
// is a one-line `run:` left unquoted with ": " in it, which YAML reads as a nested mapping (#1017). No YAML parser is
// in the dependency tree, so look for that shape.
const unquotedRuns = text => text.split('\n').filter(line => /^\s*(?:- )?run: +(?![|>'" ]).*:(?:\s|$)/.test(line));

test('no workflow has an unquoted one-line run command that YAML reads as a mapping', () => {
  for (const file of readdirSync(dir).filter(f => /\.ya?ml$/.test(f))) {
    assert.deepEqual(unquotedRuns(readFileSync(new URL(file, dir), 'utf8')), [], file);
  }
  assert.equal(unquotedRuns('        run: echo "preview: https://example.test" >> "$GITHUB_STEP_SUMMARY"').length, 1);
  assert.equal(unquotedRuns('      - run: echo done:').length, 1);
  assert.deepEqual(unquotedRuns('        run: |\n          echo "preview: ok"\n      - run: npm run test:web'), []);
});

test('production deploy needs the build and the web checks and runs only for main pushes', () => {
  const p = all.production;
  assert.deepEqual([...p.needs].sort(), ['build', 'holdout', 'web-tests']);
  // The pin only narrows which main push may deploy (scripts/web-rollback.mjs, #1522).
  assert.equal(p.if, `${MAIN_PUSH} && (vars.WEB_DEPLOY_PIN == '' || vars.WEB_DEPLOY_PIN == github.sha)`);
  assert.ok(all['web-tests'].text.includes('npm run test:web'));
  assert.ok(all.build.text.includes('npm run build:web') && all.build.text.includes('npm run check:web'));
  assert.ok(!/continue-on-error/.test(workflow));
});

// Problems with the production gate's test:web: every shard 1..N of the matrix runs `--test-shard=k/N`, the whole
// test:web runs in no other way, and production needs the web-tests job (stl00/Cardybara#797).
function webGateProblems(text) {
  const js = jobs(text);
  const problems = [];
  const web = js['web-tests'];
  if (!web) return ['no web-tests job'];
  if (!js.production?.needs.includes('web-tests')) problems.push('production does not need web-tests');
  const shards = (/^ {8}shard: \[(.+)\]$/m.exec(web.text)?.[1] ?? '').split(',').map(s => Number(s.trim())).filter(Boolean);
  const runs = [...web.text.matchAll(/^ {6}- run: npm run test:web(.*)$/gm)].map(m => m[1]);
  if (runs.length !== 1) problems.push(`web-tests runs test:web ${runs.length} times`);
  const shard = /^ -- --test-shard=\$\{\{ matrix\.shard \}\}\/(\d+)$/.exec(runs[0] ?? '');
  if (!shard) problems.push('web-tests does not shard test:web by matrix.shard');
  else if (shards.length !== Number(shard[1]) || !shards.every((s, i) => s === i + 1)) {
    problems.push(`web-tests shards test:web in ${shard[1]} but runs shards [${shards}]`);
  }
  if (!/^ {6}fail-fast: false$/m.test(web.text)) problems.push('web-tests shards cancel each other');
  return problems;
}

test('the production gate runs every test:web shard and production needs it', () => {
  assert.deepEqual(webGateProblems(workflow), []);
  assert.match(all['web-tests'].text, /timeout-minutes: 15\n/);
  const bad = (from, to) => {
    assert.ok(workflow.includes(from), from);
    return webGateProblems(workflow.replace(from, to)).join('; ');
  };
  assert.match(bad('shard: [1, 2, 3]', 'shard: [1, 2]'), /shards test:web in 3 but runs shards \[1,2\]/);
  assert.match(bad('shard: [1, 2, 3]', 'shard: [1, 2, 4]'), /shards test:web in 3/);
  assert.match(bad('matrix.shard }}/3', 'matrix.shard }}/4'), /shards test:web in 4/);
  assert.match(bad('npm run test:web -- --test-shard=${{ matrix.shard }}/3', 'npm run test:web'), /does not shard/);
  assert.match(bad('needs: [build, web-tests, holdout]', 'needs: [build, holdout]'), /production does not need web-tests/);
  assert.match(bad('      fail-fast: false\n', ''), /cancel each other/);
});

test('production needs the held-out eval job of the same run, on main pushes only, read-only and keyless', () => {
  const h = all.holdout;
  assert.ok(h, 'holdout job');
  assert.ok(all.production.needs.includes('holdout'));
  assert.equal(h.if, MAIN_PUSH);
  assert.ok(h.text.includes('run: node scripts/eval-holdout.mjs --web'));
  assert.match(h.text, /permissions:\n {6}contents: read\n/);
  assert.ok(!/secrets\.|environment:|continue-on-error/.test(h.text));
});

test('the preview is for pull requests of this repository only and needs the build', () => {
  const p = all.preview;
  assert.deepEqual(p.needs, ['build']);
  assert.match(p.if, /github\.event_name == 'pull_request'/);
  assert.match(p.if, /github\.event\.pull_request\.head\.repo\.full_name == github\.repository/);
});

test('missing credentials fail production and skip previews', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'cardybara-deploy-'));
  t.after(() => rmSync(cwd, {recursive: true, force: true}));
  const output = join(cwd, 'github-output');
  const production = stepScript(all.production, 'Check Cloudflare secrets');
  const preview = stepScript(all.preview, 'Check Cloudflare secrets');
  for (const [token, account] of [['', ''], ['test-token', ''], ['', 'test-account'], ['test-token', 'test-account']]) {
    writeFileSync(output, '');
    const env = {CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: account, GITHUB_OUTPUT: output};
    const configured = Boolean(token && account);
    assert.equal(shell(production, {env}).status, configured ? 0 : 1);
    const result = shell(preview, {env});
    assert.equal(result.status, 0);
    assert.equal(readFileSync(output, 'utf8'), `configured=${configured}\n`);
  }
});

test('production verifies the entry bundle from the public homepage and checks its content', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'cardybara-deploy-'));
  t.after(() => rmSync(cwd, {recursive: true, force: true}));
  mkdirSync(join(cwd, 'dist/web/assets'), {recursive: true});
  const page = '<script type="module" crossorigin src="/assets/index-current.js"></script>';
  const bundle = 'console.log("current build");';
  writeFileSync(join(cwd, 'dist/web/index.html'), page);
  writeFileSync(join(cwd, 'dist/web/assets/index-current.js'), bundle);
  assert.match(all.production.text, /name: Verify the production bundle\n {8}shell: bash/);
  assert.ok(all.production.text.indexOf('name: Deploy to Cloudflare Pages') < all.production.text.indexOf('name: Verify the production bundle'));
  const mockPages = `
    curl() {
      case "\${@: -1}" in
        https://cardybara.dev/\\?*-1) printf '%s' "\${PAGES_FIRST_INDEX:-$PAGES_INDEX}" ;;
        https://cardybara.dev/\\?*) printf '%s' "$PAGES_INDEX" ;;
        https://cardybara.dev/assets/index-current.js\\?*) printf '%s' "$PAGES_BUNDLE"; return "$PAGES_STATUS" ;;
        *) return 1 ;;
      esac
    }
    sleep() { :; }
  `;
  const smoke = mockPages + stepScript(all.production, 'Verify the production bundle');
  const check = (index, body, status = '0', firstIndex = '') => shell(smoke, {cwd, env: {PAGES_INDEX: index, PAGES_BUNDLE: body, PAGES_STATUS: status, PAGES_FIRST_INDEX: firstIndex}});
  const stale = page.replace('index-current', 'index-old');
  const verified = check(page, bundle);
  assert.equal(verified.status, 0, verified.stderr + verified.stdout);
  assert.match(verified.stdout, /Verified .* on cardybara\.dev/);
  assert.equal(check(page, bundle, '0', stale).status, 0);
  assert.equal(check(stale, bundle).status, 1);
  assert.equal(check(page, 'different bundle').status, 1);
  assert.equal(check(page, bundle, '22').status, 1);
});

test('secrets are used only by jobs in the web environment', () => {
  for (const [id, job] of Object.entries(all)) {
    const uses = /secrets\./.test(job.text.replace(/secrets\.github_token/gi, ''));
    if (uses) assert.equal(job.env, 'web', id);
  }
  assert.equal(all.preview.env, 'web');
  assert.equal(all.production.env, 'web');
  for (const name of workflow.match(/secrets\.(\w+)/g)) assert.match(name, /secrets\.(CLOUDFLARE_API_TOKEN|CLOUDFLARE_ACCOUNT_ID)$/);
  assert.ok(!/secrets:\s*inherit/.test(workflow));
  // Both deploy to the web project, never to the product site's.
  assert.equal([...workflow.matchAll(/--project-name (\S+)/g)].length, 2);
  for (const m of workflow.matchAll(/--project-name (\S+)/g)) assert.equal(m[1], 'cardybara-app');
});

test('wrangler is pinned like site.yml and every action is pinned by SHA', () => {
  const site = readFileSync(new URL('site.yml', dir), 'utf8');
  const pin = /wrangler@(\d+\.\d+\.\d+)/.exec(site)[1];
  const mine = [...workflow.matchAll(/(?:npx --yes )?wrangler(?:@(\S+))?/g)].filter(m => /wrangler@|npx/.test(m[0]));
  assert.ok(mine.length >= 2);
  for (const m of workflow.matchAll(/npx --yes wrangler@(\S+)/g)) assert.equal(m[1], pin);
  assert.ok(!/npx (?!--yes wrangler@)\S*wrangler/.test(workflow));
  const uses = [...workflow.matchAll(/^\s+- uses: (\S+)(.*)$/gm)];
  assert.ok(uses.length >= 6);
  for (const [, ref, rest] of uses) {
    assert.match(ref, /@[0-9a-f]{40}$/, ref);
    assert.match(rest, /# v\d/, ref);
  }
});

test('the token is not persisted by checkout and untrusted values reach shell only through env', () => {
  for (const [, block] of workflow.matchAll(/actions\/checkout@[^\n]*\n((?: {8}.*\n)+)/g)) assert.match(block, /persist-credentials: false/);
  for (const line of workflow.split('\n').filter(l => /^\s+run:/.test(l) || /^\s{10,}\S/.test(l))) {
    if (!line.includes('${{')) continue;
    assert.ok(!/github\.(head_ref|event\.pull_request\.(title|body|head\.ref))/.test(line), line);
  }
  assert.ok(!/run: .*\$\{\{ *(github\.event|secrets)/.test(workflow));
});

test('docs/RELEASE.md says how to roll back', () => {
  const doc = readFileSync(new URL('../docs/RELEASE.md', import.meta.url), 'utf8');
  assert.match(doc, /Web rollback/);
  assert.match(doc, /previous green commit/);
  assert.match(doc, /node scripts\/web-rollback\.mjs rollback/);
  assert.match(doc, /WEB_DEPLOY_PIN/);
  assert.match(doc, /fixed forward/);
});
