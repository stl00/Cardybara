// #1374: marking a credit used from the card detail (CreditManager onPage) still updates the Benefits page and the Overview.
// The card detail's Used button calls the same PersonalProvider `mark` (appendBenefitEvent, then readBenefitEvents) as the Credits
// page and the Overview, and every screen derives its counts from those events, so this test marks through the store and reads each
// screen's view. Synthetic cards only.
import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import {readFileSync} from 'node:fs';
import {cardProducts} from '../src/productCatalog.js';
import {benefitProfiles} from '../src/benefitRules.js';
import {newWalletCard} from '../src/walletRegistry.js';
import {creditTasks, walletDay, taskStatus} from '../src/personalBenefits.js';
import {creditView} from '../src/creditView.js';
import {appendBenefitEvent, readBenefitEvents} from '../src/personalStore.js';

globalThis.window = new EventTarget();
const day = walletDay();
const mk = (id, i) => ({...newWalletCard({bank: cardProducts.find(p => p.id === id).bank, name: 'Synthetic ' + i, tail: String(1000 + i)}, 'manual-' + i), productId: id, feeDate: {month: 5, day: 20}, currency: 'USD', region: cardProducts.find(p => p.id === id).region});
const profiled = cardProducts.filter(p => benefitProfiles.some(b => b.productId === p.id && b.benefits.length > 0 && b.coverage !== 'variant-unconfirmed'));
const wallet = profiled.map((p, i) => mk(p.id, i));
// The card whose detail is open: two or more open credits. The others stay in the wallet the Benefits page and Overview count.
const detailCard = wallet.find(c => creditTasks([c], day).length >= 2);
const others = wallet.filter(c => c !== detailCard).slice(0, 3);
const counts = (cards, events, opts = {}) => { const v = creditView(creditTasks(cards, day), events, day, {state: 'todo', ...opts}); return {open: v.open.length, done: v.done.length, shown: v.rows.length}; };

test('the fixture card has open credits and the wallet has other cards', () => {
  assert.ok(detailCard, 'a synthetic card with two or more credits'); assert.ok(others.length >= 1);
});

test('the card detail source marks through the shared PersonalProvider mark, not a local copy', () => {
  const src = readFileSync(new URL('../src/PersonalWallet.jsx', import.meta.url), 'utf8');
  assert.match(src, /const mark=async\(key,status,revisionId,details=\{\}\)=>\{try\{await appendBenefitEvent\(key,status,revisionId,details\);setEvents\(await readBenefitEvents\(\)\);broadcast\(\)/);
  assert.match(src, /await mark\(task\.key,status,task\.revisionId/, 'every Used button goes through change() and mark()');
  assert.match(readFileSync(new URL('../src/CardDetail.jsx', import.meta.url), 'utf8'), /<CreditManager cards=\{\[card\]\} compact onPage/);
});

test('marking the first on-page credit used lowers the open count and raises the done count on the card page, the Benefits page and the Overview', async () => {
  const wall = [detailCard, ...others];
  // The on-page block lists the card's open credits soonest first; its first row is the one a user taps Used on.
  const page = creditView(creditTasks([detailCard], day), [], day, {state: 'todo'});
  const first = [...page.rows].sort((a, b) => a.days - b.days)[0].task;
  const beforeEvents = await readBenefitEvents();
  const pageBefore = counts([detailCard], beforeEvents), overviewBefore = counts(wall, beforeEvents), creditsBefore = counts(wall, beforeEvents, {state: 'all'});
  assert.equal(taskStatus(first, beforeEvents, day), 'unknown', 'open before the mark');

  // What CreditManager's change(task,'used') does.
  await appendBenefitEvent(first.key, 'used', first.revisionId, {});
  const events = await readBenefitEvents();

  assert.equal(taskStatus(first, events, day), 'used');
  const pageAfter = counts([detailCard], events), overviewAfter = counts(wall, events), creditsAfter = counts(wall, events, {state: 'all'});
  assert.deepEqual([pageAfter.open, pageAfter.done], [pageBefore.open - 1, pageBefore.done + 1], 'the card page');
  assert.deepEqual([overviewAfter.open, overviewAfter.done], [overviewBefore.open - 1, overviewBefore.done + 1], 'the Overview');
  assert.deepEqual([creditsAfter.open, creditsAfter.done], [creditsBefore.open - 1, creditsBefore.done + 1], 'the Benefits (Credits) page');
  assert.ok(!creditView(creditTasks(wall, day), events, day, {state: 'todo'}).rows.some(r => r.task.key === first.key), 'no longer in anyone\'s to-do list');
  assert.ok(creditView(creditTasks(wall, day), events, day, {state: 'done'}).rows.some(r => r.task.key === first.key), 'listed as done');
});

test('undo from the card page puts the credit back on every screen', async () => {
  const wall = [detailCard, ...others], events0 = await readBenefitEvents();
  const used = creditView(creditTasks(wall, day), events0, day, {state: 'done'}).rows[0]?.task;
  assert.ok(used, 'the previous test left one used credit');
  const before = counts(wall, events0);
  await appendBenefitEvent(used.key, 'unknown', used.revisionId, {});
  const after = counts(wall, await readBenefitEvents());
  assert.deepEqual([after.open, after.done], [before.open + 1, before.done - 1]);
});
