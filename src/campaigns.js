// Card campaigns (stl00/Cardybara#1361): pure functions, no network, no storage.
// A campaign is time-boxed, so it lives in src/data/campaigns/<region>.json, never in rules.json.
// Unknown is `unknown` or null, never a default. Dates are Hong Kong calendar days (UTC+8, no DST).

export const CAMPAIGN_STATUSES = ['published', 'draft', 'withdrawn'];
export const REGISTRATION = ['required', 'not-required', 'unknown'];
export const REWARD_FORMS = ['rebate-percent', 'cash-rebate', 'points-multiple', 'points', 'discount-percent', 'discount-amount', 'voucher', 'fee-waiver', 'other', 'unknown'];
export const LANGS = ['zh-Hans', 'zh-Hant', 'en'];
export const ENDING_SOON_DAYS = 7;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const HK_OFFSET_MS = 8 * 3600 * 1000;

export const isDay = value => typeof value === 'string' && DAY.test(value) && !Number.isNaN(Date.parse(value + 'T00:00:00Z')) && new Date(Date.parse(value + 'T00:00:00Z')).toISOString().slice(0, 10) === value;

// The Hong Kong calendar day (YYYY-MM-DD) of an instant (Date, ms or ISO string).
export function hkDay(instant = new Date()) {
  const ms = instant instanceof Date ? instant.getTime() : typeof instant === 'number' ? instant : Date.parse(instant);
  if (!Number.isFinite(ms)) throw new TypeError('hkDay needs a valid instant');
  return new Date(ms + HK_OFFSET_MS).toISOString().slice(0, 10);
}

const dayNumber = day => Math.round(Date.parse(day + 'T00:00:00Z') / 86400000);

// 'live' | 'ending-soon' | 'upcoming' | 'ended' | 'unknown-window' | 'inactive'
// validThrough is inclusive: a campaign whose last day is 2026-12-31 is still live all of that Hong Kong day.
export function campaignState(campaign, now = new Date()) {
  if (!campaign || campaign.status !== 'published') return 'inactive';
  const today = isDay(now) ? now : hkDay(now);
  const {validFrom, validThrough} = campaign;
  if (validThrough != null && isDay(validThrough) && today > validThrough) return 'ended';
  if (validFrom == null || validThrough == null) return validFrom && today < validFrom ? 'upcoming' : 'unknown-window';
  if (today < validFrom) return 'upcoming';
  return dayNumber(validThrough) - dayNumber(today) <= ENDING_SOON_DAYS ? 'ending-soon' : 'live';
}

export const isLive = (campaign, now) => ['live', 'ending-soon'].includes(campaignState(campaign, now));

export function campaignsByState(campaigns, now = new Date()) {
  const out = {live: [], 'ending-soon': [], upcoming: [], ended: [], 'unknown-window': [], inactive: []};
  for (const campaign of campaigns || []) out[campaignState(campaign, now)].push(campaign);
  return out;
}

// held: [{productId, issuer?}]. Returns 'match' | 'check-eligibility' | 'no'.
// An unclear card scope is never a match: the user is told to check eligibility.
export function eligibility(campaign, held = []) {
  if (!held.length) return 'no';
  const ids = held.map(card => card.productId);
  if (Array.isArray(campaign.productIds) && campaign.productIds.length) return ids.some(id => campaign.productIds.includes(id)) ? 'match' : 'no';
  const sameIssuer = held.filter(card => card.issuer === campaign.issuer);
  if (!sameIssuer.length) return 'no';
  if (campaign.issuerWide && typeof campaign.issuerWide === 'object') {
    const excluded = campaign.issuerWide.exclude || [];
    return sameIssuer.some(card => !excluded.includes(card.productId)) ? 'match' : 'no';
  }
  return 'check-eligibility';
}

// Campaigns a wallet can act on at `now`, each with how sure the match is. Ended ones never appear.
export function campaignsForWallet(campaigns, held, now = new Date()) {
  const out = [];
  for (const campaign of campaigns || []) {
    const state = campaignState(campaign, now);
    if (state === 'ended' || state === 'inactive') continue;
    const fit = eligibility(campaign, held);
    if (fit !== 'no') out.push({campaign, state, eligibility: fit});
  }
  return out;
}

const present = value => value !== undefined;
const text3 = value => value && typeof value === 'object' && LANGS.every(lang => typeof value[lang] === 'string' && value[lang].trim());
const hasAmount = reward => reward && (reward.amount != null || reward.rate != null || reward.multiple != null || reward.cap != null);

