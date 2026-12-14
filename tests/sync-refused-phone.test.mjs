// #1062 at 375x812 in real headless Chrome (dist/web): the gateway is mocked inside the page (no request leaves it), the
// wallet PUT answers 413, and the header's account sheet says why. No console error (#610). Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {PHONE, withPhone} from './helpers/mobile-chrome.mjs';
import {prepareWebTestBuild} from './helpers/web-test-build.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {GUIDE_KEY} from '../src/webFirstLaunch.js';
import {WALLET_CARDS_KEY, newWalletCard} from '../src/walletRegistry.js';
import {cardProducts} from '../src/productCatalog.js';

let buildDir;
const chrome = await findChrome().then(() => {
  buildDir = prepareWebTestBuild();
  return withPhone(async () => true, {dir: buildDir});
}, () => false).then(ok => ok || false, err => {
  if (process.env.GITHUB_ACTIONS) throw err;
  console.warn('Chrome found but cannot start here, phone tests skipped: ' + err.message);
  return false;
});

const CARDS = [newWalletCard({bank: cardProducts[0].bank, name: 'Synthetic One', tail: '1111'}, 'card-1')];
const SESSION = {token: 'cbs_' + 'A'.repeat(43), email: 'synthetic.user@example.test', expiresAt: 4102444800};
const INIT = `(()=>{const real=window.fetch.bind(window);window.__calls=[];navigator.serviceWorker.register=()=>new Promise(()=>{});
window.fetch=(url,init={})=>{url=String(url);const k=url.indexOf('/v2/');if(k<0)return real(url,init);const method=init.method||'GET';window.__calls.push(method+' '+url.slice(k));
const json=(status,body)=>Promise.resolve(new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}}));
if(!url.endsWith('/v2/account/wallet'))return json(404,{error:{code:'not_found'}});
return method==='PUT'?json(413,{error:{code:'too_large'}}):json(200,{revision:0,formatVersion:null,document:null,updatedAt:null});};})();`;
const seed = lang => `for(const [k,v] of Object.entries(${JSON.stringify({'cardybara-language': lang, [GUIDE_KEY]: '1', [WALLET_CARDS_KEY]: JSON.stringify(CARDS), 'cardybara-account-session-v1': JSON.stringify(SESSION), 'cardybara-sync-v1': JSON.stringify({on: true})})}))if(localStorage.getItem(k)===null)localStorage.setItem(k,v);${INIT}`;

for (const [lang, sentence] of [['zh-CN', '钱包太大，无法同步'], ['en-US', 'The wallet is too large to sync']]) {
  test(`a 413 wallet push says why in the account sheet at 375 px (${lang})`, {timeout: 120000, skip: !chrome && 'no working Chrome on this machine'}, async () => {
    await withPhone(async c => {
      await c.goto('/#overview');
      await c.until(`window.__calls.some(x=>x.startsWith('PUT'))`, 'the refused push', 20000);
      await c.tap('.account-avatar');
      await c.until(`document.querySelector('.account-sheet .account-sync-status')?.innerText.includes(${JSON.stringify(sentence)})`, 'the sentence in the account sheet');
      await c.settle(`${lang} account sheet`);
      assert.equal(await c.evaluate(`!!document.querySelector('.account-sheet .account-sync-now')`), false, 'no Sync now');
      const a = await c.audit();
      assert.ok(a.scrollWidth <= PHONE.width, `${lang}: horizontal scroll (${a.scrollWidth}px)`);
      assert.deepEqual(a.overflow, []);
      assert.equal(await c.evaluate(`window.__calls.filter(x=>x.startsWith('PUT')).length`), 1, 'one push');
      assert.deepEqual(c.errors, []);
    }, {dir: buildDir, init: seed(lang), language: lang});
  });
}
