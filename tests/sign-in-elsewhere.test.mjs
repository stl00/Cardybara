// #816: "Already use Cardybara on another device? Sign in" on the empty web wallet. The condition is pure; the line renders
// through react-dom/server; the wiring in main.jsx and the guide is checked from source. The phone flow (sign in, sync
// pulls the cards) is tests/sign-in-elsewhere-phone.test.mjs. Synthetic data only.
import './helpers/pin-language.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {translations} from '../src/i18n/index.js';

const root = new URL('..', import.meta.url).pathname;
const KEY = '已经在别的设备用 Cardybara？';

let mod;
async function load() {
  if (mod) return mod;
  const {outputFiles: [out]} = await build({stdin: {contents: `import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {I18nProvider} from './src/i18n.jsx';import {SignInElsewhere,showSignInElsewhere} from './src/WalletOnboarding.jsx';
  export {showSignInElsewhere};
  export const render=props=>renderToStaticMarkup(React.createElement(I18nProvider,null,React.createElement(SignInElsewhere,props)));`, resolveDir: root, loader: 'jsx'},
  bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic', logLevel: 'silent', loader: {'.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl', '.jpg': 'dataurl', '.webp': 'dataurl'}});
  const module = {exports: {}};
  new Function('module', 'exports', 'require', out.text)(module, module.exports, createRequire(new URL('../package.json', import.meta.url)));
  return (mod = module.exports);
}
const text = html => html.replace(/<[^>]+>/g, ' ');
// I18nProvider wraps everything in antd's <App> div; only what is inside it is the component.
const inner = html => html.replace(/^<div class="[^"]*ant-app[^"]*">/, '').replace(/<\/div>$/, '');

test('shown only on the web build, signed out, with an empty wallet and a gateway', async () => {
  const {showSignInElsewhere: show} = await load();
  const base = {kind: 'web', gateway: true, account: null, cards: 0};
  assert.equal(show(base), true);
  assert.equal(show({...base, kind: 'extension'}), false, 'never in the extension');
  assert.equal(show({...base, kind: 'dev'}), false, 'never on the dev server');
  assert.equal(show({...base, account: {email: 'synthetic.user@example.test'}}), false, 'hidden when signed in');
  assert.equal(show({...base, cards: 1}), false, 'hidden when the wallet has a card');
  assert.equal(show({...base, gateway: false}), false, 'hidden with no gateway configured');
});

test('the extension and the dev server never render it; the web build renders one line with a Sign in button', async () => {
  const {render: raw} = await load();
  const render = props => inner(raw(props));
  assert.equal(render({kind: 'extension', gateway: true, cards: 0}), '', 'extension build renders nothing');
  assert.equal(render({kind: 'dev', gateway: true, cards: 0}), '', 'dev server renders nothing');
  assert.equal(render({kind: 'web', gateway: false, cards: 0}), '', 'no gateway renders nothing');
  assert.equal(render({kind: 'web', gateway: true, cards: 2}), '', 'a wallet with cards renders nothing');
  const web = render({kind: 'web', gateway: true, cards: 0});
  assert.match(web, /class="sign-in-elsewhere"/);
  assert.match(web, /sign-in-elsewhere-action/);
  assert.match(text(web), /已经在别的设备用 Cardybara？/);
  assert.match(text(web), /登录/);
});

test('copy exists in zh-TW and en-US, in one i18n file only', () => {
  assert.equal(translations['en-US'][KEY], 'Already use Cardybara on another device?');
  assert.equal(translations['zh-TW'][KEY], '已經在其他裝置使用 Cardybara？');
  assert.ok(translations['en-US']['登录'] && translations['zh-TW']['登录'], 'the button reuses the existing Sign in key');
  const onboarding = JSON.parse(readFileSync(new URL('../src/i18n/onboarding.json', import.meta.url), 'utf8'));
  assert.ok(onboarding['en-US'][KEY] && onboarding['zh-TW'][KEY]);
});

test('the empty-wallet welcome and the first-launch guide carry it, opening the existing sign-in sheet', () => {
  const onboarding = readFileSync(new URL('../src/WalletOnboarding.jsx', import.meta.url), 'utf8');
  const guide = readFileSync(new URL('../src/WebFirstLaunchGuide.jsx', import.meta.url), 'utf8');
  const main = readFileSync(new URL('../src/main.jsx', import.meta.url), 'utf8');
  assert.match(onboarding, /window\.dispatchEvent\(new Event\(OPEN_ACCOUNT_EVENT\)\)/, 'opens AccountEntry\'s sheet, no new sign-in method');
  assert.match(onboarding, /<SignInElsewhere cards=\{cards\}\/>/, 'in the web branch of the welcome');
  assert.match(guide, /<SignInElsewhere className="guide-sign-in" cards=\{cards\} onOpen=\{onClose\}\/>/, 'in the guide footer, closing the guide first');
  assert.match(guide, /className="guide-next" type="primary"/, 'the guide keeps its primary action');
  assert.match(main, /<EmptyWalletWelcome cards=\{data\.cards\.length\}/);
  assert.match(main, /<WebFirstLaunchGuide open=\{guide\} cards=\{data\.cards\.length\}/);
});
