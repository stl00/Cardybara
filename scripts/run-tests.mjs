// `npm run test:refresh`: runs every tests/**/*.test.mjs except the few below, so a new test needs no list edit.
// Each excluded test names the npm script that runs it instead; the run fails if that script does not,
// so no test file is left collected by no script.
// `--test-shard=k/n` runs the k-th of n slices of those files, which is how CI splits this run into parallel jobs.
// After the run it repeats every failing test's name, file and first error line at the very end, so a log tail
// names what failed and why.
import {mkdtempSync, readFileSync, readdirSync, rmSync} from 'node:fs';
import {availableParallelism, tmpdir} from 'node:os';
import {join, relative} from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

export const SEPARATE = {
  // Drive a real Chrome; CI runs them in their own step.
  'tests/dev-collector-chrome.test.mjs': 'test:collector-chrome',
  'tests/popup-layout.test.mjs': 'test:collector-chrome',
  'tests/guide-layout.test.mjs': 'test:collector-chrome',
  'tests/card-merge-page.test.mjs': 'test:collector-chrome',
  'tests/web-app.test.mjs': 'test:web',
  'tests/mobile-first-run.test.mjs': 'test:web',
  'tests/mobile-offline-wallet.test.mjs': 'test:web',
  'tests/mobile-nav.test.mjs': 'test:web',
  'tests/web-chat.test.mjs': 'test:web',
  'tests/web-chat-resume.test.mjs': 'test:web',
  'tests/chat-sync-phone.test.mjs': 'test:web',
  'tests/chat-card-mentions-phone.test.mjs': 'test:web',
  'tests/chat-results-phone.test.mjs': 'test:web',
  'tests/chat-credits-phone.test.mjs': 'test:web',
  'tests/extension-sync.test.mjs': 'test:web',
  'tests/phone-sheets.test.mjs': 'test:web',
  'tests/phone-layout.test.mjs': 'test:web',
  'tests/signoff-phone.test.mjs': 'test:web',
  'tests/account-header.test.mjs': 'test:web',
  'tests/plaid-auto-add.test.mjs': 'test:web',
  'tests/pet-clearance.test.mjs': 'test:web',
  'tests/readings-phone.test.mjs': 'test:web',
  'tests/offers-view.test.mjs': 'test:web',
  'tests/card-merge-phone.test.mjs': 'test:web',
  'tests/same-card-page.test.mjs': 'test:web',
  'tests/friction-phone.test.mjs': 'test:web',
  'tests/push-after-sync-phone.test.mjs': 'test:web',
  'tests/web-update.test.mjs': 'test:web',
  'tests/wallet-check-chrome.test.mjs': 'test:web',
  'tests/sign-in-elsewhere-phone.test.mjs': 'test:web',
  'tests/first-launch-language-phone.test.mjs': 'test:web',
  'tests/connector-bridge-chrome.test.mjs': 'test:web',
  'tests/connector-bridge-citi-chrome.test.mjs': 'test:web',
  'tests/connector-sync-chrome.test.mjs': 'test:web',
  'tests/web-live-check-chrome.test.mjs': 'test:web',
  // Agent model plumbing and multi-turn evals run with the agent evals.
  'tests/model-client.test.mjs': 'check:agent',
  'tests/agent-scripted-model.test.mjs': 'check:agent',
  'tests/multiturn-eval.test.mjs': 'check:agent',
  'tests/conversation-state.test.mjs': 'check:agent',
};

const walk = dir => readdirSync(dir, {withFileTypes: true}).flatMap(entry =>
  entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)]);

export function allTests(base = root) {
  return walk(join(base, 'tests')).map(file => relative(base, file).split('\\').join('/'))
    .filter(file => file.endsWith('.test.mjs')).sort();
}

export function refreshTests(base = root) {
  return allTests(base).filter(file => !(file in SEPARATE));
}

// How many browser test files of one run may drive headless Chrome at once (tests/helpers/chrome-slot.mjs): a third of the
// cores, at least 2. node --test itself runs cores - 1 files at once, which is right for the CPU-bound files but not when each
// browser file adds a Chrome of several processes; a full run then starved the renderers until a CDP call got no answer
// in 30 s (#1002).
export const chromeSessions = (cores = availableParallelism()) => Math.max(2, Math.floor(cores / 3));

