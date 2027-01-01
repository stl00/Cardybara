// CI splits test:web into shards (stl00/Cardybara#784). These tests show that the shards together run every file of
// test:web exactly once, and that a shard flag after the file list is honoured instead of silently running everything.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {testFileArgs} from '../scripts/run-test-files.mjs';
import {FILE_LIMIT_ARG} from '../scripts/run-tests.mjs';

const scripts = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).scripts;
const workflow = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
const webFiles = scripts['test:web'].split(/\s+/).filter(word => word.endsWith('.test.mjs'));
const webShards = Number(/npm run test:web -- --test-shard=\$\{\{ matrix\.shard \}\}\/(\d+)/.exec(workflow)?.[1]);

test('test:web runs its files through the runner that accepts a trailing shard flag', () => {
  assert.match(scripts['test:web'], /&& node scripts\/run-test-files\.mjs tests\//);
  assert.ok(webFiles.length > 0);
  assert.ok(webShards >= 2, 'CI shards test:web');
  assert.deepEqual(testFileArgs([...webFiles, '--test-shard=2/3']), ['--test', FILE_LIMIT_ARG, '--test-shard=2/3', ...webFiles]);
  assert.deepEqual(testFileArgs(webFiles), ['--test', FILE_LIMIT_ARG, ...webFiles]);
});

test('the runner refuses arguments that would run the wrong set', () => {
  assert.throws(() => testFileArgs([...webFiles, '--test-shard', '1/3']), /unknown argument/);
  assert.throws(() => testFileArgs([...webFiles, '--test-only']), /unknown argument/);
  assert.throws(() => testFileArgs(['tests/no-such-file.test.mjs']), /not a test file/);
  assert.throws(() => testFileArgs(['scripts/run-tests.mjs']), /not a test file/);
  assert.throws(() => testFileArgs([webFiles[0], webFiles[0]]), /listed twice/);
  assert.throws(() => testFileArgs(['--test-shard=1/3']), /no test files/);
});

// Node assigns files to shards itself; run stand-in files under the same names to see which shard runs which file.
test('the CI shards of test:web together run every one of its files exactly once', () => {
  const work = mkdtempSync(join(tmpdir(), 'cardybara-shards-'));
  try {
    for (const file of webFiles) {
      mkdirSync(join(work, dirname(file)), {recursive: true});
      writeFileSync(join(work, file), `import test from 'node:test';\ntest(${JSON.stringify(file)}, () => {});\n`);
    }
    // The outer test run marks its children through NODE_TEST_CONTEXT; drop it so this run reports in plain TAP.
    const {NODE_TEST_CONTEXT, ...env} = process.env;
    const ran = [];
    for (let shard = 1; shard <= webShards; shard++) {
      const args = testFileArgs([...webFiles, `--test-shard=${shard}/${webShards}`]);
      const result = spawnSync(process.execPath, [...args.slice(0, 1), '--test-reporter=tap', ...args.slice(1)], {cwd: work, env, encoding: 'utf8'});
      assert.equal(result.status, 0, result.stdout + result.stderr);
      const names = [...result.stdout.matchAll(/^ok \d+ - (tests\/\S+\.test\.mjs)$/gm)].map(m => m[1]);
      assert.ok(names.length > 0, `shard ${shard} runs at least one file`);
      ran.push(...names);
    }
    assert.deepEqual([...ran].sort(), [...webFiles].sort());
  } finally {
    rmSync(work, {recursive: true, force: true});
  }
});
