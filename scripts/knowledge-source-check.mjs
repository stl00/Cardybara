#!/usr/bin/env node
// Fingerprint file: URL -> {hash, date} (page text hash and when it was last confirmed) plus lastCheck (last rotation visit).
// Weekly re-check of knowledge rule sources on an 8-week rotation (#1205, part of #1203).
//   plan   [--limit 50] [--date YYYY-MM-DD]                     list this week's source URLs
//   check  --out report.json [--limit 50] [--date D] [--delay-ms 1500]   fetch the planned URLs (signed-out GET) and compare
//   renew  <report.json>                                        move dates of rules whose sources are all unchanged
// Outcomes per rule: unchanged | changed | unreadable. Unreadable is never counted as unchanged.
// A rule without quotes is compared by page fingerprint; with no stored fingerprint yet it is `changed` (reason
// `no-baseline`), and `renew` records the fingerprint so the next rotation can compare.
import {readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const dataDir = new URL('../src/data/knowledge/', import.meta.url);
export const PATHS = {
  rules: fileURLToPath(new URL('rules.json', dataDir)),
  sources: fileURLToPath(new URL('sources.json', dataDir)),
  fingerprints: fileURLToPath(new URL('source-fingerprints.json', dataDir))
};
export const DEFAULTS = {limit: 50, skipDays: 28, renewDays: 90, minChars: 500, timeoutMs: 20000};
const USER_AGENT = 'Mozilla/5.0 (compatible; CardybaraRuleCheck/1.0; +public-pages-only)';
const LOGIN_PATH = /(^|[/._-])(log-?in|sign-?in|sign-?on|logon|sso|authenticate|auth)([/._?-]|$)/i;

export const isDate = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));
export const addDays = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

// Normalised text: NFKC, trademark marks removed, quotes and dashes flattened, whitespace collapsed, lower case.
export function normalise(text) {
  return String(text ?? '')
    .replace(/[®™℠©]/g, '')
    .normalize('NFKC')
    .replace(/[‘’‚‛′]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/[​-‍﻿­]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}
export const fingerprint = text => createHash('sha256').update(normalise(text)).digest('hex');

const ENTITIES = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', reg: '®', trade: '™', copy: '©', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—'};
export function htmlToText(html) {
  return String(html)
    .replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(sup|sub)\b[^>]*>\s*(?:®|™|&reg;|&trade;|&#174;|&#8482;)\s*<\/\1>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      if (e[0] === '#') {
        const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
        return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ' ';
      }
      return ENTITIES[e.toLowerCase()] ?? ' ';
    });
}

// PDF text via pypdf in an isolated python; bytes go in on stdin, text comes out on stdout.
export function pdfToText(bytes) {
  const code = 'import sys,io\nfrom pypdf import PdfReader\nr=PdfReader(io.BytesIO(sys.stdin.buffer.read()))\nsys.stdout.write("\\n".join((p.extract_text() or "") for p in r.pages))';
  const run = spawnSync('python3', ['-I', '-c', code], {input: Buffer.from(bytes), maxBuffer: 256 * 1024 * 1024, encoding: 'utf8'});
  if (run.status !== 0) throw Error('pdf text extraction failed');
  return run.stdout;
}

const readJson = (path, fallback) => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch (e) { if (fallback !== undefined && e.code === 'ENOENT') return fallback; throw e; } };
const writeJson = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n');

export function loadData(paths = PATHS) {
  return {rules: readJson(paths.rules), sources: readJson(paths.sources), fingerprints: readJson(paths.fingerprints, {})};
}

// Published rules grouped by source URL; one entry per URL with the rules and source ids that point at it.
export function groupByUrl({rules, sources}) {
  const byId = new Map(sources.map(s => [s.id, s]));
  const groups = new Map();
  for (const rule of rules) {
    if (rule.status !== 'published') continue;
    for (const sourceId of rule.evidence?.sourceIds ?? []) {
      const source = byId.get(sourceId);
      if (!source?.url) continue;
      const g = groups.get(source.url) ?? {url: source.url, sourceIds: new Set(), rules: new Map(), reviewAfter: null, checkedAt: null, latest: null};
      g.sourceIds.add(sourceId);
      g.rules.set(rule.id, rule);
      const due = rule.review?.reviewAfter;
      if (due && (!g.reviewAfter || due < g.reviewAfter)) g.reviewAfter = due;
      groups.set(source.url, g);
    }
  }
  for (const g of groups.values()) {
    for (const s of sources) if (g.sourceIds.has(s.id) && s.checkedAt) { if (!g.checkedAt || s.checkedAt < g.checkedAt) g.checkedAt = s.checkedAt; if (!g.latest || s.checkedAt > g.latest) g.latest = s.checkedAt; }
  }
  return groups;
}

