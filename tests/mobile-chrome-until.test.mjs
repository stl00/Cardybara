// #1184: a wait that spans a page navigation. DevTools answers an evaluation whose document was replaced with "Inspected
// target navigated or closed"; `until` must keep waiting on the new document instead of failing the test.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {poll, withPhone} from './helpers/mobile-chrome.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';

const skip = await findChrome().then(() => false, () => 'no Chrome on this machine');

// The first evaluation reloads the page while it is still pending, so the reload is certain to replace its document;
// on the next document it answers at once.
const reloadsUnderTheWait = `(()=>{if(sessionStorage.getItem('reloaded'))return true;sessionStorage.setItem('reloaded','1');setTimeout(()=>location.reload(),0);return new Promise(()=>{})})()`;

async function page(t) {
  const dir = await mkdtemp(join(tmpdir(), 'cardybara-until-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  await writeFile(join(dir, 'index.html'), '<!doctype html><div id="root"><p>synthetic</p></div>');
  await writeFile(join(dir, '_headers'), '');
  return dir;
}

test('an evaluation cut off by a reload is asked again on the new document', {skip, timeout: 60000}, async t => {
  await withPhone(async c => {
    await c.goto('/');
    // The control: bare, the same evaluation fails as the CI run did.
    await assert.rejects(c.evaluate(reloadsUnderTheWait), /Inspected target navigated or closed/);
    await c.until(`sessionStorage.getItem('reloaded')==='1'&&!!document.querySelector('#root > *')`);
    await c.evaluate(`sessionStorage.removeItem('reloaded')`);
    assert.equal(await poll(() => c.evaluate(reloadsUnderTheWait), 8000), true);
    assert.equal(await c.evaluate(`sessionStorage.getItem('reloaded')`), '1', 'the page did reload under the wait');
  }, {dir: await page(t)});
});

test('until still fails on a page error and on a condition that stays false', {skip, timeout: 60000}, async t => {
  await withPhone(async c => {
    await c.goto('/');
    await assert.rejects(c.until('missingGlobal.value'), /ReferenceError/);
    await assert.rejects(c.until('false', 'never', 200), /timed out waiting for never/);
  }, {dir: await page(t)});
});
