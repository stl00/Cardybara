#!/usr/bin/env node
// Content freshness report (#1206, epic #1203): per content type, how much is fresh, due or unreadable.
// Usage: node scripts/content-freshness.mjs [--today YYYY-MM-DD] [--card-art PATH] [--rules PATH]
//        [--card-list PATH] [--valuations PATH] [--format json|markdown|both]
// A report path that is not given or cannot be read gives "no data" in the unreadable column, never 0.
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

// The one cadence table (days). `null`: no cadence, the rows are counted only. Rules use their own `review.reviewAfter`.
export const CADENCE_DAYS = {
  cardArt: 7,
  cardList: {US: 7, HK: 90, CA: null},
  valuations: 35,
};
export const NO_DATA = 'no data';
export const NOT_APPLICABLE = 'n/a';

const DAY = 86400000;
const isDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) && !Number.isNaN(Date.parse(v.slice(0, 10)));
const day = v => v.slice(0, 10);
const daysBetween = (from, to) => Math.floor((Date.parse(day(to)) - Date.parse(day(from))) / DAY);
const oldest = dates => dates.filter(isDate).map(day).sort()[0] ?? null;

// Local report shapes (all optional; each is what the weekly check writes):
//   cardArt:    ~/.cardybara/card-art/last-report.json  {at, total, image_unread: [{id}], page_unread: [{id}]}
//   rules:      {at, unreadableRuleIds: [string]}         (rule re-check report, #1205)
//   cardList:   {at, unreadableCardIds: [string]}         (issuer "all cards" page comparison)
//   valuations: {at, unreadableProgrammeIds: [string]}    (valuations re-check, #1207)
export function readReport(path, read = p => readFileSync(p, 'utf8')) {
  if (!path) return null;
  try {
    const r = JSON.parse(read(path));
    return r && typeof r === 'object' ? r : null;
  } catch {
    return null;
  }
}

function row(type, items, {today, cadence, unreadableIds, checkedAt, dueWhen, label = type, sub = false}) {
  // Unreadable wins over due, due over fresh, so total = fresh + due + unreadable.
  let fresh = 0, due = 0, unreadable = 0;
  const unreadableSet = unreadableIds ? new Set(unreadableIds) : null;
  for (const item of items) {
    if (unreadableSet?.has(item.id)) unreadable++;
    else if (cadence === null) continue;
    else if (dueWhen ? dueWhen(item) : isDue(checkedAt(item), cadence, today)) due++;
    else fresh++;
  }
  return {
    type, label, sub, total: items.length,
    fresh: cadence === null ? NOT_APPLICABLE : fresh,
    due: cadence === null ? NOT_APPLICABLE : due,
    unreadable: unreadableSet ? unreadable : NO_DATA,
    oldestCheck: oldest(items.map(checkedAt)),
  };
}

// No check date counts as due; a date counts as fresh while it is within the cadence.
const isDue = (checkedAt, cadence, today) => !isDate(checkedAt) || daysBetween(checkedAt, today) > cadence;

