// What the Offers screen shows for public campaigns (#1363, epic #1356): the published campaigns (src/campaigns.js) put next to the
// held cards. Pure functions, so the rules are tested without a browser. A campaign is never invented or guessed: a card whose
// product is unknown, or an issuer-wide scope that does not name the card, is never a match (campaigns.js eligibility).
import {campaignState, eligibility, hkDay, isDay, ENDING_SOON_DAYS} from './campaigns.js';
import {matchCardProduct} from './productCatalog.js';

export const REGISTRATION_SOON_DAYS = 7;
const dayNumber = day => Math.round(Date.parse(day + 'T00:00:00Z') / 86400000);
const left = (day, today) => isDay(day) ? dayNumber(day) - dayNumber(today) : null;

// The campaign data's language codes for the app's language codes.
export const campaignLang = language => language === 'en-US' ? 'en' : language === 'zh-TW' ? 'zh-Hant' : 'zh-Hans';

// The held card as campaigns see it: its product (chosen or recognised) and its issuer.
export function heldCard(card) {
  const productId = card.productId || matchCardProduct({...card, productId: undefined}).product?.id || null;
  return {card, productId, issuer: card.bank};
}

/**
 * `campaigns` is the campaign file's array, `cards` the held cards, `now` an instant (Hong Kong day rules). Rows are sorted:
 * registration closing soon, ending soon, then the rest, each by end date. A campaign for a card that is not held is dropped
 * unless `showNotHeld`. Ended and withdrawn ones never appear.
 */
export function campaignModel({campaigns, cards, now = new Date(), card = 'all', needsRegistration = false, soonOnly = false, showNotHeld = false}) {
  const today = hkDay(now);
  const held = (cards || []).filter(c => c && typeof c.id === 'string').map(heldCard);
  const all = [];
  for (const c of campaigns || []) {
    const state = campaignState(c, today);
    if (state === 'ended' || state === 'inactive') continue;
    const fits = held.map(h => ({h, fit: eligibility(c, [{productId: h.productId, issuer: h.issuer}])})).filter(x => x.fit !== 'no');
    const fit = fits.some(x => x.fit === 'match') ? 'match' : fits.length ? 'check-eligibility' : 'none';
    const reg = c.registration || {};
    const regLeft = reg.status === 'required' ? left(reg.closesAt, today) : null;
    const regSoon = regLeft !== null && regLeft >= 0 && regLeft <= REGISTRATION_SOON_DAYS;
    const endLeft = left(c.validThrough, today);
    const soon = state === 'ending-soon' || regSoon;
    all.push({campaign: c, state, fit, cards: fits.map(x => x.h.card), regSoon, regClosed: regLeft !== null && regLeft < 0, soon, endLeft,
      rank: regSoon ? 0 : state === 'ending-soon' ? 1 : 2});
  }
  const shown = all.filter(r => (showNotHeld || r.fit !== 'none') && (card === 'all' || r.cards.some(k => k.id === card))
    && (!needsRegistration || r.campaign.registration?.status === 'required') && (!soonOnly || r.soon))
    .toSorted((a, b) => a.rank - b.rank || (a.campaign.validThrough ?? '9999') .localeCompare(b.campaign.validThrough ?? '9999') || a.campaign.id.localeCompare(b.campaign.id));
  return {rows: shown, total: all.filter(r => r.fit !== 'none').length, hidden: all.filter(r => r.fit === 'none').length,
    soon: all.filter(r => r.fit !== 'none' && r.soon).length, today, soonDays: ENDING_SOON_DAYS};
}

// Per issuer among the held cards: is it in the source register, and is its list known to be incomplete?
// `sources` is src/data/campaigns/sources.json. lastRead.unreadable === true marks a source that could not be read in full.
export function coverage({cards, sources}) {
  const byIssuer = new Map((sources?.sources || []).map(s => [s.issuer, s]));
  const issuers = [...new Set((cards || []).map(c => c.bank))];
  return issuers.map(issuer => ({issuer, covered: byIssuer.has(issuer), incomplete: byIssuer.get(issuer)?.lastRead?.unreadable === true}));
}
