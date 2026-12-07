// #741: Credits shows one banner at a time. Two nudges qualify at once on a synthetic one-card wallet (credits near their
// cycle end, and a card-year credit on a card with no fee date): only the higher one is visible, and the fee-date hint
// takes its place once the near-end credits are marked used. Real headless Chrome at 375x812, dist/web, loopback only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {withPhone} from './helpers/mobile-chrome.mjs';
import {prepareWebTestBuild} from './helpers/web-test-build.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {INIT} from '../scripts/density-check.mjs';
import {SCREENS} from '../scripts/density-budgets.mjs';

// Same rule as the other phone tests: skip when Chrome cannot start here, never on GitHub Actions.
let buildDir;
const chrome = await findChrome().then(() => { buildDir = prepareWebTestBuild(); return withPhone(async () => true, {dir: buildDir}); }, err => { if (process.env.GITHUB_ACTIONS) throw err; return false; }).then(ok => ok || false, err => {
  if (process.env.GITHUB_ACTIONS) throw err;
  console.warn('Chrome found but cannot start here, phone tests skipped: ' + err.message);
  return false;
});

// Two days before the end of a calendar month, so the monthly credits are near their cycle end. The density check's
// clock is shifted again; one synthetic card, no fee date.
const DAY = '2026-11-28T18:00:00.000Z';
const CLOCK = `(()=>{const Real=Date,shift=Real.parse(${JSON.stringify(DAY)})-Real.now();
  globalThis.Date=class extends Real{constructor(...a){super(...(a.length?a:[Real.now()+shift]));}static now(){return Real.now()+shift;}};})();`;
const WALLET = [{id: 'synthetic-b', bank: 'Chase', name: 'Sapphire Reserve', tail: '2222', currency: 'USD', identitySource: 'manual'}];
const init = INIT + CLOCK + `localStorage.setItem('cardybara-wallet-cards-v1',${JSON.stringify(JSON.stringify(WALLET))});localStorage.setItem('cardybara-card-edits-v1','[]');`;

const VISIBLE_ALERTS = `[...document.querySelectorAll('.ant-alert')].filter(e=>{const r=e.getBoundingClientRect();if(!(r.width>0&&r.height>0))return false;
  for(let x=e;x&&x!==document.documentElement;x=x.parentElement){const s=getComputedStyle(x);if(s.display==='none'||s.visibility==='hidden')return false;}return true;})`;
const NUDGES = `[...document.querySelectorAll('.credit-manager .nudge-item')].map(n=>n.dataset.nudge)`;
// Not a button still saving the previous mark: a loading antd button swallows the tap, so the press sends no click.
const NEAR_END_ROW = '.credit-row:not(.credit-row-needs-fee):not(.credit-row-off-cycle) .ant-btn-primary:not(.ant-btn-loading)';
const SAVING = `document.querySelector('.credit-manager .ant-btn-loading')`;

test('the density check holds Credits and Rewards to one banner and measures Guide and Catalog', () => {
  const by = id => SCREENS.find(s => s.id === id);
  for (const id of ['credits', 'rewards', 'guide', 'catalog']) {
    assert.equal(by(id)?.mode, 'enforce', id);
    assert.equal(by(id).budget.alerts, 1, id);
  }
  for (const id of ['guide', 'catalog']) assert.equal(by(id).budget.paragraphs, 0, id);
});

test('Credits with two qualifying nudges shows one banner; the next shows once the first is resolved', {timeout: 120000, skip: !chrome && 'no working Chrome on this machine'}, async () => {
  await withPhone(async c => {
    await c.goto('/#credits');
    await c.until(`document.querySelector('.credit-row-needs-fee')`, 'the card-year credit that needs a fee date');
    await c.until(`document.querySelector('.credit-manager .nudge-item[data-nudge="overdue"] .ant-alert')`, 'the near-end banner');
    assert.deepEqual(await c.evaluate(NUDGES), ['overdue', 'unjudged'], 'both nudges qualify');
    assert.equal(await c.evaluate(`${VISIBLE_ALERTS}.length`), 1, 'one banner visible');
    assert.ok(await c.evaluate(`${VISIBLE_ALERTS}[0].closest('[data-nudge]').dataset.nudge==='overdue'`), 'the higher one shows');

    // Resolve the near-end credits one by one: mark the first open row used (the near-end ones sort first); each mark
    // lowers the banner's count until it goes.
    const OVERDUE = `document.querySelector('.credit-manager [data-nudge="overdue"]')?.innerText||''`;
    for (let i = 0; i < 10 && await c.evaluate(OVERDUE); i++) {
      const before = await c.evaluate(OVERDUE);
      await c.tap(NEAR_END_ROW);
      await c.until(`(${OVERDUE})!==${JSON.stringify(before)}`, 'the credit marked used');
      // The banner can change before the row's save settles (CI run 47572522454: the next tap pressed a button that
      // was still loading and got no click). Wait until nothing is saving before the next tap.
      await c.until(`!${SAVING}`, 'the mark saved');
    }
    await c.until(`!document.querySelector('.credit-manager [data-nudge="overdue"]')`, 'the near-end banner resolved');
    await c.until(`${VISIBLE_ALERTS}.length===1&&${VISIBLE_ALERTS}[0].matches('.fee-date-hint')`, 'the fee-date hint in its place');
  }, {dir: buildDir, init});
});
