// #1225: the connector's status mark in the desktop header, and the capability list on the Connections page.
// Static markup in all three languages; the real-Chrome cases (every desktop page, phone, install entry) are in
// connector-bridge-chrome.test.mjs. Synthetic state only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {readFileSync} from 'node:fs';

const root = fileURLToPath(new URL('..', import.meta.url));
const code = (await build({stdin: {contents: `import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import ConnectorMark from './src/ConnectorMark.jsx';import BankConnections from './src/BankConnections.jsx';import {activateLanguage} from './src/i18n-core.js';import {connectorStatus,connectorReads} from './src/connectorStatus.js';
export const mark=(status,lang)=>{activateLanguage(lang);return renderToStaticMarkup(React.createElement(ConnectorMark,{status,onOpen(){}}));};
export const connections=(props,lang)=>{activateLanguage(lang);return renderToStaticMarkup(React.createElement(BankConnections,{data:{cards:[],connections:[]},sendCollector(){},bankState(){},isBusy(){return false},refreshBank(){},urls:{},...props}));};
export {connectorStatus,connectorReads};`, resolveDir: root, loader: 'jsx'}, bundle: true, write: false, jsx: 'automatic', logLevel: 'silent', format: 'cjs', platform: 'node', external: ['react', 'react-dom', 'react-dom/server']})).outputFiles[0].text;
const module = {exports: {}};
new Function('module', 'exports', 'require', code)(module, module.exports, createRequire(new URL('../package.json', import.meta.url)));
const {mark, connections, connectorStatus, connectorReads} = module.exports;

test('status comes from what the PWA already knows: collection, the answer, and the current protocol snapshot', () => {
  assert.equal(connectorStatus({collects: true, extension: true, collectorState: {schema: 2}}), 'connected');
  assert.equal(connectorStatus({collects: true, extension: true, collectorState: null}), 'older', 'answered without a snapshot: an older version');
  assert.equal(connectorStatus({collects: true, extension: false, collectorState: null}), 'none');
  assert.equal(connectorStatus({collects: false, extension: false, collectorState: null}), 'none');
});

test('the mark says connected, not connected or older, in all three languages, and is one button', () => {
  const words = {
    'zh-CN': {connected: '连接器已连接', none: '连接器未连接', older: '连接器版本较旧'},
    'zh-TW': {connected: '連接器已連接', none: '連接器未連接', older: '連接器版本較舊'},
    'en-US': {connected: 'Connector connected', none: 'Connector not connected', older: 'Connector is an older version'}
  };
  for (const [lang, set] of Object.entries(words)) for (const [status, text] of Object.entries(set)) {
    const out = mark(status, lang);
    assert.match(out, new RegExp(`data-status="${status}"`), lang + ' ' + status);
    assert.ok(out.includes(`>${text}</span>`), `${lang} ${status}: ${out}`);
    assert.equal((out.match(/<button/g) || []).length, 1);
    assert.doesNotMatch(out, /扩展|擴充|xtension/, 'one word: connector');
  }
});

test('capabilities follow the connector state; offers are "not yet" on this build', () => {
  assert.deepEqual(connectorReads(null), {statement: true, points: true, offers: false});
  assert.deepEqual(connectorReads({capabilities: {offers: true, points: 'yes'}}), {statement: true, points: true, offers: true}, 'only booleans from the state count');
});

test('the Connections page lists what the connector reads, offers as not yet, read-only, one word, in three languages', () => {
  const expect = {
    'zh-CN': ['连接器能读取', '余额、账单金额、最低还款、还款日', '积分', '卡内优惠列表', '暂未支持'],
    'zh-TW': ['連接器能讀取', '餘額、帳單金額、最低還款、還款日', '積分', '卡內優惠列表', '暫未支援'],
    'en-US': ['What the connector reads', 'Balance, statement amount, minimum payment, due date', 'Points', 'Card-linked offers list', 'Not yet']
  };
  for (const [lang, parts] of Object.entries(expect)) {
    const out = connections({connected: true, status: 'connected', collectorState: {schema: 2}}, lang);
    for (const p of parts) assert.ok(out.includes(p), `${lang}: ${p}`);
    assert.match(out, /data-read="offers" data-on="no"/, lang);
    assert.match(out, /data-read="statement" data-on="yes"/, lang);
    assert.doesNotMatch(out, /Chrome 扩展|Chrome 擴充|Chrome extension/, lang + ': no "extension" wording');
  }
  // The read-only note sits behind an ⓘ (the density budget allows one paragraph), so check its three languages in the catalog.
  const banks = JSON.parse(readFileSync(new URL('../src/i18n/banks.json', import.meta.url), 'utf8'));
  const note = '只读：不付款、不转账、不添加或激活优惠，也不改银行设置。';
  assert.match(JSON.stringify(banks), /唯讀：不付款/);
  assert.match(JSON.stringify(banks), /Read-only: no payments, no transfers, no adding or activating offers/);
  assert.ok(JSON.stringify(banks).includes(note));
  // A connector that reports offers turns the row on, from its state and not from copy.
  assert.match(connections({connected: true, status: 'connected', collectorState: {schema: 2, capabilities: {offers: true}}}, 'en-US'), /data-read="offers" data-on="yes"/);
  // Not connected / older.
  assert.match(connections({connected: false, status: 'none'}, 'zh-CN'), /连接器还没有连接/);
  assert.match(connections({connected: true, status: 'older'}, 'en-US'), /older version/);
});

test('main.jsx user-facing t() keys with 扩展/连接器 wording have en-US and zh-TW entries, and none still say 扩展 (#1225)', () => {
  const src = readFileSync(new URL('../src/main.jsx', import.meta.url), 'utf8');
  const catalog = {'en-US': {}, 'zh-TW': {}};
  for (const f of ['app', 'banks']) {
    const j = JSON.parse(readFileSync(new URL(`../src/i18n/${f}.json`, import.meta.url), 'utf8'));
    for (const l of Object.keys(catalog)) Object.assign(catalog[l], j[l]);
  }
  const keys = [...src.matchAll(/\bt\((["'])((?:(?!\1).)*)\1\)/g)].map(m => m[2]).filter(k => /扩展|连接器/.test(k));
  assert.ok(keys.length >= 6, 'the setup dialog and the error messages are covered');
  // the Chrome menu label "加载已解压的扩展程序" is Chrome's own wording, not ours
  for (const k of keys) {
    assert.ok(!/扩展/.test(k) || k.includes('加载已解压的扩展程序'), `main.jsx still says 扩展: ${k}`);
    for (const l of Object.keys(catalog)) assert.ok(catalog[l][k], `${l} entry missing for: ${k}`);
  }
});
