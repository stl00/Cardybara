// The upgrade E2E itself runs only nightly and on tags, so the parts that depend on product source are checked here
// on every change (stl00/Cardybara#1146).
import test from 'node:test';
import assert from 'node:assert/strict';
import {copyFile,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {BROKEN_UPGRADE,OLD_OWN_KEY,OWN_KEY_SEED,RETIRE_CALL,skipOwnKeyRetirement} from '../scripts/e2e-extension.mjs';
import {KEY_STORE,retireOwnKey} from '../extension-next/model-client.js';

test('the control that skips retiring the own key still finds the call in the worker', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'cardybara-upgrade-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  await copyFile('extension-next/manifest.json', join(dir, 'manifest.json'));
  await copyFile('extension-next/background.js', join(dir, 'background.js'));
  await skipOwnKeyRetirement(dir);
  assert.ok(!(await readFile(join(dir, 'background.js'), 'utf8')).includes(RETIRE_CALL));
  await assert.rejects(skipOwnKeyRetirement(dir), /update the control/);
  await writeFile(join(dir, 'background.js'), '');
  await assert.rejects(skipOwnKeyRetirement(dir), /update the control/);
  assert.equal(BROKEN_UPGRADE['a worker that skips retiring the own key'][1].mutate, skipOwnKeyRetirement);
});

test('the seeded storage is what the update step retires', async t => {
  const stored = new Map(Object.entries(structuredClone(OWN_KEY_SEED)));
  const local = {
    get: async key => (stored.has(key) ? {[key]: stored.get(key)} : {}),
    set: async values => { for (const [k, v] of Object.entries(values)) stored.set(k, v); },
    remove: async key => { stored.delete(key); },
  };
  const before = globalThis.chrome;
  globalThis.chrome = {storage: {local}};
  t.after(() => { globalThis.chrome = before; });
  assert.equal(stored.get(KEY_STORE).key, OLD_OWN_KEY);
  assert.deepEqual(await retireOwnKey(), {removed: true});
  assert.ok(!JSON.stringify([...stored]).includes(OLD_OWN_KEY));
});
