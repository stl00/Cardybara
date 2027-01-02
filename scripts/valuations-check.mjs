#!/usr/bin/env node
// Re-checks src/data/point-valuations.json against the two public pages it cites (#1207, part of #1203).
//   node scripts/valuations-check.mjs [--data PATH] [--fm-file PATH] [--tpg-file PATH]
// Fetches Frequent Miler RRV and The Points Guy monthly valuations (signed out), reads each programme's value and
// prints a JSON diff: per programme `unchanged` / `changed` / `unreadable`. It never edits the data file.
// A programme whose value is missing from a page, or that the page does not show as a number, is `unreadable`
// (the stored value is kept and reported), never 0.
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

export const FM_URL = 'https://frequentmiler.com/reasonable-redemption-values-rrvs/';
export const TPG_URL = 'https://thepointsguy.com/guide/monthly-valuations/';

// Labels as the pages print them (whole table cell, case-insensitive), per programme id.
const LABELS = {
  'amex-mr-us': ['Amex Membership Rewards', 'American Express Membership Rewards'],
  'chase-ur': ['Chase Ultimate Rewards'],
  'citi-thankyou': ['Citi ThankYou Rewards', 'Citi ThankYou'],
  'capital-one-miles': ['Capital One Miles', 'Capital One'],
  'bilt-rewards': ['Bilt', 'Bilt Rewards'],
  'aeroplan': ['Air Canada Aeroplan', 'Aeroplan'],
  'aadvantage': ['American Airlines AAdvantage', 'American AAdvantage', 'AAdvantage'],
  'delta-skymiles': ['Delta SkyMiles'],
  'united-mileageplus': ['United MileagePlus'],
  'southwest-rapid-rewards': ['Southwest Rapid Rewards'],
  'atmos-rewards': ['Alaska Airlines Atmos Rewards', 'Atmos Rewards (Alaska/Hawaiian)', 'Atmos Rewards'],
  'hilton-honors': ['Hilton Honors'],
  'ihg-one-rewards': ['IHG One Rewards'],
  'marriott-bonvoy': ['Marriott Bonvoy'],
  'world-of-hyatt': ['World of Hyatt'],
  'us-bank-altitude': ['U.S. Bank Rewards', 'US Bank'],
  'wells-fargo-rewards': ['Wells Fargo Rewards', 'Wells Fargo'],
  'asia-miles': ['Cathay Asia Miles', 'Cathay Pacific Asia Miles'],
};

const unescape = s => s.replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&#x2F;/g, '/');

/** Page HTML (or text) to a list of non-empty cell strings. */
export function cells(html) {
  return unescape(String(html || '')
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, '\n')
    .replace(/<[^>]+>/g, '\n'))
    .split('\n').map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

/**
 * Value (cents) for one programme: the first cell that is exactly one of its labels, followed within the next
 * three cells by a cell starting with a number ("2.1 (up from 2.05)", "1.6*"). No such pair: null.
 */
export function readValue(list, labels) {
  const want = labels.map(l => l.toLowerCase());
  for (let i = 0; i < list.length; i++) {
    if (!want.includes(list[i].toLowerCase())) continue;
    for (let j = i + 1; j <= i + 3 && j < list.length; j++) {
      const m = list[j].match(/^(\d+(?:\.\d+)?)(?![\d.])\s*(?:[*†‡]|\(|$)/);
      if (m) {
        const v = Number(m[1]);
        return Number.isFinite(v) && v > 0 ? v : null;
      }
    }
  }
  return null;
}

/** {programmeId: value|null} for every known programme on one page. */
export function extractValues(html) {
  const list = cells(html);
  return Object.fromEntries(Object.entries(LABELS).map(([id, labels]) => [id, readValue(list, labels)]));
}

const stored = (p, url) => [p.source, ...(p.otherSources || [])].find(s => s?.url === url)?.value ?? null;
const round = v => Math.round(v * 10000) / 10000;

/** The diff of the data file against the two pages' values. Pure. */
export function compare(data, fm, tpg) {
  const rows = data.programmes.map(p => {
    const sources = [[FM_URL, 'Frequent Miler RRV', fm], [TPG_URL, 'The Points Guy', tpg]]
      .map(([url, name, live]) => ({name, url, stored: stored(p, url), live: live?.[p.id] ?? null}))
      .filter(s => s.stored != null);
    const unreadable = sources.filter(s => s.live == null);
    if (!sources.length) return {id: p.id, status: 'unchanged', current: p.cents, note: 'valued from an issuer or local source, not on these two pages'};
    if (unreadable.length) {
      return {id: p.id, status: 'unreadable', current: p.cents, unreadable: unreadable.map(s => ({name: s.name, url: s.url})), sources};
    }
    // Programmes valued by the published rule (lower of the two) move with it; issuer and local values stay.
    const ruled = /^(Frequent Miler|The Points Guy)/.test(p.source.name);
    const proposed = ruled ? round(Math.min(...sources.map(s => s.live))) : p.cents;
    const changed = proposed !== p.cents || sources.some(s => s.live !== s.stored);
    return {id: p.id, status: changed ? 'changed' : 'unchanged', current: p.cents, proposed, sources};
  });
  const count = s => rows.filter(r => r.status === s).length;
  return {checkedAt: data.checkedAt, summary: {unchanged: count('unchanged'), changed: count('changed'), unreadable: count('unreadable')}, programmes: rows};
}

async function get(url) {
  const res = await fetch(url, {headers: {'user-agent': 'Mozilla/5.0 (compatible; cardybara-valuations-check)'}});
  if (!res.ok) throw Error(`HTTP ${res.status}`);
  return res.text();
}

async function page(file, url) {
  try { return extractValues(file ? readFileSync(file, 'utf8') : await get(url)); }
  catch (e) { process.stderr.write(`could not read ${url}: ${e.message}\n`); return {}; } // every programme on it is unreadable
}

export async function main(argv) {
  const opt = n => argv.includes(n) ? argv[argv.indexOf(n) + 1] : null;
  const data = JSON.parse(readFileSync(opt('--data') || fileURLToPath(new URL('../src/data/point-valuations.json', import.meta.url)), 'utf8'));
  const [fm, tpg] = await Promise.all([page(opt('--fm-file'), FM_URL), page(opt('--tpg-file'), TPG_URL)]);
  process.stdout.write(JSON.stringify(compare(data, fm, tpg), null, 1) + '\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
