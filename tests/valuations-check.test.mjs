// #1207: the point-valuations re-check. Saved page fixtures only, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {extractValues, compare, cells, readValue} from '../scripts/valuations-check.mjs';

const fx = n => readFileSync(new URL(`./fixtures/valuations/${n}`, import.meta.url), 'utf8');
const data = JSON.parse(readFileSync(new URL('../src/data/point-valuations.json', import.meta.url), 'utf8'));
const fm = extractValues(fx('fm-rrv.html'));
const tpg = extractValues(fx('tpg-2026-12.html'));
const row = (rep, id) => rep.programmes.find(p => p.id === id);

test('reviewAfter is required, a date, and 35 days after checkedAt', () => {
  assert.match(data.reviewAfter, /^\d{4}-\d{2}-\d{2}$/);
  const days = (Date.parse(data.reviewAfter) - Date.parse(data.checkedAt)) / 86400000;
  assert.equal(days, 35);
});

test('values are read from table cells, with footnotes and "(up from ...)" stripped', () => {
  assert.equal(tpg['chase-ur'], 2.1);
  assert.equal(tpg['aeroplan'], 1.4);
  assert.equal(tpg['hilton-honors'], 0.4);
  assert.equal(fm['marriott-bonvoy'], 0.73);
  assert.equal(fm['us-bank-altitude'], null, 'Frequent Miler does not list U.S. Bank');
});

test('a programme named only in prose, or with no number after it, is not read', () => {
  assert.equal(readValue(cells('<p>Chase Ultimate Rewards is great</p><td>2.1</td>'), ['Chase Ultimate Rewards']), null);
  assert.equal(readValue(cells('<td>Bilt</td><td>n/a</td>'), ['Bilt']), null);
});

test('the file read against the saved pages matches (the data file is current as of its checkedAt)', () => {
  const rep = compare(data, fm, tpg);
  assert.equal(rep.summary.unreadable, 0);
  assert.equal(rep.summary.changed, 0, JSON.stringify(rep.programmes.filter(p => p.status === 'changed')));
  assert.equal(row(rep, 'amex-mr-hk').status, 'unchanged');
});

test('a changed page value is reported as changed with the proposed lower value', () => {
  const moved = {...tpg, 'marriott-bonvoy': 0.65};
  const r = row(compare(data, fm, moved), 'marriott-bonvoy');
  assert.equal(r.status, 'changed');
  assert.equal(r.current, 0.7);
  assert.equal(r.proposed, 0.65);
});

test('a programme missing from a page is unreadable, never zero, and keeps its value', () => {
  const missing = extractValues(fx('tpg-missing-programme.html'));
  assert.equal(missing['marriott-bonvoy'], null);
  const rep = compare(data, fm, missing);
  const r = row(rep, 'marriott-bonvoy');
  assert.equal(r.status, 'unreadable');
  assert.equal(r.current, 0.7);
  assert.equal(r.proposed, undefined);
  assert.deepEqual(r.unreadable.map(u => u.name), ['The Points Guy']);
  assert.equal(rep.summary.unreadable, 1);
});

test('a page that could not be fetched makes every programme on it unreadable', () => {
  const rep = compare(data, fm, {});
  assert.equal(rep.summary.unreadable, 18, 'every programme that cites The Points Guy; the issuer-only one stays');
  assert.ok(rep.programmes.every(p => p.status !== 'changed'));
});
