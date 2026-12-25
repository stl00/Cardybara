// #1466: Plaid from the iPhone Home Screen app runs in Safari, and the app lands on the new card when it is shown again.
// The decisions are pure; the sheet runs in real headless Chrome at 375x812 with an iPhone user agent and an in-page
// gateway stub. Synthetic data only. Whether iOS opens Safari is a device check, not covered here.
import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {PHONE, withPhone} from './helpers/mobile-chrome.mjs';
import {prepareWebTestBuild} from './helpers/web-test-build.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {GUIDE_KEY} from '../src/webFirstLaunch.js';
import {PLAID_SAFARI_KEY, PLAID_SAFARI_MS, clearPending, pendingResult, readPending, safariLink, savePending, wantsSafari} from '../src/plaidSafari.js';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const memory = () => { const m = new Map(); return {getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k)}; };

test('only the iPhone/iPad Home Screen app on iOS 17+ goes to Safari', () => {
  assert.equal(wantsSafari({platform: 'ios', standalone: true, userAgent: IPHONE}), true);
  assert.equal(wantsSafari({platform: 'ios', standalone: true, userAgent: IPHONE.replace('18_6', '16_4')}), false);
  assert.equal(wantsSafari({platform: 'ios', standalone: true, userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'}), true, 'an iPad that calls itself a Mac');
  assert.equal(wantsSafari({platform: 'ios', standalone: false, userAgent: IPHONE}), false, 'a Safari tab');
  assert.equal(wantsSafari({platform: 'android', standalone: true, userAgent: ''}), false);
});
test('the Safari address keeps the handle, drops the way back and is made from https only', () => {
  assert.equal(safariLink('https://gw.test/v2/plaid/link#s=pls_x&r=https%3A%2F%2Fw.test'), 'x-safari-https://gw.test/v2/plaid/link#s=pls_x&app=1');
  assert.equal(safariLink('http://localhost/v2/plaid/link#s=pls_x'), null);
  assert.equal(safariLink('javascript:alert(1)'), null);
});
test('the wait survives a restart of the app, expires, and ends only on what the user went to Safari for', () => {
  const s = memory(), before = {fetchedAt: 1, cards: [{accountId: 'a'}], items: [{itemId: 'i', status: 'ok'}, {itemId: 'j', status: 'login_required'}]};
  savePending(s, before, {now: 1000});
  const p = readPending(s, 2000), healed = before.items.map(i => ({...i, status: 'ok'}));
  assert.equal(pendingResult(p, before), null, 'cancelled at the bank');
  assert.equal(pendingResult(p, {...before, cards: [...before.cards, {accountId: 'b'}]}), 'linked');
  assert.equal(pendingResult(p, {...before, items: [...before.items, {itemId: 'k', status: 'ok'}]}), 'linked', 'connected, its cards not ready yet');
  assert.equal(pendingResult(p, {...before, items: healed}), null, 'another connection recovering is not the new card');
  savePending(s, before, {itemId: 'j', now: 1000});
  assert.equal(pendingResult(readPending(s, 2000), before), null);
  assert.equal(pendingResult(readPending(s, 2000), {...before, items: healed}), 'repaired');
  savePending(s, {fetchedAt: null, cards: [], items: []}, {now: 1000});
  assert.equal(pendingResult(readPending(s, 2000), before), null, 'cards never read before: none of them is called new');
  assert.equal(pendingResult(null, before), null);
  assert.equal(readPending(s, 1000 + PLAID_SAFARI_MS), null);
  clearPending(s); assert.equal(readPending(s, 2000), null);
});

let buildDir;
const chrome = await findChrome().then(() => { buildDir = prepareWebTestBuild(); return withPhone(async () => true, {dir: buildDir}); }, () => false).then(ok => ok || false, err => {
  if (process.env.GITHUB_ACTIONS) throw err;
  console.warn('Chrome found but cannot start here, phone tests skipped: ' + err.message);
  return false;
});
const skip = !chrome && 'no working Chrome on this machine';
const card = n => ({itemId: 'item_1', accountId: 'acc_' + n, institution: 'Chase', name: 'Synthetic Mystery ' + n, mask: String(n).repeat(4), subtype: 'credit card', currency: 'USD', balance: 10, aprs: [], readAt: 1700000000});
const item = n => ({itemId: 'item_' + n, institution: 'Chase', status: 'ok', historicalComplete: true});
const answer = (cards, items = cards.length ? [item(1)] : []) => ({items, cards});
const init = lang => `(()=>{Object.defineProperty(navigator,'userAgent',{get:()=>${JSON.stringify(IPHONE)}});Object.defineProperty(navigator,'standalone',{get:()=>true});
const real=window.fetch.bind(window);const J=(s,b)=>new Response(JSON.stringify(b),{status:s,headers:{'Content-Type':'application/json'}});
window.fetch=async(url,init={})=>{url=String(url);const i=url.indexOf('/v2/');if(i<0)return real(url,init);const path=url.slice(i).split('?')[0];
 if(path==='/v2/plaid/cards')return J(200,JSON.parse(sessionStorage.getItem('stub-cards')||'{"items":[],"cards":[]}'));
 if(path==='/v2/plaid/link')return J(200,{url:url+'#s=pls_'+'A'.repeat(43)+'&r='+encodeURIComponent(location.origin),mode:'new'});
 return J(404,{error:{code:'not_found'}});};
// The tap must not leave the page here: record where the link would have gone.
document.addEventListener('click',e=>{const a=e.target.closest?.('a.plaid-safari-go');if(a){e.preventDefault();window.__safari=a.getAttribute('href');}},true);
if(!sessionStorage.getItem('seeded')){sessionStorage.setItem('seeded','1');
 localStorage.setItem('cardybara-language',${JSON.stringify(lang)});localStorage.setItem(${JSON.stringify(GUIDE_KEY)},'1');
 localStorage.setItem('cardybara-account-session-v1',JSON.stringify({token:'cbs_'+'A'.repeat(43),expiresAt:Math.floor(Date.now()/1000)+86400,email:'synthetic.user@example.test'}));}})();`;
const back = c => c.evaluate(`document.dispatchEvent(new Event('visibilitychange'))`);
const serve = (c, ...a) => c.evaluate(`sessionStorage.setItem('stub-cards',${JSON.stringify(JSON.stringify(answer(...a)))})`);
const open = async c => {
  await c.goto('/#settings');
  await c.until(`document.querySelector('.plaid-add:not([disabled])')`, 'the Add button of the Plaid panel');
  await c.tap('.plaid-add');
  await c.until(`document.querySelector('.plaid-safari .plaid-safari-go')`, 'the Safari sheet');
  await c.settle();
};

for (const lang of ['zh-CN', 'zh-TW', 'en-US']) {
  test(`${lang} iPhone Home Screen app: the sheet opens Safari; coming back with a new card lands on it`, {timeout: 90000, skip}, async () => {
    await withPhone(async c => {
      await open(c);
      const a = await c.audit();
      assert.ok(a.scrollWidth <= PHONE.width); assert.deepEqual(a.overflow, []);
      assert.equal(await c.evaluate(`!!document.querySelector('.plaid-safari-here')`), false);
      if (process.env.CARDYBARA_SHOTS) await c.shot(join(process.env.CARDYBARA_SHOTS, `plaid-safari-${lang}.png`));
      await c.tap('.plaid-safari-go');
      assert.match(await c.evaluate('window.__safari'), /^x-safari-https:\/\/.*#s=pls_A{43}&l=(zh-CN|zh-TW|en-US)&app=1$/);
      await c.until(`document.querySelector('.plaid-safari-here')`, 'the way to continue here');
      await back(c); await c.pause(500);
      assert.equal(await c.evaluate(`!!document.querySelector('.plaid-safari-go')`), true, 'nothing linked yet: the sheet stays');
      await serve(c, [card(1)]); await back(c);
      await c.until(`document.querySelector('.ant-drawer-open .plaid-added-banner')`, 'the new card', 15000);
      assert.equal(await c.evaluate('location.hash'), '#wallet');
      assert.equal(await c.evaluate(`localStorage.getItem(${JSON.stringify(PLAID_SAFARI_KEY)})`), null);
      assert.deepEqual(c.errors, []);
    }, {dir: buildDir, init: init(lang)});
  });
}
test('iOS dropped the app while the user was at the bank: a fresh start still lands on the new card', {timeout: 90000, skip}, async () => {
  await withPhone(async c => {
    await open(c); await c.tap('.plaid-safari-go');
    await serve(c, [card(1)]);
    await c.goto('/');
    await c.until(`document.querySelector('.ant-drawer-open .plaid-added-banner')`, 'the new card', 15000);
  }, {dir: buildDir, init: init('en-US')});
});
test('cards already linked: cancelling keeps the sheet and lands on nothing; a connection without cards yet starts the wait, sign-out ends it', {timeout: 90000, skip}, async () => {
  await withPhone(async c => {
    const pending = () => c.evaluate(`localStorage.getItem(${JSON.stringify(PLAID_SAFARI_KEY)})`);
    await c.goto('/'); await serve(c, [card(1)]); await c.goto('/');
    await c.until(`(localStorage.getItem('cardybara-plaid-cards-v1')||'').includes('acc_1')`, 'the first read');
    await open(c); await c.tap('.plaid-safari-go');
    await back(c); await c.pause(700);
    assert.ok(await pending());
    assert.equal(await c.evaluate(`!!document.querySelector('.plaid-added-banner,.plaid-landing')`), false, 'cancelled: no landing');
    await serve(c, [card(1)], [item(1), item(2)]); await back(c);
    await c.until(`document.querySelector('.plaid-landing')&&!document.querySelector('.plaid-safari-go')?.getClientRects().length`, 'reading your cards, sheet closed', 15000);
    await open(c); await c.tap('.plaid-safari-go'); assert.ok(await pending());
    await c.evaluate(`localStorage.removeItem('cardybara-account-session-v1');window.dispatchEvent(new Event('cardybara-account-change'))`);
    await c.pause(300);
    assert.equal(await pending(), null, 'signed out');
  }, {dir: buildDir, init: init('en-US')});
});
