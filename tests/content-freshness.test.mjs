// #1206: the content freshness report. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildReport, readReport, toMarkdown, NO_DATA, NOT_APPLICABLE} from '../scripts/content-freshness.mjs';

const today = '2026-12-26';
const rule = (id, reviewAfter, issuer = 'Issuer A', country = 'US', status = 'published') =>
  ({id, status, market: {country, issuer}, evidence: {checkedAt: '2026-10-01'}, review: {checkedAt: '2026-10-01', reviewAfter}});
const card = (id, region, checkedAt) => ({id, region, ...(checkedAt ? {checkedAt} : {})});
const find = (rep, label) => rep.rows.find(r => r.label === label);

test('a missing report shows "no data", never 0', () => {
  const rep = buildReport({today, rules: [rule('a', '2027-01-01')], products: [card('c', 'US', '2026-12-25')], valuations: {checkedAt: '2026-12-01', programmes: [{id: 'p'}]}});
  for (const label of ['card art', 'rules', 'card list US', 'point valuations']) assert.equal(find(rep, label).unreadable, NO_DATA, label);
  assert.equal(find(rep, 'card art').total, NO_DATA);
  assert.match(toMarkdown(rep), /\| card art \| no data \|/);
});

test('a present report with nothing unreadable gives 0', () => {
  const rep = buildReport({today, rules: [rule('a', '2027-01-01')], reports: {rules: {unreadableRuleIds: []}}});
  assert.equal(find(rep, 'rules').unreadable, 0);
});

test('a rule past reviewAfter counts as due; on the day it is still fresh; withdrawn rules are not counted', () => {
  const rep = buildReport({today, rules: [rule('a', '2026-12-25'), rule('b', '2026-12-26'), rule('c', '2027-02-01'), rule('d', '2026-01-01', 'Issuer A', 'US', 'withdrawn')]});
  const r = find(rep, 'rules');
  assert.deepEqual([r.total, r.fresh, r.due], [3, 2, 1]);
  assert.equal(r.oldestCheck, '2026-10-01');
});

test('rules get a sub-row per issuer', () => {
  const rep = buildReport({today, rules: [rule('a', '2026-11-01', 'Issuer A'), rule('b', '2027-03-01', 'Issuer B', 'HK')]});
  const a = find(rep, 'Issuer A (US)'), b = find(rep, 'Issuer B (HK)');
  assert.ok(a.sub && b.sub);
  assert.equal(a.due, 1);
  assert.equal(b.fresh, 1);
});

test('unreadable rules are counted once and not as fresh or due', () => {
  const rep = buildReport({today, rules: [rule('a', '2026-11-01'), rule('b', '2027-03-01'), rule('c', '2027-03-01')], reports: {rules: {unreadableRuleIds: ['a', 'b']}}});
  const r = find(rep, 'rules');
  assert.deepEqual([r.fresh, r.due, r.unreadable], [1, 0, 2]);
});

test('a card with no checkedAt counts as due; cadence differs by region; CA is counted only', () => {
  const products = [card('us1', 'US', '2026-12-24'), card('us2', 'US'), card('us3', 'US', '2026-12-10'),
    card('hk1', 'HK', '2026-11-01'), card('hk2', 'HK', '2026-08-01'), card('ca1', 'CA', '2026-10-01')];
  const rep = buildReport({today, products});
  const us = find(rep, 'card list US'), hk = find(rep, 'card list HK'), ca = find(rep, 'card list CA');
  assert.deepEqual([us.total, us.fresh, us.due, us.oldestCheck], [3, 1, 2, '2026-12-10']);
  assert.deepEqual([hk.fresh, hk.due], [1, 1]);
  assert.deepEqual([ca.total, ca.fresh, ca.due], [1, NOT_APPLICABLE, NOT_APPLICABLE]);
});

test('point valuations use a 35 day cadence and fall back to the file date', () => {
  const fresh = buildReport({today, valuations: {checkedAt: '2026-11-30', programmes: [{id: 'p'}, {id: 'q', checkedAt: '2026-10-01'}]}});
  const v = find(fresh, 'point valuations');
  assert.deepEqual([v.total, v.fresh, v.due, v.oldestCheck], [2, 1, 1, '2026-10-01']);
});

test('card art: a recent check.py report gives fresh and unreadable; an old one makes everything due', () => {
  const art = {at: '2026-12-24T17:25:37-0700', total: 10, image_unread: [{id: 'x'}, {id: 'y'}], page_unread: [{id: 'x'}]};
  const a = find(buildReport({today, reports: {cardArt: art}}), 'card art');
  assert.deepEqual([a.total, a.fresh, a.due, a.unreadable, a.oldestCheck], [10, 8, 0, 2, '2026-12-24']);
  const old = find(buildReport({today, reports: {cardArt: {...art, at: '2026-11-01T00:00:00Z'}}}), 'card art');
  assert.deepEqual([old.fresh, old.due, old.unreadable], [0, 8, 2]);
});

test('readReport returns null for a missing or invalid file', () => {
  assert.equal(readReport(undefined), null);
  assert.equal(readReport('/nope', () => { throw new Error('ENOENT'); }), null);
  assert.equal(readReport('/bad', () => 'not json'), null);
  assert.deepEqual(readReport('/ok', () => '{"at":"2026-12-01"}'), {at: '2026-12-01'});
});