// This week's URLs: earliest reviewAfter first, ties by oldest source checkedAt; URLs checked within skipDays are skipped.
export function plan(data, {date, limit = DEFAULTS.limit, skipDays = DEFAULTS.skipDays} = {}) {
  if (!isDate(date)) throw Error('plan needs a valid date');
  const rows = [];
  for (const g of groupByUrl(data).values()) {
    const fp = data.fingerprints?.[g.url];
    const lastChecked = [fp?.date, fp?.lastCheck, g.latest].filter(Boolean).sort().at(-1) ?? null;
    if (lastChecked && daysBetween(lastChecked, date) < skipDays) continue;
    // Looked at within this 8-week rotation: goes behind URLs not yet seen, so a URL that stays due (changed or
    // unreadable) cannot starve the rest and every URL is reached within 8 weeks.
    const seenThisRotation = fp?.lastCheck && daysBetween(fp.lastCheck, date) < skipDays * 2 ? 1 : 0;
    rows.push({seenThisRotation, url: g.url, reviewAfter: g.reviewAfter, checkedAt: g.checkedAt, lastChecked, ruleIds: [...g.rules.keys()].sort(), sourceIds: [...g.sourceIds].sort()});
  }
  rows.sort((a, b) => a.seenThisRotation - b.seenThisRotation || (a.reviewAfter ?? '9999').localeCompare(b.reviewAfter ?? '9999') || (a.checkedAt ?? '').localeCompare(b.checkedAt ?? '') || a.url.localeCompare(b.url));
  return rows.slice(0, limit).map(({seenThisRotation, ...row}) => row);
}

