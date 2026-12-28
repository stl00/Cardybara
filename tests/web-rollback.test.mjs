// scripts/web-rollback.mjs (stl00/Cardybara#1522) against a small in-memory GitHub: no network, no git.
import test from 'node:test';
import assert from 'node:assert/strict';
import {JOB, main, retryRead} from '../scripts/web-rollback.mjs';

const sha = c => c.repeat(40);
const job = (id, conclusion, at, attempt = 1) => ({id, name: JOB, run_attempt: attempt, status: conclusion ? 'completed' : 'queued', conclusion, completed_at: at ? `2026-01-01T0${at}:00:00Z` : null});

// Newest first: C (live), B, A. `pinned` follows the workflow's own rule for the production job.
function github({formats = {}, expired = [], outcomes = [], pin = ''} = {}) {
  const runs = ['c', 'b', 'a'].map((c, i) => ({id: i + 1, head_sha: sha(c), status: 'completed', conclusion: 'success', run_attempt: 1, html_url: 'run/' + (i + 1)}));
  const jobs = {1: [job(11, 'success', 3)], 2: [job(12, 'success', 2)], 3: [job(13, 'success', 1)]};
  const g = {runs, jobs, pin, calls: [], logs: [], clock: 4};
  const of = id => runs.find(r => r.id === id);
  const rerun = id => {
    const r = of(id);
    r.run_attempt++;
    const outcome = outcomes.shift() ?? (g.pin && g.pin !== r.head_sha ? 'skipped' : 'success');
    r.status = 'completed'; r.conclusion = outcome === 'skipped' ? 'success' : outcome;
    jobs[id].push(job(100 + g.clock, outcome, g.clock++, r.run_attempt));
  };
  g.ops = {
    runs: () => runs.map(r => ({...r})), run: id => ({...of(id)}), jobs: id => jobs[id], hasArtifact: id => !expired.includes(id),
    pin: () => g.pin, setPin: s => { g.calls.push('pin'); g.pin = s; }, clearPin: () => { g.calls.push('unpin'); g.pin = ''; },
    cancel: id => { g.calls.push('cancel ' + id); Object.assign(of(id), {status: 'completed', conclusion: 'cancelled'}); },
    rerunJob: id => { const run = Object.keys(jobs).find(k => jobs[k].some(j => j.id === id)); g.calls.push('job ' + run); rerun(Number(run)); },
    rerunRun: id => { g.calls.push('run ' + id); rerun(id); },
    fetch: () => {}, format: s => formats[s[0]] ?? 14, sleep: async () => { g.onSleep?.(); }, log: l => g.logs.push(l),
  };
  return g;
}

test('rollback pins first, then redeploys the deploy before the live one', async () => {
  const g = github();
  await main(['rollback'], g.ops);
  assert.deepEqual(g.calls, ['pin', 'job 2']);
  assert.equal(g.pin, sha('b'));
  assert.equal((await main(['status'], g.ops)).live.sha, sha('b'), 'the last finished deploy is live, not the newest commit');
  // Again: one further back, never forward to the bad build.
  await main(['rollback'], g.ops);
  assert.equal(g.pin, sha('a'));
});

test('a named commit must be one recent main run that reached production and is not live', async () => {
  const g = github();
  await main(['rollback', sha('a').slice(0, 7)], g.ops);
  assert.equal(g.pin, sha('a'));
  const h = github();
  h.jobs[2] = [job(12, 'failure', 2)];
  for (const [commit, why] of [[sha('b'), /never deployed/], [sha('c'), /already live/], [sha('d'), /matches 0/], ['latest', /not a commit id/]]) await assert.rejects(main(['rollback', commit], h.ops), why);
  assert.deepEqual(h.calls, []);
});

test('a wallet format change between the target and any later deploy refuses before anything changes', async () => {
  for (const formats of [{c: 15}, {b: 15}]) {
    const g = github({formats});
    await assert.rejects(main(['rollback', sha('a')], g.ops), /Fix forward/);
    assert.deepEqual(g.calls, []);
  }
});

test('an expired build repeats the whole run', async () => {
  const g = github({expired: [2]});
  await main(['rollback'], g.ops);
  assert.deepEqual(g.calls, ['pin', 'run 2']);
});

test('a run still in its checks is cancelled, one that is deploying is waited for', async () => {
  const g = github();
  g.runs.unshift({id: 9, head_sha: sha('e'), status: 'in_progress', conclusion: null, run_attempt: 1});
  g.jobs[9] = [];
  await main(['rollback'], g.ops);
  assert.deepEqual(g.calls, ['pin', 'cancel 9', 'job 2']);

  const h = github();
  h.runs.unshift({id: 9, head_sha: sha('e'), status: 'in_progress', conclusion: null, run_attempt: 1});
  h.jobs[9] = [{...job(19, null), status: 'in_progress'}];
  h.onSleep = () => { h.runs[0].status = 'completed'; };
  await main(['rollback'], h.ops);
  assert.deepEqual(h.calls, ['pin', 'job 2']);
});

test('a cancelled re-run is tried again; a failed one is an error and leaves the pin', async () => {
  const g = github({outcomes: ['cancelled']});
  await main(['rollback'], g.ops);
  assert.deepEqual(g.calls, ['pin', 'job 2', 'run 2']);
  const h = github({outcomes: ['failure']});
  await assert.rejects(main(['rollback'], h.ops), /did not succeed/);
  assert.equal(h.pin, sha('b'));
});

test('resume lifts the pin before it deploys the newest main, also one that was held back', async () => {
  const g = github();
  await main(['rollback'], g.ops);
  g.calls.length = 0;
  await main(['resume'], g.ops);
  assert.deepEqual(g.calls, ['unpin', 'job 1']);
  assert.equal((await main(['status'], g.ops)).live.sha, sha('c'));

  const h = github({pin: sha('c')});
  h.runs.unshift({id: 9, head_sha: sha('e'), status: 'completed', conclusion: 'success', run_attempt: 1});
  h.jobs[9] = [job(19, 'skipped', 4)];
  await main(['resume'], h.ops);
  assert.deepEqual(h.calls, ['unpin', 'run 9']);
  // Nothing to do when the newest main is live and nothing is pinned.
  h.calls.length = 0;
  await main(['resume'], h.ops);
  assert.deepEqual(h.calls, []);
});

test('--dry-run changes nothing, and unknown arguments are refused', async () => {
  const g = github();
  await main(['rollback', '--dry-run'], g.ops);
  await main(['resume', '--dry-run'], g.ops);
  for (const argv of [[], ['undo'], ['status', 'x'], ['resume', 'x'], ['rollback', 'a', 'b'], ['rollback', '--force']]) await assert.rejects(main(argv, g.ops), /usage/);
  assert.deepEqual(g.calls, []);
});

test('a read survives dropped connections and gives up after five tries', async () => {
  let n = 0;
  const waits = [], flaky = until => () => { if (++n < until) throw Error('connection reset'); return 'ok'; };
  assert.equal(await retryRead(flaky(3), {pause: ms => waits.push(ms)}), 'ok');
  assert.deepEqual(waits, [1000, 2000]);
  n = 0;
  await assert.rejects(retryRead(flaky(99), {pause: () => {}}), /connection reset/);
  assert.equal(n, 5);
});
