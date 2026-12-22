// #1124 (epic #1113): the Offers screen. Pure rules first (read state, ending soon, grouping, filters), then the real PWA in
// headless Chrome at phone and desktop width, on a fixture wallet of synthetic cards and offers. Browser part runs in `npm run test:web`.
import test from 'node:test';
import assert from 'node:assert/strict';
import {withPhone} from './helpers/mobile-chrome.mjs';
import {prepareWebTestBuild} from './helpers/web-test-build.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {GUIDE_KEY} from '../src/webFirstLaunch.js';
import {OFFER_READINGS_KEY, cleanOfferReadings} from '../src/offerReadings.js';
import {daysLeft, endingSoon, ended, readState, offersModel} from '../src/offersModel.js';
import {walletDay} from '../src/personalBenefits.js';
import {NAV} from '../src/navigation.js';

const TODAY = '2026-12-20';
const plus = n => new Date(Date.parse(TODAY + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const READ = '2026-12-19T15:00:00Z', LATER = '2026-12-20T09:00:00Z', NEVER = '1970-01-01T00:00Z';
const row = (merchant, valueText, status, endDate, readAt = READ) => ({merchant, valueText, status, endDate, readAt, source: 'connector'});
const entry = (card, offers, readAt = READ, bank = 'Amex US') => ({bank, card, readAt, offers});
const CARDS = [
  {id: 'card-a', bank: 'Amex US', name: 'Synthetic Gold', tail: '1111'},
  {id: 'card-b', bank: 'Chase', name: 'Synthetic Sapphire', tail: '2222'},
  {id: 'card-c', bank: 'Citi US', name: 'Synthetic Double', tail: '3333'},
];
const readings = d => cleanOfferReadings({schema: 1, cards: [
  entry('card-a', [row('Synthetic Cafe', '10% back', 'added', plus(3)), row('Synthetic Cafe', '$5 back', 'available', plus(60)), row('Synthetic Books', '5% back', 'available', null), row('Synthetic Old', '2% back', 'added', plus(-2))]),
  entry('card-b', [row('Synthetic Cafe', '8% back', 'available', plus(10), LATER)], NEVER, 'Chase'),
  ...(d ? [] : []),
]});

test('days left, ending soon and ended count whole wallet days', () => {
  assert.equal(daysLeft(plus(0), TODAY), 0);
  assert.equal(daysLeft(plus(3), TODAY), 3);
  assert.equal(daysLeft(plus(-1), TODAY), -1);
  assert.equal(daysLeft(null, TODAY), null);
  assert.ok(endingSoon(plus(0), TODAY) && endingSoon(plus(14), TODAY));
  assert.ok(!endingSoon(plus(15), TODAY) && !endingSoon(plus(-1), TODAY) && !endingSoon(null, TODAY));
  assert.ok(ended(plus(-1), TODAY) && !ended(plus(0), TODAY) && !ended(null, TODAY));
});

test('read state: never, partial (also when only partial reads exist) and complete', () => {
  assert.deepEqual(readState(undefined), {state: 'never', at: null});
  assert.deepEqual(readState(entry('x', [row('A', '1%', 'added', null)])), {state: 'complete', at: READ});
  assert.deepEqual(readState(entry('x', [row('A', '1%', 'added', null, LATER)])), {state: 'partial', at: LATER}, 'a row newer than the complete read');
  assert.deepEqual(readState(entry('x', [row('A', '1%', 'added', null, LATER)], NEVER)), {state: 'partial', at: LATER}, 'no complete read yet');
  assert.deepEqual(readState(entry('x', [], READ)), {state: 'complete', at: READ}, 'a complete read that lists none is an answer');
});

test('offers are grouped by merchant across cards, ended ones last, only held cards shown', () => {
  const m = offersModel({readings: readings(), cards: CARDS, today: TODAY});
  assert.deepEqual(m.groups.map(g => g.merchant), ['Synthetic Books', 'Synthetic Cafe', 'Synthetic Old']);
  const cafe = m.groups.find(g => g.merchant === 'Synthetic Cafe');
  assert.deepEqual(cafe.rows.map(r => [r.cardId, r.valueText, r.status]), [['card-a', '10% back', 'added'], ['card-b', '8% back', 'available'], ['card-a', '$5 back', 'available']]);
  assert.equal(m.groups.at(-1).rows[0].ended, true);
  assert.deepEqual(m.cardsState.map(s => [s.card.id, s.state]), [['card-a', 'complete'], ['card-b', 'partial'], ['card-c', 'never']]);
  const held = offersModel({readings: readings(), cards: CARDS.slice(0, 1), today: TODAY});
  assert.equal(held.total, 4);
  assert.equal(offersModel({readings: readings(), cards: [], today: TODAY}).cardsState.length, 0);
});

test('filters: by card and ending soon', () => {
  const byCard = offersModel({readings: readings(), cards: CARDS, today: TODAY, card: 'card-b'});
  assert.deepEqual(byCard.groups.flatMap(g => g.rows.map(r => r.valueText)), ['8% back']);
  const soon = offersModel({readings: readings(), cards: CARDS, today: TODAY, soonOnly: true});
  assert.deepEqual(soon.groups.flatMap(g => g.rows.map(r => r.valueText)).toSorted(), ['10% back', '8% back']);
  assert.equal(soon.soon, 2);
  assert.equal(soon.total, 5, 'the totals ignore the filters');
});

test('the Offers page is one of the more pages', () => {
  assert.ok(NAV.more.some(i => i.key === 'offers'));
});

let buildDir;
const chrome = await findChrome().then(() => { buildDir = prepareWebTestBuild(); return withPhone(async () => true, {dir: buildDir}); }, () => false).then(ok => ok || false, err => {
  if (process.env.GITHUB_ACTIONS) throw err;
  console.warn('Chrome found but cannot start here, offers screen tests skipped: ' + err.message);
  return false;
});
const skip = !chrome && 'no working Chrome on this machine';

const set = (key, value) => `localStorage.setItem(${JSON.stringify(key)},${JSON.stringify(value)});`;
const init = ({cards = CARDS, offers = null, lang = 'en-US'} = {}) => `if(!sessionStorage.getItem('seeded')){sessionStorage.setItem('seeded','1');` + set('cardybara-language', lang) + set(GUIDE_KEY, '1')
  + set('cardybara-wallet-cards-v1', JSON.stringify(cards.map(c => ({...c, currency: 'USD', identitySource: 'manual'}))))
  + (offers ? set(OFFER_READINGS_KEY, JSON.stringify(offers)) : '') + '}';
const text = c => c.evaluate(`document.querySelector('.app-content').innerText`);
const DESKTOP = {viewport: {width: 1280, height: 900}, mobile: false};

// Real dates: the page uses today's wallet day, so the fixture is built from it.
const live = () => {
  const today = walletDay(), p = n => new Date(Date.parse(today + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10), now = new Date().toISOString();
  return {schema: 1, cards: [
    entry('card-a', [row('Synthetic Cafe', '10% back', 'added', p(3), now), row('Synthetic Cafe', '$5 back', 'available', p(60), now), row('Synthetic Books', '5% back', 'available', null, now)], now),
    entry('card-b', [row('Synthetic Cafe', '8% back', 'available', p(10), now)], NEVER, 'Chase'),
  ]};
};

for (const [name, opts] of [['phone', {}], ['desktop', DESKTOP]]) {
  test(`${name}: offers across cards with status, end date, read date, filters, partial and never-read notes`, {timeout: 120000, skip}, async () => {
    await withPhone(async c => {
      await c.goto('/#offers');
      await c.until(`document.querySelector('[data-offer-merchant]')`, 'the offers');
      const body = await text(c);
      for (const word of ['Synthetic Cafe', 'Synthetic Books', '10% back', '$5 back', '8% back', 'Added', 'Not added', 'Ending soon', 'Read ']) assert.ok(body.includes(word), word);
      assert.equal(await c.evaluate(`document.querySelectorAll('[data-offer-merchant="synthetic cafe"] [data-offer-row]').length`), 3, 'one merchant, three offers on two cards');
      assert.match(body, /Ends \d{4}-\d{2}-\d{2}/);
      assert.match(body, /No end date listed/);
      assert.equal(await c.evaluate(`document.querySelectorAll('[data-offers-note="partial"]').length`), 1);
      assert.match(await c.evaluate(`document.querySelector('[data-offers-note="partial"]').innerText`), /Synthetic Sapphire · 2222: only part of the offers were read/);
      assert.match(await c.evaluate(`document.querySelector('[data-offers-note="never"]').innerText`), /Synthetic Double/);
      // An available offer links to the bank's page and opens in a new tab; an added one has no link.
      const links = await c.evaluate(`[...document.querySelectorAll('[data-offer-row="available"] a')].map(a=>a.getAttribute('target')+' '+/^https:/.test(a.href))`);
      assert.equal(links.length, 3);
      assert.ok(links.every(l => l === '_blank true'));
      assert.equal(await c.evaluate(`document.querySelectorAll('[data-offer-row="added"] a').length`), 0);
      // Ending soon.
      await c.tap('.ant-segmented-item:nth-child(2)');
      await c.until(`document.querySelectorAll('[data-offer-row]').length===2`, 'the ending-soon offers');
      assert.ok(!(await text(c)).includes('Synthetic Books'));
      await c.tap('.ant-segmented-item:nth-child(1)');
      await c.until(`document.querySelectorAll('[data-offer-row]').length===4`, 'all offers again');
      assert.deepEqual(c.errors, []);
    }, {dir: buildDir, init: init({offers: live()}), ...opts});
  });
}

test('empty states: never read with no connector, no cards and Traditional Chinese', {timeout: 120000, skip}, async () => {
  await withPhone(async c => {
    await c.goto('/#offers');
    await c.until(`document.querySelector('[data-offers-empty]')`, 'the empty state');
    assert.equal(await c.evaluate(`document.querySelector('[data-offers-empty]').dataset.offersEmpty`), 'never-read', 'the web wallet can point to the connector');
    assert.match(await text(c), /No card offers have been read yet/);
    assert.deepEqual(c.errors, []);
  }, {dir: buildDir, init: init({offers: null})});
  await withPhone(async c => {
    await c.goto('/#offers');
    await c.until(`document.querySelector('[data-offers-empty]')`, 'the empty state');
    assert.equal(await c.evaluate(`document.querySelector('[data-offers-empty]').dataset.offersEmpty`), 'never-read');
    assert.match(await text(c), /No card offers have been read yet/);
  }, {dir: buildDir, init: init({offers: null}), ...DESKTOP});
  await withPhone(async c => {
    await c.goto('/#offers');
    await c.until(`document.querySelector('.ant-empty')`, 'the empty wallet');
    assert.match(await text(c), /no cards in the wallet/);
  }, {dir: buildDir, init: init({cards: []}), ...DESKTOP});
  await withPhone(async c => {
    await c.goto('/#offers');
    await c.until(`document.querySelector('[data-offer-merchant]')`, 'the offers in Traditional Chinese');
    assert.match(await text(c), /即將結束|已添加|未添加/);
  }, {dir: buildDir, init: init({offers: live(), lang: 'zh-TW'}), ...DESKTOP});
});
