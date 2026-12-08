// #1013: every place that lists what sync uploads names the statement date and the point balances (PRIVACY.md,
// "Bank readings in that copy"). #1009 started uploading both while About and the site still listed the old set.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {checkAccountBody} from '../scripts/check-web.mjs';
import {translations} from '../src/i18n/index.js';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const notes = read('src/ReleaseNotes.jsx');
const site = read('site/index.html');

const REQUIRED = {
  'zh-CN': [/账单日/, /积分和奖励余额/, /每张卡、每个积分计划/, /计划名称、余额和单位、读取时间和读取方式/, /页面文字、页面地址或页面证据/],
  'zh-TW': [/帳單日/, /積分和獎勵餘額/, /每張卡、每個積分計劃/, /計劃名稱、餘額和單位、讀取時間和讀取方式/, /頁面文字、頁面網址或頁面證據/],
  'en-US': [/statement date/, /point and reward balances/, /for each card and programme/, /programme name as the bank printed it, the balance and its unit, when it was read and how/, /no page text, page address or page evidence/],
};
// #1036: balances the user typed in (#775) are named in the same lists.
const TYPED = {
  'zh-CN': /你手动输入的积分余额（卡片、积分计划、数额、输入时间）/,
  'zh-TW': /你手動輸入的積分餘額（卡片、積分計劃、數額、輸入時間）/,
  'en-US': /point balances you typed in \(card, programme, amount, when entered\)/i,
};
const names = (copy, lang, where) => { for (const re of [...REQUIRED[lang], TYPED[lang]]) assert.match(copy, re, `${where} (${lang})`); };
const pageStrings = source => [...source.matchAll(/'([^'\n]*[一-鿿][^'\n]*)'/g)].map(m => m[1]);
const SYNC_LIST = /上传到服务器的是钱包数据本身/;

test('the account body still carries the statement date and point balances the copy names', () => {
  const document = {
    bankReadings: {banks: {demo: {patches: [{id: 'card', fields: {statementDate: '2030-01-02'}}]}}},
    rewardReadings: {rows: [{card: 'card', bank: 'demo', label: 'Demo Points', amount: 1, unit: 'points'}]},
  };
  assert.deepEqual(checkAccountBody({document}), []);
});

test('both About pages list the statement date and point balances as synced, in three languages', () => {
  const split = notes.indexOf('export default function ReleaseNotes');
  for (const [page, source] of [['web', notes.slice(0, split)], ['extension', notes.slice(split)]]) {
    const lists = pageStrings(source).filter(s => SYNC_LIST.test(s));
    assert.equal(lists.length, 1, `${page} page has one synced-data list`);
    names(lists[0], 'zh-CN', page);
    for (const lang of ['zh-TW', 'en-US']) names(translations[lang][lists[0]] ?? '', lang, page);
  }
});

test('no About string is left without a translation', () => {
  for (const key of pageStrings(notes)) for (const lang of ['zh-TW', 'en-US']) assert.ok(translations[lang][key], `${lang}: ${key}`);
});

test('the product site lists the statement date and point balances as synced', () => {
  for (const [cls, lang, start] of [['zh', 'zh-CN', '同步开启时，上传到服务器的是'], ['en', 'en-US', 'When sync is on, what goes to the server']]) {
    const lists = [...site.matchAll(new RegExp(`<span class="${cls}">(${start}[^<]*)</span>`, 'g'))];
    assert.equal(lists.length, 1, `${cls} synced-data list`);
    names(lists[0][1], lang, 'site');
  }
});

test('PRIVACY.md and the beta release notes name typed point balances as synced', () => {
  const line = (path, start) => {
    const lines = read(path).split('\n').filter(l => l.startsWith(start));
    assert.equal(lines.length, 1, `${path}: ${start}`);
    return lines[0];
  };
  assert.match(line('PRIVACY.md', '- **Bank readings in that copy:**'), TYPED['en-US']);
  assert.match(line('docs/release-notes/beta-1.md', '- 同步开启时，上传到服务器的是'), TYPED['zh-CN']);
  assert.match(line('docs/release-notes/beta-1.md', '- When sync is on, what goes to the server'), TYPED['en-US']);
});
