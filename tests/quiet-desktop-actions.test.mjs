// #764: at desktop width the extension's Overview and Credits keep fewer controls on screen. Every moved one is still
// reachable. Real headless Chrome, synthetic wallet, no bank page: the web test build loaded as an unpacked extension, so
// the page runs as the extension does (bank refresh and Manage banks) without needing release/.
import test from 'node:test';
import assert from 'node:assert/strict';
import {cpSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename, join} from 'node:path';
import {withPhone} from './helpers/mobile-chrome.mjs';
import {prepareWebTestBuild} from './helpers/web-test-build.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {DESKTOP, INIT} from '../scripts/density-check.mjs';

let extension;
const chrome = await findChrome().then(() => {
  extension = mkdtempSync(join(tmpdir(), 'cardybara-quiet-ext-'));
  process.once('exit', () => rmSync(extension, {recursive: true, force: true}));
  // Chrome refuses an extension holding the web host's `_headers` and friends.
  cpSync(prepareWebTestBuild(), extension, {recursive: true, filter: file => !basename(file).startsWith('_')});
  writeFileSync(join(extension, 'manifest.json'), JSON.stringify({manifest_version: 3, name: 'Synthetic wallet page', version: '1.0', permissions: ['storage']}));
  return withPhone(async () => true, {extension});
}, () => false).then(ok => ok || false, err => {
  if (process.env.GITHUB_ACTIONS) throw err;
  console.warn('Chrome found but cannot start here, desktop tests skipped: ' + err.message);
  return false;
});
const skip = !chrome && 'no working Chrome on this machine';
const desktop = fn => withPhone(fn, {extension, viewport: DESKTOP, mobile: false, init: INIT});
const opacity = selector => `getComputedStyle(document.querySelector(${JSON.stringify(selector)})).opacity`;
const hasButton = (scope, text) => `[...document.querySelectorAll(${JSON.stringify(scope + ' .ant-btn')})].some(b=>b.innerText.trim()===${JSON.stringify(text)})`;
const menuItem = text => `[...document.querySelectorAll('.ant-dropdown-menu-item')].some(i=>i.innerText.trim()===${JSON.stringify(text)})`;

test('desktop Overview: Add card is in the Data menu and Refresh all banks stays the one refresh', {timeout: 90000, skip}, async () => {
  await desktop(async c => {
    await c.goto('/#overview');
    await c.until(`document.querySelector('.payment-refresh')`, 'the unjudged bills notice');
    assert.equal(await c.evaluate(hasButton('.app-content', 'Refresh all banks')), true, 'the page runs as the extension');
    assert.equal(await c.evaluate(hasButton('.app-content', 'Add card')), false);
    assert.equal(await c.evaluate(`!!document.querySelector('.payment-refresh .ant-btn')`), false);
    await c.tap('.app-content .ant-btn', 'Data');
    await c.until(menuItem('Add card'), 'Add card in the Data menu');
    await c.tap('.ant-dropdown-menu-item', 'Add card');
    await c.until(`document.querySelector('.product-picker-modal')`, 'the card catalogue');
  });
});

test('desktop Overview: row actions show on focus and still work; View all is behind the credit card\'s info tip', {timeout: 90000, skip}, async () => {
  await desktop(async c => {
    await c.goto('/#overview');
    await c.until(`document.querySelector('.credit-manager .credit-row .more-menu-trigger:not([disabled])')`, 'a credit row');
    assert.equal(await c.evaluate(hasButton('.payment-row', 'Mark handled')), true);
    for (const selector of ['.payment-row .more-menu-trigger', '.credit-manager .credit-row-actions']) {
      await c.until(`${opacity(selector)}==='0'`, selector + ' hidden at rest');
    }
    assert.equal(await c.evaluate(`document.querySelector('.payment-row .more-menu-trigger').getAttribute('aria-label')`), 'More actions');
    await c.evaluate(`document.querySelector('.payment-row .more-menu-trigger').focus()`);
    await c.until(`${opacity('.payment-row .more-menu-trigger')}==='1'`, 'the ⋯ on keyboard focus');
    await c.tap('.payment-row .more-menu-trigger');
    await c.until(menuItem('Details'), 'the payment row menu');
    await c.evaluate(`document.querySelector('.credit-manager .credit-row-actions .ant-btn').focus()`);
    await c.until(`${opacity('.credit-manager .credit-row-actions')}==='1'`, 'the credit actions on keyboard focus');
    assert.equal(await c.evaluate(`!!document.querySelector('.credit-manager .credit-row-actions .ant-btn-primary')`), false, 'the heading keeps the only primary');
    assert.equal(await c.evaluate(hasButton('.credit-manager .ant-card-head', 'View all')), false);
    await c.tap('.credit-manager .ant-card-head .info-tip');
    await c.until(`document.querySelector('.info-tip-content a[href="#credits"]')`, 'View all in the info tip');
    await c.tap('.info-tip-content a[href="#credits"]');
    await c.until(`location.hash==='#credits'`, 'the Credits page');
  });
});

test('desktop Credits: a row keeps its action; its ⋯ shows on focus', {timeout: 90000, skip}, async () => {
  await desktop(async c => {
    await c.goto('/#credits');
    await c.until(`document.querySelector('.credit-row .more-menu-trigger:not([disabled])')`, 'a credit row');
    await c.until(`${opacity('.credit-row .more-menu-trigger')}==='0'`, 'the ⋯ hidden at rest');
    assert.equal(await c.evaluate(opacity('.credit-row .credit-row-actions')), '1');
    await c.evaluate(`document.querySelector('.credit-row .more-menu-trigger').focus()`);
    await c.until(`${opacity('.credit-row .more-menu-trigger')}==='1'`, 'the ⋯ on keyboard focus');
    await c.tap('.credit-row .more-menu-trigger');
    await c.until(menuItem('Stop reminding'), 'the credit row menu');
  });
});

test('at phone width the row actions stay visible; View all is behind the ⓘ, as the tab bar goes to the same page (#1518)', {timeout: 90000, skip}, async () => {
  await withPhone(async c => {
    await c.goto('/#overview');
    await c.until(`document.querySelector('.credit-manager .credit-row')`, 'a credit row');
    assert.equal(await c.evaluate(opacity('.payment-row .more-menu-trigger')), '1');
    assert.equal(await c.evaluate(opacity('.credit-manager .credit-row-actions')), '1');
    assert.equal(await c.evaluate(hasButton('.payment-refresh', 'Refresh bank')), true);
    assert.equal(await c.evaluate(hasButton('.credit-manager .ant-card-head', 'View all')), false);
    assert.equal(await c.evaluate(`[...document.querySelectorAll('.mobile-tabbar button')].some(b=>b.innerText.trim()==='Benefits')`), true, 'the tab bar has Benefits');
    await c.tap('.credit-manager .ant-card-head .info-tip');
    await c.until(`document.querySelector('.info-tip-content a[href="#credits"]')`, 'View all in the info tip');
    await c.settle();
    const link = await c.evaluate(`(r=>[r.width,r.height])(document.querySelector('.info-tip-content a[href="#credits"]').getBoundingClientRect())`);
    assert.ok(link.every(n => n >= 44), 'View all is a 44 px target: ' + link);
    await c.tap('.info-tip-content a[href="#credits"]');
    await c.until(`location.hash==='#credits'`, 'the Credits page');
  }, {extension, init: INIT});
});
