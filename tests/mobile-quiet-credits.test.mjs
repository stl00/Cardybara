// #1033: on Credits a card with no annual fee date keeps its caveat behind an ⓘ on its ledger row, and "Set annual fee
// date" stays reachable from there by tap and by keyboard. Real headless Chrome at 375x812 (dist/web, loopback only), the
// synthetic wallets of scripts/density-check.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {withPhone} from './helpers/mobile-chrome.mjs';
import {prepareWebTestBuild} from './helpers/web-test-build.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {BUSY_SETUP, INIT} from '../scripts/density-check.mjs';

let buildDir;
const chrome = await findChrome().then(() => { buildDir = prepareWebTestBuild(); return withPhone(async () => true, {dir: buildDir}); }, () => false).then(ok => ok || false, err => {
  if (process.env.GITHUB_ACTIONS) throw err;
  console.warn('Chrome found but cannot start here, phone tests skipped: ' + err.message);
  return false;
});
const skip = !chrome && 'no working Chrome on this machine';
// The ledger sits behind the Ledger button on Credits and opens in a sheet.
const openLedger = async c => {
  await c.until(`document.querySelector('.wallet-ledger-open')`, 'the Ledger button');
  await c.tap('.wallet-ledger-open');
  await c.until(`document.querySelector('.wallet-ledger-drawer .wallet-ledger')`, 'the wallet credit summary');
};

const busy = fn => withPhone(async c => {
  await c.goto('/#credits');
  await openLedger(c);
  await c.until(`document.querySelector('.wallet-ledger-row .info-tip')`, 'the ⓘ of a card with no fee date');
  await fn(c);
}, {dir: buildDir, init: INIT + BUSY_SETUP});
const press = async (c, key, code, modifiers = 0) => {
  const text = key === 'Enter' ? '\r' : undefined;
  await c.page('Input.dispatchKeyEvent', {type: 'keyDown', key, code: key, windowsVirtualKeyCode: code, modifiers, text});
  await c.page('Input.dispatchKeyEvent', {type: 'keyUp', key, code: key, windowsVirtualKeyCode: code, modifiers});
};
const CARD_OPEN = `document.querySelector('.ant-drawer-open .card-drawer')&&!document.querySelector('.wallet-ledger-drawer.ant-drawer-open')`;
const TIP = `document.querySelector('.wallet-ledger-row .info-tip')`;
const ACTION_FOCUSED = `document.activeElement?.classList.contains('info-tip-action')`;

test('busy Credits: no always-on fee-date line; each undated card has a labelled ⓘ', {timeout: 90000, skip}, async () => {
  await busy(async c => {
    const ledger = await c.evaluate(`document.querySelector('.wallet-ledger').innerText`);
    assert.ok(!/fee date|calendar year;/i.test(ledger), ledger);
    const labels = await c.evaluate(`[...document.querySelectorAll('.wallet-ledger-row .info-tip')].map(e=>e.getAttribute('aria-label'))`);
    assert.ok(labels.length >= 2, 'several undated cards');
    assert.ok(labels.every(l => l.startsWith('Fee date needed · ')), labels.join(' | '));
    assert.equal(new Set(labels).size, labels.length, 'each names its card');
  });
});

test('busy Credits: the keyboard opens the ⓘ, reaches Set annual fee date and gets back', {timeout: 90000, skip}, async () => {
  await busy(async c => {
    await c.evaluate(`${TIP}.focus()`);
    await press(c, 'Enter', 13);
    await c.until(ACTION_FOCUSED, 'focus on Set annual fee date');
    assert.equal(await c.evaluate(`document.activeElement.innerText.trim()`), 'Set annual fee date');
    assert.equal(await c.evaluate(`${TIP}.getAttribute('aria-expanded')`), 'true');
    await press(c, 'Escape', 27);
    await c.until(`document.activeElement===${TIP}&&${TIP}.getAttribute('aria-expanded')==='false'`, 'Escape back to the ⓘ');
    await press(c, 'Enter', 13);
    await c.until(ACTION_FOCUSED, 'open again');
    await press(c, 'Tab', 9, 8);
    await c.until(`document.activeElement===${TIP}`, 'Shift+Tab back to the ⓘ');
    await press(c, 'Enter', 13);
    await c.until(ACTION_FOCUSED, 'open once more');
    await press(c, 'Enter', 13);
    await c.until(CARD_OPEN, 'the card drawer, with the ledger sheet closed');
  });
});

test('busy Credits: a tap on the ⓘ and then Set annual fee date opens the card', {timeout: 90000, skip}, async () => {
  await busy(async c => {
    await c.tap('.wallet-ledger-row .info-tip');
    await c.until(`document.querySelector('.info-tip-action')`, 'the action');
    await c.tap('.info-tip-action');
    await c.until(CARD_OPEN, 'the card drawer, with the ledger sheet closed');
  });
});
