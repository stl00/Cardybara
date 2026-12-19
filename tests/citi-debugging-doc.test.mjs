// #1202: the Citi US section of docs/DEBUGGING.md names the PWA + dev connector route, not the popup or the extension's
// wallet page, and the commands it names exist. Docs only; no bank is read.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const doc = fs.readFileSync(new URL('../docs/DEBUGGING.md', import.meta.url), 'utf8');
const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const section = doc.slice(doc.indexOf('## Citi US：本人真实读取和结构报告'), doc.indexOf('## 银行拒绝自动化时'));

test('the Citi section is found', () => assert.ok(section.length > 500));

test('the Citi section routes the owner through the local PWA and the dev connector', () => {
  assert.match(section, /CARDYBARA_ALL_BANKS=1 npm run build:web/);
  assert.match(section, /CARDYBARA_ALL_BANKS=1 npm run build:dev-extension/);
  assert.match(section, /npm run preview -- --mode web/);
  assert.match(section, /127\.0\.0\.1:8776/);
  for (const label of ['连接银行', '刷新所属银行', '生成问题报告', '保存报告']) assert.ok(section.includes(label), label);
  assert.match(section, /debug:bank -- --report/);
});

test('the Citi section says cardybara.dev has no Citi US and does not send the owner to the popup or the extension wallet', () => {
  assert.match(section, /cardybara\.dev/);
  assert.match(section, /没有 Citi US/);
  const instructions = section.split('\n').filter(line => !/不再用|不要用|去掉/.test(line)).join('\n');
  assert.doesNotMatch(instructions, /dev-popup\.html/);
});

test('the commands the section names exist and check:citi covers the path', () => {
  for (const name of ['build:web', 'build:dev-extension', 'preview', 'debug:bank']) assert.ok(pkg.scripts[name], name);
  assert.match(pkg.scripts.preview, /--port 8776/);
  assert.ok(pkg.scripts['check:citi'].includes('tests/connector-recipes.test.mjs'));
  assert.ok(pkg.scripts['test:web'].includes('tests/connector-bridge-citi-chrome.test.mjs'), 'the Chrome suite stays in test:web');
  for (const file of pkg.scripts['check:citi'].match(/tests\/[\w-]+\.test\.mjs/g)) assert.ok(fs.existsSync(new URL('../' + file, import.meta.url)), file);
});
