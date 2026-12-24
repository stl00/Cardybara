// #874 (part of #373): the end of the promise path. A signed-out friend on a 375x812 phone adds two catalogue cards with a fee
// date (#376), types a due date by hand, turns reminders on, and the PUT /v1/push body carries a `fee` and a `payment` fire time
// at the days the entered dates and the default lead days imply, and nothing else. Changing the due date with no reload changes
// the payment fire time in the next PUT. Real headless Chrome on the web build (loopback only, synthetic data). Notification,
// the push manager and the /v1/push routes are stubbed in the page: no permission prompt, push service or gateway is contacted.
// Runs in `npm run test:web`; skips like the other phone tests when no Chrome is available.
import test from 'node:test';
import assert from 'node:assert/strict';
import {withPhone, openManualAdd} from './helpers/mobile-chrome.mjs';
import {prepareWebTestBuild} from './helpers/web-test-build.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {GUIDE_KEY} from '../src/webFirstLaunch.js';
import {DEFAULT_SETTINGS, fireTime} from '../src/reminders.js';
import {WALLET_CARDS_KEY} from '../src/walletRegistry.js';

let buildDir;
const chrome = await findChrome().then(() => { buildDir = prepareWebTestBuild(); return withPhone(async () => true, {dir: buildDir}); }, () => false).then(ok => ok || false, err => {
  if (process.env.GITHUB_ACTIONS) throw err;
  console.warn('Chrome found but cannot start here, phone tests skipped: ' + err.message);
  return false;
});
const skip = !chrome && 'no working Chrome on this machine';

// The wallet counts days on Chicago's calendar; the entered dates are measured from that day.
const DAY = 86400000;
const walletDay = ms => new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit'}).format(new Date(ms));
const plus = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
const TODAY = walletDay(Date.now());
const FEE_DAY = plus(TODAY, 20), DUE = plus(TODAY, 30), DUE_LATER = plus(TODAY, 40);
const CARDS = [{tile: 1, tail: '1234'}, {tile: 2, tail: '5678'}];
const secs = day => Math.floor(fireTime(day) / 1000);
// Both cards share one fee day, so the list holds one `fee` time whichever of them a fee reminder applies to.
// The catalogue cards also bring benefit credits, which fire as `credit` times; this test is about the two dates the friend typed.
const mine = body => body.times.filter(t => t.kind !== 'credit');
const expected = due => [{at: secs(plus(FEE_DAY, -DEFAULT_SETTINGS.feeDays)), kind: 'fee'}, {at: secs(plus(due, -DEFAULT_SETTINGS.billDays)), kind: 'payment'}];

// Signed out, English, first-run guide dismissed. Notification, the push manager and every gateway route are stubbed; any
// request to a gateway other than /v1/push is recorded and refused.
const INIT = `(()=>{window.__pushes=[];window.__other=[];let permission='default',sub=null;
window.Notification=class{static get permission(){return permission}static async requestPermission(){return permission='granted'}close(){}};
const manager={getSubscription:async()=>sub,subscribe:async()=>sub={toJSON:()=>({endpoint:'https://push.example.test/synthetic',keys:{p256dh:'P'.repeat(87),auth:'A'.repeat(22)}}),unsubscribe:async()=>{sub=null;return true}}};
Object.defineProperty(ServiceWorkerContainer.prototype,'ready',{configurable:true,get:()=>Promise.resolve({pushManager:manager})});
const real=window.fetch.bind(window);
window.fetch=async(url,o={})=>{url=String(url);const k=url.search(/\\/v[12]\\//);
 if(k<0||url.startsWith(location.origin+'/')&&!/\\/v[12]\\//.test(url))return real(url,o);
 const path=url.slice(k).split('?')[0],method=o.method||'GET';
 if(path==='/v1/push/key')return new Response(JSON.stringify({publicKey:'BAEB'.repeat(21)+'BAE'}),{status:200});
 if(path==='/v1/push'){window.__pushes.push({method,raw:typeof o.body==='string'?o.body:''});return new Response('{}',{status:200});}
 window.__other.push(method+' '+path);return new Response('{}',{status:404});};
if(!sessionStorage.getItem('seeded')){sessionStorage.setItem('seeded','1');sessionStorage.setItem('loads','0');
 localStorage.setItem('cardybara-language','en-US');localStorage.setItem(${JSON.stringify(GUIDE_KEY)},'1');}
sessionStorage.setItem('loads',String(Number(sessionStorage.getItem('loads'))+1));})();`;

const puts = c => c.evaluate(`window.__pushes.filter(p=>p.method==='PUT').map(p=>p.raw)`);
// The page debounces the list for 20 s after the last change.
async function nextPut(c, after, what) {
  for (let i = 0; i < 600 && (await puts(c)).length <= after; i++) await c.pause(100);
  const all = await puts(c);
  assert.ok(all.length > after, `no PUT /v1/push for ${what}: ${JSON.stringify({pushes: await c.evaluate('window.__pushes'), errors: c.errors})}`);
  return all[after];
}

async function addCard(c, card, first) {
  if (!first && await c.evaluate(`!!document.querySelector('.page-heading .add-card-plaid-primary')`)) {
    await c.tap('.mobile-tabbar [data-nav-key="wallet"]');
    await c.until(`document.querySelector('.page-heading .add-card-more')`, 'the add-card menu on the Wallet page');
  }
  await openManualAdd(c, first ? '.empty-wallet-manual' : '.page-heading');
  await c.until(`document.querySelector('.product-tile')`, 'the card catalogue');
  const id = await c.evaluate(`document.querySelectorAll('.product-tile')[${card.tile - 1}].dataset.productId`);
  await c.tap(`.product-tile[data-product-id="${id}"]`);
  await c.until(`document.querySelector('.add-card-tail')`, 'the add-card form');
  await c.type('.add-card-tail', card.tail);
  for (const [i, text] of [[0, String(Number(FEE_DAY.slice(5, 7)))], [1, String(Number(FEE_DAY.slice(8)))]]) {
    await c.evaluate(`document.querySelectorAll('.add-card-form .ant-input-number-input')[${i}].focus()`);
    await c.page('Input.insertText', {text});
  }
  await c.tap('.add-card-modal .ant-btn-primary');
  await c.until(`!document.querySelector('.add-card-modal')`, 'the add-card form to close');
  await c.pause(600);
}

