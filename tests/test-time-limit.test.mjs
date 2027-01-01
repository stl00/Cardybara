// A test file whose process never exits must not hold a run, or the machine's check:release queue, for good
// (stl00/Cardybara#1514).
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {leaves} from '../scripts/ci-part.mjs';
import {FILE_LIMIT_ARG, failingTests, nodeTestArgs} from '../scripts/run-tests.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const scripts = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts;

// Runs node and kills it after `limit`; `signal` is then set. NODE_TEST_CONTEXT is dropped so an inner run reports in TAP.
function run(args, {cwd = root, env = {}, limit}) {
  const {NODE_TEST_CONTEXT, ...outer} = process.env;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {cwd, env: {...outer, ...env}, timeout: limit, stdio: ['ignore', 'pipe', 'pipe']});
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk; });
    child.on('error', reject);
    child.on('close', (status, signal) => resolve({status, signal, output}));
  });
}

test('the client-build tests leave nothing open: the process exits by itself in both agent modes', async () => {
  // The unread answer held it for 200 s; the tests themselves take about a second.
  await Promise.all(['local', 'cloud'].map(async mode => {
    const {status, signal, output} = await run(['tests/gateway-client-build.test.mjs'], {env: {CARDYBARA_AGENT: mode}, limit: 90000});
    assert.equal(signal, null, `${mode}: still running after 90 s\n${output}`);
    assert.equal(status, 0, `${mode}\n${output}`);
  }));
});

test('a file that passes but never exits is stopped at the limit and named as the failure', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cardybara-hung-suite-'));
  try {
    writeFileSync(join(dir, 'hung.test.mjs'), "import test from 'node:test';\ntest('passes', () => {});\nsetInterval(() => {}, 1000);\n");
    const args = nodeTestArgs([], ['hung.test.mjs']).map(arg => arg === FILE_LIMIT_ARG ? '--test-timeout=3000' : arg);
    const {status, signal, output} = await run([args[0], '--test-reporter=tap', ...args.slice(1)], {cwd: dir, limit: 60000});
    assert.equal(signal, null, 'the limit did not stop the run');
    assert.equal(status, 1, output);
    const failures = failingTests(output);
    assert.equal(failures.length, 1, output);
    assert.match(failures[0].name, /hung\.test\.mjs$/);
    assert.match(failures[0].error, /timed out after 3000ms/);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('every test run in check:release has the limit', () => {
  const direct = leaves('check:release', scripts).filter(command => /\bnode\b.* --test\b/.test(command));
  assert.ok(direct.length >= 2);
  for (const command of direct) assert.ok(command.includes(`node --test ${FILE_LIMIT_ARG} `), command.slice(0, 80));
  // The others go through nodeTestArgs, which adds it.
  for (const file of ['run-tests.mjs', 'run-test-files.mjs', 'check-cloud-agent.mjs']) {
    const source = readFileSync(join(root, 'scripts', file), 'utf8');
    assert.match(source, /nodeTestArgs\(/, file);
    assert.ok(!/\['--test',(?! FILE_LIMIT_ARG)/.test(source), file);
  }
});
