// `npm run test:refresh` runs its files in parallel and CI starts it without dist/web. A file that builds straight into that
// shared directory empties it while another file is serving it (the phone then shows Chrome's error page), so every such file
// takes its build from tests/helpers/web-test-build.mjs, which builds a cold copy into its own temporary directory.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromeSessions, refreshTests, sharedBuildEnv} from '../scripts/run-tests.mjs';
import {SHARED_BUILD_ENV, sharedWebBuild} from './helpers/web-test-build.mjs';
import {chromeSlot, holdFileSlot, MAX_ENV, SLOTS_ENV} from './helpers/chrome-slot.mjs';

test('no parallel test:refresh file builds into the shared dist/web', () => {
  const offenders = refreshTests().filter(file =>
    /spawnSync\('npm',\s*\['run',\s*'build:web'\]/.test(readFileSync(fileURLToPath(new URL('../' + file, import.meta.url)), 'utf8')));
  assert.deepEqual(offenders, []);
});

// #1002: each of some twenty browser test files used to make its own cold build (about 1 GB resident each) while other files
// were driving Chrome. The runners now hand every file one shared directory and only one process builds.
test('parallel test processes given one shared directory make one web build between them', async () => {
  const shared = mkdtempSync(join(tmpdir(), 'cardybara-shared-build-test-'));
  try {
    const helper = new URL('./helpers/web-test-build.mjs', import.meta.url).href;
    const script = `import {sharedWebBuild} from ${JSON.stringify(helper)};import {appendFileSync,mkdirSync,writeFileSync} from 'node:fs';
      const out=sharedWebBuild(process.argv[1],{build:dir=>{appendFileSync(process.argv[1]+'/builds','x');Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,400);mkdirSync(dir);writeFileSync(dir+'/index.html','');return {ok:true,log:''};}});
      process.stdout.write(out);`;
    const outs = await Promise.all(Array.from({length: 6}, () => new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', script, shared], {stdio: ['ignore', 'pipe', 'inherit']});
      let out = '';
      child.stdout.on('data', chunk => { out += chunk; });
      child.on('error', reject);
      child.on('close', code => code === 0 ? resolve(out) : reject(Error('exit ' + code)));
    })));
    assert.equal(readFileSync(join(shared, 'builds'), 'utf8'), 'x');
    assert.deepEqual(new Set(outs), new Set([join(shared, 'web')]));
  } finally { rmSync(shared, {recursive: true, force: true}); }
});

test('a failed shared build fails the files that waited for it, with its log', () => {
  const shared = mkdtempSync(join(tmpdir(), 'cardybara-shared-build-test-'));
  try {
    assert.throws(() => sharedWebBuild(shared, {build: () => ({ok: false, log: 'vite said no'})}), /vite said no/);
    assert.throws(() => sharedWebBuild(shared, {build: () => assert.fail('a waiter must not build')}), /vite said no/);
  } finally { rmSync(shared, {recursive: true, force: true}); }
});

test('both test runners give node --test a fresh shared build directory and a Chrome session cap', () => {
  const {env, cleanup} = sharedBuildEnv({});
  const dir = env[SHARED_BUILD_ENV];
  assert.ok(dir && !existsSync(dir) && existsSync(dirname(dir)) && readdirSync(dirname(dir)).length === 0);
  assert.equal(dirname(env.CARDYBARA_TEST_CHROME_SLOTS), dirname(dir));
  assert.equal(env.CARDYBARA_TEST_CHROME_MAX, String(chromeSessions()));
  assert.equal(chromeSessions(15), 5);
  assert.equal(chromeSessions(4), 2);
  cleanup();
  assert.equal(existsSync(dirname(dir)), false);
  for (const runner of ['run-tests.mjs', 'run-test-files.mjs']) {
    const source = readFileSync(fileURLToPath(new URL('../scripts/' + runner, import.meta.url)), 'utf8');
    assert.match(source, /sharedBuildEnv\(\)[\s\S]*env: shared\.env/, runner);
  }
});

// #1002: a full run had some dozen headless Chromes open at once. A browser test file now waits for one of the run's slots.
test('Chrome slots: no more holders than the cap at once, and a dead owner\'s slot is taken over', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cardybara-chrome-slots-test-'));
  try {
    let open = 0, most = 0;
    await Promise.all(Array.from({length: 7}, async () => {
      const slot = await chromeSlot({dir, max: 2, poll: 5});
      most = Math.max(most, ++open);
      await new Promise(r => setTimeout(r, 20));
      open--;
      rmSync(slot, {recursive: true, force: true});
    }));
    assert.equal(most, 2);
    mkdirSync(join(dir, '0'));
    writeFileSync(join(dir, '0', 'pid'), '999999');
    mkdirSync(join(dir, '1'));
    writeFileSync(join(dir, '1', 'pid'), String(process.pid));
    const slot = await chromeSlot({dir, max: 2, poll: 5});
    assert.equal(slot, join(dir, '0'));
    assert.equal(readFileSync(join(slot, 'pid'), 'utf8'), String(process.pid));
  } finally { rmSync(dir, {recursive: true, force: true}); }
});

// The verifier's run of #1015 waited for a slot inside each withPhone call, so the wait counted against the test's own
// timeout: sessions waited up to 100 s and tests timed out at 60 to 120 s with no Chrome started. The slot is now taken
// once per file, at import, before node starts any test timer.
test('a browser test file takes its Chrome slot at import and holds it until it exits', async () => {
  const source = readFileSync(fileURLToPath(new URL('./helpers/mobile-chrome.mjs', import.meta.url)), 'utf8');
  assert.match(source, /^await holdFileSlot\(\);$/m);
  assert.doesNotMatch(source, /chromeSlot/);
  assert.equal(await holdFileSlot({}), '');

  const dir = mkdtempSync(join(tmpdir(), 'cardybara-chrome-slots-test-'));
  try {
    const helper = new URL('./helpers/chrome-slot.mjs', import.meta.url).href;
    // Each process holds its slot for 150 ms of "tests" and records how many slots were taken meanwhile, and that a child
    // process of it would not queue again.
    const script = `import {holdFileSlot} from ${JSON.stringify(helper)};import {readdirSync} from 'node:fs';
      const slot=await holdFileSlot();const held=readdirSync(${JSON.stringify(dir)}).length;
      await new Promise(r=>setTimeout(r,150));
      process.stdout.write(JSON.stringify({slot:!!slot,held,inherited:!!(process.env.${SLOTS_ENV}||process.env.${MAX_ENV})}));`;
    const env = {...process.env, [SLOTS_ENV]: dir, [MAX_ENV]: '2'};
    const outs = await Promise.all(Array.from({length: 6}, () => new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', script], {env, stdio: ['ignore', 'pipe', 'inherit']});
      let out = '';
      child.stdout.on('data', chunk => { out += chunk; });
      child.on('error', reject);
      child.on('close', code => code === 0 ? resolve(JSON.parse(out)) : reject(Error('exit ' + code)));
    })));
    assert.ok(outs.every(o => o.slot && o.held >= 1 && o.held <= 2 && !o.inherited), JSON.stringify(outs));
    assert.deepEqual(readdirSync(dir), [], 'every slot is released when its file exits');
  } finally { rmSync(dir, {recursive: true, force: true}); }
});
