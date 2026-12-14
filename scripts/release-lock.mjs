// Machine-wide queue for `npm run check:release` (stl00/Cardybara#1134). On a development machine the acceptance
// watcher, dispatched agents and interactive sessions each run the whole check; two at once use every core twice and
// the browser tests time each other out. This runs as the `precheck:release` npm hook and waits its turn.
//
// The lock is a directory holding owner.json = {pid, at}. The pid is the `npm run check:release` process, so the lock
// is free as soon as that process is gone, whether it passed, failed or was killed; nothing has to release it.
// It fails open: a hook that cannot take the lock lets the check run, because a skipped queue only costs speed.
import {mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

export const LOCK = process.env.CARDYBARA_RELEASE_LOCK || '/tmp/cardybara-check-release.lock';
export const MAX_AGE_MS = 2 * 60 * 60 * 1000;   // a holder older than this is taken over even if its pid is alive
const MAX_WAIT_MS = 60 * 60 * 1000;
const POLL_MS = 5000;
const SETTLE_MS = 10 * 1000;                    // a lock directory with no owner yet is being created

export const alive = pid => {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
};

// The live holder's pid; -1 while another process is still writing its owner file; null for a stale lock;
// undefined when there is no lock.
export function holder(lock = LOCK, now = Date.now()) {
  try {
    const {pid, at} = JSON.parse(readFileSync(`${lock}/owner.json`, 'utf8'));
    return Number.isInteger(pid) && pid > 0 && alive(pid) && now - at < MAX_AGE_MS ? pid : null;
  } catch {
    try { return now - statSync(lock).mtimeMs < SETTLE_MS ? -1 : null; } catch { return undefined; }
  }
}

// `seenAt` is when the caller's view of the lock was taken; it differs from `now` only when time passed in between.
export function tryAcquire(owner, lock = LOCK, seenAt = Date.now(), now = seenAt) {
  const h = holder(lock, seenAt);
  if (h === owner) return true;
  if (h) return false;
  if (h === null) {   // stale: move it aside first, so two waiters cannot both delete and both create
    const aside = `${lock}.stale.${process.pid}`;
    try { renameSync(lock, aside); } catch (e) { if (e.code === 'ENOENT') return false; throw e; }
    // Another waiter may have taken the stale lock over between the check and the rename: what was moved is then
    // its live lock, and it goes back.
    if (holder(aside, now)) {
      try { renameSync(aside, lock); } catch { rmSync(aside, {recursive: true, force: true}); }
      return false;
    }
    rmSync(aside, {recursive: true, force: true});
  }
  try { mkdirSync(lock); } catch (e) { if (e.code === 'EEXIST') return false; throw e; }   // a missing parent throws: fail open
  try { writeFileSync(`${lock}/owner.json`, JSON.stringify({pid: owner, at: now})); } catch (e) {
    // A waiter moved the new directory aside before the owner file was written; it puts nothing back, so try again
    // on the next poll.
    if (e.code === 'ENOENT') return false;
    throw e;
  }
  return true;
}

// The `npm run check:release` process: the nearest ancestor whose command line names npm, else the parent.
export function npmAncestor(ps = pid => execFileSync('ps', ['-o', 'ppid=,args=', '-p', String(pid)], {encoding: 'utf8'})) {
  let pid = process.ppid;
  for (let i = 0; i < 4 && pid > 1; i++) {
    let m = null;
    try { m = /^\s*(\d+)\s+(.*)$/s.exec(ps(pid)); } catch { /* no ps, or the process is gone: use the parent */ }
    if (!m) break;
    if (/\bnpm\b/.test(m[2])) return pid;
    pid = Number(m[1]);
  }
  return process.ppid;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function wait({owner, lock = LOCK, maxWait = MAX_WAIT_MS, poll = POLL_MS, say = m => console.error(m)} = {}) {
  const start = Date.now();
  let said = 0;
  for (;;) {
    if (tryAcquire(owner, lock)) {
      await sleep(Math.min(poll, 200));          // lose a creation race rather than share the lock
      if (holder(lock) === owner) return true;
    }
    if (Date.now() - start > maxWait) { say('check:release: waited too long for the machine lock, running without it'); return false; }
    if (Date.now() - said > 60000) { say(`check:release: another run is using this machine (pid ${holder(lock)}), waiting for it`); said = Date.now(); }
    await sleep(poll);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // CI runs one job per machine; a caller that already holds the lock (the acceptance watcher) says so.
  const on = v => Boolean(v) && v !== '0' && v !== 'false';
  if (!on(process.env.CI) && !on(process.env.CARDYBARA_RELEASE_LOCK_HELD)) {
    try { await wait({owner: npmAncestor()}); } catch (e) { console.error(`check:release: machine lock skipped (${e.code || e.message})`); }
  }
}
