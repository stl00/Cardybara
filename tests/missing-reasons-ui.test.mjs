// #1340: a missing field is worded by its reason on the tile, in the detail and on the payments row. All cards are made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {tileDue} from '../src/paymentStates.js';
import {catalogFiles, mergeCatalog} from '../src/i18n/index.js';

const root = new URL('..', import.meta.url).pathname;
const asOf = '2026-11-10';
const base = {id: 'synthetic', region: 'US', name: 'Synthetic Card', tail: '0000', currency: 'USD', updated: '2026-11-09', identitySource: 'manual'};
const manual = {...base, bank: 'Capital One'};                    // no automatic source
const unread = {...base, bank: 'Chase'};                           // connectable, never read
const missed = {...base, bank: 'Chase', balance: 5, fieldDates: {balance: '2026-11-09T10:00:00Z'}}; // read reached, due missing
const noPay = {...base, bank: 'Chase', balance: 5, paymentStatus: 'No payment due', fieldDates: {balance: '2026-11-09T10:00:00Z', paymentStatus: '2026-11-09T10:00:00Z'}};
const typed = {...manual, statement: 40, due: '2026-11-25', manualBill: {statement: '2026-11-07T00:00:00.000Z', due: '2026-11-07T00:00:00.000Z'}, fieldDates: {statement: '2026-11-07T00:00:00.000Z', due: '2026-11-07T00:00:00.000Z'}};

let mod;
async function render(lang, run) {
  mod ??= (async () => {
    const {outputFiles: [out]} = await build({stdin: {contents: `import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {App,Row} from 'antd';import {I18nProvider} from './src/i18n.jsx';import {activateLanguage} from './src/i18n-core.js';
      import {CostProvider} from './src/CostTrackingUI.jsx';import {PersonalProvider} from './src/PersonalWallet.jsx';import CardDetail from './src/CardDetail.jsx';import WalletTile from './src/WalletTile.jsx';import {PaymentRow} from './src/PaymentAssistant.jsx';import {paymentItem} from './src/paymentStates.js';
      const wrap=(lang,el)=>{activateLanguage(lang);const h=React.createElement;return renderToStaticMarkup(h(I18nProvider,null,h(App,null,h(CostProvider,null,h(PersonalProvider,null,el)))));};
      const amount=n=>n==null?'?':'$'+n;
      export const detail=(lang,card)=>wrap(lang,React.createElement(CardDetail,{card,cards:[card],urls:{},amount,fieldDate:()=>'2026-11-09'}));
      export const tile=(lang,card)=>wrap(lang,React.createElement(Row,null,React.createElement(WalletTile,{card,amount})));
      export const pay=(lang,card)=>wrap(lang,React.createElement(PaymentRow,{item:paymentItem(card,[],'2026-11-10'),money:amount,urls:{},onDetail(){},onEditBill(){},onMark(){},onUndo(){},lead:true}));`, resolveDir: root, loader: 'jsx'},
      bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic', logLevel: 'silent', define: {'import.meta.env': '{}'}, loader: {'.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl', '.jpg': 'dataurl', '.webp': 'dataurl'}});
    const module = {exports: {}}; new Function('module', 'exports', 'require', out.text)(module, module.exports, createRequire(new URL('../package.json', import.meta.url)));
    return module.exports;
  })();
  const m = await mod, store = new Map([['cardybara-language', lang]]);
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {value: {getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k)}, configurable: true, writable: true});
  try { return run(m).replace(/<style[\s\S]*?<\/style>/g, ''); } finally { before ? Object.defineProperty(globalThis, 'localStorage', before) : delete globalThis.localStorage; }
}

