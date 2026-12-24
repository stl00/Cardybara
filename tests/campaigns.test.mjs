import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {hkDay, campaignState, isLive, campaignsByState, eligibility, campaignsForWallet, validateCampaigns} from '../src/campaigns.js';
import {checkCampaigns} from '../scripts/check-knowledge.mjs';
import {validateKnowledge} from '../src/knowledge.js';

const t3 = s => ({'zh-Hans': s, 'zh-Hant': s, en: s});
const ids = new Set(['p1', 'p2', 'p3']);
const good = (o = {}) => ({
  id: 'c1', issuer: 'X', status: 'published', title: t3('t'), summary: t3('s'), merchant: 'M', productIds: ['p1'], issuerWide: null,
  reward: {form: 'cash-rebate', cap: 100, currency: 'HKD'}, minSpend: {kind: 'none'},
  registration: {status: 'unknown', url: null, opensAt: null, closesAt: null, statedQuota: null},
  validFrom: '2026-12-01', validThrough: '2026-12-31', stackable: 'unknown', cardholders: 'unknown',
  sourceUrl: 'https://x.test/a', termsUrl: null, firstSeenAt: '2026-12-01', checkedAt: '2026-12-01',
  quotes: [{text: 'up to HK$100', sourceUrl: 'https://x.test/a'}], ...o
});
const errs = o => validateCampaigns({campaigns: [good(o)]}, {productIds: ids}).errors.map(e => e.message).join('|');

test('validator accepts a complete record', () => assert.equal(validateCampaigns({campaigns: [good()]}, {productIds: ids}).valid, true));
test('validator rejects a missing source', () => assert.match(errs({sourceUrl: null}), /missing source/));
test('validator rejects an amount without a quote', () => assert.match(errs({quotes: []}), /missing quote for an amount/));
test('validator rejects end before start', () => assert.match(errs({validFrom: '2026-12-10', validThrough: '2026-12-09'}), /before validFrom/));
test('validator rejects an unknown product id', () => assert.match(errs({productIds: ['nope']}), /unknown product id nope/));
test('validator rejects an issuer-wide scope with an unknown exclusion and mixed scopes', () => {
  assert.match(errs({productIds: null, issuerWide: {exclude: ['nope']}}), /unknown product id nope/);
  assert.match(errs({issuerWide: {exclude: []}}), /not both/);
});
test('validator will not default unknowns: dates must be present as null', () => {
  const c = good(); delete c.validFrom;
  assert.match(validateCampaigns({campaigns: [c]}, {productIds: ids}).errors.map(e => e.message).join('|'), /must be present/);
});

test('Hong Kong day boundary', () => {
  assert.equal(hkDay('2026-12-31T15:59:59Z'), '2026-12-31');
  assert.equal(hkDay('2026-12-31T16:00:00Z'), '2027-01-01');
  const c = good({validThrough: '2026-12-31'});
  assert.equal(campaignState(c, '2026-12-31T15:59:59Z'), 'ending-soon');
  assert.equal(campaignState(c, '2026-12-31T16:00:00Z'), 'ended');
  const u = good({validFrom: '2027-01-01', validThrough: '2027-03-01'});
  assert.equal(campaignState(u, '2026-12-31T15:59:59Z'), 'upcoming');
  assert.equal(campaignState(u, '2026-12-31T16:00:00Z'), 'live');
});
test('states: live, ending soon, upcoming, ended, unknown window', () => {
  const now = '2026-12-10T04:00:00Z';
  assert.equal(campaignState(good(), now), 'live');
  assert.equal(campaignState(good({validThrough: '2026-12-17'}), now), 'ending-soon');
  assert.equal(campaignState(good({validThrough: '2026-12-18'}), now), 'live');
  assert.equal(campaignState(good({validFrom: '2026-12-11'}), now), 'upcoming');
  assert.equal(campaignState(good({validThrough: '2026-12-09'}), now), 'ended');
  assert.equal(campaignState(good({validFrom: null, validThrough: null}), now), 'unknown-window');
  assert.equal(campaignState(good({status: 'withdrawn'}), now), 'inactive');
});
test('an ended campaign is never live, and an unknown window is never live', () => {
  const list = [good({id: 'e', validThrough: '2026-11-30'}), good({id: 'u', validFrom: null, validThrough: null}), good({id: 'l'})];
  const now = '2026-12-10T00:00:00Z';
  assert.deepEqual(list.filter(c => isLive(c, now)).map(c => c.id), ['l']);
  assert.deepEqual(campaignsByState(list, now).ended.map(c => c.id), ['e']);
  assert.deepEqual(campaignsForWallet(list, [{productId: 'p1', issuer: 'X'}], now).map(r => r.campaign.id), ['u', 'l']);
});
test('eligibility: explicit ids match, unclear scope asks to check, issuer-wide honours exclusions', () => {
  const held = [{productId: 'p2', issuer: 'X'}];
  assert.equal(eligibility(good({productIds: ['p1']}), held), 'no');
  assert.equal(eligibility(good({productIds: ['p2']}), held), 'match');
  assert.equal(eligibility(good({productIds: null}), held), 'check-eligibility');
  assert.equal(eligibility(good({productIds: null}), [{productId: 'z', issuer: 'Y'}]), 'no');
  assert.equal(eligibility(good({productIds: null, issuerWide: {exclude: ['p2']}}), held), 'no');
  assert.equal(eligibility(good({productIds: null, issuerWide: {exclude: ['p1']}}), held), 'match');
  assert.equal(eligibility(good(), []), 'no');
});

test('shipped HK data passes the validator and the index counts add up', () => {
  const r = checkCampaigns();
  assert.deepEqual(r.errors, []);
});
test('shipped data: BOC records with no stated window are never live', () => {
  const data = JSON.parse(readFileSync(new URL('../src/data/campaigns/hk.json', import.meta.url)));
  const boc = data.campaigns.filter(c => c.issuer === 'BOC HK');
  assert.ok(boc.length > 0);
  const noWindow = boc.filter(c => c.validFrom == null || c.validThrough == null);
  assert.ok(noWindow.length > 0);
  for (const c of noWindow) assert.equal(isLive(c, '2026-12-23T00:00:00Z'), false);
  // a record with a stated window is live only inside it
  for (const c of boc.filter(c => c.validFrom && c.validThrough)) assert.equal(isLive(c, '2026-12-23T00:00:00Z'), c.validFrom <= '2026-12-23' && '2026-12-23' <= c.validThrough, c.id);
});

test('the benefit knowledge validates (check:knowledge runs the same check)', () => assert.deepEqual(validateKnowledge().errors ?? [], []));
