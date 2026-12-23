// #967: on a phone, Back closes the open card, sheet or dialog and stays on the page. Real headless Chrome at 375x812
// (dist/web, loopback only, synthetic cards). history.back() stands in for the Android gesture.
import test from 'node:test';
import assert from 'node:assert/strict';
import {openManualAdd, withPhone} from './helpers/mobile-chrome.mjs';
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

const CARDS = [{id: 'synthetic-known', bank: 'Amex US', name: 'The Platinum Card', tail: '1111', currency: 'USD', identitySource: 'manual'}];
const init = `localStorage.setItem('cardybara-language','en-US');localStorage.setItem(${JSON.stringify(GUIDE_KEY)},'1');
if(!localStorage.getItem('cardybara-wallet-cards-v1'))localStorage.setItem('cardybara-wallet-cards-v1',${JSON.stringify(JSON.stringify(CARDS))});`;

const open = selector => `[...document.querySelectorAll(${JSON.stringify(selector)})].some(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(e).visibility!=='hidden'})`;
const CARD = '.ant-drawer-open .card-drawer';
const MORE = '.more-drawer .ant-drawer-section';
const PICKER = '.product-picker-modal .ant-modal-container';
const FORM = '.add-card-modal .ant-modal-container';
const EDIT = '.card-edit-modal .ant-modal-container';
const hash = c => c.evaluate('location.hash');
const appears = async (c, selector) => { await c.until(open(selector), selector, 15000); await c.settle(); };
const gone = async (c, selector) => { await c.until(`!(${open(selector)})`, selector + ' to close', 15000); await c.settle(); };
const back = async c => { await c.evaluate('history.back()'); await c.pause(300); await c.settle(); };
const start = async c => {
  await c.goto('/#overview');
  await c.pause(500);
  await c.tap('.mobile-tabbar [data-nav-key="wallet"]');
  await c.until(`location.hash==='#wallet'&&document.querySelector('.wallet-tile, .page-wallet')`, 'the wallet page');
  await c.pause(300);
};
const openCard = async c => {
  await c.evaluate(`[...document.querySelectorAll('.page-wallet *')].find(e=>!e.children.length&&e.textContent.includes('Platinum')).click()`);
  await appears(c, CARD);
};
// The account sheet asks the gateway about passkeys: no name resolves here, so nothing leaves the machine.
const args = ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'];
const phone = (name, fn, extra = '') => test(name, {timeout: 120000, skip}, () => withPhone(async c => {
  await fn(c);
  assert.deepEqual(c.errors.filter(e => !e.includes('/v2/account/passkey/status')), []);
}, {dir: buildDir, init: init + extra, args}));

phone('Back closes the card and stays on the wallet; the next Back goes to the previous page', async c => {
  await start(c);
  await openCard(c);
  await back(c);
  await gone(c, CARD);
  assert.equal(await hash(c), '#wallet');
  await back(c);
  assert.equal(await hash(c), '#overview');
});

phone('closing with the close button leaves no entry behind', async c => {
  await start(c);
  await openCard(c);
  await c.tap('.card-drawer .ant-drawer-close');
  await gone(c, CARD);
  assert.equal(await hash(c), '#wallet');
  await back(c);
  assert.equal(await hash(c), '#overview');
});

phone('Back closes the More sheet; leaving through it needs only one Back to return', async c => {
  await start(c);
  await c.tap('.mobile-tabbar [data-nav-key="more"]');
  await appears(c, MORE);
  await back(c);
  await gone(c, MORE);
  assert.equal(await hash(c), '#wallet');

  await c.tap('.mobile-tabbar [data-nav-key="more"]');
  await appears(c, MORE);
  await c.tap('.more-drawer [data-nav-key="rewards"]');
  await gone(c, MORE);
  assert.equal(await hash(c), '#rewards');
  await back(c);
  assert.equal(await hash(c), '#wallet');
  await back(c);
  assert.equal(await hash(c), '#overview');
});

phone('Back closes the add-card catalogue and form and keeps the page', async c => {
  await start(c);
  await openManualAdd(c, '.page-heading');
  await appears(c, PICKER);
  await back(c);
  await gone(c, PICKER);
  assert.equal(await hash(c), '#wallet');

  await openManualAdd(c, '.page-heading');
  await appears(c, PICKER);
  await c.tap('.product-picker-modal .product-tile');
  await appears(c, FORM);
  await c.tap('.add-card-modal .add-card-change');
  await appears(c, PICKER);
  await back(c);
  await gone(c, PICKER);
  assert.ok(await c.evaluate(open(FORM)), 'Back from the catalogue returns to the form');
  await back(c);
  await gone(c, FORM);
  assert.equal(await hash(c), '#wallet');
  await back(c);
  assert.equal(await hash(c), '#overview');
});