// The environment for a run's `node --test`, shared by every test file of the run (#1002): an empty directory where the
// browser test files needing a cold dist/web build make that build once between them (tests/helpers/web-test-build.mjs),
// and the slots that cap the run's open Chrome sessions. `cleanup` removes the directory when the run ends.
export function sharedBuildEnv(env = process.env) {
  const dir = mkdtempSync(join(tmpdir(), 'cardybara-test-run-'));
  return {
    env: {...env, CARDYBARA_TEST_WEB_BUILD: join(dir, 'web-build'), CARDYBARA_TEST_CHROME_SLOTS: join(dir, 'chrome'),
      CARDYBARA_TEST_CHROME_MAX: String(env.CARDYBARA_TEST_CHROME_MAX || chromeSessions())},
    cleanup: () => rmSync(dir, {recursive: true, force: true}),
  };
}

// How long one test file may run before node kills it and reports it as failed, by name (#1514). Without a limit a file
// whose tests pass but whose process never exits holds the run, and the machine's check:release queue, for good. The time
// includes a browser file's wait for a Chrome slot, so it is far above what any file needs.
export const FILE_LIMIT_MS = 15 * 60 * 1000;
export const FILE_LIMIT_ARG = `--test-timeout=${FILE_LIMIT_MS}`;

export function nodeTestArgs(argv, files) {
  const unknown = argv.filter(arg => !/^--test-shard=[1-9]\d*\/[1-9]\d*$/.test(arg));
  // A mistyped flag must not silently run everything, or nothing, in a CI job that expects one slice.
  if (unknown.length) throw new Error(`unknown argument: ${unknown.join(' ')}`);
  return ['--test', FILE_LIMIT_ARG, ...argv, ...files];
}

export function testListProblems(base = root) {
  const scripts = JSON.parse(readFileSync(join(base, 'package.json'), 'utf8')).scripts;
  const all = new Set(allTests(base));
  const problems = [];
  for (const [file, script] of Object.entries(SEPARATE)) {
    if (!all.has(file)) problems.push(`${file} is listed in scripts/run-tests.mjs but does not exist`);
    if (!scripts[script]?.split(/\s+/).includes(file)) problems.push(`${file} is excluded from test:refresh but npm script ${script} does not run it`);
  }
  return problems;
}

// The names, files and first error lines of the failing tests in node's TAP output: each `not ok` line with the
// `location:` and `error:` of its YAML block. Only real failures: the TAP `# fail N` count is not repeated.
export function failingTests(tap, base = root) {
  const lines = tap.split('\n');
  const failures = [];
  for (let i = 0; i < lines.length; i += 1) {
    const match = /^(\s*)not ok \d+ - (.*)$/.exec(lines[i]);
    if (!match) continue;
    let location = '', error = '';
    for (let j = i + 1; j < lines.length && !/^\s*(?:not )?ok \d+ /.test(lines[j]) && !/^\s*\.\.\.$/.test(lines[j]); j += 1) {
      const found = /^\s*location: '(.*)'$/.exec(lines[j]);
      if (found) {
        const file = found[1].replace(/:\d+:\d+$/, '');
        location = file.startsWith(base) ? relative(base, file).split('\\').join('/') : file;
        continue;
      }
      // `error: "one line"` or a `|-` block whose first non-empty line is the message.
      const err = /^\s*error: (.*)$/.exec(lines[j]);
      if (!err) continue;
      if (/^[|>]/.test(err[1])) error = lines.slice(j + 1).find(l => l.trim())?.trim() || '';
      else error = err[1].replace(/^(["'])(.*)\1$/, '$2');
    }
    failures.push({name: match[2], location, nested: match[1].length > 0, error: error.slice(0, 300)});
  }
  return failures;
}

export function failureSummary(failures) {
  if (!failures.length) return '';
  return ['# failing tests:', ...failures.map(({name, location, nested, error}) =>
    `#   ${nested ? '  ' : ''}${name}${location ? ` (${location})` : ''}${error ? `\n#   ${nested ? '  ' : ''}  ${error}` : ''}`)].join('\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problems = testListProblems();
  if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
  const files = refreshTests();
  if (process.argv.includes('--list')) { console.log(files.join('\n')); process.exit(0); }
  const args = nodeTestArgs(process.argv.slice(2), files);
  const shared = sharedBuildEnv();
  const child = spawn(process.execPath, args, {cwd: root, env: shared.env, stdio: ['inherit', 'pipe', 'inherit']});
  let output = '';
  child.stdout.on('data', chunk => { process.stdout.write(chunk); output += chunk; });
  child.on('close', status => {
    shared.cleanup();
    const summary = failureSummary(failingTests(output));
    if (summary) console.log(summary);
    // exitCode, not exit(): stdout may be an asynchronous pipe that still holds the end of the log.
    process.exitCode = status ?? 1;
  });
}
