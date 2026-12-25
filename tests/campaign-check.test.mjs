import test from 'node:test';
import assert from 'node:assert/strict';
import {extractLinks, patternRegex, readIndex, checkIssuer, makeFetcher, summary} from '../scripts/campaign-check.mjs';

const T = 'https://bank.test';
const filler = 'Credit card offers and rewards for everyday spending. '.repeat(20);
const page = (body, extra = '') => `<html><body><p>${filler}</p>${body}${extra}</body></html>`;
const link = s => `<a href="/offers/${s}.html">x</a>`;
const source = {issuer: 'Test Bank', indexUrls: [`${T}/offers.html`], linkPattern: '/offers/<slug>.html', lastRead: {indexCount: 4, leftOut: [{path: 'skipme', reason: 'deposit'}]}};
const rec = (slug, o = {}) => ({id: `r-${slug}`, issuer: 'Test Bank', sourceUrl: `${T}/offers/${slug}.html`, checkedAt: '2026-12-01', quotes: [{text: 'extra 5% rebate', sourceUrl: `${T}/offers/${slug}.html`}], ...o});
const data = campaigns => ({campaigns: {campaigns}});
const fake = routes => async url => {
  const r = routes[url];
  if (!r) return {ok: false, status: 404, url, headers: new Headers()};
  if (r.redirect) return {ok: true, status: 200, url: r.redirect, headers: new Headers({'content-type': 'text/html'}), text: async () => page('')};
  if (r.status) return {ok: false, status: r.status, url, headers: new Headers()};
  return {ok: true, status: 200, url, headers: new Headers({'content-type': 'text/html'}), text: async () => r.html};
};
const run = (routes, campaigns, src = source) => checkIssuer(src, data(campaigns), {date: '2026-12-25', fetchPage: makeFetcher({fetchImpl: fake(routes), delayMs: 0})});
const indexOf = (...slugs) => ({[`${T}/offers.html`]: {html: page(slugs.map(link).join(''))}});
const good = {html: page('<p>extra 5% rebate</p>')};

test('pattern captures slugs with slashes and ignores other paths', () => {
  const re = patternRegex('/offers/<slug>.html');
  assert.equal(re.exec('/offers/a/b.html')[1], 'a/b');
  assert.equal(re.exec('/other/a.html'), null);
});
test('extractLinks resolves relative links, drops duplicates and other hosts', () => {
  const l = extractLinks(`${link('a')}${link('a')}<a href="https://evil.test/offers/z.html">z</a>`, `${T}/offers.html`, '/offers/<slug>.html');
  assert.deepEqual([...l.keys()], ['a']);
});
test('no change: everything recorded or left out, nothing due', async () => {
  const r = await run(indexOf('a', 'skipme'), [rec('a', {checkedAt: '2026-12-24'})]);
  assert.equal(r.outcome, 'no_change');
  assert.deepEqual(r.coverage, {listed: 2, recorded: 1, leftOut: 1, ratio: 1});
});
test('new: a listed page that is neither recorded nor left out', async () => {
  const r = await run({...indexOf('a', 'fresh'), [`${T}/offers/fresh.html`]: good}, [rec('a', {checkedAt: '2026-12-25'})]);
  assert.equal(r.outcome, 'changes');
  assert.deepEqual(r.new.map(n => n.slug), ['fresh']);
  assert.ok(r.new[0].fingerprint);
});
test('changed: a due recorded page that no longer carries its quote', async () => {
  const r = await run({...indexOf('a', 'skipme'), [`${T}/offers/a.html`]: {html: page('<p>different terms now</p>')}}, [rec('a')]);
  assert.equal(r.changed.length, 1);
  assert.equal(r.changed[0].reason, 'quote-missing');
});
test('due page whose quote is still there is unchanged; page not due is not fetched', async () => {
  const hits = [];
  const f = fake({...indexOf('a', 'b'), [`${T}/offers/a.html`]: good, [`${T}/offers/b.html`]: good});
  const r = await checkIssuer(source, data([rec('a'), rec('b', {checkedAt: '2026-12-24'})]), {date: '2026-12-25', fetchPage: makeFetcher({fetchImpl: async u => { hits.push(u); return f(u); }, delayMs: 0})});
  assert.equal(r.outcome, 'no_change');
  assert.ok(hits.includes(`${T}/offers/a.html`) && !hits.includes(`${T}/offers/b.html`));
});
test('gone: a recorded page that left the index', async () => {
  const r = await run(indexOf('a', 'skipme', 'x'), [rec('a', {checkedAt: '2026-12-25'}), rec('old', {checkedAt: '2026-12-25'})]);
  assert.deepEqual(r.gone.map(g => g.ids), [['r-old']]);
});
test('unreadable: refusal, login redirect, script-only shell and sudden drop are never "no campaigns"', async () => {
  const cases = {
    refusal: {[`${T}/offers.html`]: {status: 403}},
    login: {[`${T}/offers.html`]: {redirect: `${T}/login`}},
    shell: {[`${T}/offers.html`]: {html: page('<div id="root"></div><script src="/app.js"></script>')}},
    denied: {[`${T}/offers.html`]: {html: '<html><body><h1>Access Denied</h1><a href="/offers/index.html">index</a></body></html>'}},
    drop: indexOf('a')
  };
  for (const [name, routes] of Object.entries(cases)) {
    const r = await run(routes, [rec('a'), rec('b'), rec('c')]);
    assert.equal(r.outcome, 'unreadable', name);
    assert.equal(r.gone.length, 0, `${name}: nothing declared gone`);
    assert.equal(r.new.length, 0, name);
  }
  assert.match(readIndex({ok: true, finalUrl: `${T}/offers.html`, html: page(link('a'))}, `${T}/offers.html`, source, 4).unreadable, /shrank from 4 to 1/);
});
test('issuer with no public index is reported as such, not as no campaigns', async () => {
  const r = await run({}, [], {issuer: 'Nobody', noPublicIndex: {note: 'none'}});
  assert.equal(r.outcome, 'no_public_index');
});
test('fetcher pauses per host, retries once, and no more', async () => {
  const waits = []; let calls = 0, t = 0;
  const get = makeFetcher({delayMs: 1000, now: () => t, sleep: async ms => { waits.push(ms); t += ms; }, fetchImpl: async () => { calls++; throw Error('boom'); }});
  const res = await get(`${T}/a`);
  assert.equal(res.ok, false);
  assert.equal(calls, 2);
  assert.equal(waits.length, 1);
});
test('summary names every outcome', async () => {
  const r = await run(indexOf('a', 'skipme'), [rec('a', {checkedAt: '2026-12-25'})]);
  assert.match(summary({issuers: [r]}), /Test Bank: no_change listed 2, recorded 1, left out 1/);
});
