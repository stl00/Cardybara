// #1170: the four desktop PWA screens that were over budget enforce, no budget was raised, and the connector entry still says
// it is read-only and has no store version yet, in all three languages. The measured numbers are scripts/density-check.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {SCREENS} from '../scripts/density-budgets.mjs';
import {catalogFiles, mergeCatalog} from '../src/i18n/index.js';

const screen = id => SCREENS.find(s => s.id === id);

test('the four desktop screens enforce, with the budgets they were measured against', () => {
  const expected = {
    'desktop-wallet': {buttons: 4}, 'desktop-settings': {buttons: 6}, 'desktop-overview-busy': {alerts: 1}, 'desktop-connections': {primaries: 1, paragraphs: 1},
  };
  for (const [id, budget] of Object.entries(expected)) {
    assert.equal(screen(id).mode, 'enforce', id);
    for (const [metric, max] of Object.entries(budget)) assert.equal(screen(id).budget[metric], max, `${id} ${metric}`);
  }
  assert.deepEqual(SCREENS.filter(s => s.runtime === 'desktop' && s.mode !== 'enforce').map(s => s.id), []);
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

test('the desktop backup notice names the Data menu and is translated', () => {
  const catalog = mergeCatalog(catalogFiles);
  const source = readFileSync(new URL('../src/BackupNudge.jsx', import.meta.url), 'utf8');
  const key = '钱包已经有一阵子没有导出备份了。在右上角「数据管理」里选「导出备份」，存成一个文件，换手机或浏览器清理数据时才不会丢。';
  assert.ok(source.includes(key));
  assert.match(catalog['en-US'][key], /Data.*Export backup/); assert.match(catalog['zh-TW'][key], /資料管理.*匯出備份/);
  assert.match(source, /action=\{onExport\?/, 'no button without an export handler');
});
