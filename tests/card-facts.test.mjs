// #1373: a card's balance, fee, rates and foreign fee are visible without opening a section. Every card here is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {cardFacts, orderRates, rateConditions} from '../src/cardFacts.js';
import {balanceStale} from '../src/paymentStates.js';
import {rateText} from '../src/rateText.js';
import {cardProducts} from '../src/productCatalog.js';
import {catalogFiles, mergeCatalog} from '../src/i18n/index.js';

const asOf = '2026-12-22';
const product = (id, extra = {}) => {
  const p = cardProducts.find(p => p.id === id);
  return {id: 'synthetic', bank: p.bank, region: p.region, name: p.name, tail: '1234', currency: p.region === 'HK' ? 'HKD' : 'USD', identitySource: 'manual', ...extra};
};
const facts = (id, extra, costEvents = []) => cardFacts(product(id, extra), {asOf, costEvents});
const feeEvent = value => ({schema: 1, id: 'e1', kind: 'fee', cardId: 'synthetic', key: 'k', at: '2026-12-01T00:00:00.000Z', value: {currency: 'USD', listedFee: null, waiver: 'none', note: '', deleted: false, ...value}});

test('a card with no annual fee and no card-year credit has no date row', () => {
  const f = facts('chase-us-freedom-unlimited');
  assert.equal(f.fee.amount, 0);
  assert.equal(f.feeDate, null);
  assert.equal(facts('chase-us-freedom-unlimited', {feeDate: {month: 3, day: 1}}).feeDate, null);
  assert.deepEqual(f.rates.all.map(r => r.multiplier), [5, 3, 3, 1.5]);
  assert.equal(f.foreignFee.rate, 3);
});

test('a card with a fee asks for the date, then shows the next one', () => {
  const id = 'chase-us-chase-sapphire-preferred-credit-card';
  assert.ok(facts(id).fee.amount > 0);
  assert.deepEqual(facts(id).feeDate, {day: null, resetOnly: false});
  assert.deepEqual(facts(id, {feeDate: {month: 3, day: 15}}).feeDate, {day: '2027-03-15', resetOnly: false});
  assert.equal(facts(id, {closed: {on: '2026-12-01'}}).feeDate, null, 'a closed card has no next fee');
});

test('a card with no fee whose credits reset on the card year still needs the date', () => {
  const f = facts('us-bank-us-business-shield-visa-card');
  assert.equal(f.fee.amount, 0);
  assert.deepEqual(f.feeDate, {day: null, resetOnly: true});
});

test('the net fee is only the one recorded for the current card year', () => {
  const id = 'chase-us-chase-sapphire-preferred-credit-card';
  assert.equal(facts(id).fee.paid, null);
  const now = {start: '2026-03-15', end: '2027-03-14', charged: 95, refund: 20};
  assert.deepEqual(facts(id, {}, [feeEvent(now)]).fee.paid, {amount: 75, currency: 'USD'});
  assert.equal(facts(id, {}, [feeEvent({...now, charged: null})]).fee.paid, null, 'an unknown charge is not zero');
  assert.equal(facts(id, {}, [feeEvent({...now, start: '2025-03-15', end: '2026-03-14'})]).fee.paid, null, 'last year is not this year');
});

test('an unverified fee stays unknown and asks for nothing', () => {
  const f = facts('barclays-us-barclays-view-mastercard');
  assert.equal(f.fee.amount, null);
  assert.equal(f.feeDate, null);
});

test('no facts for a card whose type or version is not known', () => {
  assert.deepEqual(facts('amex-us-us-corporate-card'), {state: 'variant'});
  assert.deepEqual(cardFacts({id: 'x', bank: 'Chase', region: 'US', name: 'Synthetic Nothing', currency: 'USD'}, {asOf}), {state: 'unconfirmed'});
});

test('seven rates show the best three and the base rate', () => {
  const {all, short} = facts('wells-fargo-us-autograph-card').rates;
  assert.equal(all.length, 7);
  assert.equal(short.length, 4);
  assert.deepEqual(short.at(-1), all.at(-1));
  assert.equal(short.at(-1).multiplier, 1);
});

