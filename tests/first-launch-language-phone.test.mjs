// #942: the first launch follows the phone's language when nothing is saved (headless Chrome at 375x812, dist/web,
// synthetic state, loopback only). The browser language is pinned with withPhone's `language`; storage starts empty.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync, readdirSync, statSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {WEB_DIR, withPhone} from './helpers/mobile-chrome.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const newest = dir => readdirSync(dir, {withFileTypes: true}).reduce((m, e) => Math.max(m, e.isDirectory() ? newest(join(dir, e.name)) : statSync(join(dir, e.name)).mtimeMs), 0);
function ensureBuild() {
  const index = join(WEB_DIR, 'index.html');
  if (existsSync(index) && statSync(index).mtimeMs >= Math.max(newest(join(root, 'src')), statSync(join(root, 'index.html')).mtimeMs)) return;
  const built = spawnSync('npm', ['run', 'build:web'], {cwd: root, encoding: 'utf8'});
  assert.equal(built.status, 0, 'npm run build:web failed:\n' + built.stdout.slice(-2000) + built.stderr.slice(-2000));
}
// Same rule as the other phone tests: skip where Chrome cannot start, never on GitHub Actions.
const chrome = await findChrome().then(() => { ensureBuild(); return withPhone(async () => true); }, () => false).then(ok => ok || false, err => {
  if (process.env.GITHUB_ACTIONS) throw err;
  console.warn('Chrome found but cannot start here, phone tests skipped: ' + err.message);
  return false;
});
const skip = !chrome && 'no working Chrome on this machine';
const guideTitle = c => c.evaluate(`document.querySelector('.web-guide .ant-modal-title')?.innerText||''`);

test('an English phone with empty storage sees the first-launch guide in English', {timeout: 60000, skip}, async () => {
  ensureBuild();
  await withPhone(async c => {
    await c.goto('/');
    await c.until(`document.querySelector('.web-guide .ant-modal-container')`, 'the guide');
    assert.equal(await c.evaluate(`navigator.languages[0]`), 'en-US');
    assert.equal(await guideTitle(c), 'Get started with Cardybara');
    assert.equal(await c.evaluate(`document.documentElement.lang`), 'en-US');
    assert.equal(await c.evaluate(`localStorage.getItem('cardybara-language')`), null, 'a detected language is not saved');
  }, {language: 'en-US'});
});

test('a Traditional Chinese phone sees it in Traditional Chinese; a switch to zh-CN survives a reload', {timeout: 90000, skip}, async () => {
  ensureBuild();
  await withPhone(async c => {
    await c.goto('/');
    await c.until(`document.querySelector('.web-guide .ant-modal-container')`, 'the guide');
    assert.equal(await c.evaluate(`navigator.languages[0]`), 'zh-TW');
    assert.equal(await guideTitle(c), '開始使用 Cardybara');
    assert.equal(await c.evaluate(`document.documentElement.lang`), 'zh-TW');
    await c.tap('.web-guide .guide-skip');
    await c.until(`!document.querySelector('.web-guide .ant-modal-container')`, 'the guide to close');
    await c.tap('.mobile-tabbar [data-nav-key="more"]');
    await c.until(`document.querySelector('.more-drawer [data-action="language"]')`, 'the language switch');
    await c.settle();
    await c.tap('.more-drawer [data-action="language"] .ant-segmented-item', '简');
    await c.until(`document.documentElement.lang==='zh-CN'`, 'zh-CN');
    await c.goto('/');
    assert.equal(await c.evaluate(`document.documentElement.lang`), 'zh-CN', 'the saved choice wins over the phone language after a reload');
    assert.equal(await c.evaluate(`localStorage.getItem('cardybara-language')`), 'zh-CN');
  }, {language: 'zh-TW'});
});