// Signed-out GET of one public URL. Never throws: a failure becomes {ok:false, reason}.
export async function fetchPage(url, {fetchImpl = globalThis.fetch, timeoutMs = DEFAULTS.timeoutMs, pdf = pdfToText} = {}) {
  let res;
  try {
    res = await fetchImpl(url, {method: 'GET', redirect: 'follow', credentials: 'omit', headers: {'user-agent': USER_AGENT, accept: 'text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.5'}, signal: AbortSignal.timeout(timeoutMs)});
  } catch (e) { return {ok: false, reason: `network: ${e?.name || 'error'}`}; }
  const finalUrl = res.url || url;
  if (!res.ok) return {ok: false, reason: `http ${res.status}`, finalUrl};
  const type = String(res.headers?.get?.('content-type') ?? '').toLowerCase();
  try {
    if (type.includes('pdf') || /\.pdf(\?|#|$)/i.test(finalUrl)) {
      return {ok: true, finalUrl, text: pdf(new Uint8Array(await res.arrayBuffer()))};
    }
    return {ok: true, finalUrl, html: await res.text()};
  } catch (e) { return {ok: false, reason: `read: ${e?.message || 'error'}`, finalUrl}; }
}

// Classify a fetched page: usable text or unreadable (login redirect, login form, too short).
export function readPage(page, url, {minChars = DEFAULTS.minChars} = {}) {
  if (!page.ok) return {unreadable: page.reason};
  if (page.finalUrl && page.finalUrl !== url) {
    try {
      const to = new URL(page.finalUrl), from = new URL(url);
      if (LOGIN_PATH.test(to.pathname + to.search) && !LOGIN_PATH.test(from.pathname + from.search)) return {unreadable: 'redirected to a login page'};
    } catch { /* fall through */ }
  }
  const html = page.html ?? '';
  const text = normalise(page.text ?? htmlToText(html));
  if (/<input\b[^>]*type\s*=\s*["']?password/i.test(html) && text.length < minChars * 4) return {unreadable: 'login form'};
  if (text.length < minChars) return {unreadable: 'page too short to be the real content'};
  return {text};
}

// Outcome per rule on one readable page.
export function judgeRules(group, text, storedFingerprint) {
  const norm = normalise(text), fp = fingerprint(text);
  const out = [];
  for (const rule of group.rules.values()) {
    const quotes = (rule.original?.quotes ?? []).filter(q => group.sourceIds.has(q.sourceId));
    if (quotes.length) {
      const missing = quotes.filter(q => !norm.includes(normalise(q.text))).map(q => q.text);
      out.push(missing.length ? {id: rule.id, outcome: 'changed', reason: 'quote-missing', missingQuotes: missing} : {id: rule.id, outcome: 'unchanged'});
    } else if (!storedFingerprint) out.push({id: rule.id, outcome: 'changed', reason: 'no-baseline'});
    else out.push(storedFingerprint === fp ? {id: rule.id, outcome: 'unchanged'} : {id: rule.id, outcome: 'changed', reason: 'fingerprint-differs'});
  }
  return {fingerprint: fp, rules: out};
}

export async function check(data, {date, limit, fetchImpl, pdf, delayMs = 0, minChars, timeoutMs, urls} = {}) {
  const groups = groupByUrl(data);
  const planned = urls ? urls.map(u => ({url: u})) : plan(data, {date, limit});
  const results = [];
  for (const [i, p] of planned.entries()) {
    if (i && delayMs) await new Promise(r => setTimeout(r, delayMs));
    const g = groups.get(p.url);
    const page = await fetchPage(p.url, {fetchImpl, pdf, timeoutMs});
    const read = readPage(page, p.url, {minChars});
    const ids = [...g.rules.keys()].sort();
    if (read.unreadable) {
      results.push({url: p.url, outcome: 'unreadable', reason: read.unreadable, ruleIds: ids, rules: ids.map(id => ({id, outcome: 'unreadable'})), missingQuotes: [], fingerprint: null});
      continue;
    }
    const j = judgeRules(g, read.text, data.fingerprints?.[p.url]?.hash);
    const bad = j.rules.filter(r => r.outcome !== 'unchanged');
    results.push({url: p.url, outcome: bad.length ? 'changed' : 'unchanged', ruleIds: ids, rules: j.rules, missingQuotes: j.rules.flatMap(r => r.missingQuotes ?? []), fingerprint: j.fingerprint});
  }
  return {schema: 1, date, results};
}

// Apply a report: only dates of rules whose every source URL is unchanged, plus fingerprints of readable URLs
// that have no real change (unchanged, or only missing a baseline).
export function renew(data, report, {renewDays = DEFAULTS.renewDays} = {}) {
  if (!isDate(report?.date) || !Array.isArray(report.results)) throw Error('report needs a date and results');
  const date = report.date, reviewAfter = addDays(date, renewDays);
  const urlOutcome = new Map(), ruleOutcome = new Map();
  for (const r of report.results) {
    urlOutcome.set(r.url, r.outcome);
    for (const x of r.rules ?? []) ruleOutcome.set(`${r.url}\n${x.id}`, x.outcome);
  }
  const sourceById = new Map(data.sources.map(s => [s.id, s]));
  const touchedSources = new Set(), renewed = [];
  for (const rule of data.rules) {
    if (rule.status !== 'published' || !rule.evidence?.sourceIds?.length) continue;
    const urls = rule.evidence.sourceIds.map(id => sourceById.get(id)?.url);
    if (urls.some(u => !u || ruleOutcome.get(`${u}\n${rule.id}`) !== 'unchanged')) continue;
    if (date < rule.evidence.checkedAt) continue;
    rule.evidence.checkedAt = date;
    if (rule.review) { rule.review.checkedAt = date; rule.review.reviewAfter = reviewAfter; }
    if (rule.terms?.coupon?.review?.checkedAt) rule.terms.coupon.review.checkedAt = date;
    rule.evidence.sourceIds.forEach(id => touchedSources.add(id));
    renewed.push(rule.id);
  }
  for (const id of touchedSources) { const s = sourceById.get(id); if (s.checkedAt < date) s.checkedAt = date; }
  for (const r of report.results) {
    data.fingerprints[r.url] = {...data.fingerprints[r.url], lastCheck: date};
    const stale = (r.rules ?? []).some(x => x.outcome === 'changed' && x.reason !== 'no-baseline');
    if (r.fingerprint && r.outcome !== 'unreadable' && !stale) data.fingerprints[r.url] = {...data.fingerprints[r.url], hash: r.fingerprint, date};
  }
  return {renewed, reviewAfter};
}

function parseArgs(argv) {
  const opts = {_: []};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) { const v = argv[++i]; if (v === undefined) throw Error(`Missing value for ${argv[i - 1]}`); opts[argv[i - 1].slice(2)] = v; } else opts._.push(argv[i]);
  }
  return opts;
}

async function main() {
  const [command = 'help', ...rest] = process.argv.slice(2);
  const opts = parseArgs(rest);
  const date = opts.date ?? new Date().toISOString().slice(0, 10);
  const limit = opts.limit ? Number(opts.limit) : DEFAULTS.limit;
  const usage = 'knowledge-source-check: plan [--limit N] [--date D] | check --out FILE [--limit N] [--date D] [--delay-ms N] [--url URL] | renew REPORT';
  if (command === 'help') { console.log(usage); return; }
  const data = loadData();
  if (command === 'plan') { console.log(JSON.stringify(plan(data, {date, limit}), null, 2)); return; }
  if (command === 'check') {
    if (!opts.out) throw Error('check needs --out FILE');
    const report = await check(data, {date, limit, delayMs: Number(opts['delay-ms'] ?? 1500), urls: opts.url ? [opts.url] : undefined});
    writeJson(opts.out, report);
    const n = o => report.results.filter(r => r.outcome === o).length;
    console.log(`checked ${report.results.length} URLs: ${n('unchanged')} unchanged, ${n('changed')} changed, ${n('unreadable')} unreadable -> ${opts.out}`);
    return;
  }
  if (command === 'renew') {
    if (!opts._[0]) throw Error('renew needs a report path');
    const res = renew(data, readJson(opts._[0]));
    writeJson(PATHS.rules, data.rules); writeJson(PATHS.sources, data.sources); writeJson(PATHS.fingerprints, data.fingerprints);
    console.log(`renewed ${res.renewed.length} rules to reviewAfter ${res.reviewAfter}`);
    return;
  }
  throw Error(usage);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch(e => { console.error(e.message); process.exitCode = 1; });
