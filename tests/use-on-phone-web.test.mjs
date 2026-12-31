// #1182: the use-on-phone entry in the built PWA (dist/web) in real headless Chrome: at 1280x800 it is in the account panel with
// the address and a local QR code and the right state line (signed out, sync off, sync on); at 375x812 it is absent; and the
// QR code costs no network request. Synthetic data only; loopback only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {withPhone} from './helpers/mobile-chrome.mjs';
import {prepareWebTestBuild} from './helpers/web-test-build.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {DESKTOP, DESKTOP_CHROME, INIT} from '../scripts/density-check.mjs';
import {APP_ORIGIN} from '../src/extensionSignIn.js';

let dir;
const chrome = await findChrome().then(() => { dir = prepareWebTestBuild(); return withPhone(async () => true, {dir}); }, () => false).then(ok => ok || false, err => {
  if (process.env.GITHUB_ACTIONS) throw err;
  console.warn('Chrome found but cannot start here, use-on-phone browser test skipped: ' + err.message);
  return false;
});
const opts = {skip: !chrome && 'no working Chrome'};

const set = (k, v) => `localStorage.setItem(${JSON.stringify(k)},${JSON.stringify(v)});`;
const SESSION = set('cardybara-account-session-v1', JSON.stringify({token: 'cbs_' + 'A'.repeat(43), expiresAt: 4000000000, email: 'synthetic.user@example.test'}));
const STATES = {
  'signed out': {setup: '', line: /Sign in here first/, signedIn: false},
  'sync off': {setup: SESSION + set('cardybara-sync-v1', JSON.stringify({on: false})), line: /Sync is off/, signedIn: true},
  'sync on': {setup: SESSION + set('cardybara-sync-v1', JSON.stringify({on: true, revision: 1, changedAt: null, syncedAt: Date.now() - 3600000})), line: null, signedIn: true},
};
// Reads the entry from the page: its text, the QR svg, the address, and every resource the page asked for.
const READ = `(()=>{const e=document.querySelector('.account-settings .use-on-phone');return e&&{text:e.innerText,qr:!!e.querySelector('.ant-qrcode svg'),img:!!e.querySelector('img,canvas'),
  box:(r=>[r.width,r.height])(e.getBoundingClientRect()),requests:performance.getEntriesByType('resource').map(r=>r.name)};})()`;

for (const [name, st] of Object.entries(STATES)) {
  test(`desktop 1280x800, ${name}: entry with address, local QR and its state line`, opts, async () => {
    await withPhone(async c => {
      await c.goto('/#account');
      await c.until(`document.querySelector('.account-settings .use-on-phone')`, 'the use-on-phone entry');
      const got = await c.evaluate(READ);
      assert.ok(got.text.includes(APP_ORIGIN), 'the address is shown');
      assert.ok(got.qr && !got.img, 'the QR code is an inline svg, not an image or canvas');
      if (st.line) assert.match(got.text, st.line); else assert.doesNotMatch(got.text, /Sign in here first|Sync is off/);
      assert.ok(got.requests.every(u => new URL(u).origin === c.origin), 'no request leaves the page origin: ' + got.requests.filter(u => new URL(u).origin !== c.origin));
      // The random hash in a built file's name may happen to spell "qr", so it is left out.
      const named = u => new URL(u).pathname.replace(/-[\w-]{8}(?=\.\w+$)/, '');
      assert.deepEqual(got.requests.filter(u => /qr/i.test(named(u))), [], 'no QR request');
      assert.deepEqual(await c.evaluate(`document.documentElement.scrollWidth<=document.documentElement.clientWidth`), true);
    }, {dir, viewport: DESKTOP, mobile: false, init: INIT + DESKTOP_CHROME + st.setup});
  });
}

test('phone 375x812: the entry is absent from the account panel', opts, async () => {
  await withPhone(async c => {
    await c.goto('/#account');
    await c.until(`document.querySelector('.account-settings')`, 'the account panel');
    await c.pause(300);
    assert.equal(await c.evaluate(`document.querySelector('.use-on-phone')`), null);
  }, {dir, init: INIT + STATES['sync on'].setup});
});
