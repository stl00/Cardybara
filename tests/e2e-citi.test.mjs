// The Citi US E2E step (stl00/Cardybara#486) offers Citi US in the extracted package copy when the shipped bank
// list leaves it out, and the synthetic Citi page carries a www sign-in over to online.citi.com.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import vm from 'node:vm';
import {navigation} from '../extension-next/recipe-core.js';
import {BROKEN_CITI,CITI_HOSTS,changeCitiRecord,citiCapturedAt,citiKept,citiRewardsProblem,citiStatementRow,citiValues,dropCitiClosing,offerCiti} from '../scripts/e2e-extension.mjs';
import {translations} from '../src/i18n/index.js';

const scope = banks => `export const BUILD_BANKS=${JSON.stringify(banks)};\nexport const BUILD_SCOPE="cardybara-scope:x";\n`;
async function offered(banks) {
  const dir = await mkdtemp(join(tmpdir(), 'cardybara-citi-'));
  try {
    await writeFile(join(dir, 'build-scope.js'), scope(banks));
    await offerCiti(dir);
    return await readFile(join(dir, 'build-scope.js'), 'utf8');
  } finally { await rm(dir, {recursive: true, force: true}); }
}

test('a bank list without Citi US gets it added, and nothing else changes', async () => {
  assert.equal(await offered(['Chase', 'Amex US']), scope(['Chase', 'Amex US', 'Citi US']));
});

test('the wallet bundle next to the scope marker gets the same addition, and other files are left alone', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cardybara-citi-'));
  try {
    await writeFile(join(dir, 'build-scope.js'), scope(['Chase', 'Amex US']));
    await mkdir(join(dir, 'assets'));
    const bundle = 'const a=["Chase","Amex US"],b="cardybara-scope:Chase,Amex US";export{a,b};';
    await writeFile(join(dir, 'assets', 'index-x.js'), bundle);
    await writeFile(join(dir, 'worker.js'), 'const banks=["Chase","Amex US"];');
    await writeFile(join(dir, 'assets', 'index-y.js'), 'OL=[`Chase`,`Amex US`],Use=`cardybara-scope:Chase,Amex US`;');
    await offerCiti(dir);
    assert.equal(await readFile(join(dir, 'assets', 'index-x.js'), 'utf8'), 'const a=["Chase","Amex US","Citi US"],b="cardybara-scope:Chase,Amex US";export{a,b};');
    assert.equal(await readFile(join(dir, 'assets', 'index-y.js'), 'utf8'), 'OL=[`Chase`,`Amex US`,`Citi US`],Use=`cardybara-scope:Chase,Amex US`;', 'the minifier\'s backtick quotes');
    assert.equal(await readFile(join(dir, 'worker.js'), 'utf8'), 'const banks=["Chase","Amex US"];', 'a file without the scope marker is not touched');
  } finally { await rm(dir, {recursive: true, force: true}); }
});

test('a list that has Citi US, or offers every bank, is left as it is', async () => {
  assert.equal(await offered(['Chase', 'Citi US']), scope(['Chase', 'Citi US']));
  assert.equal(await offered(null), scope(null));
});

