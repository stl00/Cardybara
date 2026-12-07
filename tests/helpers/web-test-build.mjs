import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {WEB_DIR} from '../../scripts/web-chrome.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const newest = dir => readdirSync(dir, {withFileTypes: true}).reduce((time, entry) => {
  const path = join(dir, entry.name);
  return Math.max(time, entry.isDirectory() ? newest(path) : statSync(path).mtimeMs);
}, 0);

// The test runners (scripts/run-tests.mjs, scripts/run-test-files.mjs) set this to a directory of their own for the
// whole run: the test files that need a cold build then share one build there instead of each making its own (#1002).
export const SHARED_BUILD_ENV = 'CARDYBARA_TEST_WEB_BUILD';
const SHARED_WAIT_MS = 10 * 60 * 1000;
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function viteBuild(outDir) {
  // Vite 8.4 refuses a second build of one project and mode, whatever its outDir; this one writes only to its own.
  const built = spawnSync('npm', ['run', 'build:web', '--', '--outDir', outDir, '--bypass-lock'], {cwd: root, encoding: 'utf8'});
  if (built.error) return {ok: false, log: String(built.error)};
  return {ok: built.status === 0, log: built.stdout.slice(-2000) + built.stderr.slice(-2000)};
}

// One build for every process of a run that passes the same `shared` directory: the first to take the lock builds into
// shared/web, the others wait for it. A run of test:refresh used to make a `vite build` (about 1 GB resident) in each of
// some twenty browser test files, several at a time, while other files were already driving Chrome (#1002).
// A waiter whose builder died without a result builds a copy of its own rather than hang the run.
export function sharedWebBuild(shared, {build = viteBuild, waitMs = SHARED_WAIT_MS} = {}) {
  const out = join(shared, 'web'), done = join(shared, 'done'), failed = join(shared, 'failed');
  let mine = false;
  mkdirSync(shared, {recursive: true});
  try { mkdirSync(join(shared, 'lock')); mine = true; } catch (error) { if (error.code !== 'EEXIST') throw error; }
  if (mine) {
    const result = build(out);
    writeFileSync(result.ok ? done : failed, result.ok ? '' : result.log);
    assert.ok(result.ok, 'npm run build:web failed:\n' + result.log);
    return out;
  }
  for (const end = Date.now() + waitMs; Date.now() < end; sleep(100)) {
    if (existsSync(done)) return out;
    if (existsSync(failed)) assert.fail('npm run build:web failed:\n' + readFileSync(failed, 'utf8'));
  }
  return privateBuild(build);
}

function privateBuild(build = viteBuild) {
  // Account test files run in parallel. A cold build must never empty a directory another test is serving.
  const dir = mkdtempSync(join(tmpdir(), 'cardybara-test-web-'));
  process.once('exit', () => rmSync(dir, {recursive: true, force: true}));
  const result = build(dir);
  assert.ok(result.ok, 'npm run build:web failed:\n' + result.log);
  return dir;
}

export function prepareWebTestBuild() {
  const index = statSync(join(WEB_DIR, 'index.html'), {throwIfNoEntry: false});
  const worker = statSync(join(WEB_DIR, 'sw.js'), {throwIfNoEntry: false});
  const sourceTime = Math.max(newest(join(root, 'src')), statSync(join(root, 'index.html')).mtimeMs);
  if (index?.mtimeMs >= sourceTime && worker?.mtimeMs >= index.mtimeMs) {
    return WEB_DIR;
  }
  const shared = process.env[SHARED_BUILD_ENV];
  return shared ? sharedWebBuild(shared) : privateBuild();
}
