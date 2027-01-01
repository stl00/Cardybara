// #1618 in the built web wallet, headless Chrome at 375x812, loopback only, synthetic cards: with the switch off no check
// is loaded and no request is made; switched on, one content-free line is sent and its result stays in this browser. The
// page's clock runs thirty times as fast, so the minute the check holds takes two seconds. The gateway is an in-page stub.
import test from 'node:test';
import assert from 'node:assert/strict';
import {withPhone} from './helpers/mobile-chrome.mjs';
import {prepareWebTestBuild} from './helpers/web-test-build.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {GUIDE_KEY} from '../src/webFirstLaunch.js';
import {GATEWAY_ORIGIN} from '../extension-next/model-client.js';
import {WALLET_CHECK_KEY} from '../src/walletCheck.js';
import {CHECK_KEYS, CHECK_PATH, RULES} from '../src/walletCheckReport.js';
import {newWalletCard} from '../src/walletRegistry.js';
import {ISSUERS, plaidCard} from './helpers/synthetic-wallet.mjs';

let buildDir;
const chrome = await findChrome().then(() => { buildDir = prepareWebTestBuild(); return withPhone(async () => true, {dir: buildDir}); }, () => false).then(ok => ok || false, err => {
  if (process.env.GITHUB_ACTIONS) throw err;
  console.warn('Chrome found but cannot start here, wallet check test skipped: ' + err.message);
  return false;
});
const skip = !chrome && 'no working Chrome on this machine';
const [issuer] = ISSUERS;
const CARDS = issuer.products.slice(0, 2).map((p, n) => newWalletCard({bank: p.bank, name: p.name, tail: '730' + n, currency: 'USD'}, 'synthetic-' + n));

const TODAY = new Date().toISOString().slice(0, 10), days = n => new Date(Date.now() + n * 86400e3).toISOString().slice(0, 10);
// Signed in with sync on and two linked cards: one is in the wallet and gets its bill, the other is added by the page.
const PLAID = [[0, '7300'], [1, '8123']].map(([n, mask]) => plaidCard(issuer, issuer.products[n], mask, {statementBalance: 300, minimumPayment: 35, statementDate: days(-10), dueDate: days(15)}, TODAY));

const init = (on, {cards = CARDS, signedIn = false} = {}) => `(()=>{const real=window.fetch.bind(window),now=Date.now.bind(Date),start=Number(sessionStorage.getItem('start')||now()),every=window.setInterval.bind(window);
sessionStorage.setItem('start',start);Date.now=()=>start+(now()-start)*30;
window.setInterval=(f,ms,...a)=>every(f,ms===1000?34:ms,...a);
window.__calls=[];
window.fetch=async(url,o={})=>{url=String(url?.url||url);if(!url.startsWith(${JSON.stringify(GATEWAY_ORIGIN)}))return real(url,o);
 const path=new URL(url).pathname;window.__calls.push({path,body:o.body||null});
 const J=b=>new Response(JSON.stringify(b),{status:200,headers:{'Content-Type':'application/json'}});
 if(path==='/v2/plaid/cards')return J({items:[],cards:${JSON.stringify(PLAID)}});
 if(path==='/v2/account/wallet')return J((o.method||'GET')==='GET'?{revision:0,formatVersion:null,document:null,updatedAt:null}:{revision:1,size:10});
 return path===${JSON.stringify(CHECK_PATH)}?new Response(null,{status:204}):new Response('{"error":{"code":"not_found"}}',{status:404});};
if(!sessionStorage.getItem('seeded')){sessionStorage.setItem('seeded','1');
 localStorage.setItem('cardybara-language','en-US');localStorage.setItem(${JSON.stringify(GUIDE_KEY)},'1');
 localStorage.setItem('cardybara-wallet-cards-v1',${JSON.stringify(JSON.stringify(cards))});
 ${signedIn ? `localStorage.setItem('cardybara-account-session-v1',JSON.stringify({token:'cbs_'+'A'.repeat(43),expiresAt:Math.floor(start/1000)+864000,email:'synthetic.user@example.test'}));` : ''}
 ${on ? `localStorage.setItem(${JSON.stringify(WALLET_CHECK_KEY)},'{"on":true}');` : ''}}})();`;
const checks = c => c.evaluate(`window.__calls.filter(x=>x.path===${JSON.stringify(CHECK_PATH)})`);
const loaded = c => c.evaluate(`performance.getEntriesByType('resource').some(r=>/WalletCheckRunner/.test(r.name))`);

test('switched off, as for every user: no check is loaded, nothing is sent, nothing is stored', {timeout: 90000, skip}, async () => {
  await withPhone(async c => {
    await c.goto('/');
    await c.until(`document.querySelector('.app-content')`, 'the wallet');
    // Longer than a whole check takes on this clock.
    await c.pause(5000);
    assert.deepEqual(await checks(c), []);
    assert.equal(await loaded(c), false);
    assert.equal(await c.evaluate(`localStorage.getItem(${JSON.stringify(WALLET_CHECK_KEY)})`), null);
    assert.deepEqual(c.errors, []);
  }, {dir: buildDir, init: init(false)});
});

test('switched on: one content-free line, its result kept in this browser, and no second one for the version', {timeout: 90000, skip}, async () => {
  await withPhone(async c => {
    await c.goto('/');
    await c.until(`JSON.parse(localStorage.getItem(${JSON.stringify(WALLET_CHECK_KEY)})).at`, 'the check to finish', 30000);
    assert.equal(await loaded(c), true);
    const sent = await checks(c);
    assert.equal(sent.length, 1);
    const body = JSON.parse(sent[0].body);
    assert.deepEqual(Object.keys(body), CHECK_KEYS);
    assert.equal(body.finished, true);
    assert.deepEqual(body.counts, Object.fromEntries(RULES.map(r => [r, 0])));
    assert.doesNotMatch(sent[0].body, /730|synthetic/);
    const {at, on, ...kept} = await c.evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(WALLET_CHECK_KEY)}))`);
    assert.ok(on && at);
    assert.deepEqual(kept, body);
    await c.goto('/?again');
    await c.pause(5000);
    assert.deepEqual(await checks(c), []);
    assert.deepEqual(c.errors, []);
  }, {dir: buildDir, init: init(true)});
});

const result = async c => {
  await c.until(`JSON.parse(localStorage.getItem(${JSON.stringify(WALLET_CHECK_KEY)})).at`, 'the check to finish', 40000);
  return JSON.parse((await checks(c))[0].body);
};
test('signed in with sync and Plaid: the check settles, sees the bills Plaid filled, and every rule holds', {timeout: 90000, skip}, async () => {
  await withPhone(async c => {
    await c.goto('/');
    const {finished, counts} = await result(c);
    assert.equal(finished, true);
    assert.deepEqual(counts, Object.fromEntries(RULES.map(r => [r, 0])));
    // Not healthy by seeing nothing: the second linked card has its row.
    assert.equal((await c.evaluate(`JSON.parse(localStorage.getItem('cardybara-wallet-cards-v1'))`)).length, 3);
  }, {dir: buildDir, init: init(true, {signedIn: true})});
});

test('a wallet that holds a card twice is reported by code and count alone', {timeout: 90000, skip}, async () => {
  await withPhone(async c => {
    await c.goto('/');
    const {counts} = await result(c);
    assert.equal(counts.duplicate_card, 1);
    assert.doesNotMatch((await checks(c))[0].body, /730|synthetic/);
  }, {dir: buildDir, init: init(true, {cards: [...CARDS, {...CARDS[0], id: 'synthetic-twin'}]})});
});
