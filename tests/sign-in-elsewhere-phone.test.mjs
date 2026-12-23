// #816: a returning user on a new phone (an empty, signed-out web wallet) signs in from the first screen instead of adding
// cards again, and sync brings the wallet back without a visit to Settings. Real headless Chrome at 375x812 on the web test
// build (loopback only). The gateway is an in-page fetch stub: /v2/account/session takes a synthetic email and password and
// /v2/account/wallet answers a document holding two synthetic cards, so no account service or network is used.
// Also: signed in, or a wallet that already has a card, shows no such action in the welcome or the guide.
import test from 'node:test';
import assert from 'node:assert/strict';
import {PHONE, withPhone} from './helpers/mobile-chrome.mjs';
import {prepareWebTestBuild} from './helpers/web-test-build.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {GUIDE_KEY} from '../src/webFirstLaunch.js';
import {WALLET_CARDS_KEY, newWalletCard} from '../src/walletRegistry.js';
import {readWalletDocument} from '../src/walletDocument.js';
import {cardProducts} from '../src/productCatalog.js';

let buildDir;
const chrome = await findChrome().then(() => { buildDir = prepareWebTestBuild(); return withPhone(async () => true, {dir: buildDir}); }, () => false).then(ok => ok || false, err => {
  if (process.env.GITHUB_ACTIONS) throw err;
  console.warn('Chrome found but cannot start here, phone tests skipped: ' + err.message);
  return false;
});
const skip = !chrome && 'no working Chrome on this machine';

const EMAIL = 'synthetic.user@example.test', PASSWORD = 'synthetic-pass-0001';
const BANK = cardProducts[0].bank;
const CARDS = [newWalletCard({bank: BANK, name: 'Synthetic Elsewhere One', tail: '1111'}, 'card-1'), newWalletCard({bank: BANK, name: 'Synthetic Elsewhere Two', tail: '2222'}, 'card-2')];
const memory = () => { const m = new Map(); return {getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k)}; };
// The other device's wallet as the gateway holds it: the same document a real push stores.
const remoteStore = memory(); remoteStore.setItem(WALLET_CARDS_KEY, JSON.stringify(CARDS));
const DOC = await readWalletDocument({storage: remoteStore, readBenefitEvents: async () => [], readCostEvents: async () => []});

// `remote: false` answers an empty account (no wallet stored yet), so a signed-in test keeps an empty wallet.
const STUB = (remote = true) => `(()=>{const real=window.fetch.bind(window);const J=(s,b)=>new Response(JSON.stringify(b),{status:s,headers:{'Content-Type':'application/json'}});
window.__calls=[];let rev=1;const token=()=>({token:'cbs_'+'A'.repeat(43),expiresAt:Math.floor(Date.now()/1000)+86400});
window.fetch=async(url,init={})=>{url=String(url);if(url.startsWith(location.origin)||url.startsWith('/'))return real(url,init);
 const at=url.indexOf('/v2/');const path=at<0?url:url.slice(at).split('?')[0],method=init.method||'GET',body=init.body?JSON.parse(init.body):null;window.__calls.push(method+' '+path);
 if(path==='/v2/account/passkey/status')return J(200,{enabled:false});
 if(path==='/v2/account/session')return method==='DELETE'?J(200,{status:'signed_out'}):body?.password===${JSON.stringify(PASSWORD)}?J(200,token()):J(401,{error:{code:'invalid_credentials'}});
 if(path==='/v2/account/wallet'){if(method==='GET'){const has=window.__serve!==undefined?window.__serve:${remote ? 'true' : 'false'};return J(200,{revision:rev,formatVersion:has?${DOC.formatVersion}:null,document:has?${JSON.stringify(DOC)}:null,updatedAt:Math.floor(Date.now()/1000)-60});}rev++;return J(200,{revision:rev,size:10});}
 if(path==='/v2/plaid/cards')return J(200,{items:[],cards:[]});
 return J(400,{error:{code:'bad_request'}});};
Object.defineProperty(navigator.credentials,'get',{configurable:true,value:async o=>new Promise((_,no)=>o?.signal?.addEventListener('abort',()=>no(new DOMException('aborted','AbortError'))))});})();`;
const SESSION = `localStorage.setItem('cardybara-account-session-v1',JSON.stringify({token:'cbs_'+'A'.repeat(43),expiresAt:Math.floor(Date.now()/1000)+86400,email:${JSON.stringify(EMAIL)}}));`;
const init = (lang, {guideSeen = true, signedIn = false, cards = null, remote = true, syncOn = false} = {}) => `${STUB(remote)}localStorage.setItem('cardybara-language',${JSON.stringify(lang)});${guideSeen ? `localStorage.setItem(${JSON.stringify(GUIDE_KEY)},'1');` : ''}${signedIn ? SESSION : ''}${syncOn ? `localStorage.setItem('cardybara-sync-v1',JSON.stringify({on:true}));` : ''}${cards ? `if(!localStorage.getItem(${JSON.stringify(WALLET_CARDS_KEY)}))localStorage.setItem(${JSON.stringify(WALLET_CARDS_KEY)},${JSON.stringify(JSON.stringify(cards))});` : ''}`;
const TEXT = {'zh-CN': '已经在别的设备用 Cardybara？', 'zh-TW': '已經在其他裝置使用 Cardybara？', 'en-US': 'Already use Cardybara on another device?'};
const inWelcome = c => c.evaluate(`!!document.querySelector('.empty-wallet-manual .sign-in-elsewhere')`);
const inGuide = c => c.evaluate(`!!document.querySelector('.web-guide .guide-sign-in')`);
const noErrors = (c, what) => assert.deepEqual(c.errors, [], `${what}: uncaught exceptions, console.error or error-level browser logs`);
async function fits(c, what) {
  const a = await c.audit();
  assert.ok(a.scrollWidth <= PHONE.width, `${what}: no horizontal scroll`);
  assert.deepEqual(a.overflow, [], `${what}: nothing outside the viewport`);
}

