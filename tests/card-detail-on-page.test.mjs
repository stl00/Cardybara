// #1374: open credits and benefit names sit on the card page; nothing renders when there is nothing to track. Synthetic cards only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {cardProducts} from '../src/productCatalog.js';
import {benefitProfiles} from '../src/benefitRules.js';
import {newWalletCard} from '../src/walletRegistry.js';
import {creditTasks,walletDay} from '../src/personalBenefits.js';
import {catalogFiles} from '../src/i18n/index.js';
import {readFileSync} from 'node:fs';

const root = new URL('..', import.meta.url).pathname;
const day = walletDay();
const mk = (id, i) => ({...newWalletCard({bank: cardProducts.find(p => p.id === id).bank, name: 'Synthetic ' + i, tail: String(1000 + i)}, 'manual-' + i), productId: id, feeDate: {month: 5, day: 20}, currency: 'USD', region: cardProducts.find(p => p.id === id).region});
const profiled = cardProducts.filter(p => benefitProfiles.some(b => b.productId === p.id && b.benefits.length > 0 && b.coverage !== 'variant-unconfirmed'));
const withCredits = profiled.map((p, i) => mk(p.id, i)).find(c => creditTasks([c], day).length >= 2);
const noCredits = profiled.map((p, i) => mk(p.id, i + 50)).find(c => creditTasks([c], day).length === 0);

let mod;
async function render(lang, card) {
  mod ??= (async () => {
    const {outputFiles: [out]} = await build({stdin: {contents: `import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {App} from 'antd';import {I18nProvider} from './src/i18n.jsx';import {activateLanguage} from './src/i18n-core.js';
      import {CostProvider} from './src/CostTrackingUI.jsx';import {PersonalProvider} from './src/PersonalWallet.jsx';import CardDetail from './src/CardDetail.jsx';
      export const detail=(lang,card)=>{activateLanguage(lang);const h=React.createElement;return renderToStaticMarkup(h(I18nProvider,null,h(App,null,h(CostProvider,null,h(PersonalProvider,null,h(CardDetail,{card,cards:[card],urls:{},amount:n=>'$'+n,fieldDate:()=>'2026-11-09'}))))));};`, resolveDir: root, loader: 'jsx'},
      bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic', logLevel: 'silent', define: {'import.meta.env': '{}'}, loader: {'.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl', '.jpg': 'dataurl', '.webp': 'dataurl'}});
    const module = {exports: {}}; new Function('module', 'exports', 'require', out.text)(module, module.exports, createRequire(new URL('../package.json', import.meta.url)));
    return module.exports;
  })();
  const m = await mod, store = new Map([['cardybara-language', lang]]);
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {value: {getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k)}, configurable: true, writable: true});
  try { return m.detail(lang, card).replace(/<style[\s\S]*?<\/style>/g, ''); } finally { before ? Object.defineProperty(globalThis, 'localStorage', before) : delete globalThis.localStorage; }
}
const rows = html => html.split('class="credit-row"').slice(1).map((r, i, all) => i === all.length - 1 ? r.split(/class="(?:card-benefits|card-facts|ant-collapse)/)[0] : r);

test('the fixtures exist: a card with two or more open credits and a profiled card with none', () => {
  assert.ok(withCredits, 'a synthetic card with credits'); assert.ok(noCredits, 'a synthetic card with a profile and no credits');
});
test('open credits show on the page with no tap, three at most, each with at most one action button', async () => {
  const html = await render('zh-CN', withCredits), rs = rows(html);
  assert.ok(rs.length >= 2 && rs.length <= 3, 'rows shown: ' + rs.length);
  assert.match(html, /本期 Credit/);
  for (const r of rs) {
    const buttons = (r.match(/<button[^>]*>/g) || []).filter(b => /ant-btn/.test(b) && !/more-menu-trigger/.test(b));
    assert.equal(buttons.length, 1, 'the one Used action per row');
  }
  assert.doesNotMatch(html, /card-section-credits/, 'credits are not a collapsed section');
});
test('a card with nothing to track shows no credits heading and no row', async () => {
  const html = await render('zh-CN', noCredits);
  assert.equal(rows(html).length, 0);
  assert.doesNotMatch(html, /credit-manager|本期 Credit/);
});
test('benefit names show with no tap, and one row holds its condition and official source behind one tap', async () => {
  const html = await render('zh-CN', noCredits), p = benefitProfiles.find(b => b.productId === noCredits.productId);
  assert.match(html, /card-benefits/); assert.match(html, /这张卡能用什么/);
  const items = html.split('<details class="card-benefit-row"').slice(1);
  assert.ok(items.length >= 1 && items.length <= 5);
  for (const it of items) { assert.match(it.split('</summary>')[0], /<summary>/); assert.doesNotMatch(it.split('>')[0], /\sopen/, 'closed until tapped'); assert.match(it, /card-benefit-terms/); }
  if (p.benefits.length > 5) assert.match(html, new RegExp(`查看全部 ${p.benefits.length} 项`));
  assert.doesNotMatch(html, /查看全部福利与会籍|年费与资料备注/);
});
test('the form filter is not shown until the list is expanded', async () => {
  assert.doesNotMatch(await render('zh-CN', noCredits), /按形式筛选|全部形式/);
});
test('the new strings exist in en-US and zh-TW and in no second file', () => {
  for (const key of ['查看全部 {0} 项', '本期 Credit 已全部用完']) {
    let found = 0;
    for (const f of Object.keys(catalogFiles)) { const c = JSON.parse(readFileSync(new URL('../src/i18n/' + f + '.json', import.meta.url), 'utf8')); if (c['en-US']?.[key] && c['zh-TW']?.[key]) found++; }
    assert.equal(found, 1, key);
  }
});
