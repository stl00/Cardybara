// #1170: the four desktop PWA screens that were over budget enforce, no budget was raised, and the connector entry still says
// it is read-only and has no store version yet, in all three languages. The measured numbers are scripts/density-check.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {SCREENS} from '../scripts/density-budgets.mjs';
import {catalogFiles, mergeCatalog} from '../src/i18n/index.js';

const root = new URL('..', import.meta.url).pathname;
async function renderNudge(lang, withExport) {
  const {outputFiles: [out]} = await build({stdin: {contents: `import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {I18nProvider} from './src/i18n.jsx';import {activateLanguage} from './src/i18n-core.js';import BackupNudge from './src/BackupNudge.jsx';
    export const html=(lang,withExport)=>{activateLanguage(lang);return renderToStaticMarkup(React.createElement(I18nProvider,null,React.createElement(BackupNudge,{web:true,cardCount:2,onExport:withExport?()=>{}:undefined})));};`, resolveDir: root, loader: 'jsx'},
    bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic', logLevel: 'silent', loader: {'.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl', '.jpg': 'dataurl', '.webp': 'dataurl'}});
  const module = {exports: {}}; new Function('module', 'exports', 'require', out.text)(module, module.exports, createRequire(new URL('../package.json', import.meta.url)));
  const m = new Map([['cardybara-language', lang], ['cardybara-backup-nudge-v1', JSON.stringify({firstCardAt: Date.now() - 30 * 86400000})]]);
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {value: {getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k)}, configurable: true, writable: true});
  try { return module.exports.html(lang, withExport); } finally { before ? Object.defineProperty(globalThis, 'localStorage', before) : delete globalThis.localStorage; }
}

const screen = id => SCREENS.find(s => s.id === id);

test('the four desktop screens enforce, with the budgets they were measured against', () => {
  const expected = {
    'desktop-wallet': {buttons: 4}, 'desktop-settings': {buttons: 6}, 'desktop-overview-busy': {alerts: 1}, 'desktop-connections': {primaries: 1, paragraphs: 1},
  };
  for (const [id, budget] of Object.entries(expected)) {
    assert.equal(screen(id).mode, 'enforce', id);
    for (const [metric, max] of Object.entries(budget)) assert.equal(screen(id).budget[metric], max, `${id} ${metric}`);
  }
  assert.deepEqual(SCREENS.filter(s => s.runtime === 'desktop' && s.mode !== 'enforce').map(s => s.id), ['desktop-connections-connected']); // #1289, follow-up #1419
});

test('the connector install entry keeps its read-only and no-store lines in every language', () => {
  const catalog = mergeCatalog(catalogFiles);
  const source = readFileSync(new URL('../src/ConnectorEntry.jsx', import.meta.url), 'utf8');
  const keys = ['只读：不付款、不转账、不改银行设置；密码和验证码只交给银行。', '目前还没有应用商店版本，请按安装指南在 Chrome 加载。装好后重新载入此页，银行连接会出现在这里。'];
  for (const key of keys) {
    assert.ok(source.includes(key), 'shown by the install entry');
    assert.match(catalog['en-US'][key], /\S/); assert.match(catalog['zh-TW'][key], /\S/);
  }
  assert.match(catalog['en-US'][keys[0]], /Read-only/); assert.match(catalog['en-US'][keys[1]], /no store version/);
  assert.match(catalog['zh-TW'][keys[0]], /唯讀/); assert.match(catalog['zh-TW'][keys[1]], /沒有應用程式商店版本/);
});

test('the desktop backup notice names the Data menu and is translated, and desktop renders no button', async () => {
  const catalog = mergeCatalog(catalogFiles);
  const source = readFileSync(new URL('../src/BackupNudge.jsx', import.meta.url), 'utf8');
  const key = '钱包已经有一阵子没有导出备份了。在右上角「数据管理」里选「导出备份」，存成一个文件，换手机或浏览器清理数据时才不会丢。';
  assert.ok(source.includes(key));
  assert.match(catalog['en-US'][key], /Data.*Export backup/); assert.match(catalog['zh-TW'][key], /資料管理.*匯出備份/);
  const desktop = await renderNudge('en-US', false), phone = await renderNudge('en-US', true);
  assert.match(desktop, /backup-nudge/); assert.match(desktop, /Data.*Export backup/);
  assert.ok(!desktop.includes('backup-export'), 'desktop: no export button, the Data menu has it');
  assert.match(phone, /backup-export/, 'phone keeps its export button');
  assert.ok(!/Data.*Export backup/.test(phone), 'phone does not point at the desktop menu');
});
