// #1546: the empty chat's example questions and the grouping of the chat history. Synthetic wallets only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {referenceCards as cards} from '../evals/fixtures.mjs';
import {promptSuggestions} from '../src/promptSuggestions.js';
import {creditTasks} from '../src/personalBenefits.js';
import {creditView} from '../src/creditView.js';
import {chatGroups} from '../src/chatHistoryGroups.js';

const by = name => cards.filter(c => name.includes(c.name));
const gold = by(['American Express Gold Card']), pair = by(['American Express Gold Card', 'Sapphire Reserve']);
const LANGS = ['zh-CN', 'zh-TW', 'en-US'], END = '2026-12-28', MID = '2026-11-05';
const days = Array.from({length: 40}, (_, i) => new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(0, 10));

test('a credit about to end comes first, with its card and the days left', () => {
  const [first] = promptSuggestions({cards: gold, day: END});
  assert.equal(first.kind, 'credit');
  assert.ok(first.text.includes('American Express Gold Card') && first.text.includes('还有 3 天到期'), first.text);
  assert.notEqual(promptSuggestions({cards: gold, day: MID})[0].kind, 'credit', 'nothing ends within 14 days');
});

test('an English credit question leaves out the yearly amount, which is not what ends', () => {
  const texts = cards.flatMap(c => days.concat(END).flatMap(day => promptSuggestions({cards: [c], day, language: 'en-US'}))).filter(p => p.kind === 'credit').map(p => p.text);
  assert.ok(texts.some(t => t.includes('the Dining Credit on')), 'the amount is cut, the name stays');
  for (const text of texts) assert.doesNotMatch(text, /\$/);
});

test('a question never names a card whose name another market shares', () => {
  const twin = [...gold, {...gold[0], id: 'synthetic-hk', currency: 'HKD'}];
  for (const day of [...days, END]) for (const p of promptSuggestions({cards: twin, day})) assert.ok(!p.text.includes(gold[0].name), p.text);
});

test('a credit marked used is not suggested', () => {
  const events = creditTasks(gold, END).map((task, i) => ({id: 'e' + i, key: task.key, status: 'used', revisionId: task.revisionId, at: '2026-12-20T00:00:00.000Z'}));
  assert.equal(creditView(creditTasks(gold, END), events, END).ending.length, 0);
  assert.ok(promptSuggestions({cards: gold, events, day: END}).every(p => p.kind !== 'credit'));
});

test('which card to use needs two cards of one market', () => {
  for (const day of days) {
    assert.ok(promptSuggestions({cards: gold, day}).every(p => p.kind !== 'buy'), day);
    assert.ok(promptSuggestions({cards: pair, day}).some(p => p.kind === 'buy'), day);
  }
});

test('every wallet gets at most three different questions a day, naming only held cards, in each language', () => {
  for (const wallet of [...cards.map(c => [c]), pair, cards]) for (const day of [...days, END]) for (const language of LANGS) {
    const list = promptSuggestions({cards: wallet, day, language}), at = `${wallet.map(c => c.name)} ${day} ${language}`;
    assert.ok(list.length <= 3, at);
    assert.equal(new Set(list.map(p => p.text)).size, list.length, at);
    for (const p of list) {
      assert.doesNotMatch(p.text, /undefined|null|NaN/, at);
      assert.doesNotMatch(p.text, /my The /, at);
      if (language === 'en-US') assert.doesNotMatch(p.text, /刷哪|还有|還有|哪些/, at);
    }
  }
});

test('the questions change from day to day, and an empty wallet is only led to adding a card', () => {
  assert.ok(new Set(days.map(day => promptSuggestions({cards, day}).map(p => p.text).join())).size > 3);
  for (const language of LANGS) assert.deepEqual(promptSuggestions({cards: [], day: MID, language}).map(p => p.kind), ['add']);
});

test('chats are grouped by calendar day, newest first, without empty groups', () => {
  const now = new Date(2026, 11, 28, 0, 30).getTime(), at = (...d) => ({updatedAt: new Date(2026, ...d).getTime()});
  const items = [at(11, 29, 9), at(11, 28, 0, 5), at(11, 27, 23, 50), at(11, 21, 12), at(11, 20, 12), at(10, 28, 12), at(10, 27, 12)];
  assert.deepEqual(chatGroups(items, now).map(g => [g.label, g.items.length]), [['今天', 2], ['昨天', 1], ['过去 7 天', 1], ['过去 30 天', 2], ['更早', 1]]);
  assert.deepEqual(chatGroups([], now), []);
});

test('a transfer question names a partner whose rate is on record for that card', () => {
  const texts = days.flatMap(day => promptSuggestions({cards: gold, day, language: 'en-US'})).filter(p => p.kind === 'transfer').map(p => p.text);
  assert.ok(texts.length > 5);
  for (const text of texts) assert.match(text, /^How much .+ would 50,000 points from my American Express Gold Card get me\?$/);
  assert.ok(days.every(day => promptSuggestions({cards: by(['Blue Cash Everyday']), day}).every(p => p.kind !== 'transfer')), 'cash back does not transfer');
});

test('the foreign fee question needs a foreign transaction fee on record', () => {
  const ca = cards.filter(c => c.currency === 'CAD');
  assert.ok(ca.length);
  assert.ok(days.every(day => promptSuggestions({cards: [...ca, {...ca[0], id: 'synthetic-second'}], day}).every(p => p.kind !== 'fee')));
  assert.ok(days.some(day => promptSuggestions({cards: pair, day}).some(p => p.kind === 'fee')));
});
