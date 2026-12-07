// `node scripts/run-test-files.mjs tests/a.test.mjs tests/b.test.mjs [--test-shard=k/n]`: runs the listed test files with
// `node --test`, accepting the shard flag after the files. `npm run <script> -- --test-shard=k/n` appends the flag after
// the file list, and plain `node --test a.test.mjs --test-shard=1/2` ignores it there and runs every file, so a CI shard
// would silently run the whole set (stl00/Cardybara#784). Any other argument, or a file that is not tests/**/*.test.mjs
// on disk, stops the run.
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {nodeTestArgs, sharedBuildEnv} from './run-tests.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

export function testFileArgs(argv, base = root) {
  const flags = argv.filter(arg => arg.startsWith('-'));
  const files = argv.filter(arg => !arg.startsWith('-'));
  nodeTestArgs(flags, []);
  if (!files.length) throw new Error('no test files given');
  const bad = files.filter(file => !/^tests\/.+\.test\.mjs$/.test(file) || !existsSync(join(base, file)));
  if (bad.length) throw new Error(`not a test file: ${bad.join(' ')}`);
  if (new Set(files).size !== files.length) throw new Error('a test file is listed twice');
  return nodeTestArgs(flags, files);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let args;
  try { args = testFileArgs(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exit(1); }
  const shared = sharedBuildEnv();
  const result = spawnSync(process.execPath, args, {cwd: root, env: shared.env, stdio: 'inherit'});
  shared.cleanup();
  process.exit(result.status ?? 1);
}
