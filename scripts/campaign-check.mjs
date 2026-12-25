#!/usr/bin/env node
// Daily campaign check (#1362, part of #1356). No model call: only signed-out GETs of public issuer pages.
//   node scripts/campaign-check.mjs [--date D] [--out report.json] [--issuer NAME] [--delay-ms 2500] [--due-days 7] [--max-pages 40]
// Reads src/data/campaigns/sources.json, fetches each index once and only the campaign pages that are new or due.
// Per issuer: new | changed | gone | unreadable, plus coverage (recorded / listed).
// A refusal, login redirect, script-only shell, or an index with far fewer links than last time is `unreadable`,
// never "no campaigns" and never "all ended". Fetch and normalisation come from knowledge-source-check.mjs.
import {readFileSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {fetchPage, readPage, normalise, fingerprint, isDate, addDays} from './knowledge-source-check.mjs';

const dir = new URL('../src/data/campaigns/', import.meta.url);
export const DEFAULTS = {delayMs: 2500, dueDays: 7, maxPages: 40, dropRatio: 0.5, minLinks: 1};
const readJson = name => JSON.parse(readFileSync(new URL(name, dir), 'utf8'));
export const loadCampaignData = () => ({sources: readJson('sources.json'), campaigns: readJson('hk.json')});

// "/en/offers/<slug>.html" -> regex capturing the slug (may contain slashes).
export function patternRegex(linkPattern) {
  const [before, after = ''] = linkPattern.split('<slug>');
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${esc(before)}([^?#]+?)${esc(after)}(?:[?#].*)?$`);
}

const stripWww = h => h.replace(/^www\d*\./, '');
// Campaign links on an index page: Map slug -> absolute URL.
export function extractLinks(html, indexUrl, linkPattern) {
  const re = patternRegex(linkPattern), out = new Map();
  for (const m of String(html).matchAll(/href\s*=\s*["']([^"'#][^"']*)["']/gi)) {
    let u;
    try { u = new URL(m[1].replace(/&amp;/g, '&'), indexUrl); } catch { continue; }
    const hit = re.exec(u.pathname);
    if (stripWww(u.host) !== stripWww(new URL(indexUrl).host)) continue;
    if (hit && hit[1] && hit[1] !== 'index' && !hit[1].endsWith('/index')) { u.hash = ''; u.search = ''; if (!out.has(hit[1])) out.set(hit[1], u.href); }
  }
  return out;
}

const hostOf = u => { try { return new URL(u).host; } catch { return ''; } };
// One request at a time, a pause between requests to the same host, one retry on a network error or 5xx.
export function makeFetcher({fetchImpl, delayMs = DEFAULTS.delayMs, sleep = ms => new Promise(r => setTimeout(r, ms)), now = Date.now} = {}) {
  const last = new Map();
  return async url => {
    const host = hostOf(url);
    for (let attempt = 0; attempt < 2; attempt++) {
      const wait = (last.get(host) ?? -Infinity) + delayMs - now();
      if (wait > 0) await sleep(wait);
      last.set(host, now());
      const page = await fetchPage(url, {fetchImpl});
      if (page.ok || !(/^network/.test(page.reason) || /^http 5/.test(page.reason))) return page;
      if (attempt) return page;
    }
  };
}

// readPage plus a refusal check: a short page that says access is denied is unreadable, whatever its status code.
const REFUSAL = /access denied|request blocked|forbidden|unusual traffic|are you a robot/i;
export function readAny(page, url) {
  const read = readPage(page, url, {minChars: 1});
  if (!read.unreadable && read.text.length < 1500 && REFUSAL.test(read.text)) return {unreadable: 'refused (access denied page)'};
  return readPage(page, url);
}

// Index page -> {links} or {unreadable}. A shell with no campaign links is unreadable, not "no campaigns".
export function readIndex(page, url, source, previousCount) {
  const read = readAny(page, url);
  if (read.unreadable) return {unreadable: read.unreadable};
  const html = page.html ?? '';
  const links = new Map();
  for (const iu of [url]) for (const [k, v] of extractLinks(html, iu, source.linkPattern)) links.set(k, v);
  if (!links.size) return {unreadable: /<script\b/i.test(html) ? 'script-only shell or no campaign links in static HTML' : 'no campaign links found'};
  if (previousCount && links.size < previousCount * DEFAULTS.dropRatio) return {unreadable: `index shrank from ${previousCount} to ${links.size} links`, links};
  return {links};
}

export async function checkIssuer(source, data, {date, fetchPage: get, dueDays = DEFAULTS.dueDays, maxPages = DEFAULTS.maxPages}) {
  const res = {issuer: source.issuer, outcome: 'ok', indexUrls: source.indexUrls ?? [], new: [], changed: [], gone: [], unreadable: [], coverage: null, notes: []};
  if (source.noPublicIndex || !source.indexUrls?.length) { res.outcome = 'no_public_index'; res.notes.push(source.noPublicIndex?.note ?? 'no index recorded'); return res; }
  const records = data.campaigns.campaigns.filter(c => c.issuer === source.issuer);
  const recordedUrls = new Set(records.map(c => c.sourceUrl));
  const leftOut = new Set((source.lastRead?.leftOut ?? []).map(x => x.path));
  const prev = source.lastRead?.indexCount ?? 0;
  const listed = new Map();
  for (const iu of source.indexUrls) {
    const page = await get(iu);
    const idx = readIndex(page, iu, source, prev);
    if (idx.unreadable) { res.unreadable.push({url: iu, reason: idx.unreadable}); continue; }
    for (const [k, v] of idx.links) listed.set(k, v);
  }
  if (res.unreadable.length) {
    // Nothing may be concluded about new/gone from an unreadable index.
    res.outcome = 'unreadable';
    return res;
  }
  const slugOf = new Map([...listed].map(([k, v]) => [v, k]));
  const recorded = [...listed.values()].filter(u => recordedUrls.has(u));
  res.coverage = {listed: listed.size, recorded: recorded.length, leftOut: [...listed.keys()].filter(k => leftOut.has(k)).length};
  res.coverage.ratio = listed.size ? +((res.coverage.recorded + res.coverage.leftOut) / listed.size).toFixed(3) : null;
  for (const [slug, url] of listed) if (!recordedUrls.has(url) && !leftOut.has(slug)) res.new.push({url, slug});
  for (const url of recordedUrls) if (hostOf(url) === hostOf(source.indexUrls[0]) && !slugOf.has(url)) res.gone.push({url, ids: records.filter(c => c.sourceUrl === url).map(c => c.id)});
  // Recorded pages are fetched only when due (checkedAt older than dueDays); new pages are fetched for a fingerprint and a link check.
  const due = [...new Set(recorded)].filter(u => records.filter(c => c.sourceUrl === u).some(c => !c.checkedAt || addDays(c.checkedAt, dueDays) <= date));
  let budget = maxPages;
  for (const url of due) {
    if (budget-- <= 0) { res.notes.push('page budget reached; remaining due pages left for the next run'); break; }
    const read = readAny(await get(url), url);
    if (read.unreadable) { res.unreadable.push({url, reason: read.unreadable}); continue; }
    const norm = normalise(read.text);
    const missing = records.filter(c => c.sourceUrl === url).flatMap(c => (c.quotes ?? []).filter(q => q.sourceUrl === url && !norm.includes(normalise(q.text))).map(q => ({id: c.id, quote: q.text})));
    if (missing.length) res.changed.push({url, reason: 'quote-missing', missing, fingerprint: fingerprint(read.text)});
  }
  for (const n of res.new.slice(0, Math.max(0, budget))) {
    const read = readAny(await get(n.url), n.url);
    if (read.unreadable) { res.unreadable.push({url: n.url, reason: read.unreadable}); continue; }
    n.fingerprint = fingerprint(read.text);
  }
  if (res.new.length > Math.max(0, budget)) res.notes.push('some new pages not fetched (page budget)');
  res.outcome = res.unreadable.length ? 'partial' : (res.new.length || res.changed.length || res.gone.length ? 'changes' : 'no_change');
  return res;
}

export async function run({date, fetchImpl, delayMs, only, dueDays, maxPages, sleep} = {}) {
  if (!isDate(date)) throw Error('run needs a valid date');
  const data = loadCampaignData();
  const get = makeFetcher({fetchImpl, delayMs, sleep});
  const issuers = [];
  for (const s of data.sources.sources) if (!only || s.issuer === only) issuers.push(await checkIssuer(s, data, {date, fetchPage: get, dueDays, maxPages}));
  return {schema: 1, date, issuers, needsModel: issuers.some(i => i.new.length || i.changed.length)};
}

export function summary(report) {
  return report.issuers.map(i => `${i.issuer}: ${i.outcome}` + (i.coverage ? ` listed ${i.coverage.listed}, recorded ${i.coverage.recorded}, left out ${i.coverage.leftOut}` : '') + ` | new ${i.new.length} changed ${i.changed.length} gone ${i.gone.length} unreadable ${i.unreadable.length}` + (i.notes.length ? ` (${i.notes.join('; ')})` : '')).join('\n');
}

async function main() {
  const o = {}; const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i += 2) o[a[i].replace(/^--/, '')] = a[i + 1];
  const report = await run({date: o.date ?? new Date().toISOString().slice(0, 10), only: o.issuer, delayMs: o['delay-ms'] ? Number(o['delay-ms']) : undefined, dueDays: o['due-days'] ? Number(o['due-days']) : undefined, maxPages: o['max-pages'] ? Number(o['max-pages']) : undefined});
  if (o.out) writeFileSync(o.out, JSON.stringify(report, null, 2) + '\n');
  console.log(summary(report));
  console.log(report.needsModel ? 'needs model: yes' : 'needs model: no');
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch(e => { console.error(e.message); process.exitCode = 1; });
