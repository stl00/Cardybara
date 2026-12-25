// #1363 (epic #1356): public campaigns on the Offers screen. Pure rules first (matching held cards, ended, not held, order,
// filters, coverage), then the real PWA in headless Chrome at phone and desktop width on a synthetic wallet of manual-only HK
// cards with no connector. Browser part runs in `npm run test:web`.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {withPhone} from './helpers/mobile-chrome.mjs';
import {prepareWebTestBuild} from './helpers/web-test-build.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {GUIDE_KEY} from '../src/webFirstLaunch.js';
import {campaignModel, coverage, campaignLang} from '../src/campaignOffers.js';

const t3 = s => ({'zh-Hans': s, 'zh-Hant': s, en: s});
const camp = (id, o = {}) => ({
  id, issuer: 'HSBC HK', status: 'published', title: t3(id), summary: t3(id), merchant: 'Synthetic Shop', productIds: ['hsbc-hk-hk-red-credit-card'], issuerWide: null,
  reward: {form: 'cash-rebate', cap: 100, currency: 'HKD'}, minSpend: {kind: 'none'},
  registration: {status: 'not-required', url: null, opensAt: null, closesAt: null, statedQuota: null},
  validFrom: '2026-12-01', validThrough: '2027-03-31', stackable: 'unknown', cardholders: 'unknown',
  sourceUrl: 'https://x.test/a', termsUrl: null, firstSeenAt: '2026-12-01', checkedAt: '2026-12-20', quotes: [], ...o
});
const NOW = '2026-12-25T04:00:00Z';
const RED = {id: 'hk-red', bank: 'HSBC HK', region: 'HK', name: 'HSBC Red Credit Card', tail: '1111'};
const ids = m => m.rows.map(r => r.campaign.id);
const list = [
  camp('later', {validThrough: '2027-03-31'}),
  camp('ending', {validThrough: '2026-12-28'}),
  camp('reg-closing', {registration: {status: 'required', url: 'https://x.test/r', opensAt: null, closesAt: '2026-12-29', statedQuota: null}}),
  camp('ended', {validThrough: '2026-12-24'}),
  camp('withdrawn', {status: 'withdrawn'}),
  camp('other-card', {productIds: ['hsbc-hk-hk-easy-credit-card']}),
  camp('boc', {issuer: 'BOC HK', productIds: null}),
  camp('reg-open', {registration: {status: 'required', url: null, opensAt: null, closesAt: null, statedQuota: null}}),
];

test('held card matches; ended, withdrawn and not-held campaigns are hidden by default; order is registration, ending soon, rest', () => {
  const m = campaignModel({campaigns: list, cards: [RED], now: NOW});
  assert.deepEqual(ids(m), ['reg-closing', 'ending', 'later', 'reg-open']);
  assert.equal(m.hidden, 2, 'other-card and boc are not for a held card');
  assert.ok(!ids(m).includes('ended') && !ids(m).includes('withdrawn'));
});
test('a campaign for a card not held shows only when asked, and never an ended one', () => {
  const m = campaignModel({campaigns: list, cards: [RED], now: NOW, showNotHeld: true});
  assert.ok(ids(m).includes('other-card') && ids(m).includes('boc') && !ids(m).includes('ended'));
  assert.equal(m.rows.find(r => r.campaign.id === 'other-card').fit, 'none');
});
test('an issuer-wide campaign with no card scope asks the user to check, never a match', () => {
  const m = campaignModel({campaigns: list, cards: [RED, {id: 'boc1', bank: 'BOC HK', region: 'HK', name: 'BOC Cheers Visa Infinite Card', tail: '2222'}], now: NOW});
  assert.equal(m.rows.find(r => r.campaign.id === 'boc').fit, 'check-eligibility');
  assert.equal(m.rows.find(r => r.campaign.id === 'later').fit, 'match');
});
test('filters: card, needs registration, ending soon', () => {
  assert.deepEqual(ids(campaignModel({campaigns: list, cards: [RED], now: NOW, needsRegistration: true})), ['reg-closing', 'reg-open']);
  assert.deepEqual(ids(campaignModel({campaigns: list, cards: [RED], now: NOW, soonOnly: true})), ['reg-closing', 'ending']);
  assert.deepEqual(ids(campaignModel({campaigns: list, cards: [RED], now: NOW, card: 'nope'})), []);
});
test('the Hong Kong day decides when a campaign ends', () => {
  const c = [camp('x', {validThrough: '2026-12-31'})];
  assert.equal(campaignModel({campaigns: c, cards: [RED], now: '2026-12-31T15:59:59Z'}).rows.length, 1);
  assert.equal(campaignModel({campaigns: c, cards: [RED], now: '2026-12-31T16:00:00Z'}).rows.length, 0);
});
test('a wallet with no matching card has no campaign rows (US wallets unchanged)', () => {
  assert.deepEqual(ids(campaignModel({campaigns: list, cards: [{id: 'us', bank: 'Chase', region: 'US', name: 'Sapphire Reserve', tail: '3333'}], now: NOW})), []);
});
test('coverage tells not covered from covered and flags an unreadable source', () => {
  const sources = {sources: [{issuer: 'HSBC HK', lastRead: {}}, {issuer: 'BOC HK', lastRead: {unreadable: true}}]};
  assert.deepEqual(coverage({cards: [RED, {bank: 'SC HK'}, {bank: 'BOC HK'}], sources}), [
    {issuer: 'HSBC HK', covered: true, incomplete: false}, {issuer: 'SC HK', covered: false, incomplete: false}, {issuer: 'BOC HK', covered: true, incomplete: true}]);
  assert.equal(campaignLang('en-US'), 'en');
});

