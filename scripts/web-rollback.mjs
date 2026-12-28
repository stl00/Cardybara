#!/usr/bin/env node
// Web rollback (stl00/Cardybara#1522; docs/RELEASE.md, "Web rollback"). Owner/ops tool: it changes production and runs
// only by hand, with the operator's own `gh` login.
//
//   node scripts/web-rollback.mjs status              what is live, what is pinned, the recent production deploys
//   node scripts/web-rollback.mjs rollback [commit]   put an earlier deployed commit back (default: the one before the
//                                                     live one) and pin production to it, so a later merge cannot undo it
//   node scripts/web-rollback.mjs resume              lift the pin and deploy the newest `main`
//   add --dry-run to print the steps and change nothing
//
// The pin is the repository variable WEB_DEPLOY_PIN. While it is set, the `Deploy production` job of web-deploy.yml runs
// for that commit only; other `main` commits still run their checks.
import {execFile} from 'node:child_process';
import {fileURLToPath, pathToFileURL} from 'node:url';

export const REPO = 'stl00/Cardybara', PIN = 'WEB_DEPLOY_PIN', WORKFLOW = 'web-deploy.yml', JOB = 'Deploy production', ARTIFACT = 'cardybara-web';
const root = fileURLToPath(new URL('..', import.meta.url));
const short = sha => sha.slice(0, 7);

const sleep = ms => new Promise(r => setTimeout(r, ms));

const exec = (program, args) => new Promise((resolve, reject) => {
  execFile(program, args, {cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 60000}, (error, stdout, stderr) => {
    if (error) reject(Error(`${program} ${args.slice(0, 3).join(' ')} failed: ${(stderr || error.message).trim()}`));
    else resolve(stdout);
  });
});

/** Repeats a read that failed, since a dropped connection must not end a rollback. Never used for a call that changes something. */
export async function retryRead(read, {tries = 5, pause = sleep} = {}) {
  for (let i = 1; ; i++) {
    try { return await read(); } catch (e) { if (i >= tries) throw e; await pause(1000 * 2 ** (i - 1)); }
  }
}

/** Everything that touches GitHub, git or the clock; replaced in tests. */
export function realOps() {
  const api = path => retryRead(async () => JSON.parse(await exec('gh', ['api', `repos/${REPO}/${path}`])));
  const post = path => exec('gh', ['api', '--method', 'POST', `repos/${REPO}/${path}`]);
  return {
    runs: async () => (await api(`actions/workflows/${WORKFLOW}/runs?branch=main&event=push&per_page=30`)).workflow_runs,
    run: id => api(`actions/runs/${id}`),
    jobs: async id => (await api(`actions/runs/${id}/jobs?filter=all&per_page=100`)).jobs,
    hasArtifact: async id => (await api(`actions/runs/${id}/artifacts?per_page=100`)).artifacts.some(a => a.name === ARTIFACT && !a.expired),
    // A list, so an unset variable is an empty answer and a failed read stays an error.
    pin: async () => (await retryRead(async () => JSON.parse(await exec('gh', ['variable', 'list', '--repo', REPO, '--json', 'name,value'])))).find(v => v.name === PIN)?.value || '',
    setPin: async sha => { await exec('gh', ['variable', 'set', PIN, '--repo', REPO, '--body', sha]); },
    clearPin: async () => { await exec('gh', ['variable', 'delete', PIN, '--repo', REPO]); },
    cancel: async id => { await post(`actions/runs/${id}/cancel`); },
    rerunJob: async id => { await post(`actions/jobs/${id}/rerun`); },
    rerunRun: async id => { await post(`actions/runs/${id}/rerun`); },
    fetch: async () => { await retryRead(() => exec('git', ['fetch', '--quiet', 'origin', 'main'])); },
    format: async sha => {
      const v = /WALLET_FORMAT_VERSION\s*=\s*(\d+)/.exec(await exec('git', ['show', `${sha}:src/walletDocument.js`]))?.[1];
      if (!v) throw Error(`no wallet format version found in ${short(sha)}`);
      return Number(v);
    },
    sleep,
    log: line => console.log(line),
  };
}

const newestJob = jobs => jobs.filter(j => j.name === JOB).sort((a, b) => b.run_attempt - a.run_attempt)[0];

