// The upgrade E2E itself runs only nightly and on tags, so the parts that depend on product source are checked here
// on every change (stl00/Cardybara#1146).
import test from 'node:test';
import assert from 'node:assert/strict';
import {copyFile,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {BROKEN_TRANSITION,BROKEN_UPGRADE,HANDOVER_PENDING,OLD_OWN_KEY,OWN_KEY_SEED,RETIRE_CALL,planUpgradeKey,skipOwnKeyRetirement} from '../scripts/e2e-extension.mjs';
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

// The previous package may predate release.json's connectorKey, so its id came from its path (stl00/Cardybara#1152).
test('the same-id upgrade check gives a keyless previous package the tested key and refuses two different keys', () => {
  const key = 'AAAA';
  assert.deepEqual(planUpgradeKey({}, {key}), {inject: true, skip: false});
  assert.deepEqual(planUpgradeKey({key}, {key}), {inject: false, skip: false});
  assert.deepEqual(planUpgradeKey({}, {}), {inject: false, skip: false});
  assert.throws(() => planUpgradeKey({key: 'BBBB'}, {key}), /different manifest keys/);
});

test('the key transition leaves the previous manifest alone, needs a tested key and skips when no transition exists', () => {
  assert.deepEqual(planUpgradeKey({}, {key: 'AAAA'}, {transition: true}), {inject: false, skip: false});
  assert.equal(planUpgradeKey({key: 'AAAA'}, {key: 'AAAA'}, {transition: true}).skip, true);
  assert.throws(() => planUpgradeKey({}, {}, {transition: true}), /needs a tested package with a manifest key/);
});

test('the transition control swaps in a key that is not the connector key, and its reason names the id check', () => {
  const [reason, broken] = BROKEN_TRANSITION['a tested package whose key is not the connector key in release.json'];
  assert.match('the tested package\'s id x is not the connector id in release.json (y)', reason);
  assert.equal(typeof broken.mutate, 'function');
  assert.equal(typeof broken.mutatePrevious, 'function');
  assert.match(HANDOVER_PENDING, /#1118/);
});

test('the key transition is its own CI job that blocks only a release tag', async () => {
  const ci = await readFile('.github/workflows/ci.yml', 'utf8');
  assert.match(ci, /upgrade-key-transition:[\s\S]*continue-on-error: \$\{\{ !startsWith\(github\.ref, 'refs\/tags\/'\) \}\}/);
  assert.match(ci, /--upgrade-from previous-package --key-transition/);
  assert.match(ci, /needs: \[verify, e2e, upgrade-key-transition\]/);
});