for (const lang of ['zh-CN', 'zh-TW', 'en-US']) {
  test(`${lang} phone, empty and signed out: the guide offers sign-in; signing in brings both synced cards without Settings`, {timeout: 90000, skip}, async () => {
    await withPhone(async c => {
      await c.goto('/#wallet');
      await c.until(`document.querySelector('.web-guide .guide-sign-in')`, 'the sign-in line in the first-launch guide');
      await c.settle();
      assert.ok((await c.evaluate(`document.querySelector('.web-guide .guide-sign-in').innerText`)).includes(TEXT[lang]), `${lang}: guide copy`);
      assert.ok(await c.evaluate(`!!document.querySelector('.web-guide .guide-next.ant-btn-primary')`), `${lang}: the guide keeps its primary action`);
      await fits(c, `${lang} guide`);
      await c.tap('.web-guide .guide-sign-in .sign-in-elsewhere-action');
      await c.until(`document.querySelector('.account-drawer.ant-drawer-open input[type=email]')`, 'the sign-in sheet from the guide');
      assert.equal(await c.evaluate(`localStorage.getItem(${JSON.stringify(GUIDE_KEY)})`), '1', `${lang}: the guide counts as seen`);
      await c.settle();
      await c.type('.account-drawer input[type=email]', EMAIL);
      await c.type('.account-drawer input[autocomplete=current-password]', PASSWORD);
      await c.tap('.account-drawer .account-email-submit');
      await c.until(`document.querySelector('.app-header .account-avatar')`, 'the avatar after signing in');
      await c.until(`document.body.innerText.includes('Synthetic Elsewhere One')&&document.body.innerText.includes('Synthetic Elsewhere Two')`, 'both synced cards in the wallet', 15000);
      assert.equal(await c.evaluate('location.hash'), '#wallet', `${lang}: no visit to Settings`);
      assert.ok((await c.evaluate('window.__calls')).includes('GET /v2/account/wallet'), `${lang}: the cards came from the sync pull`);
      assert.equal(await inWelcome(c), false, `${lang}: gone once signed in with cards`);
      await fits(c, `${lang} after sync`);
      noErrors(c, lang);
    }, {dir: buildDir, init: init(lang, {guideSeen: false})});
  });
}

