// #878: the extension shows the web wallet address and a local QR code; #1182: so does the web build at desktop width, outside the Home Screen app.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';

const root = new URL('..', import.meta.url).pathname;
const {outputFiles: [bundle]} = await build({stdin: {contents: `import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import UseOnPhone,{PHONE_ADDRESS,phoneState} from './src/UseOnPhone.jsx';import {APP_ORIGIN} from './src/extensionSignIn.js';import {activateLanguage} from './src/i18n-core.js';
export {PHONE_ADDRESS,APP_ORIGIN,phoneState};
export const render=(props,lang='zh-CN')=>{activateLanguage(lang);return renderToStaticMarkup(React.createElement(UseOnPhone,props));};`, resolveDir: root, loader: 'jsx'}, bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic', loader: {'.js': 'jsx', '.json': 'json', '.css': 'empty', '.png': 'empty', '.svg': 'empty'}, logLevel: 'silent'});
const module_ = {exports: {}};
new Function('module', 'exports', 'require', bundle.text)(module_, module_.exports, createRequire(new URL('../package.json', import.meta.url)));
const {render, PHONE_ADDRESS, APP_ORIGIN, phoneState} = module_.exports;

test('the shown address and the QR value are APP_ORIGIN, bare', () => {
  assert.equal(PHONE_ADDRESS, APP_ORIGIN);
  assert.doesNotMatch(PHONE_ADDRESS, /[?#]/);
  assert.match(PHONE_ADDRESS, /^https:\/\/[^/]+$/);
  const src = readFileSync(new URL('../src/UseOnPhone.jsx', import.meta.url), 'utf8');
  assert.match(src, /value=\{PHONE_ADDRESS\}/, 'the QR holds the address only');
  assert.equal((src.match(/https?:\/\//g) || []).length, 0, 'the address is not typed a second time');
  const html = render({kind: 'extension', account: {email: 'a@example.com'}, on: true});
  assert.ok(html.includes(APP_ORIGIN));
  assert.doesNotMatch(html, /a@example\.com/);
  assert.match(html, /<svg/);
  assert.doesNotMatch(html, /<img|src="http/);
});

const cases = [
  ['signed_out', null, false, {'zh-CN': /先在这里登录/, 'zh-TW': /先在這裡登入/, 'en-US': /Sign in here first/}],
  ['sync_off', {email: 'a@example.com'}, false, {'zh-CN': /同步已关闭/, 'zh-TW': /同步已關閉/, 'en-US': /Sync is off.*start empty/}],
];
for (const [name, account, on, re] of cases) for (const lang of ['zh-CN', 'zh-TW', 'en-US']) {
  test(`${lang}: ${name} shows its own line`, () => {
    assert.equal(phoneState(account, on), name);
    assert.match(render({kind: 'extension', account, on}, lang), re[lang]);
  });
}
test('signed in with sync on shows no warning line', () => {
  assert.equal(phoneState({email: 'a@example.com'}, true), 'ready');
  const html = render({kind: 'extension', account: {email: 'a@example.com'}, on: true}, 'en-US');
  assert.doesNotMatch(html, /Sign in here first|Sync is off/);
  assert.match(html, /Add to Home Screen/);
});
test('web at desktop width renders the address and QR, both APP_ORIGIN', () => {
  const html = render({kind: 'web', account: null, on: false, phone: false, standalone: false});
  assert.ok(html.includes(APP_ORIGIN));
  assert.match(html, /<svg/);
  assert.doesNotMatch(html, /<img|src="http/);
  assert.match(html, /先在这里登录/);
  assert.doesNotMatch(render({kind: 'web', account: {email: 'a@example.com'}, on: true, phone: false, standalone: false}, 'en-US'), /Sign in here first|Sync is off/);
});
test('web on phone width or standalone renders nothing', () => {
  assert.equal(render({kind: 'web', phone: true, standalone: false}), '');
  assert.equal(render({kind: 'web', phone: false, standalone: true}), '');
  assert.equal(render({kind: 'web', phone: true, standalone: true}), '');
});
test('the extension entry is unchanged and the dev server shows none', () => {
  assert.ok(render({kind: 'extension', phone: true, standalone: true}).includes(APP_ORIGIN));
  assert.equal(render({kind: 'dev', account: null, on: false}), '');
});
