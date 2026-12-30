// #1614 on the real page: the built PWA in headless Chrome with a synthetic connector (a stand-in for the extension's port,
// which answers with a five-digit bank-page card), the same card from Plaid with a four-digit mask, and sync on against an
// in-page wallet route that keeps its document across reloads. The wallet holds and shows one row per card from the
// moment it opens, through the merge and a sync, and again after a reload. Synthetic data only; no bank, no gateway.
// Runs only in `npm run test:web` (SEPARATE in scripts/run-tests.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import {withPhone} from './helpers/mobile-chrome.mjs';
import {prepareWebTestBuild} from './helpers/web-test-build.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {cardProducts} from '../src/productCatalog.js';
import {GUIDE_KEY} from '../src/webFirstLaunch.js';
import {DEV_CONNECTOR_KEY} from '../src/platform/connector.js';

let buildDir;
const chrome = await findChrome().then(() => {
  buildDir = prepareWebTestBuild();
  return withPhone(async () => true, {dir: buildDir});
}, () => false).then(ok => ok || false, err => {
  if (process.env.GITHUB_ACTIONS) throw err;
  console.warn('Chrome found but cannot start here, page tests skipped: ' + err.message);
  return false;
});
const skip = !chrome && 'no working Chrome on this machine';

const P = cardProducts.find(p => p.bank === 'Amex US' && p.region === 'US');
const PAGE = {id: 'discovered-amex-us-39001', bank: P.bank, region: P.region, currency: 'USD', name: P.name, tail: '39001', identitySource: 'bank-page'};
const MANUAL = {id: 'plaid-row', bank: P.bank, region: P.region, currency: 'USD', name: P.name, tail: '9001', identitySource: 'manual'};
const PLAID = {items: [{itemId: 'item_1', institution: 'American Express', status: 'ok', historicalComplete: true}],
  cards: [{itemId: 'item_1', accountId: 'acc_1', institution: 'American Express', name: P.name, mask: '9001', subtype: 'credit card', currency: 'USD', balance: 410.5, available: 1589.5, limit: 2000,
    statementBalance: 390.25, statementDate: '2026-12-01', minimumPayment: 35, dueDate: '2026-12-26', aprs: [], readAt: Math.floor(Date.parse('2026-12-02T12:00:00Z') / 1000)}]};
const STATE = {schema: 2, revision: 1, discoveredCards: [PAGE], run: {id: 'run-1', status: 'complete', startedAt: Date.now(), jobs: []}, records: {}, disabled: [], lastBankJobs: {}, agentRecords: []};

const init = cards => `(()=>{const real=window.fetch.bind(window);const J=(s,b)=>new Response(JSON.stringify(b),{status:s,headers:{'Content-Type':'application/json'}});
const srv=()=>JSON.parse(sessionStorage.getItem('srv')||'{"revision":0,"document":null,"formatVersion":null,"updatedAt":null}');
window.fetch=async(url,init={})=>{url=String(url);const i=url.indexOf('/v2/');if(i<0)return real(url,init);
 const path=url.slice(i).split('?')[0],s=srv();
 if(path==='/v2/plaid/cards')return J(200,${JSON.stringify(PLAID)});
 if(path==='/v2/account/wallet'){if((init.method||'GET')==='GET')return J(200,s);const b=JSON.parse(init.body);if(b.baseRevision!==s.revision)return J(409,{error:{code:'stale_revision'}});
  sessionStorage.setItem('srv',JSON.stringify({revision:s.revision+1,document:b.document,formatVersion:b.formatVersion,updatedAt:Math.floor(Date.now()/1000)}));return J(200,{revision:s.revision+1,size:10});}
 return J(404,{error:{code:'not_found'}});};
const connect=()=>{const on=[];return {onMessage:{addListener:f=>on.push(f)},onDisconnect:{addListener(){}},disconnect(){},postMessage(m){setTimeout(()=>{for(const f of on)f({type:'ready',ok:true,version:'1.1.0',requestId:m.requestId,state:${JSON.stringify(STATE)}});},50);}};};
Object.defineProperty(window,'chrome',{configurable:true,value:{runtime:{connect}}});
window.__rows=[];setInterval(()=>{const n=document.querySelectorAll('.wallet-card').length;if(n)window.__rows.push(n);},25);
if(!sessionStorage.getItem('seeded')){sessionStorage.setItem('seeded','1');
 localStorage.setItem('cardybara-language','zh-CN');localStorage.setItem(${JSON.stringify(GUIDE_KEY)},'1');localStorage.setItem(${JSON.stringify(DEV_CONNECTOR_KEY)},'${'a'.repeat(32)}');
 localStorage.setItem('cardybara-account-session-v1',JSON.stringify({token:'cbs_'+'A'.repeat(43),expiresAt:Math.floor(Date.now()/1000)+86400,email:'synthetic.user@example.test'}));
 localStorage.setItem('cardybara-sync-v1',JSON.stringify({on:true}));
 localStorage.setItem('cardybara-wallet-cards-v1',${JSON.stringify(JSON.stringify(cards))});}})();`;
const registry = c => c.evaluate(`JSON.parse(localStorage.getItem('cardybara-wallet-cards-v1')||'[]').map(x=>x.id)`);
const synced = `JSON.parse(localStorage.getItem('cardybara-sync-v1')||'{}').syncedAt||0`;

for (const [label, cards] of [['the Plaid-added row alone', [MANUAL]], ['both rows, as an earlier build left them', [MANUAL, PAGE]]])
  test(`one row per card at load, after a sync and after a reload; the wallet held ${label}`, {timeout: 120000, skip}, async () => {
    await withPhone(async c => {
      for (const visit of ['first visit', 'after a reload']) {
        await c.goto('/#wallet');
        if (visit !== 'first visit') await c.evaluate('location.reload()');
        await c.until(`window.__rows?.length&&document.querySelector('.wallet-card')`, 'the wallet, ' + visit, 20000);
        await c.until(`localStorage.getItem('cardybara-wallet-cards-v1').includes(${JSON.stringify(PAGE.id)})&&JSON.parse(localStorage.getItem('cardybara-wallet-cards-v1')).length===1`, 'the bank-page row alone, ' + visit, 15000);
        const before = await c.evaluate(synced);
        await c.pause(300);
        await c.evaluate(`window.dispatchEvent(new Event('cardybara-sync-now'))`);
        await c.until(`(${synced})>${before}`, 'a sync, ' + visit, 15000);
        await c.pause(500);
        assert.deepEqual(await registry(c), [PAGE.id], visit);
        assert.deepEqual([...new Set(await c.evaluate('window.__rows'))], [1], 'never more than one row on the page, ' + visit);
        assert.deepEqual(await c.evaluate(`JSON.parse(sessionStorage.getItem('srv')).document.walletCards.cards.map(x=>x.id)`), [PAGE.id], 'the server copy, ' + visit);
        const text = await c.text();
        assert.ok(text.includes('39001') && text.includes('410.50'), 'Plaid fills the surviving row, ' + visit);
      }
      assert.deepEqual(c.errors, []);
    }, {dir: buildDir, init: init(cards)});
  });
