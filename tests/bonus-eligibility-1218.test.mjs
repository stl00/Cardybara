// #1218: welcome-bonus eligibility rules per US issuer (part of #1215), checked 2027-01-01.
import test from 'node:test';
import assert from 'node:assert/strict';
import {queryKnowledge, validateKnowledge, BONUS_CLOCKS, BONUS_CLOCK_LABELS, knowledgeSources} from '../src/knowledge.js';
import {translations} from '../src/i18n/index.js';
import {loadData, plan} from '../scripts/knowledge-source-check.mjs';

const opts = {asOf: '2027-01-01', knownAt: '2027-01-01'};
const elig = queryKnowledge({kind: 'bonus-eligibility', ...opts}).rules;
const apps = queryKnowledge({kind: 'application-rule', ...opts}).rules;
const ISSUERS = ['Chase', 'Citi', 'Amex', 'Capital One', 'BOA', 'Barclays', 'Wells Fargo', 'U.S. Bank'];

test('the knowledge set still validates with the two new kinds', () => {
  assert.deepEqual(validateKnowledge().errors, []);
});

test('every US issuer has a rule, a clock from the fixed list, and an explicit unknown where the page gave none', () => {
  for (const issuer of ISSUERS) assert.ok(elig.some(r => r.market.issuer === issuer), issuer);
  for (const r of elig) {
    assert.ok(BONUS_CLOCKS.includes(r.terms.clock), r.id);
    assert.ok(BONUS_CLOCK_LABELS[r.terms.clock], r.id);
    if (r.terms.clock === 'unknown') assert.equal(r.terms.months, null, r.id);
  }
  assert.ok(elig.filter(r => r.terms.clock === 'unknown').length >= 5);
});

test('every rule has a source URL, a check date and quotes under 15 words found in its own sources', () => {
  for (const r of [...elig, ...apps]) {
    assert.equal(r.evidence.checkedAt, '2027-01-01', r.id);
    for (const s of knowledgeSources(r.evidence.sourceIds)) assert.match(s.url, /^https:\/\//, r.id);
    assert.equal(knowledgeSources(r.evidence.sourceIds).length, r.evidence.sourceIds.length, r.id);
    for (const q of r.original?.quotes ?? []) {
      assert.ok(q.text.split(/\s+/).length < 15, `${r.id}: ${q.text}`);
      assert.ok(r.evidence.sourceIds.includes(q.sourceId), r.id);
    }
    if (r.terms.months) assert.ok(r.original.quotes.length, `${r.id}: a stated number needs a quote`);
  }
});

test('Chase 5/24 and the Amex card limit are recorded as unknown, never as a forum number', () => {
  assert.equal(apps.length, 2);
  for (const r of apps) {
    assert.equal(r.terms.maxCards, null, r.id);
    assert.equal(r.terms.windowMonths, null, r.id);
  }
});

test('clocks read from the pages: Citi lifetime, Chase Freedom 24, Wells Fargo 48 from opening, U.S. Bank five years', () => {
  const by = slug => elig.find(r => r.id === `rule.us.${slug}.bonus-eligibility`).terms;
  assert.equal(by('citi-strata-elite').clock, 'lifetime');
  assert.deepEqual([by('chase-freedom-unlimited').clock, by('chase-freedom-unlimited').months], ['since-bonus', 24]);
  assert.deepEqual([by('wells-fargo-active-cash').clock, by('wells-fargo-active-cash').months], ['since-opened', 48]);
  assert.deepEqual([by('us-bank-altitude-connect').clock, by('us-bank-altitude-connect').months], ['since-bonus', 60]);
  assert.equal(by('chase-sapphire').clock, 'unknown');
});

test('validation rejects a clock with a number nobody quoted', () => {
  const bad = structuredClone(elig.find(r => r.terms.clock === 'unknown'));
  bad.terms.months = 24;
  assert.ok(validateKnowledge([bad]).errors.some(e => /unknown clock states no months/.test(e)));
});

test('the clock labels and the category have English and Traditional Chinese', () => {
  for (const lang of ['en-US', 'zh-TW']) for (const key of [...Object.values(BONUS_CLOCK_LABELS), '开卡资格']) assert.ok(translations[lang][key], `${lang}: ${key}`);
});

test('the weekly source re-check (#1205, #1203) reaches the new pages', () => {
  const data = loadData();
  const urls = new Set(plan(data, {date: '2027-04-02', limit: 1000}).map(r => r.url));
  for (const id of ['chase-sapphire-preferred-page', 'citi-premier-info', 'wf-active-cash-page', 'usbank-altitude-connect-page', 'amex-gold-page'])
    assert.ok(urls.has(data.sources.find(s => s.id === id).url), id);
});

test('every new rule has zh-TW and en-US text for its title, summary and howToUse', () => {
  for (const r of [...elig, ...apps]) {
    const strings = [r.content.title, r.content.summary, ...r.content.howToUse];
    for (const lang of ['zh-TW', 'en-US']) for (const s of strings) {
      assert.ok(translations[lang][s], `${lang}: ${r.id}: ${s}`);
      if (lang === 'zh-TW') assert.notEqual(translations[lang][s], s, `${r.id}: zh-TW equals zh-CN`);
    }
  }
});
