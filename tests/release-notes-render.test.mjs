// #817: "About this version" describes the web wallet on the web build (`collects` false) and stays as it was in the extension.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import release from '../release.json' with {type: 'json'};
import {translations} from '../src/i18n/index.js';
import {scopeSource} from '../scripts/build-scope.mjs';

const root = new URL('..', import.meta.url).pathname;
const mods = new Map();
// What a build defines (scripts/version.mjs): both pages show the product version, MAJOR.MINOR.BUILD (#1137).
const VERSION = '1.0.569';
// `scope` is a release config: the bundle then carries that bank scope, as the packaged extension does.
async function load(scope = null) {
  if (mods.has(scope)) return mods.get(scope);
  const plugins = scope ? [{name: 'scope', setup: b => b.onLoad({filter: /extension-next[\\/]build-scope\.js$/}, () => ({contents: scopeSource(scope), loader: 'js'}))}] : [];
  const {outputFiles: [bundle]} = await build({plugins, define: {__PRODUCT_VERSION__: JSON.stringify(VERSION)}, stdin: {contents: `import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import ReleaseNotes from './src/ReleaseNotes.jsx';import {activateLanguage} from './src/i18n-core.js';
export const render=(props,lang)=>{activateLanguage(lang);return renderToStaticMarkup(React.createElement(ReleaseNotes,props));};`, resolveDir: root, loader: 'jsx'}, bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic', loader: {'.css': 'empty', '.png': 'empty', '.svg': 'empty', '.webp': 'empty', '.jpg': 'empty'}, logLevel: 'silent'});
  const module = {exports: {}};
  new Function('module', 'exports', 'require', bundle.text)(module, module.exports, createRequire(new URL('../package.json', import.meta.url)));
  mods.set(scope, module.exports);
  return module.exports;
}
const LANGS = ['zh-CN', 'zh-TW', 'en-US'];
const tr = (key, lang) => lang === 'zh-CN' ? key : translations[lang]?.[key] ?? key;
const headings = html => [...html.matchAll(/class="ant-card-head-title">(.*?)<\/div>/g)].map(m => m[1]);
const items = html => (html.match(/<li>/g) || []).length;
const text = html => html.replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&');

// The extension page as it was before #817 (main e00df59): eight cards, 33 list items.
const EXTENSION_HEADINGS = ['支持的银行', '从银行读取什么', '你自己填写什么', '用卡助手', '这个版本还有什么', '隐私', '已知限制', '反馈问题'];
const EXTENSION_ITEMS = 33;

test('the extension page keeps its headings, item count and extension-only text', async () => {
  const {render} = await load();
  for (const lang of LANGS) {
    const html = render({collects: true}, lang);
    assert.deepEqual(headings(html), EXTENSION_HEADINGS.map(h => tr(h, lang)), lang);
    assert.equal(items(html), EXTENSION_ITEMS, lang);
    assert.match(html, /data-build-scope="cardybara-scope:/);
  }
  const en = text(render({collects: true}, 'en-US'));
  for (const s of ['Supported banks', 'Chrome Web Store', 'Uninstalling the extension', 'Create problem report']) assert.ok(en.includes(s), s);
  assert.deepEqual(headings(render({}, 'zh-CN')), EXTENSION_HEADINGS, 'no prop means the extension page, as before');
});

test('the web page names none of the extension-only things and shows the web privacy and Plaid lines', async () => {
  const {render} = await load();
  const forbidden = ['支持的银行', '从银行读取什么', 'Chrome 应用商店', '卸载扩展', '生成问题报告', '保存报告', '银行连接', '只在你点击刷新时读取', '装好就能用', '邀请你的人'];
  const required = [
    '网页版：钱包数据默认只保存在你输入它的那个浏览器里，不上传。只有你登录账号后（登录后同步默认开启，可随时关闭），才会存一份到服务器，并在登录同一账号的其他设备间合并；银行密码、Cookie、验证码和银行页面内容永远不会上传。',
    '网页版里的卡片和金额由你手动填写；登录账号后，也可以通过 Plaid 只读连接美国信用卡，读取余额、账单和还款日。读取银行页面只在桌面版 Chrome 扩展里提供。',
    '遇到问题时，请告诉分享链接给你的人：在哪个页面、做了哪一步、看到了什么提示。',
  ];
  for (const lang of LANGS) {
    const html = render({collects: false}, lang), body = text(html);
    for (const s of forbidden) assert.ok(!body.includes(tr(s, lang)), `${lang}: ${s}`);
    for (const s of required) {
      assert.ok(lang === 'zh-CN' || translations[lang][s], `${lang} translation: ${s.slice(0, 20)}`);
      assert.ok(body.includes(tr(s, lang)), `${lang}: ${s.slice(0, 20)}`);
    }
    assert.doesNotMatch(html, /bank-identity|ant-tag/, `${lang}: no supported-bank tags`);
    assert.match(html, /data-build-scope="cardybara-scope:/, 'the package audit marker stays on both pages');
    assert.ok(body.includes(tr('版本 {0}', lang).replace('{0}', VERSION)), `${lang}: version`);
  }
  const en = text(render({collects: false}, 'en-US'));
  for (const s of ['Supported banks', 'Chrome Web Store', 'uninstalling the extension', 'Uninstalling the extension', 'Generate report', 'Create problem report']) assert.ok(!en.includes(s), s);
  assert.ok(en.includes('Plaid') && en.includes('Web version:'));
});

test('every web string exists in zh-TW and en-US', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../src/ReleaseNotes.jsx', import.meta.url), 'utf8');
  const web = src.slice(src.indexOf('function WebReleaseNotes'), src.indexOf('export default function ReleaseNotes'));
  const keys = [...web.matchAll(/'([^']*[一-鿿][^']*)'/g)].map(m => m[1]);
  assert.ok(keys.length > 20);
  for (const k of keys) for (const lang of ['zh-TW', 'en-US']) assert.ok(translations[lang][k], `${lang}: ${k}`);
});

// #864: what the extension page actually renders is in the selected language. A missing translation falls back to the
// Simplified Chinese key, so any rendered zh-CN piece must be absent from en-US, and present in zh-TW only when the
// catalogue says both are written the same.
const HAN = /[㐀-鿿]/;
const SIMPLIFIED_ONLY = /[这个们时账单银钱数读传开关闭录设务为过发应还见问题种类积页证码连导删对话仅称费额实现从让请别处换给与么项图网统计报]/;
// Text nodes and the attributes a user can see or hear.
const pieces = html => [...html.split(/<[^>]+>/), ...[...html.matchAll(/\s(?:alt|title|aria-label|placeholder)="([^"]*)"/g)].map(m => m[1])]
  .map(s => text(s).trim()).filter(s => HAN.test(s));

test('every item on the extension page renders in the selected language', async () => {
  // The version line is the one piece with a parameter whose Chinese wording both scripts share.
  const shared = new Set(Object.entries(translations['zh-TW']).filter(([k, v]) => k === v).map(([k]) => k.replace('{0}', VERSION)));
  for (const [name, scope] of [['all banks', null], ['release scope', release]]) {
    const {render} = await load(scope);
    const source = new Set(pieces(render({collects: true}, 'zh-CN')));
    assert.ok(source.size > EXTENSION_ITEMS, name);
    assert.deepEqual(pieces(render({collects: true}, 'en-US')), [], `${name}: Chinese text on the en-US page`);
    const left = pieces(render({collects: true}, 'zh-TW'))
      .filter(s => SIMPLIFIED_ONLY.test(s) || (source.has(s) && !shared.has(s)));
    assert.deepEqual(left, [], `${name}: Simplified Chinese on the zh-TW page`);
  }
});
