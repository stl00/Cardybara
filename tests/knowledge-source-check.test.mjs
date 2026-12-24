import test from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULTS, addDays, check, fingerprint, groupByUrl, htmlToText, loadData, normalise, plan, readPage, renew} from '../scripts/knowledge-source-check.mjs';

const body = text => `<html><body><main>${text} ${'Filler sentence about the card. '.repeat(30)}</main></body></html>`;
const rule = (id, sourceIds, reviewAfter, quotes = [], extra = {}) => ({
  id, status: 'published', evidence: {sourceIds, checkedAt: '2026-10-27'}, review: {checkedAt: '2026-10-27', reviewAfter, state: 'reviewed-summary'},
  original: {quotes: quotes.map(text => ({sourceId: sourceIds[0], text}))}, ...extra
});
const src = (id, url, checkedAt = '2026-10-27') => ({id, url, checkedAt, authority: 'official'});
const page = (html, finalUrl) => ({ok: true, html, finalUrl});
const fakeFetch = pages => async url => {
  const p = pages[url];
  if (!p) throw Error('offline');
  return {ok: p.status ? p.status < 400 : true, status: p.status ?? 200, url: p.finalUrl ?? url, headers: {get: () => p.type ?? 'text/html'}, text: async () => p.html ?? '', arrayBuffer: async () => new Uint8Array([1])};
};

test('plan orders URLs by earliest reviewAfter, ties by oldest checkedAt, and caps the count', () => {
  const data = {
    sources: [src('a', 'https://x.test/a', '2026-10-27'), src('b', 'https://x.test/b', '2026-10-01'), src('c', 'https://x.test/c', '2026-10-27'), src('d', 'https://x.test/d')],
    rules: [rule('r1', ['a'], '2027-02-10'), rule('r2', ['a'], '2027-01-25'), rule('r3', ['b'], '2027-02-10'), rule('r4', ['c'], '2027-03-01'), rule('r5', ['d'], '2027-03-02'), {...rule('w', ['d'], '2026-01-01'), status: 'withdrawn'}],
    fingerprints: {}
  };
  const all = plan(data, {date: '2026-12-18', limit: 50}).map(r => r.url);
  assert.deepEqual(all, ['https://x.test/a', 'https://x.test/b', 'https://x.test/c', 'https://x.test/d']);
  assert.equal(plan(data, {date: '2026-12-18', limit: 2}).length, 2);
});

test('plan skips URLs checked in the last 28 days', () => {
  const data = {sources: [src('a', 'https://x.test/a'), src('b', 'https://x.test/b')], rules: [rule('r1', ['a'], '2027-01-25'), rule('r2', ['b'], '2027-01-26')], fingerprints: {'https://x.test/a': {hash: 'h', date: '2026-12-10'}}};
  assert.deepEqual(plan(data, {date: '2026-12-18'}).map(r => r.url), ['https://x.test/b']);
  assert.equal(plan(data, {date: '2027-01-08'}).length, 2);
});

test('the 8-week rotation reaches every source URL even when nothing is ever renewed', () => {
  const data = loadData();
  const total = groupByUrl(data).size;
  const seen = new Set();
  let date = '2026-12-18';
  for (let week = 0; week < 8; week++) {
    const rows = plan(data, {date});
    assert.ok(rows.length <= DEFAULTS.limit);
    for (const r of rows) { seen.add(r.url); data.fingerprints[r.url] = {lastCheck: date}; }
    date = addDays(date, 7);
  }
  assert.equal(seen.size, total);
});

test('normalise ignores whitespace, trademark marks, case and curly quotes', () => {
  assert.equal(normalise('Chase®  Sapphire™\n Reserve “Credit” – it’s'), 'chase sapphire reserve "credit" - it\'s');
  assert.equal(htmlToText('<p>Earn&nbsp;3x on <b>travel</b><sup>&reg;</sup></p><script>x()</script>').replace(/\s+/g, ' ').trim(), 'Earn 3x on travel');
});

