// #1373: a card's balance, fee, rates and foreign fee are visible without opening a section. Every card here is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {cardFacts, orderRates, rateConditions} from '../src/cardFacts.js';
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
  assert.equal(f.foreignFee, 3);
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
  assert.deepEqual(facts('amex-us-us-corporate-card'), {state: 'unconfirmed'});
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
async function drawer(lang, card, hidden = false, props = {}) {
  rendered ??= (async () => {
    const {outputFiles: [out]} = await build({stdin: {contents: `import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {App} from 'antd';import {I18nProvider} from './src/i18n.jsx';import {activateLanguage} from './src/i18n-core.js';
      import {CostProvider} from './src/CostTrackingUI.jsx';import {PersonalProvider} from './src/PersonalWallet.jsx';import CardDetail from './src/CardDetail.jsx';
      export const html=(lang,card,hidden,props)=>{activateLanguage(lang);const h=React.createElement;return renderToStaticMarkup(h(I18nProvider,null,h(App,null,h(CostProvider,null,h(PersonalProvider,null,h(CardDetail,{card,cards:[card],urls:{},hidden,amount:n=>hidden?'••••':n==null?'?':'$'+n,fieldDate:()=>'2026-12-22',...props}))))));};`, resolveDir: root, loader: 'jsx'},
      bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic', logLevel: 'silent', define: {'import.meta.env': '{}'}, loader: {'.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl', '.jpg': 'dataurl', '.webp': 'dataurl'}});
    const module = {exports: {}}; new Function('module', 'exports', 'require', out.text)(module, module.exports, createRequire(new URL('../package.json', import.meta.url)));
    return module.exports.html;
  })();
  const html = await rendered, m = new Map([['cardybara-language', lang]]);
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {value: {getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k)}, configurable: true, writable: true});
  try { return html(lang, card, hidden, props).replace(/<style[\s\S]*?<\/style>/g, ''); } finally { before ? Object.defineProperty(globalThis, 'localStorage', before) : delete globalThis.localStorage; }
}
const words = html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('a Freedom Unlimited shows its balance, fee, rates and foreign fee with every section closed', async () => {
  const card = product('chase-us-freedom-unlimited', {balance: 12.34});
  const html = await drawer('zh-CN', card), text = words(html);
  assert.doesNotMatch(html, /ant-collapse-item-active/);
  assert.match(html, /data-number="balance".*?\$12\.34/);
  for (const s of ['无年费', '5% Chase Travel', '3% 餐饮', '3% 药店', '1.5% 其他消费', '外币手续费']) assert.ok(text.includes(s), s);
  assert.ok(!text.includes('年费日未设置'));
  const masked = await drawer('zh-CN', card, true);
  assert.match(masked, /data-number="balance".*?••••/);
  assert.ok(words(masked).includes('5% Chase Travel'), 'published facts are not amounts of the user');
});

test('the facts read in English and Traditional Chinese', async () => {
  const card = product('chase-us-freedom-unlimited');
  const en = words(await drawer('en-US', card)), tw = words(await drawer('zh-TW', card));
  assert.ok(en.includes('No annual fee') && en.includes('3% Dining'));
  assert.ok(tw.includes('無年費') && tw.includes('海外手續費'));
  const catalog = mergeCatalog(catalogFiles);
  for (const key of ['确认卡种后显示年费和消费倍率', '公布年费', '无年费', '本年度实付 {0}', '下次年费日', '持卡年度重置日', '设置日期', '消费倍率', '全部 {0} 项', '外币手续费', '无'])
    for (const lang of ['en-US', 'zh-TW']) assert.match(catalog[lang][key] || '', /\S/, `${lang}: ${key}`);
});

test('a card with an unconfirmed version asks for the type and states no fee', async () => {
  const html = await drawer('zh-CN', product('amex-us-us-corporate-card'));
  assert.match(html, /class="card-facts" data-state="unconfirmed"/);
  assert.doesNotMatch(html, /data-fact=/);
});

test('arriving to set the fee date renders the open edit section', async () => {
  const html = await drawer('zh-CN', product('chase-us-chase-sapphire-preferred-credit-card'), false, {openFeeDate: true});
  assert.match(html, /class="card-edit-section"/);
  assert.match(html, /data-fact="feeDate"/);
});
