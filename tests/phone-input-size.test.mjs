// #992: iOS Safari zooms the page when a focused field's text is under 16 px. At phone width every text entry on the
// first-run path, in the card editor and in the assistant composer is at least 16 px; at desktop width nothing changes.
// Real headless Chrome (web build, synthetic wallet, loopback only). Every visible field of each screen is read, not a
// list of known ones, so a new field is covered.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PHONE, withPhone, openManualAdd} from './helpers/mobile-chrome.mjs';
import {prepareWebTestBuild} from './helpers/web-test-build.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {GUIDE_KEY} from '../src/webFirstLaunch.js';

let buildDir;
const chrome = await findChrome().then(() => { buildDir = prepareWebTestBuild(); return withPhone(async () => true, {dir: buildDir}); }, () => false).then(ok => ok || false, err => {
  if (process.env.GITHUB_ACTIONS) throw err;
  console.warn('Chrome found but cannot start here, phone tests skipped: ' + err.message);
  return false;
});
const skip = !chrome && 'no working Chrome on this machine';

const init = `localStorage.setItem('cardybara-language','en-US');localStorage.setItem(${JSON.stringify(GUIDE_KEY)},'1');`;
// Nothing but the loopback server resolves: the assistant page must not reach the real gateway.
const args = ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'];

// Every visible text entry inside `scope`. Inputs with no text to type (checkbox, radio, file...) never zoom.
const fields = scope => `[...document.querySelectorAll(${JSON.stringify(scope)})].flatMap(s=>[...s.querySelectorAll('input,textarea,select,[contenteditable]:not([contenteditable="false"])')])
  .filter(e=>!/^(hidden|checkbox|radio|file|button|submit|reset|range|color|image)$/.test(e.type||'')&&e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden')
  .map(e=>({name:(e.id||e.getAttribute('aria-label')||e.getAttribute('placeholder')||e.className||e.tagName).toString(),composer:!!e.closest('.chat-compose'),size:parseFloat(getComputedStyle(e).fontSize)}))`;

// Walks the screens and returns each one's fields with their computed font size.
async function walk(c) {
  const screens = {};
  const read = async (screen, scope, least) => {
    await c.settle();
    const found = await c.evaluate(fields(scope));
    assert.ok(found.length >= least, `${screen}: expected at least ${least} fields, found ${JSON.stringify(found)}`);
    screens[screen] = found;
  };
  await c.goto('/');
  await c.until(`document.querySelector('.empty-wallet-manual')`, 'the empty wallet');
  await openManualAdd(c, '.empty-wallet-manual');
  await c.until(`document.querySelector('.product-tile')`, 'the card catalogue');
  await read('catalogue', '.product-picker-modal', 1);
  await c.tap('.product-tile');
  await c.until(`document.querySelector('.add-card-tail')`, 'the add-card form');
  await read('add card', '.add-card-modal', 4); // tail, fee month, day, year
  await c.type('.add-card-tail', '1234');
  await c.tap('.add-card-modal .ant-btn-primary');
  await c.until(`!document.querySelector('.add-card-modal') && document.querySelector('.payment-assistant')`, 'the saved card');
  const id = await c.evaluate(`JSON.parse(localStorage.getItem('cardybara-wallet-cards-v1'))[0].id`);
  await c.evaluate(`location.hash=${JSON.stringify('card/')}+encodeURIComponent(${JSON.stringify(id)})`);
  await c.until(`document.querySelector('.ant-drawer .card-section-edit .ant-collapse-header')`, 'the card detail');
  await c.tap('.ant-drawer .card-section-edit .ant-collapse-header');
  await c.until(`document.querySelector('.ant-drawer .manual-bill-edit')`, 'the bill section');
  await c.tap('.ant-drawer .card-edit-section .ant-descriptions-extra button:not(.manual-bill-edit)');
  await c.until(`document.querySelector('.card-edit-modal input#name')`, 'the card editor');
  await read('card editor', '.card-edit-modal', 5); // name, tail, fee month, day, year
  await c.tap('.card-edit-modal .ant-modal-close');
  await c.until(`!document.querySelector('.card-edit-modal .ant-modal-container')`, 'the card editor to close');
  await c.tap('.ant-drawer .manual-bill-edit');
  await c.until(`document.querySelector('.manual-bill-modal input#due')`, 'the statement form');
  await read('manual bill', '.manual-bill-modal', 3); // amount, minimum, due date
  await c.tap('.manual-bill-modal .ant-modal-close');
  await c.until(`!document.querySelector('.manual-bill-modal .ant-modal-container')`, 'the statement form to close');
  await c.evaluate(`location.hash='advisor'`);
  await c.until(`document.querySelector('.chat-compose textarea')`, 'the assistant composer');
  await read('assistant', '.chat-compose', 1);
  return screens;
}

test('at 375 px every text entry is at least 16 px, so iOS does not zoom on focus', {timeout: 120000, skip}, async () => {
  const screens = await withPhone(walk, {dir: buildDir, init, args, viewport: PHONE});
  const small = Object.entries(screens).flatMap(([screen, found]) => found.filter(f => f.size < 16).map(f => `${screen}: ${f.name} ${f.size}px`));
  assert.deepEqual(small, []);
});

// Desktop sizes as before #992: 14 px, the large catalogue search 16 px, the assistant composer 15 px.
test('at 1280 px the same fields keep their desktop size', {timeout: 120000, skip}, async () => {
  const screens = await withPhone(walk, {dir: buildDir, init, args, viewport: {width: 1280, height: 900}, mobile: false});
  const changed = Object.entries(screens).flatMap(([screen, found]) => found.filter(f => f.size !== (f.composer ? 15 : screen === 'catalogue' ? 16 : 14)).map(f => `${screen}: ${f.name} ${f.size}px`));
  assert.deepEqual(changed, []);
});

test('the viewport meta still allows pinch zoom', () => {
  const meta = /<meta name="viewport" content="([^"]*)"/.exec(readFileSync(new URL('../index.html', import.meta.url), 'utf8'))?.[1];
  assert.ok(meta, 'index.html has a viewport meta');
  assert.doesNotMatch(meta, /maximum-scale|user-scalable\s*=\s*(no|0)/);
});