test('en-US phone, empty and signed out: the empty-wallet welcome offers sign-in and opens the same sheet', {timeout: 90000, skip}, async () => {
  await withPhone(async c => {
    await c.goto('/#overview');
    await c.until(`document.querySelector('.empty-wallet-manual .sign-in-elsewhere')`, 'the sign-in line in the welcome');
    assert.ok((await c.evaluate(`document.querySelector('.empty-wallet-manual .sign-in-elsewhere').innerText`)).includes(TEXT['en-US']));
    await fits(c, 'welcome');
    await c.tap('.empty-wallet-manual .sign-in-elsewhere-action');
    await c.until(`document.querySelector('.account-drawer.ant-drawer-open .account-sheet input[type=email]')`, 'the sign-in sheet from the welcome');
    noErrors(c, 'welcome');
  }, {dir: buildDir, init: init('en-US')});
});

test('phone, signed in with an empty wallet: no sign-in action in the welcome or the guide', {timeout: 90000, skip}, async () => {
  await withPhone(async c => {
    await c.goto('/#overview');
    await c.until(`document.querySelector('.app-header .account-avatar')&&document.querySelector('.web-guide')&&document.querySelector('.empty-wallet-manual')`, 'the signed-in avatar, the guide and the empty welcome');
    await c.pause(800);
    assert.ok(await c.evaluate(`!!document.querySelector('.empty-wallet-manual')`), 'still an empty wallet');
    assert.equal(await inGuide(c), false, 'signed in: not in the guide');
    assert.equal(await inWelcome(c), false, 'signed in: not in the welcome');
  }, {dir: buildDir, init: init('en-US', {guideSeen: false, signedIn: true, remote: false})});
});

test('phone, signed out with a card in the wallet: no sign-in action in the welcome or the guide', {timeout: 90000, skip}, async () => {
  await withPhone(async c => {
    await c.goto('/#wallet');
    await c.until(`document.querySelector('.web-guide')&&document.body.innerText.includes('Synthetic Elsewhere One')`, 'the guide over a wallet with a card');
    await c.pause(800);
    assert.equal(await inGuide(c), false, 'a card in the wallet: not in the guide');
    assert.equal(await inWelcome(c), false, 'a card in the wallet: no welcome');
    assert.ok(await c.evaluate(`!!document.querySelector('.app-header .account-entry')`), 'the header Sign in stays');
  }, {dir: buildDir, init: init('en-US', {guideSeen: false, cards: [CARDS[0]]})});
});

const EMPTY_TEXT = {'zh-CN': '这个账号还没有来自其他设备的钱包', 'zh-TW': '這個帳號還沒有來自其他裝置的錢包', 'en-US': 'This account has no wallet from another device yet'};
for (const lang of ['zh-CN', 'zh-TW', 'en-US']) {
  test(`${lang} phone, signed in to an account with no wallet: says so, then Sync now brings the cards and the line goes (#1292)`, {timeout: 90000, skip}, async () => {
    await withPhone(async c => {
      await c.goto('/#overview');
      await c.until(`document.querySelector('.empty-wallet-manual .empty-account-note')`, 'the empty-account line');
      assert.ok((await c.evaluate(`document.querySelector('.empty-wallet-manual .empty-account-note').innerText`)).includes(EMPTY_TEXT[lang]), `${lang}: copy`);
      assert.equal(await c.evaluate(`document.querySelectorAll('.empty-wallet-manual [disabled]').length`), 0, `${lang}: no disabled control`);
      assert.ok(await c.evaluate(`!!document.querySelector('.empty-wallet-manual .empty-account-note .anticon')`), `${lang}: an info icon`);
      await fits(c, `${lang} empty account`);
      await c.evaluate(`window.__serve=true`);
      await c.tap('.app-header .account-avatar');
      await c.until(`document.querySelector('.account-drawer.ant-drawer-open .account-sync-now')`, 'Sync now in the account sheet');
      await c.tap('.account-drawer .account-sync-now');
      await c.until(`JSON.parse(localStorage.getItem(${JSON.stringify(WALLET_CARDS_KEY)})||'[]').length===2&&!document.querySelector('.empty-wallet-manual')`, 'both synced cards and no empty welcome after Sync now', 15000);
      assert.equal(await c.evaluate(`!!document.querySelector('.empty-account-note')`), false, `${lang}: the line is gone once cards arrive`);
      noErrors(c, lang);
    }, {dir: buildDir, init: init(lang, {guideSeen: true, signedIn: true, remote: false, syncOn: true})});
  });
}