test('spend per mile ranks the smaller number first and keeps its unit', () => {
  const {all} = facts('hsbc-hk-hk-hsbc-everymile-card').rates;
  assert.deepEqual(all.map(r => [r.multiplier, r.unit]), [[2, 'HKD-per-mile'], [5, 'HKD-per-mile']]);
  assert.match(rateText(all[0]), /^HK\$2 \/ /);
});

test('a condition shared by every rate is said once; one that is not names its categories', () => {
  const rate = (label, condition) => ({label, multiplier: 1, unit: 'cashback-percent', condition});
  assert.deepEqual(rateConditions([rate('a', 'x'), rate('b', 'x')]), [{condition: 'x', labels: []}]);
  assert.deepEqual(rateConditions([rate('a', 'x'), rate('b', 'y')]).map(c => c.labels), [['a'], ['b']]);
  assert.equal(orderRates([]).all.length, 0);
});

// ---- the drawer itself, every section closed ----
const root = new URL('..', import.meta.url).pathname;
let rendered;
async function render(lang, run) {
  rendered ??= (async () => {
    const {outputFiles: [out]} = await build({stdin: {contents: `import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {App} from 'antd';import {I18nProvider} from './src/i18n.jsx';import {activateLanguage} from './src/i18n-core.js';
      import {CostProvider} from './src/CostTrackingUI.jsx';import {PersonalProvider} from './src/PersonalWallet.jsx';import CardDetail from './src/CardDetail.jsx';import CardFacts from './src/CardFacts.jsx';
      export const factsHtml=(lang,card,costEvents,hidden)=>{activateLanguage(lang);const h=React.createElement;return renderToStaticMarkup(h(I18nProvider,null,h(CardFacts,{card,costEvents,amount:n=>hidden?'••••':'$'+n})));};
      export const html=(lang,card,hidden,props)=>{activateLanguage(lang);const h=React.createElement;return renderToStaticMarkup(h(I18nProvider,null,h(App,null,h(CostProvider,null,h(PersonalProvider,null,h(CardDetail,{card,cards:[card],urls:{},hidden,amount:n=>hidden?'••••':n==null?'?':'$'+n,fieldDate:()=>'2026-12-22',...props}))))));};`, resolveDir: root, loader: 'jsx'},
      bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic', logLevel: 'silent', define: {'import.meta.env': '{}'}, loader: {'.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl', '.jpg': 'dataurl', '.webp': 'dataurl'}});
    const module = {exports: {}}; new Function('module', 'exports', 'require', out.text)(module, module.exports, createRequire(new URL('../package.json', import.meta.url)));
    return module.exports;
  })();
  const html = await rendered, m = new Map([['cardybara-language', lang]]);
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {value: {getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k)}, configurable: true, writable: true});
  try { return run(html).replace(/<style[\s\S]*?<\/style>/g, ''); } finally { before ? Object.defineProperty(globalThis, 'localStorage', before) : delete globalThis.localStorage; }
}
const drawer = (lang, card, hidden = false, props = {}) => render(lang, m => m.html(lang, card, hidden, props));
const facts1 = (lang, card, events, hidden) => render(lang, m => m.factsHtml(lang, card, events, hidden));
const words = html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

// The text of one key number or fact, so a figure elsewhere in the drawer cannot stand in for it.
const cell = (html, attr) => { const m = html.match(new RegExp(`<div[^>]*${attr}[^>]*>([\\s\\S]*?)</div>`)); assert.ok(m, attr); return words(m[1]).trim(); };

test('a Freedom Unlimited shows its balance, fee, rates and foreign fee with every section closed', async () => {
  const card = product('chase-us-freedom-unlimited', {balance: 12.34, updated: new Date().toISOString()});
  const html = await drawer('zh-CN', card);
  assert.doesNotMatch(html, /ant-collapse-item-active/);
  assert.equal(cell(html, 'data-number="balance"'), '当前余额 $12.34');
  assert.equal(cell(html, 'data-fact="fee"'), '公布年费 无年费');
  for (const s of ['5% Chase Travel', '3% 餐饮', '3% 药店', '1.5% 其他消费']) assert.ok(cell(html, 'data-fact="rates"').includes(s), s);
  assert.match(cell(html, 'data-fact="foreignFee"'), /^外币手续费 3%$/);
  assert.ok(!words(html).includes('年费日未设置'));
  const masked = await drawer('zh-CN', card, true);
  assert.equal(cell(masked, 'data-number="balance"'), '当前余额 ••••');
  assert.ok(cell(masked, 'data-fact="rates"').includes('5% Chase Travel'), 'published facts are not amounts of the user');
});

