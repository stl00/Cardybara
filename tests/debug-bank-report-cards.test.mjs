// stl00/Cardybara#1081: `debug:bank --report` writes one fixture per card page, besides the summary one.
// Offline; every name and value here is invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {buildReport} from '../extension-next/problem-report.js';

const page = rows => ({schema: 1, host: 'online.citi.com', path: '/US/ag/dashboard', hashShape: '', lang: 'en', title: 'Synthetic', rows: rows.map(text => ({tag: 'div', text}))});
const script = new URL('../scripts/debug-bank.mjs', import.meta.url).pathname;

function run(report) {
  const dir = mkdtempSync(join(tmpdir(), 'debug-bank-'));
  try {
    writeFileSync(join(dir, 'report.json'), JSON.stringify(report));
    const out = join(dir, 'fixtures');
    const result = spawnSync(process.execPath, [script, '--parse-only', '--report', join(dir, 'report.json'), '--out', out], {encoding: 'utf8', timeout: 60000});
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return Object.fromEntries(readdirSync(out).map(name => [name, JSON.parse(readFileSync(join(out, name), 'utf8'))]));
  } finally { rmSync(dir, {recursive: true, force: true}); }
}

const records = {a: {balance: 1, statement: 2}, b: {balance: 3, paymentStatus: 'x'}};

test('a Citi US report with two card pages writes the summary fixture and one fixture per card page', () => {
  const structure = {capturedAt: '2030-01-01T00:00:00.000Z', report: page(['CREDIT CARDS', 'Welcome back']), cards: [
    {card: 'card-1', capturedAt: null, report: page(['Current Balance', '$12.34', 'No payment due'])},
    {card: 'card-2', capturedAt: null, report: page(['Minimum Payment Due', '$5.00', 'AutoPay is on'])}]};
  const report = buildReport({bank: 'Citi US', job: {status: 'partial'}, records, structure, createdAt: '2030-01-02T00:00:00.000Z'});
  const files = run(report);
  const names = Object.keys(files).sort();
  assert.equal(names.length, 3);
  const [one, two] = ['card-1', 'card-2'].map(c => files[names.find(n => n.endsWith('-' + c + '.json'))]);
  const summary = files[names.find(n => !/-card-\d+\.json$/.test(n))];
  assert.match(summary.text, /CREDIT CARDS/);
  assert.doesNotMatch(summary.text, /No payment due/);
  assert.match(one.text, /Current Balance/);
  assert.match(one.text, /No payment due/);
  assert.doesNotMatch(one.text, /AutoPay/);
  assert.match(two.text, /Minimum Payment Due/);
  assert.match(two.text, /AutoPay is on/);
  for (const f of [one, two]) {
    assert.equal(f.card.tail, '0000');
    assert.ok(f.id.endsWith('card-' + (f === one ? 1 : 2)));
    assert.ok(Object.values(f.expected).every(v => v === '__fill__'), 'no real value in expected');
  }
});

test('a card fixture expects that card\'s own missing fields', () => {
  const structure = {capturedAt: 'T', report: page(['CREDIT CARDS']), cards: [{card: 'card-2', report: page(['Current Balance'])}]};
  const report = buildReport({bank: 'Citi US', job: {status: 'partial'}, records, structure, createdAt: 'T'});
  const expected = report.cards.find(c => c.card === 'card-2');
  const want = Object.entries(expected.fields).filter(([, v]) => v === 'missing').map(([k]) => k);
  const files = run(report);
  const card = Object.values(files).find(f => f.id.endsWith('-card-2'));
  assert.deepEqual(Object.keys(card.expected), want.length ? want : ['balance']);
});

test('a report without card pages writes the single summary fixture as before', () => {
  const report = buildReport({bank: 'Chase', job: {status: 'partial'}, records, structure: {capturedAt: 'T', report: page(['Current balance'])}, createdAt: '2030-01-02T00:00:00.000Z'});
  const files = run(report);
  assert.deepEqual(Object.keys(files), ['report-chase-2030-01-02t00-00-00-000z.json']);
  assert.match(Object.values(files)[0].text, /Current balance/);
  assert.equal(Object.values(files)[0].card.id, 'report-card-1');
});