/** The recent `main` runs, newest commit first, with each one's last successful production deploy. */
export async function readDeploys(ops) {
  return Promise.all((await ops.runs()).map(async r => {
    const jobs = await ops.jobs(r.id);
    const done = jobs.filter(j => j.name === JOB && j.conclusion === 'success').map(j => Date.parse(j.completed_at));
    return {sha: r.head_sha, id: r.id, active: r.status !== 'completed', job: newestJob(jobs), deployedAt: done.length ? Math.max(...done) : null};
  }));
}

/** The deploy that finished last is what cardybara.dev serves, whatever its place in the history. */
export const liveDeploy = deploys => deploys.filter(d => d.deployedAt).sort((a, b) => b.deployedAt - a.deployedAt)[0];

export function pickTarget(deploys, commit) {
  const live = liveDeploy(deploys);
  if (!live) throw Error('no successful production deploy among the recent runs');
  if (commit === undefined) {
    const target = deploys.slice(deploys.indexOf(live) + 1).find(d => d.deployedAt);
    if (!target) throw Error(`no earlier production deploy than ${short(live.sha)} among the recent runs`);
    return {live, target};
  }
  if (!/^[0-9a-f]{7,40}$/.test(commit)) throw Error(`not a commit id: "${commit}"`);
  const found = deploys.filter(d => d.sha.startsWith(commit));
  if (found.length !== 1) throw Error(`${commit} matches ${found.length} of the recent main runs`);
  if (!found[0].deployedAt) throw Error(`${commit} was never deployed to production; only a build that passed the gates can be put back`);
  if (found[0] === live) throw Error(`${commit} is already live`);
  return {live, target: found[0]};
}

/** Older builds cannot write newer wallet data: every build deployed after the target must share its format. */
export async function checkFormat(deploys, target, format) {
  const want = await format(target.sha);
  for (const d of deploys.slice(0, deploys.indexOf(target))) {
    if (!d.deployedAt) continue;
    const have = await format(d.sha);
    if (have !== want) throw Error(`refused: ${short(d.sha)} stores wallet format ${have}, ${short(target.sha)} knows ${want}. Fix forward with a new commit (docs/RELEASE.md, "Web rollback").`);
  }
}

const POLL_MS = 10000, MAX_POLLS = 270; // 45 minutes: a full re-run takes about 10

async function waitUntil(ops, what, check) {
  for (let i = 0; i < MAX_POLLS; i++) {
    const result = await check();
    if (result) return result;
    await ops.sleep(POLL_MS);
  }
  throw Error('timed out waiting for ' + what);
}

/** Re-runs a deploy and waits for its production job, which itself checks the bundle served by cardybara.dev. */
async function redeploy(ops, deploy) {
  // A new push replaces a run that waits in the workflow's concurrency group, so a cancelled re-run is tried again.
  for (let attempt = 1; attempt <= 3; attempt++) {
    const before = (await ops.run(deploy.id)).run_attempt, job = newestJob(await ops.jobs(deploy.id));
    // The job alone needs the run's build, which GitHub keeps for 7 days. A job that never ran needs the whole run.
    const quick = ['success', 'failure'].includes(job?.conclusion) && await ops.hasArtifact(deploy.id);
    ops.log(quick ? `Re-running "${JOB}" of ${short(deploy.sha)} with its original build.` : `Re-running the whole run of ${short(deploy.sha)}: build, checks, deploy (about 10 minutes).`);
    if (quick) await ops.rerunJob(job.id); else await ops.rerunRun(deploy.id);
    const run = await waitUntil(ops, `the deploy of ${short(deploy.sha)}`, async () => {
      const r = await ops.run(deploy.id);
      return r.run_attempt > before && r.status === 'completed' ? r : null;
    });
    const result = newestJob(await ops.jobs(deploy.id));
    if (result?.run_attempt === run.run_attempt && result.conclusion === 'success') return;
    if (run.conclusion !== 'cancelled') throw Error(`the deploy of ${short(deploy.sha)} did not succeed (${JOB}: ${result?.conclusion || 'missing'}): ${run.html_url}`);
    ops.log('The re-run was cancelled by a newer push; trying again.');
  }
  throw Error(`the deploy of ${short(deploy.sha)} was cancelled three times`);
}

