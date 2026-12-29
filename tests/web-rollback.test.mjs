// scripts/web-rollback.mjs (stl00/Cardybara#1522) against a small in-memory GitHub: no network, no git.
import test from 'node:test';
import assert from 'node:assert/strict';
import {JOB, main, retryRead} from '../scripts/web-rollback.mjs';

const sha = c => c.repeat(40);
const time = at => new Date(Date.UTC(2026, 0, 1, at)).toISOString();
const job = (id, conclusion, at, attempt = 1) => ({id, name: JOB, run_attempt: attempt, status: conclusion ? 'completed' : 'queued', conclusion, completed_at: at ? time(at) : null,
  // A failed job had uploaded: only the check of the live site came after.
  steps: [{name: 'Deploy to Cloudflare Pages', conclusion: conclusion === 'failure' ? 'success' : conclusion, completed_at: at && conclusion !== 'cancelled' ? time(at) : null}]});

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
    fetch: () => {}, format: s => formats[s[0]] ?? 14, sleep: async () => { g.onSleep?.(); }, log: l => g.logs.push(l), runsOf: async s => (g.old || []).filter(r => r.head_sha === s),
  };
  return g;
}

test('rollback pins first, then redeploys the deploy before the live one', async () => {
  const g = github();
  await main(['rollback'], g.ops);
  assert.deepEqual(g.calls, ['pin', 'job 2']);
  assert.equal(g.pin, sha('b'));
  assert.equal((await main(['status'], g.ops)).live.sha, sha('b'), 'the last finished deploy is live, not the newest commit');
  // Again: never further back by accident, only by name.
  await assert.rejects(main(['rollback'], g.ops), /already rolled back/);
  await main(['rollback', sha('a')], g.ops);
  assert.equal(g.pin, sha('a'));
});

