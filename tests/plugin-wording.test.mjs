// #1616: users did not know what a 连接器 is. Everything they read calls it 插件 / "Chrome extension", one name in each
// language (docs/UI.md, "Words").
// Code names, message types and developer docs keep "connector", so only prose is read here.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {parseAst} from 'rolldown/parseAst';
import {catalogFiles} from '../src/i18n/index.js';

// 扩展程序 is what Chrome itself calls its page and its button, and 扩展到 is the verb.
const ZH = /连接器|連接器|連結器|扩展(?!程序|到)|擴充功能/;
// The English word on its own, not part of a path, class name or identifier such as `connector-mark`.
const EN = /(^|[^\w./-])connectors?(?![\w/-]|\.\w)/i;
const old = text => ZH.test(text) || EN.test(text) || text === 'Connector';
const tracked = (...paths) => execFileSync('git', ['ls-files', ...paths], {cwd: new URL('..', import.meta.url), encoding: 'utf8'}).split('\n').filter(Boolean);
const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');

test('the word check finds the old words and leaves code names alone', () => {
  for (const text of ['连接器已连接', '連接器', '安装連結器', 'Connector connected', 'Install the connector.', "the connector's report", 'connectors', 'Connector', '浏览器扩展', '擴充功能']) assert.ok(old(text), text);
  for (const text of ['connector-entry connector-install', 'src/platform/connector.js', 'connectorStatus', 'Chrome extension', '插件已连接', '加载已解压的扩展程序', '扩展到其余卡片']) assert.ok(!old(text), text);
});

test('no catalog entry in any language calls it a connector', () => {
  const bad = [];
  for (const [file, languages] of Object.entries(catalogFiles)) for (const [language, entries] of Object.entries(languages)) {
    for (const [key, value] of Object.entries(entries)) if (old(key) || old(value)) bad.push(`${file} ${language}: ${key}`);
  }
  assert.deepEqual(bad, []);
});

// Strings in the source that are not in a catalog: Chinese keys without a translation, and English written in place.
test('no text in the wallet or the extension calls it a connector', () => {
  const developerOnly = ['src/walletDocument.js']; // an error for a developer's local preview, never rendered
  const bad = [];
  for (const file of tracked('src', 'extension-next', 'web', 'gateway/src/plaidPage.js', 'gateway/src/oauth.js', 'gateway/src/accounts.js', 'gateway/src/push.js').filter(f => /\.(m?js|jsx)$/.test(f) && !developerOnly.includes(f))) {
    const visit = node => {
      if (Array.isArray(node)) return node.forEach(visit);
      if (!node || typeof node !== 'object') return;
      const text = node.type === 'Literal' ? node.value : node.type === 'TemplateElement' ? node.value.raw : node.type === 'JSXText' ? node.value : null;
      // A single word is a code value ('connector'), not a sentence.
      if (typeof text === 'string' && (old(text) && (/\s/.test(text.trim()) || ZH.test(text) || text === 'Connector'))) bad.push(`${file}: ${text.slice(0, 80)}`);
      Object.values(node).forEach(visit);
    };
    visit(parseAst(read(file), {lang: file.endsWith('jsx') ? 'jsx' : 'js'}, file));
  }
  assert.deepEqual(bad, []);
});

test('no page a user opens calls it a connector', () => {
  const pages = ['PRIVACY.md', 'docs/BETA-INSTALL.md', 'docs/STORE_LISTING.md', 'index.html', 'extension-next/manifest.json', ...tracked('site', 'extension-next').filter(f => f.endsWith('.html'))];
  const bad = pages.flatMap(file => read(file).split('\n').flatMap((line, i) => old(line) ? [`${file}:${i + 1}`] : []));
  assert.deepEqual(bad, []);
});
