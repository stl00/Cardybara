// #688: Rewards, Guide and Catalog show no always-on paragraph; the explanations sit behind an ⓘ or a collapsed section.
// The whole page is checked, not only the first viewport the density check counts. Synthetic wallet, loopback only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {PHONE, withPhone} from './helpers/mobile-chrome.mjs';
import {prepareWebTestBuild} from './helpers/web-test-build.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {INIT} from '../scripts/density-check.mjs';
import {PARAGRAPH_CHARS, SCREENS} from '../scripts/density-budgets.mjs';

// Same rule as the other phone tests: skip when Chrome cannot start here, never on GitHub Actions.
let buildDir;
const chrome = await findChrome().then(() => { buildDir = prepareWebTestBuild(); return withPhone(async () => true, {dir: buildDir}); }, err => { if (process.env.GITHUB_ACTIONS) throw err; return false; }).then(ok => ok || false, err => {
  if (process.env.GITHUB_ACTIONS) throw err;
  console.warn('Chrome found but cannot start here, phone tests skipped: ' + err.message);
  return false;
});
const options = {timeout: 120000, skip: !chrome && 'no working Chrome on this machine'};
const PARAGRAPHS = `[...document.querySelectorAll('.ant-layout-content .ant-typography-secondary')].filter(e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);
  return r.width>0&&r.height>0&&s.visibility!=='hidden'&&!e.closest('[aria-hidden="true"],[inert],.ant-table,.ant-collapse-panel')&&(e.tagName==='DIV'||e.innerText.trim().length>=${PARAGRAPH_CHARS});}).map(e=>e.innerText)`;

test('the density check enforces zero paragraphs on Rewards', () => {
  const rewards = SCREENS.find(s => s.id === 'rewards');
  assert.equal(rewards.mode, 'enforce');
  assert.equal(rewards.budget.paragraphs, 0);
});

test('Rewards, Guide and Catalog have no always-on paragraph, and the explanations are one tap away', options, async () => {
  await withPhone(async c => {
    for (const [page, ready] of [['rewards', '.partner-table'], ['guide', '.guide-details'], ['catalog', '.catalog-product']]) {
      await c.goto('/#' + page);
      await c.until(`document.querySelector('${ready}')`, page);
      await c.pause(500);
      assert.deepEqual(await c.evaluate(PARAGRAPHS), [], page);
      assert.ok(await c.evaluate(`!!document.querySelector('.page-heading .info-tip')`), page + ' heading ⓘ');
      assert.ok(await c.evaluate(`document.documentElement.scrollWidth<=${PHONE.width}`), page + ' horizontal scroll');
      if (page === 'rewards') {
        const text = await c.text();
        assert.match(text, /Transfers are usually final/);
        assert.doesNotMatch(text, /points cannot be returned afterwards/);
        assert.equal(await c.evaluate(`document.querySelector('.partner-table thead tr').querySelectorAll('th:not(.ant-table-row-expand-icon-cell)').length`), 3, 'three columns on a phone');
        assert.doesNotMatch(await c.evaluate(`document.querySelector('.partner-table').innerText`), /Transfer time/);
        await c.tap('.partner-table tbody tr.ant-table-row td:nth-child(3)');
        await c.until(`document.querySelector('.partner-table .ant-table-expanded-row')?.innerText.includes('Transfer time')`, 'the other columns on expand');
      }
      if (page === 'guide') {
        assert.doesNotMatch(await c.text(), /Reward\+ has app-only functions/);
        assert.equal(await c.evaluate(`document.querySelectorAll('.guide-details .ant-collapse-item-active').length`), 0, 'Details starts closed');
        // #741: opened, the programme caveat is one line with its explanation behind an ⓘ, not a warning banner.
        await c.tap('.guide-details .ant-collapse-header');
        await c.until(`document.querySelector('.guide-details .guide-hsbc-caveat .info-tip')`, 'the caveat with its ⓘ');
        assert.equal(await c.evaluate(`document.querySelectorAll('.guide-details .ant-alert').length`), 0, 'no banner in Details');
        assert.match(await c.evaluate(`document.querySelector('.guide-hsbc-caveat').innerText`), /Reward\+ has app-only functions/);
        assert.doesNotMatch(await c.evaluate(`document.querySelector('.guide-details').innerText`), /Official-rule review only/);
      }
    }
  }, {dir: buildDir, init: INIT});
});
