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

export const REPO = 'stl00/Cardybara', PIN = 'WEB_DEPLOY_PIN', WORKFLOW = 'web-deploy.yml', JOB = 'Deploy production', STEP = 'Deploy to Cloudflare Pages', ARTIFACT = 'cardybara-web';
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
    runsOf: async sha => (await api(`actions/workflows/${WORKFLOW}/runs?branch=main&event=push&head_sha=${sha}`)).workflow_runs,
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

/**
 * The recent `main` runs, newest commit first; a pinned commit older than those is added at the end. `shippedAt` is when
 * a deploy last reached the upload step, whatever came of it: the upload precedes the check of cardybara.dev, so a failed
 * or cancelled job may be what users get. `verified` says that this last one passed; `deployed`, that any one did;
 * `unsure`, that the upload itself failed or was cut off, so it may or may not have gone live.
 */
export async function readDeploys(ops, pin = '') {
  const runs = await ops.runs();
  if (pin && !runs.some(r => r.head_sha === pin)) runs.push(...await ops.runsOf(pin));
  return Promise.all(runs.map(async r => {
    const jobs = await ops.jobs(r.id);
    const shipped = jobs.filter(j => j.name === JOB).map(j => ({ok: j.conclusion === 'success', step: j.steps?.find(s => s.name === STEP)}))
      .filter(j => j.step?.completed_at && j.step.conclusion !== 'skipped').map(j => ({ok: j.ok, unsure: j.step.conclusion !== 'success', at: Date.parse(j.step.completed_at)})).sort((a, b) => b.at - a.at);
    return {sha: r.head_sha, id: r.id, active: r.status !== 'completed', job: newestJob(jobs), shippedAt: shipped[0]?.at ?? null, verified: !!shipped[0]?.ok, unsure: !!shipped[0]?.unsure, deployed: shipped.some(x => x.ok)};
  }));
}

/** The deploy that uploaded last is what cardybara.dev serves, whatever its place in the history. */
export const liveDeploy = deploys => deploys.filter(d => d.shippedAt).sort((a, b) => b.shippedAt - a.shippedAt)[0];

export function pickTarget(deploys, commit, pin = '') {
  const live = liveDeploy(deploys);
  if (!live) throw Error('no production deploy among the recent runs');
  if (commit === undefined && pin) {
    // An earlier rollback: finish it, and never step further back without being told to.
    if (live.sha === pin && live.verified) throw Error(`already rolled back to ${short(pin)}; name an earlier commit to go further back`);
    commit = pin;
  }
  if (commit === undefined) {
    if (live.unsure) throw Error(`the last upload, ${short(live.sha)}, did not finish, so it is unknown what is live; look at cardybara.dev and name the commit to put back`);
    const target = deploys.slice(deploys.indexOf(live) + 1).find(d => d.deployed);
    if (!target) throw Error(`no earlier production deploy than ${short(live.sha)} among the recent runs`);
    return {live, target};
  }
  if (!/^[0-9a-f]{7,40}$/.test(commit)) throw Error(`not a commit id: "${commit}"`);
  const found = deploys.filter(d => d.sha.startsWith(commit));
  if (found.length !== 1) throw Error(`${commit} matches ${found.length} of the recent main runs`);
  if (!found[0].deployed) throw Error(`${commit} was never deployed to production; only a build that passed the gates can be put back`);
  if (found[0] === live && live.verified) throw Error(`${commit} is already live`);
  return {live, target: found[0]};
}

/** Older builds cannot write newer wallet data: every build deployed after the target must share its format. */
export async function checkFormat(deploys, target, format) {
  const want = await format(target.sha);
  for (const d of deploys.slice(0, deploys.indexOf(target))) {
    if (!d.shippedAt) continue;
    const have = await format(d.sha);
    if (have !== want) throw Error(`refused: ${short(d.sha)} stores wallet format ${have}, ${short(target.sha)} knows ${want}. Fix forward with a new commit, and run "resume" if production is pinned (docs/RELEASE.md, "Web rollback").`);
  }
}

const POLL_MS = 10000, MAX_POLLS = 270; // 45 minutes: a full re-run takes about 10

async function waitUntil(ops, what, check) {
  let failed = false;
  for (let i = 0; i < MAX_POLLS; i++) {
    try {
      const result = await check();
      if (result) return result;
      failed = false;
    } catch (e) {
      // The deploy goes on at GitHub while this machine is offline.
      if (!failed) ops.log('Cannot read GitHub, still trying: ' + e.message);
      failed = true;
    }
    await ops.sleep(POLL_MS);
  }
  throw Error('timed out waiting for ' + what);
}

/**
 * One re-run of a deploy, or the one already under way; waits for its production job, which itself checks the bundle
 * served by cardybara.dev. False when it was cancelled: a new push replaces a run waiting in the concurrency group.
 */