phone('Back closes a dialog over the card first, then the card', async c => {
  await start(c);
  await openCard(c);
  await c.tap(`${CARD} .card-section-edit .ant-collapse-header`);
  await c.until(`document.querySelector('${CARD} .card-section-edit.ant-collapse-item-active .ant-collapse-body button')`, 'the edit section');
  await c.settle();
  await c.tap(`${CARD} .card-section-edit .ant-collapse-body button`, 'Edit');
  await appears(c, EDIT);
  await back(c);
  await gone(c, EDIT);
  assert.ok(await c.evaluate(open(CARD)), 'the card stays open');
  await back(c);
  await gone(c, CARD);
  assert.equal(await hash(c), '#wallet');
});

const CONFIRM = '.ant-modal-confirm .ant-modal-container';
const cardCount = c => c.evaluate(`JSON.parse(localStorage.getItem('cardybara-wallet-cards-v1')||'[]').length`);
const openRemoveConfirm = async c => {
  await start(c);
  await openCard(c);
  await c.tap(`${CARD} .ant-dropdown-trigger`);
  await c.tap('.ant-dropdown-menu-item-danger');
  await appears(c, '.remove-card-modal .ant-modal-container');
  await c.tap('.remove-card-modal .ant-btn-dangerous');
  await appears(c, CONFIRM);
};

phone('Back closes the remove-card confirm, keeps the card and the open detail (#1290)', async c => {
  await openRemoveConfirm(c);
  await back(c);
  await gone(c, CONFIRM);
  assert.equal(await cardCount(c), 1, 'the card is still in the wallet');
  assert.ok(await c.evaluate(open(CARD)), 'the card detail stays open');
  assert.equal(await hash(c), '#wallet');
  await back(c);
  await gone(c, CARD);
  assert.equal(await hash(c), '#wallet');
  await back(c);
  assert.equal(await hash(c), '#overview');
});

phone('Cancel on the remove-card confirm leaves no extra history entry (#1290)', async c => {
  await openRemoveConfirm(c);
  await c.tap(`${CONFIRM} .ant-btn-default`);
  await gone(c, CONFIRM);
  assert.equal(await cardCount(c), 1);
  await back(c);
  await gone(c, CARD);
  assert.equal(await hash(c), '#wallet');
  await back(c);
  assert.equal(await hash(c), '#overview');
});

phone('the push deep link opens the card; Back closes it and shows the overview', async c => {
  await c.goto('/#card/synthetic-known');
  await appears(c, CARD);
  await back(c);
  await gone(c, CARD);
  assert.equal(await hash(c), '#overview');
});

phone('Back closes the account sheet and keeps the page', async c => {
  await start(c);
  await c.tap('.app-header .account-entry');
  await appears(c, '.account-drawer .ant-drawer-section');
  await back(c);
  await gone(c, '.account-drawer .ant-drawer-section');
  assert.equal(await hash(c), '#wallet');
  await back(c);
  assert.equal(await hash(c), '#overview');
});

// #1257: the Ledger sheet and the credit dialogs on Credits. A fee date makes the synthetic card's ledger and credits appear.
// The wallet summary needs two cards with a ledger.
const CREDIT_CARDS = [...CARDS, {id: 'synthetic-second', bank: 'Chase', name: 'Sapphire Reserve', tail: '2222', currency: 'USD', identitySource: 'manual'}];
const FEE = `localStorage.setItem('cardybara-wallet-cards-v1',${JSON.stringify(JSON.stringify(CREDIT_CARDS))});localStorage.setItem('cardybara-card-edits-v1',${JSON.stringify(JSON.stringify([{cardId: 'synthetic-known', feeDate: {month: 3, day: 15}}, {cardId: 'synthetic-second', feeDate: {month: 8, day: 1}}]))});`;
const LEDGER = '.wallet-ledger-drawer .ant-drawer-section';
const USAGE = '.ant-modal-wrap .ant-modal-container';

phone('Back closes the Ledger sheet and keeps the page; the next Back goes on', async c => {
  await c.goto('/#overview');
  await c.pause(500);
  await c.goto('/#credits');
  await c.until(`document.querySelector('.wallet-ledger-open')`, 'the Ledger button');
  await c.tap('.wallet-ledger-open');
  await appears(c, LEDGER);
  await back(c);
  await gone(c, LEDGER);
  assert.equal(await hash(c), '#credits');
  await back(c);
  assert.notEqual(await hash(c), '#credits');
}, FEE);

phone('Back closes the Record Credit usage dialog and keeps the page', async c => {
  await c.goto('/#credits');
  await c.until(`document.querySelector('.credit-row .more-menu-trigger')`, 'a credit row');
  await c.tap('.credit-row .more-menu-trigger');
  await c.until(`document.querySelector('[data-menu-id$="-amount"]')`, 'the amount item');
  await c.evaluate(`document.querySelector('[data-menu-id$="-amount"]').click()`);
  await appears(c, USAGE);
  await back(c);
  await gone(c, USAGE);
  assert.equal(await hash(c), '#credits');
}, FEE);
