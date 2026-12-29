// #1217: mark a card closed with a date, the closed group in the wallet, edit the dates, reopen, and the remove flow that
// offers "mark closed". Pure patch rules first, then the real wallet at phone width in headless Chrome (synthetic cards).
import test from 'node:test';
import assert from 'node:assert/strict';
import {withPhone} from './helpers/mobile-chrome.mjs';
import {prepareWebTestBuild} from './helpers/web-test-build.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {GUIDE_KEY} from '../src/webFirstLaunch.js';
import {closePatch, datesPatch} from '../src/closedCardForm.js';
import {withCardEdit} from '../src/cardEdits.js';
import {heldCards} from '../src/heldCards.js';

test('closing patches carry the closing day, or none when it is not remembered, and only dates the card lacks', () => {
  const card = {id: 'x'};
  assert.deepEqual(closePatch(card, {closedOn: '2026-03-04'}), {closed: {on: '2026-03-04'}});
  assert.deepEqual(closePatch(card, {closedOn: '2026-03-04', unknown: true}), {closed: {on: null}});
  assert.deepEqual(closePatch(card, {closedOn: '2026-03-04', openedOn: '2020-01-02', bonusOn: '2020-04-01'}), {closed: {on: '2026-03-04'}, openedOn: '2020-01-02', bonusOn: '2020-04-01'});
  assert.deepEqual(closePatch({id: 'x', openedOn: '2019-05-05'}, {closedOn: '2026-03-04', openedOn: '2020-01-02'}), {closed: {on: '2026-03-04'}});
  assert.deepEqual(datesPatch({id: 'x', closed: {on: '2026-03-04'}}, {closedOn: '2026-03-05', openedOn: '2020-01-02'}), {closed: {on: '2026-03-05'}, openedOn: '2020-01-02'});
  assert.deepEqual(datesPatch({id: 'x', openedOn: '2020-01-02'}, {openedOn: ''}), {openedOn: null}, 'an empty field clears it; an open card gets no closed patch');
});

test('close, edit the day, reopen: the card leaves the held cards and comes back', () => {
  const card = {id: 'x', bank: 'Chase', name: 'Synthetic'};
  const today = '2026-12-20';
  let edits = withCardEdit([], card, closePatch(card, {closedOn: '2026-03-04'}), {today});
  assert.deepEqual(edits[0].closed, {on: '2026-03-04'});
  edits = withCardEdit(edits, card, datesPatch({...card, closed: {on: '2026-03-04'}}, {closedOn: '2026-03-05'}), {today});
  assert.deepEqual(edits[0].closed, {on: '2026-03-05'});
  assert.throws(() => withCardEdit(edits, card, {closed: {on: '2027-01-01'}}, {today}), /invalid_card_closed/);
  assert.deepEqual(heldCards([{...card, closed: edits[0].closed}]), []);
  edits = withCardEdit(edits, card, {closed: null}, {today});
  assert.deepEqual(edits, []);
});

let buildDir;
const chrome = await findChrome().then(() => { buildDir = prepareWebTestBuild(); return withPhone(async () => true, {dir: buildDir}); }, () => false).then(ok => ok || false, err => {
  if (process.env.GITHUB_ACTIONS) throw err;
  console.warn('Chrome found but cannot start here, phone tests skipped: ' + err.message);
  return false;
});
const skip = !chrome && 'no working Chrome on this machine';

const card = (id, bank, name, tail) => ({id, bank, name, tail, currency: 'USD', identitySource: 'manual'});
const CARDS = [card('synthetic-a', 'Amex US', 'The Platinum Card', '1111'), card('synthetic-b', 'Chase', 'Sapphire Reserve', '2222')];
const set = (key, value) => `localStorage.setItem(${JSON.stringify(key)},${JSON.stringify(value)});`;
const INIT = `if(!sessionStorage.getItem('seeded')){sessionStorage.setItem('seeded','1');` + set('cardybara-language', 'en-US') + set(GUIDE_KEY, '1')
  + set('cardybara-wallet-cards-v1', JSON.stringify(CARDS)) + '}';
const ITEM = key => `.ant-dropdown:not(.ant-dropdown-hidden) .ant-dropdown-menu-item[data-menu-id$="-${key}"]`;
const TILE = tail => `[...document.querySelectorAll('.wallet-card')].find(e=>e.innerText.includes('${tail}'))`;
const edits = c => c.evaluate(`JSON.parse(localStorage.getItem('cardybara-card-edits-v1')||'[]')`);

