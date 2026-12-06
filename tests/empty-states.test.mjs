// #740: empty states are one line and one action. The web wallet page with no cards shows exactly one empty state (the
// welcome, with its explanation behind an ⓘ), and the web Rewards page with no points never asks for a bank refresh the
// web build cannot do. Static markup; the 375 px counts are in scripts/density-check.mjs (overview-empty, wallet-empty).
import './helpers/pin-language.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {build} from 'esbuild';

const root = new URL('..', import.meta.url).pathname;
const bundle = async source => {
  const {outputFiles: [out]} = await build({stdin: {contents: source, resolveDir: root, loader: 'jsx'}, bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic', logLevel: 'silent',
    loader: {'.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl', '.jpg': 'dataurl', '.webp': 'dataurl'}});
  const module = {exports: {}};
  new Function('module', 'exports', 'require', out.text)(module, module.exports, createRequire(new URL('../package.json', import.meta.url)));
  return module.exports;
};
async function withGlobals(globals, fn) {
  const before = Object.fromEntries(Object.keys(globals).map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  for (const [k, v] of Object.entries(globals)) Object.defineProperty(globalThis, k, {value: v, configurable: true, writable: true});
  try { return await fn(); } finally { for (const [k, d] of Object.entries(before)) d ? Object.defineProperty(globalThis, k, d) : delete globalThis[k]; }
}
const text = html => html.replace(/<[^>]+>/g, ' ');
const count = (html, re) => (html.match(re) || []).length;

const app = await bundle(`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {I18nProvider} from './src/i18n.jsx';import {CostProvider} from './src/CostTrackingUI';import {PersonalProvider} from './src/PersonalWallet.jsx';import {Dashboard} from './src/main.jsx';
  const h=React.createElement;
  export const render=initial=>renderToStaticMarkup(h(I18nProvider,null,h(CostProvider,null,h(PersonalProvider,null,h(Dashboard,{initial})))));`);
const empty = {cards: [], rewards: [], transactions: [], offers: [], benefits: [], connections: []};
const web = hash => withGlobals({location: {hash, protocol: 'https:', origin: 'https://wallet.example'}}, () => app.render(empty));

test('the web wallet page with no cards renders exactly one empty state', async () => {
  assert.equal(globalThis.chrome, undefined);
  const html = await web('#wallet');
  const content = html.slice(html.indexOf('app-content'));
  assert.equal(count(content, /empty-wallet-manual/g), 1, 'the welcome');
  assert.equal(count(content, /class="(?:[^"]*\s)?ant-empty(?=[\s"])/g), 0, 'no second Empty block');
  assert.equal(count(content, /class="empty-wallet"/g), 0, 'no import-a-backup empty block');
  assert.doesNotMatch(text(content), /导入卡片备份/);
  assert.equal(count(content, /class="(?:[^"]*\s)?ant-alert(?=[\s"])/g), 1, 'one banner');
});

test('the empty welcome is one line with its explanation behind an ⓘ', async () => {
  for (const hash of ['#overview', '#wallet']) {
    const html = await web(hash);
    const welcome = html.slice(html.indexOf('empty-wallet-manual'));
    assert.match(text(welcome), /欢迎，这是你的新钱包/, hash);
    assert.match(welcome, /<button type="button" class="info-tip" aria-label="说明"/, `${hash}: the ⓘ keeps its label`);
    assert.doesNotMatch(text(html), /从卡种目录里选一张卡/, `${hash}: the explanation is not shown by default`);
    assert.match(text(welcome), /添加卡片/, `${hash}: the one action`);
  }
});

const rewards = await bundle(`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import RewardsView from './src/RewardsView.jsx';import {activateLanguage} from './src/i18n-core.js';
  export const render=(props,lang='zh-CN')=>{activateLanguage(lang);return renderToStaticMarkup(React.createElement(RewardsView,props));};`);
const noPoints = {accounts: {current: [], historical: []}, cards: [], count: n => String(n), hidden: false};

test('the web Rewards empty state does not ask the user to refresh a bank', () => {
  for (const [lang, refresh] of [['zh-CN', /刷新/], ['zh-TW', /重新整理/], ['en-US', /Refresh/i]]) {
    const html = rewards.render(noPoints, lang);
    const emptyText = text(html.slice(html.indexOf('ant-empty-description'), html.indexOf('</div>', html.indexOf('ant-empty-description'))));
    assert.ok(emptyText.trim().length > 0, `${lang}: the empty line shows`);
    assert.doesNotMatch(emptyText, refresh, lang);
  }
  // Control: the extension, which can read the bank, still says so.
  assert.match(text(rewards.render({...noPoints, collects: true})), /请刷新对应银行/);
});