async function redeploy(ops, deploy) {
  const now = await ops.run(deploy.id), job = newestJob(await ops.jobs(deploy.id));
  let attempt = now.run_attempt;
  if (now.status === 'completed') {
    attempt++;
    // The job alone needs the run's build, which GitHub keeps for 7 days. A job that never ran needs the whole run.
    const quick = ['success', 'failure'].includes(job?.conclusion) && await ops.hasArtifact(deploy.id);
    ops.log(quick ? `Re-running "${JOB}" of ${short(deploy.sha)} with its original build.` : `Re-running the whole run of ${short(deploy.sha)}: build, checks, deploy (about 10 minutes).`);
    if (quick) await ops.rerunJob(job.id); else await ops.rerunRun(deploy.id);
  } else ops.log(`A run of ${short(deploy.sha)} is already under way; waiting for it.`);
  const run = await waitUntil(ops, `the deploy of ${short(deploy.sha)}`, async () => {
    const r = await ops.run(deploy.id);
    return r.run_attempt >= attempt && r.status === 'completed' ? r : null;
  });
  const result = newestJob(await ops.jobs(deploy.id));
  if (result?.run_attempt === run.run_attempt && result.conclusion === 'success') return true;
  if (run.conclusion !== 'cancelled') throw Error(`the deploy of ${short(deploy.sha)} did not succeed (${JOB}: ${result?.conclusion || 'missing'}): ${run.html_url}`);
  ops.log(`The run of ${short(deploy.sha)} was cancelled.`);
  return false;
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

const TRIES = 5;

/** Puts the pin back as it was before a failed command, without hiding why the command failed. */
async function restorePin(ops, pin) {
  try {
    if (pin) await ops.setPin(pin); else await ops.clearPin();
    ops.log(pin ? `Put the pin back on ${short(pin)}.` : 'Lifted the pin.');
  } catch (e) { ops.log(`COULD NOT RESTORE THE PIN (${e.message}). Set ${PIN} to ${pin || 'nothing'} by hand.`); }
}

export async function rollback(ops, {commit, dryRun = false} = {}) {
  await ops.fetch();
  const pin = await ops.pin();
  let deploys = await readDeploys(ops, pin);
  const {live, target} = pickTarget(deploys, commit, pin);
  await checkFormat(deploys, target, ops.format);
  ops.log(`Live: ${short(live.sha)}. Rolling back to ${short(target.sha)}.`);
  if (dryRun) { ops.log(`[dry run] Would pin ${PIN} to ${target.sha} and redeploy it. Nothing changed.`); return target; }
  await ops.setPin(target.sha);
  ops.log(`Pinned production to ${short(target.sha)}.`);
  // Read again: a run may have started before the pin was set, and one that was deploying may have changed the format.
  await clearActive(ops, await readDeploys(ops, target.sha), target);
  await ops.fetch();
  deploys = await readDeploys(ops, target.sha);
  try { await checkFormat(deploys, deploys.find(d => d.id === target.id), ops.format); } catch (e) {
    await restorePin(ops, pin);
    throw e;
  }
  for (let i = 1; !await redeploy(ops, target); i++) if (i >= TRIES) throw Error(`the deploy of ${short(target.sha)} kept being cancelled`);
  ops.log(`cardybara.dev serves ${short(target.sha)}. Production stays pinned: fix or revert the bad commit on main, then run "resume".`);
  return target;
}

export async function resume(ops, {dryRun = false} = {}) {
  const pin = await ops.pin(), before = await readDeploys(ops, pin), live = liveDeploy(before);
  if (!before.length) throw Error('no recent main runs');
  ops.log(`Pinned: ${pin ? short(pin) : 'no'}. Live: ${live ? short(live.sha) : 'unknown'}. Newest main run: ${short(before[0].sha)}.`);
  if (dryRun) { ops.log(`[dry run] Would lift the pin and deploy ${short(before[0].sha)}. Nothing changed.`); return before[0]; }
  if (pin) { await ops.clearPin(); ops.log('Lifted the pin.'); }
  try {
    // The newest run is read again each time round: a merge during the wait must not be covered by an older commit.
    for (let i = 0; i < TRIES; i++) {
      const deploys = await readDeploys(ops, pin), newest = deploys[0];
      if (newest.active) {
        ops.log(`The run of ${short(newest.sha)} is under way; waiting for it.`);
        await waitUntil(ops, `the run of ${short(newest.sha)}`, async () => (await ops.run(newest.id)).status === 'completed');
      } else if (newest === liveDeploy(deploys) && newest.verified) {
        ops.log(`cardybara.dev serves ${short(newest.sha)}, the newest main run.`);
        return newest;
      } else await redeploy(ops, newest);
    }
    throw Error('main kept changing; run "resume" again');
  } catch (e) {
    if (pin) {
      await restorePin(ops, pin);
      ops.log('Check "status": the newest build may already be live.');
    }
    throw e;
  }
}

export async function status(ops) {
  const pin = await ops.pin(), deploys = await readDeploys(ops, pin), live = liveDeploy(deploys);
  ops.log(`Live: ${live ? live.sha + (live.unsure ? ' or an earlier one: its upload did not finish' : live.verified ? '' : ' (uploaded, but its check did not pass)') : 'unknown'}`);
  ops.log(`Pinned: ${pin || 'no'}`);
  for (const d of deploys.slice(0, 10)) ops.log(`  ${short(d.sha)}  ${d.active ? 'running' : d.shippedAt ? (d.verified ? 'deployed ' : d.unsure ? 'upload did not finish ' : 'uploaded, not verified ') + new Date(d.shippedAt).toISOString() : 'not deployed (' + (d.job?.conclusion || 'no job') + ')'}${d === live ? '  <- live' : ''}`);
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
