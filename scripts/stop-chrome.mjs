// Stops a Chrome that a test or script started, with every process it started (renderers, GPU, utility).
// A signal to the main process alone left 3 to 5 renderers behind per run on a busy Mac, for minutes: about 900 of them during
// one check:release. They use little CPU but count as runnable, so the load average read 500 to 900 on 8 cores, and whatever
// waits for a quiet machine kept waiting (#1021).
// Spawn with CHROME_GROUP so that Chrome leads its own process group, then end it with stopChrome.
import {once} from 'node:events';

export const CHROME_GROUP = {detached: process.platform !== 'win32'};

const signal = (child, name) => {
  try { process.kill(-child.pid, name); return true; } catch { return child.kill(name); }   // not a group leader, or nothing left
};

export async function stopChrome(child, {graceMs = 5000} = {}) {
  if (!child?.pid) return;
  const running = child.exitCode === null && child.signalCode === null;
  const exited = running ? once(child, 'exit').catch(() => {}) : Promise.resolve();
  const within = async ms => { let timer; await Promise.race([exited, new Promise(r => { timer = setTimeout(r, ms); })]); clearTimeout(timer); };
  if (running && graceMs) { signal(child, 'SIGTERM'); await within(graceMs); }
  signal(child, 'SIGKILL');   // whatever outlived the main process
  await within(5000);
}