test('phone, signed out: hand-entered fee and due dates schedule a fee and a payment push; a changed due date changes the payment time', {timeout: 240000, skip}, async () => {
  await withPhone(async c => {
    await c.goto('/');
    await c.until(`document.querySelector('.empty-wallet-manual')`, 'the empty wallet');
    await addCard(c, CARDS[0], true);
    await addCard(c, CARDS[1], false);

    // The due date is typed by hand on the first card's statement form.
    const setDue = async day => {
      await c.tap('.ant-drawer .manual-bill-edit');
      await c.until(`document.querySelector('.manual-bill-modal input#due')`, 'the statement form');
      await c.setValue('.manual-bill-modal input#due', day);
      await c.tap('.manual-bill-modal .ant-btn-primary');
      await c.until(`!document.querySelector('.manual-bill-modal .ant-modal-container')`, 'the statement form to close');
      await c.pause(400);
      assert.ok((await c.text()).includes(day), 'the due date shows on the card');
    };
    await c.tap('.mobile-tabbar [data-nav-key="wallet"]');
    await c.until(`document.querySelectorAll('.card-title').length === 2`, 'two cards in the list');
    await c.tap('.card-title');
    await c.until(`document.querySelector('.ant-drawer .card-section-edit .ant-collapse-header')`, 'the card detail');
    await c.tap('.ant-drawer .card-section-edit .ant-collapse-header');
    await c.until(`document.querySelector('.ant-drawer .manual-bill-edit')`, 'the bill section');
    await setDue(DUE);
    await c.tap('.ant-drawer .ant-drawer-close');
    await c.until(`!document.querySelector('.ant-drawer-open')`, 'the card detail to close');

    // Nothing is sent before the switch: the wallet is signed out and reminders are off.
    assert.deepEqual(await c.evaluate('window.__pushes'), []);
    await c.goto('/#settings');
    await c.until(`document.querySelector('.reminder-settings button[role=switch]')`, 'the reminder switch');
    await c.tap('.reminder-settings button[role=switch]');
    await c.until(`document.querySelector('.reminder-settings button[role=switch]').getAttribute('aria-checked')==='true'&&document.querySelector('.reminder-settings').innerText.includes('Web Push')`, 'reminders on with Web Push', 15000);

    const first = JSON.parse(await nextPut(c, 0, 'the first list'));
    assert.deepEqual(mine(first), expected(DUE), 'one fee and one payment time, at the entered dates minus the default lead days');

    // The due date changes with no reload: the next list moves the payment time and keeps the fee time.
    await c.tap('.mobile-tabbar [data-nav-key="wallet"]');
    await c.until(`document.querySelectorAll('.card-title').length === 2`, 'the card list');
    await c.tap('.card-title');
    await c.until(`document.querySelector('.ant-drawer .manual-bill-edit')||document.querySelector('.ant-drawer .card-section-edit .ant-collapse-header')`, 'the card detail');
    if (!await c.evaluate(`!!document.querySelector('.ant-drawer .manual-bill-edit')`)) await c.tap('.ant-drawer .card-section-edit .ant-collapse-header');
    await c.until(`document.querySelector('.ant-drawer .manual-bill-edit')`, 'the bill section');
    await setDue(DUE_LATER);
    const second = JSON.parse(await nextPut(c, 1, 'the changed due date'));
    assert.deepEqual(mine(second), expected(DUE_LATER));
    assert.notDeepEqual(mine(second), mine(first));

    // Web red line: the device id, the subscription and fire times only; no card text, ids, digits, dates or amounts.
    assert.equal(await c.evaluate(`sessionStorage.getItem('loads')`), '1', 'no reload');
    const ids = (await c.evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(WALLET_CARDS_KEY)})||'[]').map(x=>x.id)`)).filter(Boolean);
    assert.equal(ids.length, 2);
    for (const raw of await puts(c)) {
      const body = JSON.parse(raw);
      assert.deepEqual(Object.keys(body).sort(), ['device', 'subscription', 'times']);
      for (const t of body.times) assert.deepEqual(Object.keys(t).sort(), ['at', 'kind']);
      // A fire time is epoch seconds, so it moves with today's date and can hold a card tail by chance. Each one must be a
      // bare integer `at`; those are taken out by shape, and everything else in the body is still scanned in full.
      for (const t of body.times) assert.ok(Number.isSafeInteger(t.at), 'a fire time is an integer');
      const rest = raw.replace(/"at":\d+/g, '"at":0');
      assert.equal((raw.match(/"at":/g) || []).length, body.times.length, 'every "at" in the body is a fire time');
      for (const s of [...ids, ...CARDS.map(x => x.tail), 'Synthetic', 'Card', DUE, DUE_LATER, FEE_DAY, 'cardId', 'amount']) assert.ok(!rest.includes(s), `the body must not hold ${s}`);
    }
    assert.deepEqual(await c.evaluate('window.__other'), [], 'no other gateway route is called');
    assert.deepEqual(c.errors, []);
  }, {dir: buildDir, init: INIT});
});
