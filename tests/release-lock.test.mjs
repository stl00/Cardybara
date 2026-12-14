// The machine-wide queue for check:release (stl00/Cardybara#1134): a live holder blocks, a dead or over-age holder
// is taken over, and a hook that cannot take the lock never fails the check.
import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync, mkdirSync, readFileSync, utimesSync, writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {MAX_AGE_MS, holder, npmAncestor, tryAcquire, wait} from '../scripts/release-lock.mjs';

const HOOK = fileURLToPath(new URL('../scripts/release-lock.mjs', import.meta.url));
const fresh = () => join(mkdtempSync(join(tmpdir(), 'release-lock-')), 'lock');
const me = process.pid, other = process.ppid;          // two live processes
const dead = spawnSync(process.execPath, ['-e', '']).pid; // has exited

test('a live holder blocks another owner and lets itself back in', () => {
  const lock = fresh();
  assert.equal(holder(lock), undefined);
  assert.equal(tryAcquire(me, lock), true);
  assert.equal(holder(lock), me);
  assert.equal(tryAcquire(other, lock), false);
  assert.equal(tryAcquire(me, lock), true);
  assert.equal(JSON.parse(readFileSync(join(lock, 'owner.json'), 'utf8')).pid, me);
});

test('a holder that is gone is taken over', () => {
  const lock = fresh();
  assert.equal(tryAcquire(dead, lock), true);
  assert.equal(holder(lock), null);
  assert.equal(tryAcquire(other, lock), true);
  assert.equal(holder(lock), other);
});

test('an over-age lock is taken over even if its pid is alive', () => {
  const lock = fresh(), t0 = Date.now();
  assert.equal(tryAcquire(me, lock, t0), true);
  assert.equal(tryAcquire(other, lock, t0 + MAX_AGE_MS - 1000), false);
  assert.equal(tryAcquire(other, lock, t0 + MAX_AGE_MS + 1000), true);
});

test('a lock directory with no owner is left alone while new and taken over when old', () => {
  const lock = fresh();
  mkdirSync(lock);
  assert.equal(holder(lock), -1);
  assert.equal(tryAcquire(me, lock), false);
  const old = new Date(Date.now() - 60000);
  utimesSync(lock, old, old);
  assert.equal(tryAcquire(me, lock), true);
  writeFileSync(join(lock, 'owner.json'), 'not json');
  utimesSync(lock, old, old);
  assert.equal(holder(lock), null);
});

test('waiting gets the lock once the holder is gone, and gives up without failing', async () => {
  const lock = fresh(), said = [];
  tryAcquire(dead, lock);
  assert.equal(await wait({owner: me, lock, poll: 10}), true);
  assert.equal(await wait({owner: other, lock, poll: 10, maxWait: 50, say: m => said.push(m)}), false);
  assert.match(said.join('\n'), /another run is using this machine \(pid \d+\)/);
  assert.match(said.join('\n'), /running without it/);
});

test('the hook exits 0 when the lock path cannot be written, in CI, and when the caller holds the lock', () => {
  const run = env => spawnSync(process.execPath, [HOOK], {env: {PATH: process.env.PATH, ...env}, encoding: 'utf8'});
  const bad = run({CARDYBARA_RELEASE_LOCK: '/nonexistent-dir/lock'});
  assert.equal(bad.status, 0);
  assert.match(bad.stderr, /machine lock skipped/);
  const lock = fresh();
  tryAcquire(me, lock);   // held by this test: a hook that queued would wait for an hour
  for (const env of [{CI: '1'}, {CARDYBARA_RELEASE_LOCK_HELD: '1'}]) {
    const r = spawnSync(process.execPath, [HOOK], {env: {PATH: process.env.PATH, CARDYBARA_RELEASE_LOCK: lock, ...env}, encoding: 'utf8', timeout: 5000});
    assert.equal(r.status, 0);
    assert.equal(holder(lock), me);
  }
});

test('a waiter that moves a live lock aside by mistake puts it back', () => {
  // Waiter B judged the lock stale from an old look at it; waiter A took it over before B's rename. B's stale view
  // is modelled by a `seenAt` far in the future (over-age), while the re-check after the rename uses the real clock.
  const lock = fresh();
  assert.equal(tryAcquire(other, lock), true);
  assert.equal(tryAcquire(me, lock, Date.now() + MAX_AGE_MS + 1000, Date.now()), false);
  assert.equal(holder(lock), other, 'the live lock is back in place');
});

test('a lock path whose parent is missing throws, so the hook fails open instead of waiting', () => {
  const gone = join(mkdtempSync(join(tmpdir(), 'release-lock-')), 'missing', 'lock');
  assert.throws(() => tryAcquire(me, gone), {code: 'ENOENT'});
});

test('the owner is the npm process above the hook', () => {
  const table = {[process.ppid]: '  700 sh -c node scripts/release-lock.mjs', 700: '  1 npm run check:release'};
  assert.equal(npmAncestor(pid => table[pid] || ''), 700);
  assert.equal(npmAncestor(() => ''), process.ppid);
  assert.equal(npmAncestor(() => { throw new Error('ps: not found'); }), process.ppid);
});

test('check:release has the hook and its own steps are unchanged in shape', () => {
  const {scripts} = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(scripts['precheck:release'], 'node scripts/release-lock.mjs');
  assert.match(scripts['check:release'], /^npm run check:release-source && /);
});
