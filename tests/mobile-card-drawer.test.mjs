// #687: the quiet card drawer on a 375x812 phone, in real headless Chrome (dist/web, loopback only, synthetic cards).
// The bill's numbers and the bank link are on top; everything else is in collapsed sections or the header's menu.
import test from 'node:test';
import assert from 'node:assert/strict';
import {PHONE, withPhone} from './helpers/mobile-chrome.mjs';
import {prepareWebTestBuild} from './helpers/web-test-build.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {SCREENS} from '../scripts/density-budgets.mjs';
import {GUIDE_KEY} from '../src/webFirstLaunch.js';

let buildDir;
const chrome = await findChrome().then(() => { buildDir = prepareWebTestBuild(); return withPhone(async () => true, {dir: buildDir}); }, () => false).then(ok => ok || false, err => {
  if (process.env.GITHUB_ACTIONS) throw err;
  console.warn('Chrome found but cannot start here, phone tests skipped: ' + err.message);
  return false;
});
const skip = !chrome && 'no working Chrome on this machine';

const card = (id, name, tail) => ({id, bank: 'Amex US', name, tail, currency: 'USD', identitySource: 'manual'});
const CARDS = [card('synthetic-known', 'The Platinum Card', '1111'), card('synthetic-unknown', 'Synthetic Card', '2222')];
// Mid-month, away from every credit cycle's end: in a cycle's last days the drawer rightly shows a reminder alert, so on
// the real clock this file failed at each month end. Same shifted clock as tests/mobile-credits-one-banner.test.mjs.
const NOW = '2026-11-10T18:00:00Z';
const clock = `(()=>{const Real=Date,shift=${Date.parse(NOW)}-Real.now();
  globalThis.Date=class extends Real{constructor(...a){super(...(a.length?a:[Real.now()+shift]));}static now(){return Real.now()+shift;}};})();`;
const init = clock + `localStorage.setItem('cardybara-language','en-US');localStorage.setItem(${JSON.stringify(GUIDE_KEY)},'1');
if(!localStorage.getItem('cardybara-wallet-cards-v1')){localStorage.setItem('cardybara-wallet-cards-v1',${JSON.stringify(JSON.stringify(CARDS))});
localStorage.setItem('cardybara-card-edits-v1',JSON.stringify([{cardId:'synthetic-known',bill:{statement:120,due:'2031-01-15',at:new Date().toISOString()}}]));}`;
const DRAWER = '.ant-drawer-open .ant-drawer-section';
const SECTIONS = ['type', 'fee', 'ledger', 'source', 'edit'];
const open = c => c.evaluate(`[...document.querySelectorAll('${DRAWER} .card-sections>.ant-collapse-item-active')].map(e=>e.className.match(/card-section-([a-z]+)/)[1])`);
const show = async (c, id) => {
  await c.goto('/#card/' + id);
  await c.until(`document.querySelector('${DRAWER} .card-sections')`, 'the card drawer', 15000);
  await c.pause(600);
};

test('the drawer budget is enforced', () => {
  assert.equal(SCREENS.find(s => s.id === 'drawer').mode, 'enforce');
});

test('key numbers and one bank link on top, everything else collapsed with a summary', {timeout: 90000, skip}, async () => {
  await withPhone(async c => {
    await show(c, 'synthetic-known');
    const numbers = await c.evaluate(`Object.fromEntries([...document.querySelectorAll('${DRAWER} [data-number]')].map(e=>[e.dataset.number,e.innerText]))`);
    assert.match(numbers.due, /2031-01-15/);
    assert.match(numbers.statement, /\$120\.00/);
    assert.doesNotMatch(numbers.minimum, /\d/, 'an unknown minimum is not shown as zero');
    assert.equal(await c.evaluate(`document.querySelectorAll('${DRAWER} .card-bank-link').length`), 1);
    assert.equal(await c.evaluate(`!!document.querySelector('.ant-drawer-open .ant-drawer-footer')`), false);
    assert.deepEqual(await open(c), [], 'a recognised card opens nothing by itself');
    assert.equal(await c.evaluate(`document.querySelectorAll('${DRAWER} .card-section-summary').length`), SECTIONS.length);
    assert.equal(await c.evaluate(`!!document.querySelector('${DRAWER} .ant-alert')`), false);
    for (const id of SECTIONS) {
      await c.tap(`${DRAWER} .card-section-${id} .ant-collapse-header`);
      await c.until(`document.querySelector('${DRAWER} .card-section-${id}.ant-collapse-item-active .ant-collapse-body')`, `the ${id} section`);
      await c.pause(300);
    }
    assert.ok((await c.audit()).scrollWidth <= PHONE.width, 'no horizontal scroll');

    await c.tap('.ant-drawer-header .more-menu-trigger');
    await c.until(`document.querySelector('.ant-dropdown-menu-item-danger')`, 'the header menu');
    const menu = await c.evaluate(`[...document.querySelectorAll('.ant-dropdown-menu-item')].map(e=>e.innerText.trim())`);
    assert.deepEqual(menu, ['Favorite card', 'Hide this card', 'Mark as closed…', 'Remove this card']);
    assert.deepEqual(c.errors, []);
  }, {dir: buildDir, init});
});

test('the card type section opens by itself only while the type is unconfirmed', {timeout: 90000, skip}, async () => {
  await withPhone(async c => {
    await show(c, 'synthetic-unknown');
    assert.deepEqual(await open(c), ['type']);
    assert.ok(await c.evaluate(`!!document.querySelector('${DRAWER} .card-product-choose')`));
    assert.deepEqual(c.errors, []);
  }, {dir: buildDir, init});
});