test('the tile words a card with no automatic source apart from one not read yet and one that was read', async () => {
  const a = await render('zh-CN', m => m.tile('zh-CN', manual)), b = await render('zh-CN', m => m.tile('zh-CN', unread)), c = await render('zh-CN', m => m.tile('zh-CN', missed));
  assert.match(a, /手动管理/); assert.doesNotMatch(a, /待更新|尚未读取|还款日未知/);
  assert.match(b, /尚未读取/); assert.doesNotMatch(b, /手动管理|还款日未知/);
  assert.match(c, /还款日未知/); assert.doesNotMatch(c, /手动管理|尚未读取/);
  assert.doesNotMatch(a, /ant-tag-(error|warning)/, 'a manual card is not an error');
});
test('a tile shows one tag: overdue, then the due date, then an unknown due date', () => {
  assert.deepEqual(tileDue({...missed, due: '2026-11-05', statement: 10, fieldDates: {...missed.fieldDates, due: '2026-11-09T10:00:00Z', statement: '2026-11-09T10:00:00Z'}}, [], asOf), {kind: 'overdue'});
  assert.deepEqual(tileDue({...missed, due: '2026-11-20', statement: 10, fieldDates: {...missed.fieldDates, due: '2026-11-09T10:00:00Z', statement: '2026-11-09T10:00:00Z'}}, [], asOf), {kind: 'date', date: '2026-11-20'});
  assert.deepEqual(tileDue(missed, [], asOf), {kind: 'unknown_due'});
  assert.equal(tileDue(manual, [], asOf), null);
  assert.equal(tileDue(unread, [], asOf), null);
});
test('a no-payment or handled card never shows the unknown due date', async () => {
  assert.equal(tileDue(noPay, [], asOf), null);
  assert.doesNotMatch(await render('zh-CN', m => m.tile('zh-CN', noPay)), /还款日未知/);
  const withDue = {...missed, due: '2026-11-05', statement: 10, fieldDates: {...missed.fieldDates, due: '2026-11-09T10:00:00Z', statement: '2026-11-09T10:00:00Z'}};
  const handled = [{key: JSON.stringify(['synthetic', 'date', '2026-11-05']), at: '2026-11-09T00:00:00Z'}];
  assert.equal(tileDue(withDue, handled, asOf), null);
});
test('the detail words each missing figure by its reason and offers the bill editor only where it can take it', async () => {
  const a = await render('zh-CN', m => m.detail('zh-CN', manual)), b = await render('zh-CN', m => m.detail('zh-CN', unread)), c = await render('zh-CN', m => m.detail('zh-CN', missed));
  assert.match(a, /不支持自动读取 · 可手动填写/); assert.match(a, /card-fill-by-hand/); assert.doesNotMatch(a, /上次读取没有找到这一项/);
  assert.match(b, /尚未读取/); assert.doesNotMatch(b, /card-fill-by-hand|上次读取没有找到这一项/);
  assert.match(c, /上次读取没有找到这一项/); assert.doesNotMatch(c, /card-fill-by-hand|不支持自动读取/);
  const d = await render('zh-CN', m => m.detail('zh-CN', noPay));
  assert.doesNotMatch(d, /上次读取没有找到这一项|不支持自动读取/, 'the bank said none: its own wording');
});
test('a value the user typed says so with its date, never as a bank reading', async () => {
  const detail = await render('zh-CN', m => m.detail('zh-CN', typed));
  assert.match(detail, /你填写的 · 2026-11-07/);
  const pay = await render('zh-CN', m => m.pay('zh-CN', typed));
  assert.match(pay, /你填写的 · 2026-11-07/);
});
test('the payments row words the due date by its reason', async () => {
  const a = await render('zh-CN', m => m.pay('zh-CN', manual)), b = await render('zh-CN', m => m.pay('zh-CN', unread)), c = await render('zh-CN', m => m.pay('zh-CN', missed));
  assert.match(a, /不支持自动读取 · 可手动填写/); assert.match(a, /payment-fill/); assert.match(a, /手动管理/);
  assert.match(b, /尚未读取/); assert.doesNotMatch(b, /payment-fill/);
  assert.match(c, /上次读取没有找到这一项/); assert.match(c, /还款日未知/);
  const d = await render('zh-CN', m => m.pay('zh-CN', noPay));
  assert.doesNotMatch(d, /还款日未知|上次读取没有找到这一项/);
});
test('the three languages say the same distinctions', async () => {
  const en = await render('en-US', m => m.detail('en-US', manual)), tw = await render('zh-TW', m => m.detail('zh-TW', manual));
  assert.match(en, /Not read automatically · you can fill it in/); assert.match(tw, /不支援自動讀取 · 可手動填寫/);
  assert.match(await render('en-US', m => m.tile('en-US', manual)), /Managed by hand/);
  assert.match(await render('zh-TW', m => m.tile('zh-TW', missed)), /還款日未知/);
});
test('every new string exists in en-US and zh-TW, and the add-card form says it once', () => {
  const catalog = mergeCatalog(catalogFiles);
  const keys = ['手动管理', '不支持自动读取 · 可手动填写', '不支持自动读取', '尚未读取', '上次读取没有找到这一项', '还款日未知', '这张卡不支持自动读取：余额、账单和还款日要你自己填写。', '保存后，在卡片详情里点“手动填写账单”。'];
  for (const k of keys) for (const l of ['en-US', 'zh-TW']) assert.ok(catalog[l][k], `${l}: ${k}`);
  const form = readFileSync(new URL('../src/WalletOnboarding.jsx', import.meta.url), 'utf8');
  assert.match(form, /add-card-manual/);
  assert.match(form, /fieldReason\(\{bank:chosenBank/, 'the form asks fieldReason, it does not keep its own list');
});