let buildDir;
const chrome = await findChrome().then(() => { buildDir = prepareWebTestBuild(); return withPhone(async () => true, {dir: buildDir}); }, () => false).then(ok => ok || false, err => {
  if (process.env.GITHUB_ACTIONS) throw err;
  console.warn('Chrome found but cannot start here, campaign screen tests skipped: ' + err.message);
  return false;
});
const skip = !chrome && 'no working Chrome on this machine';
const set = (key, value) => `localStorage.setItem(${JSON.stringify(key)},${JSON.stringify(value)});`;
const init = (cards, lang = 'en-US') => `if(!sessionStorage.getItem('seeded')){sessionStorage.setItem('seeded','1');` + set('cardybara-language', lang) + set(GUIDE_KEY, '1')
  + set('cardybara-wallet-cards-v1', JSON.stringify(cards.map(c => ({...c, currency: c.region === 'HK' ? 'HKD' : 'USD', identitySource: 'manual'})))) + '}';
const text = c => c.evaluate(`document.querySelector('.app-content').innerText`);
const DESKTOP = {viewport: {width: 1280, height: 900}, mobile: false};
const real = JSON.parse(readFileSync(new URL('../src/data/campaigns/hk.json', import.meta.url), 'utf8')).campaigns;
const expected = campaignModel({campaigns: real, cards: [RED], now: new Date()});

for (const [name, opts] of [['phone', {}], ['desktop', DESKTOP]]) {
  test(`${name}: manual-only HK wallet sees public campaigns without the connector; ended and not-held ones stay hidden`, {timeout: 120000, skip}, async () => {
    await withPhone(async c => {
      await c.goto('/#offers');
      await c.until(`document.querySelector('[data-offers-section="public"]')`, 'the public section');
      await c.until(`document.querySelector('[data-campaign-row],[data-campaigns-empty]')`, 'campaigns loaded');
      const shown = await c.evaluate(`[...document.querySelectorAll('[data-campaign-row]')].map(e=>e.dataset.campaignRow)`);
      assert.deepEqual(shown, expected.rows.map(r => r.campaign.id), 'exactly the live campaigns for the held card, in order');
      assert.ok(expected.rows.length > 0 || await c.evaluate(`!!document.querySelector('[data-campaigns-empty]')`));
      const body = await text(c);
      assert.match(body, /Public campaigns/);
      assert.match(body, /Read from your bank/);
      if (shown.length) {
        assert.match(body, /Public campaign, checked on \d{4}-\d{2}-\d{2}/);
        assert.match(body, /quota may already be full/);
        assert.equal(await c.evaluate(`document.querySelectorAll('[data-campaign-row] a[target="_blank"]').length`), shown.length);
        assert.equal(await c.evaluate(`document.querySelectorAll('[data-campaign-fit="none"]').length`), 0, 'no campaign for a card not held');
      }
      // Turn on "cards I do not hold": more rows, flagged as not held.
      await c.evaluate(`[...document.querySelectorAll('.ant-checkbox-wrapper')].find(e=>/do not hold/.test(e.innerText)).click()`);
      const more = campaignModel({campaigns: real, cards: [RED], now: new Date(), showNotHeld: true});
      await c.until(`document.querySelectorAll('[data-campaign-row]').length===${more.rows.length}`, 'not-held campaigns shown');
      assert.deepEqual(c.errors, []);
    }, {dir: buildDir, init: init([RED]), ...opts});
  });
}

test('a US wallet shows no public campaigns and keeps its old empty state; Traditional Chinese labels', {timeout: 120000, skip}, async () => {
  await withPhone(async c => {
    await c.goto('/#offers');
    await c.until(`document.querySelector('[data-offers-empty]')`, 'the old empty state');
    assert.equal(await c.evaluate(`!!document.querySelector('[data-offers-section]')`), false);
  }, {dir: buildDir, init: init([{id: 'us1', bank: 'Chase', region: 'US', name: 'Chase Sapphire Reserve', tail: '3333'}])});
  await withPhone(async c => {
    await c.goto('/#offers');
    await c.until(`document.querySelector('[data-offers-section="public"]')`, 'the public section');
    assert.match(await text(c), /公開活動/);
  }, {dir: buildDir, init: init([RED], 'zh-TW'), ...DESKTOP});
});