test('both Citi hosts are served the synthetic Citi page, and www hands the sign-in to online', async () => {
  assert.deepEqual(CITI_HOSTS, ['www.citi.com', 'online.citi.com']);
  const page = await readFile(new URL('./fixtures/synthetic-citi.html', import.meta.url), 'utf8');
  assert.match(page, /https:\/\/online\.citi\.com\/US\/ag\/dashboard\/summary\?synthetic-signed-in=1/);
  assert.match(page, /q\.get\('synthetic-signed-in'\)==='1'/);
  // stl00/Cardybara#866: the handover is used once and taken off the address, so a reload after the session ends signs out.
  assert.match(page, /q\.delete\('synthetic-signed-in'\);history\.replaceState\(/);
});

// stl00/Cardybara#827: the statement date and the not-collected rewards on the wallet page, in any of the three languages.
const words = zh => [zh, translations['en-US']?.[zh], translations['zh-TW']?.[zh]].filter(Boolean);

test('the statement date row is found by its label in each language, and only by it', () => {
  const labels = words('账单日').map(w => w + ' · ');
  assert.equal(labels.length, 3, 'the statement date label is translated into both other languages');
  for (const w of words('账单日')) {
    const rows = [{label: words('余额 · {0}')[0].replace('{0}', 'Dec 1'), value: '$1.00'}, {label: `${w} · Dec 1`, value: '2030-11-25'}];
    assert.deepEqual(citiStatementRow(rows, labels), rows[1], w);
  }
  assert.equal(citiStatementRow([{label: '上期账单结欠 · Dec 1', value: '$1.00'}, {label: '还款日 · Dec 1', value: '2030-12-19'}], labels), null);
});

test('the Citi connection passes only when the bank and both cards show rewards as not collected', () => {
  const lang = {reward: words('积分'), notCollected: words('此版本不采集')};
  for (const nc of lang.notCollected) {
    const tag = `${lang.reward[0]} · ${nc}`, card = words('余额与账单')[0] + ' ✓';
    assert.equal(citiRewardsProblem({bank: [card, tag], cards: [card, tag, card, tag]}, lang), null, nc);
  }
  const nc = lang.reward[0] + ' · ' + lang.notCollected[0], card = '余额与账单 ✓';
  assert.match(citiRewardsProblem({bank: [card], cards: [card, nc, card, nc]}, lang), /connection does not show its rewards as not collected/, 'reward section missing');
  assert.match(citiRewardsProblem({bank: [card, lang.reward[0] + ' ✓'], cards: [card, nc, card, nc]}, lang), /connection does not show/, 'rewards shown as read');
  assert.match(citiRewardsProblem({bank: [card, nc], cards: [card, nc, card, lang.reward[0] + ' ✓']}, lang), /cards do not both show/, 'one card read');
  assert.match(citiRewardsProblem({bank: [card, nc], cards: [card, nc, card]}, lang), /cards do not both show/, 'one card missing');
  assert.match(citiRewardsProblem({}, lang), /connection does not show/);
});

test('the negative control drops the Citi statement closing date from the packaged reader, and nothing else', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cardybara-citi-'));
  try {
    const source = await readFile(new URL('../extension-next/reader.js', import.meta.url), 'utf8');
    const recipes = await readFile(new URL('../extension-next/recipes-packaged.js', import.meta.url), 'utf8');
    await mkdir(join(dir, 'extension-next'));
    await writeFile(join(dir, 'extension-next', 'recipes-packaged.js'), recipes);
    await writeFile(join(dir, 'other.js'), 'export const x=1;');
    await dropCitiClosing(dir);
    const broken = await readFile(join(dir, 'extension-next', 'recipes-packaged.js'), 'utf8');
    assert.equal(await readFile(join(dir, 'other.js'), 'utf8'), 'export const x=1;');
    const read = recipeText => {const context = {self: {}}; vm.createContext(context); vm.runInContext(source, context); const page = navigation(JSON.parse(JSON.stringify(vm.runInNewContext(recipeText.replace('export const PACKAGED_RECIPES=', 'PACKAGED_RECIPES=') + ';PACKAGED_RECIPES'))).recipes['Citi US']).page; return JSON.parse(JSON.stringify(context.self.CardyReader.issuerBilling('Wallaby Traveler Card - 2345\nCurrent Balance\n$12.34\nStatement closing Nov 25, 2030\nPayment due on Dec 19, 2030', 'Citi US', {id: 'x', tail: '2345', currency: 'USD'}, [], 'C1', page)));};
    assert.equal(read(recipes).find(i => i.key === 'statementDate')?.date, '2030-11-25');
    const after = read(broken);
    assert.equal(after.find(i => i.key === 'statementDate'), undefined, 'no statement date from the broken recipe');
    assert.deepEqual(after, read(recipes).filter(i => i.key !== 'statementDate'), 'the other Citi readings are unchanged');
    await assert.rejects(dropCitiClosing(dir), /found 0/, 'a package without the rule is reported, not silently passed');
  } finally { await rm(dir, {recursive: true, force: true}); }
  assert.match('Citi US: read-back mismatch:\n  2345 statementDate: expected "2030-11-25", got undefined\n  6789 statementDate: expected "2030-11-26", got undefined\nrecords: []', BROKEN_CITI['a reader that drops the Citi statement closing date'][0]);
  assert.ok(BROKEN_CITI['no online.citi.com host permission'], 'the host permission control is kept');
});

