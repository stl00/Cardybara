// Vite 8.4 locks a build by project and mode, not by output directory: a second `vite build --mode web` exits with
// "Found another Vite build process". Test files run in parallel, so every test build into its own outDir bypasses the lock.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

test('every test build with its own output directory bypasses the Vite build lock', () => {
  const root = fileURLToPath(new URL('.', import.meta.url));
  const builds = readdirSync(root, {recursive: true}).filter(file => file.endsWith('.mjs') && file !== 'web-build-lock.test.mjs')
    .flatMap(file => readFileSync(root + file, 'utf8').split('\n')
      .filter(line => /spawn(Sync)?\(.*build.*'--outDir'/.test(line)).map(line => ({file, line})));
  assert.ok(builds.length >= 2, 'the scan no longer finds the test builds');
  assert.deepEqual(builds.filter(({line}) => !line.includes("'--bypass-lock'")).map(({file}) => file), []);
});