export function buildReport({rules = [], products = [], valuations = {}, reports = {}, today}) {
  const rows = [];

  // Card art: the weekly check.py report is the only source. Without it there is nothing to count.
  const art = reports.cardArt;
  if (art && Number.isFinite(art.total)) {
    const ids = new Set([...(art.image_unread ?? []), ...(art.page_unread ?? [])].map(x => x.id));
    const unreadable = ids.size;
    const stale = !isDate(art.at) || daysBetween(art.at, today) > CADENCE_DAYS.cardArt;
    rows.push({type: 'card art', label: 'card art', sub: false, total: art.total,
      fresh: stale ? 0 : art.total - unreadable, due: stale ? art.total - unreadable : 0, unreadable,
      oldestCheck: isDate(art.at) ? day(art.at) : null});
  } else {
    rows.push({type: 'card art', label: 'card art', sub: false, total: NO_DATA, fresh: NO_DATA, due: NO_DATA, unreadable: NO_DATA, oldestCheck: null});
  }

  // Rules: due once past review.reviewAfter. Withdrawn rules are not shown to users and are not counted.
  const published = rules.filter(r => r.status === 'published');
  const ruleOpts = {today, cadence: undefined, checkedAt: r => r.evidence?.checkedAt,
    dueWhen: r => !isDate(r.review?.reviewAfter) || day(r.review.reviewAfter) < today,
    unreadableIds: reports.rules ? reports.rules.unreadableRuleIds ?? [] : null};
  rows.push(row('rules', published.map(r => ({...r})), {...ruleOpts, label: 'rules'}));
  const byIssuer = new Map();
  for (const r of published) {
    const key = `${r.market?.issuer ?? 'unknown'} (${r.market?.country ?? '?'})`;
    if (!byIssuer.has(key)) byIssuer.set(key, []);
    byIssuer.get(key).push(r);
  }
  for (const [key, items] of [...byIssuer].sort(([a], [b]) => a.localeCompare(b))) {
    rows.push(row('rules', items, {...ruleOpts, label: key, sub: true}));
  }

  // Card list: one row per region; a card with no checkedAt is due.
  for (const region of Object.keys(CADENCE_DAYS.cardList)) {
    const items = products.filter(p => p.region === region);
    rows.push(row('card list', items, {today, cadence: CADENCE_DAYS.cardList[region], checkedAt: p => p.checkedAt,
      unreadableIds: reports.cardList ? reports.cardList.unreadableCardIds ?? [] : null, label: `card list ${region}`}));
  }

  // Point valuations: a programme's own checkedAt, else the file's.
  const programmes = (valuations.programmes ?? []).map(p => ({...p, checkedAt: p.checkedAt ?? valuations.checkedAt}));
  rows.push(row('point valuations', programmes, {today, cadence: CADENCE_DAYS.valuations, checkedAt: p => p.checkedAt,
    unreadableIds: reports.valuations ? reports.valuations.unreadableProgrammeIds ?? [] : null, label: 'point valuations'}));

  return {schema: 'content-freshness/1', today, cadenceDays: CADENCE_DAYS, rows};
}

export function toMarkdown(report) {
  const lines = [`Content freshness as of ${report.today}`, '',
    '| Content | Total | Fresh | Due | Unreadable | Oldest check |', '| --- | --- | --- | --- | --- | --- |'];
  for (const r of report.rows) {
    lines.push(`| ${r.sub ? '&nbsp;&nbsp;' : ''}${r.label} | ${r.total} | ${r.fresh} | ${r.due} | ${r.unreadable} | ${r.oldestCheck ?? NO_DATA} |`);
  }
  return lines.join('\n');
}

function parseArgs(argv) {
  const o = {format: 'both'};
  const names = {'--today': 'today', '--card-art': 'cardArt', '--rules': 'rules', '--card-list': 'cardList', '--valuations': 'valuations', '--format': 'format'};
  for (let i = 0; i < argv.length; i += 2) {
    if (!names[argv[i]] || argv[i + 1] === undefined) throw new Error(`unknown or incomplete argument: ${argv[i]}`);
    o[names[argv[i]]] = argv[i + 1];
  }
  return o;
}

export function run(argv, {out = s => process.stdout.write(s + '\n')} = {}) {
  const o = parseArgs(argv);
  const load = rel => JSON.parse(readFileSync(new URL(rel, `file://${root}/`), 'utf8'));
  const today = o.today ?? new Date().toISOString().slice(0, 10);
  const report = buildReport({
    today,
    rules: load('src/data/knowledge/rules.json'),
    products: load('src/data/card-products.json').products,
    valuations: load('src/data/point-valuations.json'),
    reports: {cardArt: readReport(o.cardArt), rules: readReport(o.rules), cardList: readReport(o.cardList), valuations: readReport(o.valuations)},
  });
  if (o.format !== 'markdown') out(JSON.stringify(report, null, 2));
  if (o.format !== 'json') out(toMarkdown(report));
  return report;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) run(process.argv.slice(2));