test('an old balance says so next to the number, and a yuan balance is shown with it', async () => {
  const old = new Date(Date.now() - 90 * 86400000).toISOString();
  assert.match(cell(await drawer('zh-CN', product('chase-us-freedom-unlimited', {balance: 12.34, updated: old})), 'data-number="balance"'), /读数已过期/);
  const day = n => `2026-12-${n}`, read = d => ({balance: 1, fieldDates: {balance: d}});
  assert.equal(balanceStale(read(day('08')), asOf), false);
  assert.equal(balanceStale(read(day('07')), asOf), true);
  assert.equal(balanceStale({balance: null}, asOf), false, 'nothing read is not an old reading');
  const dual = await drawer('zh-CN', product('hsbc-hk-hk-pulse-dual-currency-diamond', {balance: 0, updated: new Date().toISOString(), otherBalance: {CNY: 7}}));
  assert.match(cell(dual, 'data-number="balance"'), /同卡人民币余额 \$7/);
});

test('the recorded net fee is shown beside the published fee and is masked', async () => {
  const card = product('chase-us-chase-sapphire-preferred-credit-card');
  const events = [feeEvent({start: '2000-01-01', end: '2099-12-31', charged: 95, refund: 20})];
  assert.match(cell(await facts1('zh-CN', card, events, false), 'data-fact="fee"'), /^公布年费 US\$95 · 本持卡年度实付 \$75$/);
  assert.match(cell(await facts1('zh-CN', card, events, true), 'data-fact="fee"'), /^公布年费 US\$95 · 本持卡年度实付 ••••$/);
});

test('rates without a base rate say it is not verified, and a foreign fee keeps its condition', () => {
  assert.equal(facts('amex-us-us-american-express-gold-card').rates.noBase, true);
  assert.equal(facts('chase-us-freedom-unlimited').rates.noBase, false);
  assert.equal(facts('hsbc-hk-hk-pulse-dual-currency-diamond').foreignFee.rate, 1);
  assert.match(facts('hsbc-hk-hk-pulse-dual-currency-diamond').foreignFee.condition, /人民币/);
});

test('the facts read in English and Traditional Chinese', async () => {
  const card = product('chase-us-freedom-unlimited');
  const en = words(await drawer('en-US', card)), tw = words(await drawer('zh-TW', card));
  assert.ok(en.includes('No annual fee') && en.includes('3% Dining'));
  assert.ok(tw.includes('無年費') && tw.includes('海外手續費'));
  const catalog = mergeCatalog(catalogFiles);
  for (const key of ['确认卡种后显示年费和消费倍率', '公布年费', '无年费', '本持卡年度实付 {0}', '这张卡有多个版本，年费和消费倍率未核实', '其他消费的倍率未核实', '下次年费日', '持卡年度重置日', '设置日期', '消费倍率', '全部 {0} 项', '外币手续费', '无'])
    for (const lang of ['en-US', 'zh-TW']) assert.match(catalog[lang][key] || '', /\S/, `${lang}: ${key}`);
});

test('a card with several versions states no fee and does not ask for a type already chosen', async () => {
  const html = await drawer('zh-CN', product('amex-us-us-corporate-card'));
  assert.match(html, /class="card-facts" data-state="variant"/);
  assert.ok(!words(html).includes('确认卡种后'));
  assert.doesNotMatch(html, /data-fact=/);
});

test('arriving to set the fee date renders the open edit section', async () => {
  const html = await drawer('zh-CN', product('chase-us-chase-sapphire-preferred-credit-card'), false, {openFeeDate: true});
  assert.match(html, /class="card-edit-section"/);
  assert.match(html, /data-fact="feeDate"/);
});
