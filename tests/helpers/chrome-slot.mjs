// The slots that cap how many browser test files of one run drive headless Chrome at once (#1002). The test runners
// (scripts/run-tests.mjs, scripts/run-test-files.mjs) set CARDYBARA_TEST_CHROME_SLOTS to a directory shared by every test
// file of the run, and CARDYBARA_TEST_CHROME_MAX to how many files may hold a slot at once. A slot is a directory holding its
// owner's pid; one whose owner has died is taken over.
import {existsSync, readFileSync, rmSync} from 'node:fs';
import {mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';

export const SLOTS_ENV = 'CARDYBARA_TEST_CHROME_SLOTS', MAX_ENV = 'CARDYBARA_TEST_CHROME_MAX';
const wait = ms => new Promise(r => setTimeout(r, ms));
const alive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };

// Waits for a free slot and returns its directory.
export async function chromeSlot({dir, max, poll = 100}) {
  await mkdir(dir, {recursive: true});
  for (;;) {
    for (let i = 0; i < max; i++) {
      const slot = join(dir, String(i));
      try {
        await mkdir(slot);
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        const owner = Number(await readFile(join(slot, 'pid'), 'utf8').catch(() => ''));
        // No pid yet: its owner is between mkdir and writeFile; leave it.
        if (owner && !alive(owner)) await rm(slot, {recursive: true, force: true});
        continue;
      }
      await writeFile(join(slot, 'pid'), String(process.pid));
      return slot;
    }
    await wait(poll);
  }
}

// Takes one slot for the whole test file, at import time (tests/helpers/mobile-chrome.mjs awaits this at the top level).
// The wait must not happen inside a test: node's per-test timeout would count it, and with a third of the cores as slots and
// some forty browser files, a session could wait over 100 s for a slot and its test time out at 120 s with Chrome never
// started (the verifier's run of #1015). At import no test timer runs yet. Holding the slot for the whole file also means a
// file never waits while it holds one (a second device in the same test), so the run cannot deadlock.
// The slot is released when the process exits; the variables are removed so a child process of this file does not queue
// behind its own parent. Run alone, with no runner, a file takes no slot.
export async function holdFileSlot(env = process.env) {
  const dir = env[SLOTS_ENV], max = Number(env[MAX_ENV]) || 0;
  if (!dir || !max) return '';
  delete env[SLOTS_ENV];
  delete env[MAX_ENV];
  const slot = await chromeSlot({dir, max});
  process.once('exit', () => {
    // Only our own slot: a slot taken over after a crash belongs to someone else.
    const owner = existsSync(slot) ? readFileSync(join(slot, 'pid'), {encoding: 'utf8', flag: 'r'}) : '';
    if (owner === String(process.pid)) rmSync(slot, {recursive: true, force: true});
  });
  return slot;
}