test('mark closed with a date, see it in the closed group, edit the date, reopen, and remove offers "mark closed"', {timeout: 120000, skip}, async () => {
  await withPhone(async c => {
    await c.goto('/#wallet');
    await c.until(`document.querySelectorAll('.wallet-card').length===2`, 'two tiles');
    // The unit is there for screen readers only: "2 cards" beside the heading would wrap it on a phone (docs/UI.md).
    const heldCount = () => c.evaluate(`document.querySelector('.section-count').textContent.trim()`);
    assert.equal(await heldCount(), '2 cards');
    assert.ok(await c.evaluate(`document.querySelector('.section-count span').getBoundingClientRect().width<=1`), 'the unit takes no room');

    // Open the card and mark it closed from the detail menu, on a day typed in.
    await c.evaluate(`(${TILE('1111')}).scrollIntoView({block:'center',behavior:'instant'})`);
    await c.tap('.wallet-card .card-title');
    await c.until(`document.querySelector('.ant-drawer-open')`, 'the card detail');
    await c.tap('.ant-drawer-header .more-menu-trigger');
    await c.until(`document.querySelector('${ITEM('close')}')`, 'the detail menu');
    assert.match(await c.evaluate(`document.querySelector('${ITEM('close')}').innerText`), /Mark as closed/);
    await c.tap(ITEM('close'));
    await c.until(`document.querySelector('.close-card-modal')`, 'the close form');
    assert.match(await c.evaluate(`document.querySelector('#closedOn').value`), /^\d{4}-\d{2}-\d{2}$/, 'the day defaults to today');
    await c.setValue('#closedOn', '2026-03-04');
    await c.setValue('#openedOn', '2021-02-01');
    await c.tap('.close-card-modal .ant-btn-primary');
    await c.until(`document.querySelector('.closed-card-notice')`, 'the closed notice in the detail');
    assert.match(await c.evaluate(`document.querySelector('.closed-card-notice').innerText`), /Closed · 2026-03-04/);
    const row = (await edits(c))[0];
    assert.deepEqual([row.closed, row.openedOn], [{on: '2026-03-04'}, '2021-02-01']);

    // Out of the totals and into the closed group, with its date.
    await c.tap('.ant-drawer-open .ant-drawer-close');
    await c.until(`!document.querySelector('.ant-drawer-open')`, 'the drawer closed');
    assert.equal(await heldCount(), '1 cards');
    await c.until(`document.querySelector('.closed-cards')`, 'the closed group');
    assert.equal(await c.evaluate(`document.querySelectorAll('.wallet-card').length`), 1, 'the group is collapsed');
    await c.tap('.closed-cards .ant-collapse-header');
    await c.until(`document.querySelectorAll('.wallet-card').length===2`, 'the closed tile');
    assert.match(await c.evaluate(`document.querySelector('.closed-cards .wallet-card').innerText`), /Closed · 2026-03-04/);

    // Edit the date in the card editor, then reopen from the notice.
    await c.tap('.closed-cards .wallet-card .card-title');
    await c.until(`document.querySelector('.closed-card-notice')`, 'the closed card detail');
    await c.tap('.ant-drawer-open .card-sections .ant-collapse-item:last-child .ant-collapse-header');
    await c.tap('.card-edit-section .ant-descriptions-header .ant-btn');
    await c.until(`document.querySelector('.card-edit-modal #closedOn')`, 'the editor with the closing date');
    assert.ok(await c.evaluate(`!!document.querySelector('.card-edit-modal #openedOn')&&!!document.querySelector('.card-edit-modal #bonusOn')`), 'opening and bonus dates');
    await c.setValue('.card-edit-modal #closedOn', '2026-03-05');
    await c.setValue('.card-edit-modal #bonusOn', '2021-05-01');
    await c.tap('.card-edit-modal .ant-btn-primary');
    await c.until(`document.querySelector('.closed-card-notice')?.innerText.includes('2026-03-05')`, 'the edited day');
    assert.equal((await edits(c))[0].bonusOn, '2021-05-01');
    await c.tap('.closed-card-notice .ant-btn');
    await c.until(`!document.querySelector('.closed-card-notice')`, 'reopened');
    assert.equal((await edits(c))[0].closed, undefined);
    assert.equal((await edits(c))[0].openedOn, '2021-02-01', 'the dates stay');
    await c.tap('.ant-drawer-open .ant-drawer-close');
    await c.until(`!document.querySelector('.ant-drawer-open')&&!document.querySelector('.closed-cards')`, 'the group is gone');
    assert.equal(await heldCount(), '2 cards');

    // Remove asks first whether to keep the record as a closed card; the three states are explained once each.
    await c.tap('.wallet-card .card-title');
    await c.until(`document.querySelector('.ant-drawer-open')`, 'a card detail');
    await c.tap('.ant-drawer-header .more-menu-trigger');
    await c.until(`document.querySelector('${ITEM('remove')}')`, 'the detail menu');
    await c.tap(ITEM('remove'));
    await c.until(`document.querySelector('.remove-card-modal')`, 'the remove question');
    const text = await c.evaluate(`document.querySelector('.remove-card-modal').innerText`);
    for (const word of ['Hidden:', 'Closed:', 'Removed:']) assert.equal(text.split(word).length, 2, word);
    await c.tap('.remove-card-modal .ant-btn-primary');
    await c.until(`document.querySelector('.close-card-modal')`, 'the close form from the remove question');
    assert.equal((await edits(c)).filter(e => e.closed).length, 0);
    assert.deepEqual(c.errors, []);
  }, {dir: buildDir, init: INIT});
});