// stl00/Cardybara#866: a second Citi refresh after the session lapses keeps the records while it waits, and reads the same values again.
const e2eState = () => ({
  discoveredCards: [{id: 'c1', bank: 'Citi US', tail: '2345', name: 'Wallaby Traveler Card'}, {id: 'c2', bank: 'Citi US', tail: '6789', name: 'Dingo Card'}, {id: 'x1', bank: 'Chase', tail: '1234', name: 'Synthetic'}],
  agentRecords: [
    {bank: 'Citi US', cardId: 'c1', kind: 'card', key: 'balance', value: 12.34, capturedAt: '2030-11-01T00:00:00Z'},
    {bank: 'Citi US', cardId: 'c1', kind: 'billing', key: 'statementDate', date: '2030-11-25', capturedAt: '2030-11-01T00:00:00Z'},
    {bank: 'Citi US', cardId: 'c2', kind: 'billing', key: 'due', date: '2030-12-20', capturedAt: '2030-11-01T00:00:02Z'},
    {bank: 'Chase', cardId: 'x1', kind: 'card', key: 'balance', value: 5, capturedAt: '2030-11-02T00:00:00Z'},
  ],
  records: {Chase: {x1: {balance: {value: 5, capturedAt: '2030-11-02T00:00:00Z'}}}},
});

test('the kept Citi snapshot notices a changed or dropped Citi record, a dropped card and a changed Chase record', () => {
  const kept = citiKept(e2eState());
  assert.equal(citiKept(e2eState()), kept);
  const changes = {
    'a changed card field': s => { s.agentRecords[0].value = 12.35; },
    'a dropped statementDate': s => { s.agentRecords.splice(1, 1); },
    'a changed due date': s => { s.agentRecords[2].date = '2030-12-21'; },
    'a dropped Citi card': s => { s.discoveredCards.splice(1, 1); },
    'a changed Chase record': s => { s.records.Chase.x1.balance.value = 6; },
  };
  for (const [name, change] of Object.entries(changes)) {
    const s = e2eState(); change(s);
    assert.notEqual(citiKept(s), kept, name);
  }
  const run = e2eState(); run.run = {id: 'r2', jobs: [{bank: 'Citi US', status: 'needs_login'}]};
  assert.equal(citiKept(run), kept, 'the waiting run itself is not part of the kept records');
});

test('a second read gives the same values when only the capture times move', () => {
  const first = e2eState(), again = e2eState();
  for (const r of again.agentRecords) r.capturedAt = '2030-11-03T00:00:00Z';
  again.agentRecords.reverse();
  assert.equal(citiValues(again), citiValues(first));
  assert.ok(citiCapturedAt(again) > citiCapturedAt(first));
  assert.equal(citiCapturedAt(first), Date.parse('2030-11-01T00:00:02Z'), 'Chase capture times are left out');
  assert.equal(citiCapturedAt({}), 0);
  again.agentRecords.find(r => r.key === 'due').date = '2030-12-21';
  assert.notEqual(citiValues(again), citiValues(first));
});

test('the negative control changes one stored Citi card value, and runs on its own in the worker', () => {
  const s = e2eState(), kept = citiKept(s);
  const changed = vm.runInNewContext(`(${changeCitiRecord})(s)`, {s: structuredClone(s)});
  assert.notEqual(citiKept(changed), kept);
  assert.equal(changed.agentRecords.find(r => r.bank === 'Citi US' && r.key === 'balance').value, 13.34);
  assert.equal(citiKept({...changed, agentRecords: s.agentRecords}), kept, 'nothing else is changed');
  assert.throws(() => changeCitiRecord({agentRecords: []}), /no Citi card record/);
  assert.match('Citi US: records changed while waiting for a sign-in after the session expired:\n  before {}\n  after  {}', BROKEN_CITI['a Citi record changed while waiting for a sign-in'][0]);
});