// Returns {valid, errors:[{id,message}]}. productIds: the set of known catalogue product ids.
export function validateCampaigns(data, {productIds = new Set(), sourceIssuers = null} = {}) {
  const errors = [];
  const add = (id, message) => errors.push({id, message});
  if (!data || !Array.isArray(data.campaigns)) return {valid: false, errors: [{id: '*', message: 'campaigns array missing'}]};
  const seen = new Set();
  for (const c of data.campaigns) {
    const id = c?.id || '(no id)';
    if (!c?.id || typeof c.id !== 'string') add(id, 'missing id');
    else if (seen.has(c.id)) add(id, 'duplicate id'); else seen.add(c.id);
    if (!c.issuer) add(id, 'missing issuer');
    else if (sourceIssuers && !sourceIssuers.has(c.issuer)) add(id, `issuer ${c.issuer} is not in the source register`);
    if (!CAMPAIGN_STATUSES.includes(c.status)) add(id, 'status must be published, draft or withdrawn');
    for (const f of ['title', 'summary']) if (!text3(c[f])) add(id, `${f} needs zh-Hans, zh-Hant and en`);
    if (!c.merchant && !c.category) add(id, 'needs a merchant or a category');
    // card scope: explicit product ids, an explicit issuer-wide scope, or null for unclear (returned as check-eligibility)
    if (c.productIds != null && !Array.isArray(c.productIds)) add(id, 'productIds must be an array or null');
    for (const pid of c.productIds || []) if (!productIds.has(pid)) add(id, `unknown product id ${pid}`);
    if (c.issuerWide != null) {
      if (typeof c.issuerWide !== 'object' || !Array.isArray(c.issuerWide.exclude)) add(id, 'issuerWide needs an exclude array');
      for (const pid of c.issuerWide?.exclude || []) if (!productIds.has(pid)) add(id, `unknown product id ${pid} in issuerWide.exclude`);
      if (c.productIds?.length) add(id, 'use productIds or issuerWide, not both');
    }
    if (!c.reward || typeof c.reward !== 'object' || !REWARD_FORMS.includes(c.reward.form)) add(id, 'reward.form is missing or not in the list');
    if (!c.reward || !present(c.reward.cap)) add(id, 'reward.cap must be stated (null when the issuer states none)');
    if (!c.minSpend || !present(c.minSpend.kind)) add(id, 'minSpend.kind must be single, cumulative, none or unknown');
    const reg = c.registration;
    if (!reg || !REGISTRATION.includes(reg.status)) add(id, 'registration.status must be required, not-required or unknown');
    else {
      for (const f of ['url', 'opensAt', 'closesAt', 'statedQuota']) if (!present(reg[f])) add(id, `registration.${f} must be present (null when unknown)`);
      for (const f of ['opensAt', 'closesAt']) if (reg[f] != null && !isDay(reg[f])) add(id, `registration.${f} is not a YYYY-MM-DD day`);
    }
    if (!('validFrom' in c) || !('validThrough' in c)) add(id, 'validFrom and validThrough must be present (null when unknown)');
    for (const f of ['validFrom', 'validThrough', 'firstSeenAt', 'checkedAt']) if (c[f] != null && !isDay(c[f])) add(id, `${f} is not a YYYY-MM-DD day`);
    if (!isDay(c.firstSeenAt) || !isDay(c.checkedAt)) add(id, 'firstSeenAt and checkedAt are required days');
    if (isDay(c.validFrom) && isDay(c.validThrough) && c.validThrough < c.validFrom) add(id, 'validThrough is before validFrom');
    if (c.stackable == null || !['yes', 'no', 'unknown'].includes(c.stackable)) add(id, 'stackable must be yes, no or unknown');
    if (!['all', 'basic-only', 'selected', 'unknown'].includes(c.cardholders)) add(id, 'cardholders must be all, basic-only, selected or unknown');
    if (!c.sourceUrl || !/^https:\/\//.test(c.sourceUrl)) add(id, 'missing source: sourceUrl must be https');
    if (c.termsUrl != null && !/^https:\/\//.test(c.termsUrl)) add(id, 'termsUrl must be https or null');
    const quotes = c.quotes;
    if (!Array.isArray(quotes)) add(id, 'quotes must be an array');
    else {
      for (const q of quotes) {
        if (!q || typeof q.text !== 'string' || !q.text.trim()) add(id, 'a quote has no text');
        else if (q.text.length > 160) add(id, 'a quote is longer than 160 characters');
        if (!q?.sourceUrl) add(id, 'a quote has no sourceUrl');
      }
      if (hasAmount(c.reward) && !quotes.length) add(id, 'missing quote for an amount');
    }
  }
  return {valid: !errors.length, errors};
}

// Lazy chunk: the campaign data is not part of the main bundle.
export const loadCampaignSources = () => import("./data/campaigns/sources.json", {with: {type: "json"}}).then(m => m.default);
export const loadCampaigns = region => region === 'hk' ? import('./data/campaigns/hk.json', {with: {type: 'json'}}).then(m => m.default) : Promise.resolve({campaigns: []});