test('quotes match through whitespace and mark differences; a missing quote is changed', async () => {
  const data = {
    sources: [src('s', 'https://x.test/p')],
    rules: [rule('ok', ['s'], '2027-01-25', ['Up to $300 a year in Travel Credit']), rule('gone', ['s'], '2027-01-25', ['Up to $300 a year in Travel Credit', 'Quote that is gone'])],
    fingerprints: {}
  };
  const pages = {'https://x.test/p': {html: body('Up to  $300\na year in Travel® Credit.')}};
  const report = await check(data, {date: '2026-12-18', fetchImpl: fakeFetch(pages)});
  const r = report.results[0];
  assert.equal(r.outcome, 'changed');
  assert.deepEqual(r.rules.map(x => [x.id, x.outcome]), [['ok', 'unchanged'], ['gone', 'changed']]);
  assert.deepEqual(r.missingQuotes, ['Quote that is gone']);
});

test('rules without quotes compare by fingerprint; no stored fingerprint is changed, never unchanged', async () => {
  const html = body('Plain page text');
  const text = htmlToText(html);
  const mk = fingerprints => ({sources: [src('s', 'https://x.test/p')], rules: [rule('nq', ['s'], '2027-01-25')], fingerprints});
  const pages = {'https://x.test/p': {html}};
  const same = await check(mk({'https://x.test/p': {hash: fingerprint(text), date: '2026-10-27'}}), {date: '2026-12-18', fetchImpl: fakeFetch(pages)});
  assert.equal(same.results[0].outcome, 'unchanged');
  const diff = await check(mk({'https://x.test/p': {hash: 'other', date: '2026-10-27'}}), {date: '2026-12-18', fetchImpl: fakeFetch(pages)});
  assert.equal(diff.results[0].rules[0].reason, 'fingerprint-differs');
  const none = await check(mk({}), {date: '2026-12-18', fetchImpl: fakeFetch(pages)});
  assert.equal(none.results[0].outcome, 'changed');
  assert.equal(none.results[0].rules[0].reason, 'no-baseline');
});

test('login redirects, login forms, HTTP errors, network errors and short pages are unreadable', async () => {
  assert.match(readPage(page(body('x'), 'https://bank.test/login?next=/x'), 'https://bank.test/x').unreadable, /login/);
  assert.match(readPage(page('<form><input type="password"></form>' + 'Welcome '.repeat(20), 'https://bank.test/x'), 'https://bank.test/x').unreadable, /login/);
  assert.match(readPage(page('<html><body>Enable JavaScript</body></html>', 'https://bank.test/x'), 'https://bank.test/x').unreadable, /too short/);
  assert.ok(readPage(page(body('Real content'), 'https://bank.test/x'), 'https://bank.test/x').text);
  const data = {sources: [src('a', 'https://x.test/a'), src('b', 'https://x.test/b'), src('c', 'https://x.test/c'), src('d', 'https://x.test/d')], rules: ['a', 'b', 'c', 'd'].map((s, i) => rule(`r${i}`, [s], '2027-01-25', ['Real content'])), fingerprints: {}};
  const pages = {'https://x.test/a': {html: body('Real content'), finalUrl: 'https://x.test/sign-in'}, 'https://x.test/b': {status: 403, html: 'blocked'}, 'https://x.test/c': {html: 'tiny'}};
  const report = await check(data, {date: '2026-12-18', fetchImpl: fakeFetch(pages)});
  assert.deepEqual(report.results.map(r => r.outcome), ['unreadable', 'unreadable', 'unreadable', 'unreadable']);
  assert.ok(report.results.every(r => r.fingerprint === null && r.rules.every(x => x.outcome === 'unreadable')));
});

test('a PDF is read through the text extractor', async () => {
  const data = {sources: [src('p', 'https://x.test/terms.pdf')], rules: [rule('r', ['p'], '2027-01-25', ['Pdf only clause'])], fingerprints: {}};
  const pages = {'https://x.test/terms.pdf': {type: 'application/pdf'}};
  const report = await check(data, {date: '2026-12-18', fetchImpl: fakeFetch(pages), pdf: () => 'Pdf only clause. ' + 'Filler '.repeat(100)});
  assert.equal(report.results[0].outcome, 'unchanged');
});