/** Runs already under way could still deploy over the rollback, or hold it in the queue. One that is deploying ends first. */
async function clearActive(ops, deploys, target) {
  for (const d of deploys.filter(x => x.active && x.id !== target.id)) {
    if (newestJob(await ops.jobs(d.id))?.status === 'in_progress') ops.log(`${short(d.sha)} is deploying now; waiting for it to end.`);
    else {
      ops.log(`Cancelling the run of ${short(d.sha)}.`);
      // It may have finished since it was listed; the wait below settles either case.
      try { await ops.cancel(d.id); } catch (e) { ops.log('Could not cancel: ' + e.message); }
    }
    await waitUntil(ops, `the run of ${short(d.sha)}`, async () => (await ops.run(d.id)).status === 'completed');
  }
}

export async function rollback(ops, {commit, dryRun = false} = {}) {
  await ops.fetch();
  const deploys = await readDeploys(ops), {live, target} = pickTarget(deploys, commit);
  await checkFormat(deploys, target, ops.format);
  ops.log(`Live: ${short(live.sha)}. Rolling back to ${short(target.sha)}.`);
  if (dryRun) { ops.log(`[dry run] Would pin ${PIN} to ${target.sha} and redeploy it. Nothing changed.`); return target; }
  await ops.setPin(target.sha);
  ops.log(`Pinned production to ${short(target.sha)}.`);
  // Read again: a run may have started before the pin was set.
  await clearActive(ops, await readDeploys(ops), target);
  await redeploy(ops, target);
  ops.log(`cardybara.dev serves ${short(target.sha)}. Production stays pinned: fix or revert the bad commit on main, then run "resume".`);
  return target;
}

export async function resume(ops, {dryRun = false} = {}) {
  const [pin, deploys] = await Promise.all([ops.pin(), readDeploys(ops)]), live = liveDeploy(deploys), newest = deploys[0];
  if (!newest) throw Error('no recent main runs');
  ops.log(`Pinned: ${pin ? short(pin) : 'no'}. Live: ${live ? short(live.sha) : 'unknown'}. Newest main run: ${short(newest.sha)}.`);
  if (dryRun) { ops.log(`[dry run] Would lift the pin and deploy ${short(newest.sha)}. Nothing changed.`); return newest; }
  if (pin) { await ops.clearPin(); ops.log('Lifted the pin.'); }
  if (newest.active) {
    // Its production job may have been skipped just before the pin was lifted, so look at the outcome.
    ops.log(`The run of ${short(newest.sha)} is under way; waiting for it.`);
    await waitUntil(ops, `the run of ${short(newest.sha)}`, async () => (await ops.run(newest.id)).status === 'completed');
    if (newestJob(await ops.jobs(newest.id))?.conclusion !== 'success') await redeploy(ops, newest);
  } else if (newest !== live) await redeploy(ops, newest);
  ops.log(`cardybara.dev serves ${short(newest.sha)}, the newest main run.`);
  return newest;
}

export async function status(ops) {
  const [pin, deploys] = await Promise.all([ops.pin(), readDeploys(ops)]), live = liveDeploy(deploys);
  ops.log(`Live: ${live ? live.sha : 'unknown'}`);
  ops.log(`Pinned: ${pin || 'no'}`);
  for (const d of deploys.slice(0, 10)) ops.log(`  ${short(d.sha)}  ${d.active ? 'running' : d.deployedAt ? 'deployed ' + new Date(d.deployedAt).toISOString() : 'not deployed (' + (d.job?.conclusion || 'no job') + ')'}${d === live ? '  <- live' : ''}`);
  return {pin, live};
}

export async function main(argv, ops = realOps()) {
  const args = argv.filter(a => a !== '--dry-run'), dryRun = args.length !== argv.length, [cmd, commit, ...extra] = args;
  if (extra.length || args.some(a => a.startsWith('-')) || !['status', 'rollback', 'resume'].includes(cmd) || (commit !== undefined && cmd !== 'rollback')) throw Error('usage: web-rollback.mjs status | rollback [commit] | resume  [--dry-run]');
  if (cmd === 'status') return status(ops);
  return cmd === 'rollback' ? rollback(ops, {commit, dryRun}) : resume(ops, {dryRun});
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(e => { console.error(e.message); process.exit(1); });
}