test('a named commit must be one recent main run that reached production and is not live', async () => {
  const g = github();
  await main(['rollback', sha('a').slice(0, 7)], g.ops);
  assert.equal(g.pin, sha('a'));
  const h = github();
  h.jobs[2] = [job(12, 'skipped', null)];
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
  // Run again as the docs say: the same target, not one further back.
  await main(['rollback'], h.ops);
  assert.deepEqual(h.calls, ['pin', 'job 2', 'pin', 'job 2']);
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

test('a build that was uploaded but failed its check counts as live', async () => {
  // The bad build C: the default target is B, and C's format still counts.
  const g = github();
  g.jobs[1] = [job(11, 'failure', 3)];
  await main(['rollback'], g.ops);
  assert.equal(g.pin, sha('b'));
  const f = github({formats: {c: 15}});
  f.jobs[1] = [job(11, 'failure', 3)];
  await assert.rejects(main(['rollback'], f.ops), /Fix forward/);
  // The rollback itself failed its check: resume must deploy C again, not report it as still live.
  const h = github({outcomes: ['failure']});
  await assert.rejects(main(['rollback'], h.ops), /did not succeed/);
  h.calls.length = 0;
  await main(['resume'], h.ops);
  assert.deepEqual(h.calls, ['unpin', 'job 1']);
});

test('resume follows a merge that replaces the run it waits for', async () => {
  const g = github({pin: sha('b')});
  const run = (id, c) => ({id, head_sha: sha(c), status: 'in_progress', conclusion: null, run_attempt: 1});
  g.runs.unshift(run(8, 'd'));
  g.jobs[8] = [];
  g.onSleep = () => {
    if (g.runs[0].id === 8) { Object.assign(g.runs[0], {status: 'completed', conclusion: 'cancelled'}); g.runs.unshift(run(9, 'e')); g.jobs[9] = []; }
    else { Object.assign(g.runs[0], {status: 'completed', conclusion: 'success'}); g.jobs[9] = [job(19, 'success', 5)]; }
  };
  assert.equal((await main(['resume'], g.ops)).sha, sha('e'));
  assert.deepEqual(g.calls, ['unpin'], 'the replaced commit is never re-run over the newer one');
});

test('a failed resume puts the pin back', async () => {
  const g = github({pin: sha('b'), outcomes: ['failure']});
  g.jobs[2].push(job(22, 'success', 4, 2));
  g.clock = 5;
  await assert.rejects(main(['resume'], g.ops), /did not succeed/);
  assert.equal(g.pin, sha('b'));
});

test('a deploy that ends during the rollback with a newer wallet format stops it and lifts the pin', async () => {
  const g = github({formats: {e: 15}});
  g.runs.unshift({id: 9, head_sha: sha('e'), status: 'in_progress', conclusion: null, run_attempt: 1});
  g.jobs[9] = [{...job(19, null), status: 'in_progress'}];
  g.onSleep = () => { g.runs[0].status = 'completed'; g.jobs[9] = [job(19, 'success', 5)]; };
  await assert.rejects(main(['rollback'], g.ops), /Fix forward/);
  assert.deepEqual(g.calls, ['pin', 'unpin']);
});

test('waiting survives a long outage, and a pinned commit older than the recent runs is still found', async () => {
  const g = github();
  const read = g.ops.run;
  let down = 0;
  g.ops.rerunJob = (rerun => id => { rerun(id); down = 20; })(g.ops.rerunJob);
  g.ops.run = id => { if (down-- > 0) throw Error('offline'); return read(id); };
  await main(['rollback'], g.ops);
  assert.equal((await main(['status'], g.ops)).live.sha, sha('b'));

  const h = github({pin: sha('f')});
  h.old = [{id: 7, head_sha: sha('f'), status: 'completed', conclusion: 'success', run_attempt: 2, html_url: ''}];
  h.jobs[7] = [job(17, 'success', 9, 2)];
  assert.equal((await main(['status'], h.ops)).live.sha, sha('f'));
});

// Each of these fails if its rule is dropped from the script.
test('an upload that did not finish leaves the live build unknown: a commit must be named', async () => {
  for (const conclusion of ['failure', 'cancelled']) {
    const g = github();
    const j = job(11, 'failure', 3);
    j.steps[0].conclusion = conclusion;
    g.jobs[1] = [j];
    await assert.rejects(main(['rollback'], g.ops), /unknown what is live/);
    assert.deepEqual(g.calls, []);
    await main(['status'], g.ops);
    assert.match(g.logs.join('\n'), /or an earlier one/);
    await main(['rollback', sha('a')], g.ops);
    assert.equal(g.pin, sha('a'));
  }
});

test('a target whose run is already under way is waited for, not re-run', async () => {
  const g = github({pin: sha('b')});
  Object.assign(g.runs[1], {status: 'in_progress', conclusion: null, run_attempt: 2});
  g.onSleep = () => { Object.assign(g.runs[1], {status: 'completed', conclusion: 'success'}); g.jobs[2].push(job(22, 'success', 5, 2)); };
  await main(['rollback'], g.ops);
  assert.deepEqual(g.calls, ['pin']);
});

test('a re-run counts only once its new attempt is done, and a skipped production job is not a deploy', async () => {
  const g = github();
  g.ops.rerunJob = () => { g.calls.push('job'); };
  g.onSleep = () => { g.runs[1].run_attempt = 2; g.jobs[2].push(job(22, 'success', 5, 2)); g.onSleep = null; };
  await main(['rollback'], g.ops);
  assert.equal(g.runs[1].run_attempt, 2, 'the finished first attempt was not taken for the new one');
  const h = github({outcomes: ['skipped']});
  await assert.rejects(main(['rollback'], h.ops), /did not succeed \(Deploy production: skipped\)/);
});

test('resume redeploys a newest build whose check failed', async () => {
  const g = github();
  g.jobs[1] = [job(11, 'failure', 3)];
  await main(['resume'], g.ops);
  assert.deepEqual(g.calls, ['job 1']);
});

test('a late format refusal restores the earlier pin; a pin that cannot be restored does not hide the reason', async () => {
  const late = () => {
    const g = github({formats: {e: 15}, pin: sha('b')});
    g.jobs[2].push(job(22, 'success', 4, 2));
    g.runs.unshift({id: 9, head_sha: sha('e'), status: 'in_progress', conclusion: null, run_attempt: 1});
    g.jobs[9] = [{...job(19, null), status: 'in_progress'}];
    g.onSleep = () => { g.runs[0].status = 'completed'; g.jobs[9] = [job(19, 'success', 5)]; };
    return g;
  };
  const g = late();
  await assert.rejects(main(['rollback', sha('a')], g.ops), /Fix forward/);
  assert.equal(g.pin, sha('b'));
  const h = late(), set = h.ops.setPin;
  h.ops.setPin = s => { if (h.calls.includes('pin')) throw Error('offline'); return set(s); };
  await assert.rejects(main(['rollback', sha('a')], h.ops), /Fix forward/);
  assert.match(h.logs.join('\n'), /COULD NOT RESTORE THE PIN/);
});

test('rollback and resume see a live pinned commit older than the recent runs', async () => {
  const old = () => {
    const g = github({pin: sha('f')});
    g.old = [{id: 7, head_sha: sha('f'), status: 'completed', conclusion: 'success', run_attempt: 2, html_url: ''}];
    g.jobs[7] = [job(17, 'success', 4, 2)];
    g.clock = 5;
    return g;
  };
  await assert.rejects(main(['rollback'], old().ops), /already rolled back to fffffff/);
  const g = old();
  await main(['resume'], g.ops);
  assert.deepEqual(g.calls, ['unpin', 'job 1'], 'the newest run is not taken for the live one');
});

test('a re-run cancelled before its production job exists is not taken for the earlier success', async () => {
  const g = github(), rerun = g.ops.rerunJob;
  let first = true;
  g.ops.rerunJob = id => {
    if (!first) return rerun(id);
    first = false;
    g.calls.push('cancelled');
    Object.assign(g.runs[1], {run_attempt: 2, conclusion: 'cancelled'});
  };
  await main(['rollback'], g.ops);
  assert.deepEqual(g.calls, ['pin', 'cancelled', 'job 2']);
});

test('a rollback to a commit older than the recent runs can be finished', async () => {
  const g = github({pin: sha('f')});
  g.old = [{id: 7, head_sha: sha('f'), status: 'completed', conclusion: 'failure', run_attempt: 2, html_url: ''}];
  g.jobs[7] = [job(16, 'success', 0.5), job(17, 'failure', 4, 2)];
  g.clock = 5;
  // Re-runs change the listed runs only, so list it there once the script has looked it up.
  g.ops.rerunJob = () => { g.calls.push('job 7'); g.old[0] = {...g.old[0], conclusion: 'success', run_attempt: 3}; g.jobs[7].push(job(18, 'success', 5, 3)); };
  const run = g.ops.run;
  g.ops.run = id => id === 7 ? g.old[0] : run(id);
  await main(['rollback'], g.ops);
  assert.deepEqual(g.calls, ['pin', 'job 7']);
});