test('renew changes only dates (and fingerprints) of rules whose sources are all unchanged', () => {
  const data = {
    sources: [src('a', 'https://x.test/a'), src('b', 'https://x.test/b'), src('c', 'https://x.test/c')],
    rules: [
      rule('only-a', ['a'], '2027-01-25'),
      rule('a-and-b', ['a', 'b'], '2027-01-25'),
      rule('only-c', ['c'], '2027-01-25'),
      rule('coupon', ['a'], '2027-01-25', [], {terms: {coupon: {review: {checkedAt: '2026-10-27', sourceIds: ['a']}}}})
    ],
    fingerprints: {}
  };
  const before = JSON.parse(JSON.stringify(data));
  const report = {
    date: '2026-12-23',
    results: [
      {url: 'https://x.test/a', outcome: 'unchanged', fingerprint: 'fa', rules: [{id: 'only-a', outcome: 'unchanged'}, {id: 'a-and-b', outcome: 'unchanged'}, {id: 'coupon', outcome: 'unchanged'}]},
      {url: 'https://x.test/b', outcome: 'changed', fingerprint: 'fb', rules: [{id: 'a-and-b', outcome: 'changed', reason: 'quote-missing', missingQuotes: ['q']}]},
      {url: 'https://x.test/c', outcome: 'unreadable', fingerprint: null, rules: [{id: 'only-c', outcome: 'unreadable'}]}
    ]
  };
  const res = renew(data, report);
  assert.deepEqual(res.renewed.sort(), ['coupon', 'only-a']);
  const byId = Object.fromEntries(data.rules.map(r => [r.id, r]));
  assert.equal(byId['only-a'].evidence.checkedAt, '2026-12-23');
  assert.equal(byId['only-a'].review.reviewAfter, '2027-03-23');
  assert.equal(byId.coupon.terms.coupon.review.checkedAt, '2026-12-23');
  assert.deepEqual(byId['a-and-b'], before.rules[1]);
  assert.deepEqual(byId['only-c'], before.rules[2]);
  assert.equal(data.sources[0].checkedAt, '2026-12-23');
  assert.equal(data.sources[1].checkedAt, '2026-10-27');
  assert.equal(data.sources[2].checkedAt, '2026-10-27');
  // Nothing but dates differs on the renewed rules.
  const strip = r => { const c = JSON.parse(JSON.stringify(r)); c.evidence.checkedAt = c.review.checkedAt = c.review.reviewAfter = 0; if (c.terms?.coupon) c.terms.coupon.review.checkedAt = 0; return c; };
  assert.deepEqual(strip(byId['only-a']), strip(before.rules[0]));
  assert.deepEqual(strip(byId.coupon), strip(before.rules[3]));
  // Fingerprints: unchanged URL confirmed; a really changed or unreadable URL gets no new hash.
  assert.deepEqual(data.fingerprints['https://x.test/a'], {lastCheck: '2026-12-23', hash: 'fa', date: '2026-12-23'});
  assert.equal(data.fingerprints['https://x.test/b'].hash, undefined);
  assert.equal(data.fingerprints['https://x.test/c'].hash, undefined);
});

test('a no-baseline page keeps its rule dates but records the fingerprint for the next rotation', () => {
  const data = {sources: [src('a', 'https://x.test/a')], rules: [rule('nq', ['a'], '2027-01-25')], fingerprints: {}};
  const res = renew(data, {date: '2026-12-23', results: [{url: 'https://x.test/a', outcome: 'changed', fingerprint: 'fa', rules: [{id: 'nq', outcome: 'changed', reason: 'no-baseline'}]}]});
  assert.deepEqual(res.renewed, []);
  assert.equal(data.rules[0].review.reviewAfter, '2027-01-25');
  assert.equal(data.fingerprints['https://x.test/a'].hash, 'fa');
});
