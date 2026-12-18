// #744 and #768 (part of #577): a due date or a payment mark that reaches the phone by sync changes the Web Push fire times the
// phone sends, with no reload and no visit to Settings. Device B is the built PWA in headless Chrome (the #452 phone
// harness) with reminders on and Web Push active: the service worker's pushManager is a stub, and the gateway's push
// route is answered by the loopback server below, which records each PUT. Device A is a wallet in Node that syncs
// through the gateway's own account code (in-memory D1 and mail), like tests/bank-billing-sync.test.mjs.
// Runs only in `npm run test:web` (SEPARATE in scripts/run-tests.mjs). Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {withPhone} from './helpers/mobile-chrome.mjs';
import {prepareWebTestBuild} from './helpers/web-test-build.mjs';
import {staticHandler} from '../scripts/web-chrome.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {localGateway, memoryD1, memoryMail} from '../gateway/src/local.mjs';
import {createAccountClient, setSync} from '../src/accountClient.js';
import {startWalletSync} from '../src/walletSync.js';
import {readWalletDocument, replaceWalletDocument} from '../src/walletDocument.js';
import {LIVE_KEY, applyLive, mergeBankResult} from '../src/live.js';
import {PAYMENT_MARKS_KEY, paymentCycle, paymentKey, withPaymentMark} from '../src/paymentStates.js';
import {DEFAULT_SETTINGS, REMINDER_SETTINGS_KEY} from '../src/reminders.js';
import {PUSH_STATE_KEY} from '../src/webPush.js';
import {GUIDE_KEY} from '../src/webFirstLaunch.js';
import {WALLET_CARDS_KEY} from '../src/walletRegistry.js';
import {REMINDER_SCHEDULE_KEY} from '../src/pushMirror.js';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const MIGRATION = ['0001_accounts', '0002_passkeys', '0003_plaid','0004_plaid_created'].map(f => readFileSync(join(root, 'gateway/migrations', f + '.sql'), 'utf8')).join('\n');
let buildDir;
const chrome = await findChrome().then(() => {
  buildDir = prepareWebTestBuild();
  return withPhone(async () => true, {dir: buildDir});
}, () => false).then(ok => ok || false, err => {
  if (process.env.GITHUB_ACTIONS) throw err;
  console.warn('Chrome found but cannot start here, phone tests skipped: ' + err.message);
  return false;
});
const skip = !chrome && 'no working Chrome on this machine';

const ORIGIN = 'https://app.cardybara.test', GATEWAY = 'https://gateway.test';
const EMAIL = 'synthetic.user@example.test', PASSWORD = 'synthetic-pass-0001';
const DAY = 86400000, NOW = Date.now();
const walletDayOf = ms => new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit'}).format(new Date(ms));
// Two bills whose reminders start on different days (bill window 7 days), so each has a fire time of its own.
const DUE = walletDayOf(NOW + 9 * DAY), YEARLESS_DAY = walletDayOf(NOW + 12 * DAY);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const YEARLESS = `${MONTHS[Number(YEARLESS_DAY.slice(5, 7)) - 1]} ${Number(YEARLESS_DAY.slice(8))}`;
const SETTINGS = {...DEFAULT_SETTINGS, enabled: true, billDays: 7};
const CARDS = [
  {id: 'bank-1', bank: 'Chase', name: 'Synthetic Push One', tail: '1111', region: 'US', currency: 'USD', identitySource: 'bank-page'},
  {id: 'bank-2', bank: 'Chase', name: 'Synthetic Push Two', tail: '2222', region: 'US', currency: 'USD', identitySource: 'bank-page'},
];
const memory = () => { const m = new Map(); return {getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), keys: () => [...m.keys()]}; };
const ledgers = {readBenefitEvents: async () => [], readCostEvents: async () => [], importBenefitEvents: async () => {}, importCostEvents: async () => {}};

// The wallet, the account routes and the gateway's push routes on one loopback origin. Every push request is recorded.
async function startServer() {
  const files = await staticHandler(buildDir);
  const db = memoryD1(); await db.exec(MIGRATION);
  const mail = memoryMail();
  const gateway = localGateway({vars: {ALLOWED_ORIGINS: ORIGIN, ACCOUNT_EMAIL_FROM: 'Cardybara <no-reply@mail.cardybara.test>'}, bindings: {DB: db, EMAIL: mail}, log: () => {}});
  const fetchFn = async (url, init) => gateway.handle(new Request(url, {method: init.method, body: init.body, headers: {Origin: ORIGIN, ...init.headers}}));
  const pushes = [], records = new Map();
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    const json = (status, body) => res.writeHead(status, {'content-type': 'application/json', 'cache-control': 'no-store'}).end(body);
    if (path === '/v2/plaid/cards') return json(200, JSON.stringify({items: [], cards: []}));
    if (!path.startsWith('/v2/account') && !path.startsWith('/v1/push')) return files(req, res);
    const chunks = []; for await (const c of req.on('error', () => {})) chunks.push(c);
    const body = Buffer.concat(chunks);
    if (path.startsWith('/v1/push')) {
      const parsed = body.length ? JSON.parse(body.toString('utf8')) : null;
      pushes.push({method: req.method, path, body: parsed, raw: body.toString('utf8')});
      // The gateway's record per device: PUT replaces it, DELETE removes it (gateway/src/push.js).
      if (path === '/v1/push' && req.method === 'PUT') records.set(parsed.device, parsed);
      if (path === '/v1/push' && req.method === 'DELETE') records.delete(parsed?.device);
      return json(200, '{}');
    }
    const r = await gateway.handle(new Request(GATEWAY + req.url, {method: req.method, body: body.length ? body : undefined,
      headers: {Origin: ORIGIN, ...(req.headers.authorization ? {Authorization: req.headers.authorization} : {}), ...(body.length ? {'Content-Type': 'application/json'} : {})}}));
    json(r.status, Buffer.from(await r.arrayBuffer()));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const signUp = createAccountClient({gateway: GATEWAY, storage: memory(), fetchFn, win: new EventTarget()});
  assert.equal((await signUp.signUp(EMAIL, PASSWORD)).ok, true);
  assert.equal((await signUp.verify(EMAIL, /\b(\d{6})\b/.exec(mail.sent.at(-1)?.text || '')?.[1])).ok, true);
  return {server, origin: `http://127.0.0.1:${server.address().port}`, fetchFn, pushes, records};
}

// A signed-in wallet in Node with sync on: device A, and the session handed to device B.
async function nodeDevice(fetchFn) {
  const storage = memory(), win = new EventTarget();
  const client = createAccountClient({gateway: GATEWAY, storage, fetchFn, win});
  assert.equal((await client.signIn(EMAIL, PASSWORD)).ok, true);
  setSync(storage, true, win);
  const syncOnce = async () => {
    const statuses = [];
    const stop = startWalletSync({gateway: GATEWAY, storage, win: new EventTarget(), doc: null, fetchFn, readLocal: () => readWalletDocument({storage, ...ledgers}),
      applyLocal: doc => replaceWalletDocument(doc, {storage, ...ledgers}), onStatus: s => statuses.push(s)});
    const end = Date.now() + 10000; while (!statuses.includes('synced') && Date.now() < end) await new Promise(r => setTimeout(r, 5));
    stop(); assert.equal(statuses.at(-1), 'synced', 'device A synced');
  };
  const set = (key, value) => storage.setItem(key, JSON.stringify(value));
  const get = key => JSON.parse(storage.getItem(key) || 'null');
  return {storage, syncOnce, set, get};
}

// Before B's page: its session and sync state, reminders on, Web Push already subscribed (as after the Settings switch),
// notification permission granted, a stub pushManager, gateway calls sent to this origin, no real service worker.
const init = seed => `(()=>{const real=window.fetch.bind(window);navigator.serviceWorker.register=()=>new Promise(()=>{});
const sub={endpoint:'https://push.example.test/synthetic',toJSON(){return {endpoint:this.endpoint,keys:{p256dh:'P'.repeat(87),auth:'A'.repeat(22)}}},unsubscribe:async()=>true};
Object.defineProperty(navigator.serviceWorker,'ready',{get:()=>Promise.resolve({pushManager:{subscribe:async()=>sub,getSubscription:async()=>sub}})});
window.__shown=[];window.Notification=class{constructor(title){window.__shown.push(title)}close(){}static get permission(){return 'granted'}static requestPermission(){return Promise.resolve('granted')}};
window.fetch=(url,init={})=>{url=String(url);const k=url.search(/\\/v2\\/|\\/v1\\/push/);return real(k<0?url:url.slice(k),init);};
sessionStorage.setItem('loads',String(Number(sessionStorage.getItem('loads')||0)+1));
if(!sessionStorage.getItem('seeded')){sessionStorage.setItem('seeded','1');
const seed=${JSON.stringify(seed)};for(const [k,v] of Object.entries(seed))localStorage.setItem(k,v);}})();`;

// The plan the page keeps for its service worker (IndexedDB), read back to tie each fire time to its bill.
const PLAN = `new Promise((ok,no)=>{const r=indexedDB.open('cardybara-push-mirror',1);r.onerror=()=>no(r.error);r.onsuccess=()=>{const g=r.result.transaction('kv').objectStore('kv').get(${JSON.stringify(REMINDER_SCHEDULE_KEY)});g.onsuccess=()=>{r.result.close();ok(g.result||null)};g.onerror=()=>no(g.error);};})`;
const billEntry = (plan, cardId) => plan?.entries?.find(e => e.group === 'bills' && e.cardId === cardId) || null;
const at = entry => Math.floor(entry.fireAt / 1000);

test('the two synthetic bills start their reminders on different days', () => {
  assert.ok(DUE < YEARLESS_DAY);
  assert.match(YEARLESS, /^[A-Z][a-z]{2} \d{1,2}$/);
});

test('phone: a due date and a payment mark that arrive by sync change the Web Push fire times, with no reload and no Settings visit', {timeout: 240000, skip}, async () => {
  const srv = await startServer();
  try {
    // A: reminders on, two cards with no due date yet, uploaded.
    const a = await nodeDevice(srv.fetchFn);
    a.set(WALLET_CARDS_KEY, CARDS);
    a.set(REMINDER_SETTINGS_KEY, SETTINGS);
    await a.syncOnce();

    const b = await nodeDevice(srv.fetchFn);
    const seed = {'cardybara-language': 'zh-CN', [GUIDE_KEY]: '1', [REMINDER_SETTINGS_KEY]: JSON.stringify(SETTINGS),
      [PUSH_STATE_KEY]: JSON.stringify({device: 'D'.repeat(22), subscribed: true, sent: null})};
    for (const k of b.storage.keys()) seed[k] = b.storage.getItem(k);

    const puts = () => srv.pushes.filter(p => p.method === 'PUT');
    const nextPut = async (c, after, what) => {
      // The page debounces the list for 20 s after the last change.
      for (let i = 0; i < 600 && puts().length <= after; i++) await c.pause(100);
      if (puts().length <= after) {
        const state = await c.evaluate(`(async()=>({settings:localStorage.getItem(${JSON.stringify(REMINDER_SETTINGS_KEY)}),push:localStorage.getItem(${JSON.stringify(PUSH_STATE_KEY)}),plan:await ${PLAN}.catch(e=>String(e)),cards:localStorage.getItem(${JSON.stringify(WALLET_CARDS_KEY)})}))()`).catch(e => e.message);
        assert.fail(`no PUT /v1/push for ${what}: ${JSON.stringify({pushes: srv.pushes, state, errors: c.errors})}`);
      }
      return puts()[after].body;
    };
    const pull = c => c.evaluate(`dispatchEvent(new Event('online'))`);

    await withPhone(async c => {
      await c.goto('/#overview');
      await c.until(`JSON.parse(localStorage.getItem('cardybara-sync-v1')||'{}').syncedAt`, 'the first sync', 20000);
      await c.until(`JSON.parse(localStorage.getItem(${JSON.stringify(WALLET_CARDS_KEY)})||'[]').length===2`, 'the two cards on B');

      // 1. B holds the cards with no due date: the list it sends has no bill in it.
      const first = await nextPut(c, 0, 'the cards without a due date');
      assert.deepEqual(first.times.filter(t => t.kind === 'payment'), []);

      // 2. A reads the due dates (one full, one yearless) and syncs; B pulls (the 'online' event, not a reload).
      a.set(LIVE_KEY, {Chase: mergeBankResult(undefined, {bank: 'Chase', status: 'updated', attemptedAt: new Date(NOW).toISOString(), patches: [
        {id: 'bank-1', capturedAt: new Date(NOW).toISOString(), fields: {due: DUE, statement: 100}},
        {id: 'bank-2', capturedAt: new Date(NOW).toISOString(), fields: {duePartial: YEARLESS, statement: 100}}]})});
      await a.syncOnce();
      await pull(c);
      const second = await nextPut(c, 1, 'the synced due dates');
      const plan = await c.evaluate(PLAN);
      const one = billEntry(plan, 'bank-1'), two = billEntry(plan, 'bank-2');
      assert.ok(one && two, 'both bills are in the plan: ' + JSON.stringify(plan?.entries?.map(e => [e.id, e.cardId])));
      assert.equal(one.targetDay, DUE);
      // The yearless date takes the year nearest the day it was read (src/dueYear.js), and the reminder uses that date.
      assert.equal(two.targetDay, YEARLESS_DAY, 'the inferred year');
      assert.notEqual(at(one), at(two));
      for (const e of [one, two]) assert.ok(second.times.some(t => t.at === at(e) && t.kind === 'payment'), `${e.cardId}'s fire time is sent: ${JSON.stringify(second.times)}`);

      // 3. A marks the first bill paid and syncs; B's next list no longer carries it, and still carries the other.
      const shown = applyLive({cards: a.get(WALLET_CARDS_KEY), connections: []}, a.get(LIVE_KEY)).cards.find(x => x.id === 'bank-1');
      const key = paymentKey(shown, paymentCycle(shown));
      assert.ok(key);
      a.set(PAYMENT_MARKS_KEY, withPaymentMark([], key));
      await a.syncOnce();
      await pull(c);
      const third = await nextPut(c, 2, 'the synced payment mark');
      assert.ok(!third.times.some(t => t.at === at(one)), 'the paid bill is gone: ' + JSON.stringify(third.times));
      assert.ok(third.times.some(t => t.at === at(two) && t.kind === 'payment'), 'the other bill stays');
      assert.equal(billEntry(await c.evaluate(PLAN), 'bank-1'), null);

      // No reload, no Settings visit, and nothing in the bodies but the device id, the subscription and fire times.
      assert.equal(await c.evaluate(`sessionStorage.getItem('loads')`), '1');
      assert.equal(await c.evaluate(`location.hash`), '#overview');
      for (const p of puts()) {
        assert.deepEqual(Object.keys(p.body).sort(), ['device', 'subscription', 'times']);
        for (const t of p.body.times) assert.deepEqual(Object.keys(t).sort(), ['at', 'kind']);
        for (const s of ['Synthetic', 'bank-', '1111', '2222', 'Chase', DUE, YEARLESS, YEARLESS_DAY, '"100"']) assert.ok(!p.raw.includes(s), s);
      }
      assert.deepEqual(c.errors, []);
    }, {origin: srv.origin, init: init(seed)});
  } finally { srv.server.closeAllConnections?.(); srv.server.close(); }
});

// #768: the gateway drops a device record when a push service refuses it (GONE in gateway/src/push.js), even a 403 from
// the gateway's own key. The phone's list did not change, yet once the last send is older than a day, the next open
// sends it again, so the record comes back with the same fire times.
test('phone: a device record the gateway forgot is back after the app is reopened past the resend interval', {timeout: 240000, skip}, async () => {
  const srv = await startServer();
  try {
    const DEVICE = 'E'.repeat(22);
    const live = {Chase: mergeBankResult(undefined, {bank: 'Chase', status: 'updated', attemptedAt: new Date(NOW).toISOString(), patches: [
      {id: 'bank-1', capturedAt: new Date(NOW).toISOString(), fields: {due: DUE, statement: 100}}]})};
    const seed = {'cardybara-language': 'zh-CN', [GUIDE_KEY]: '1', [REMINDER_SETTINGS_KEY]: JSON.stringify(SETTINGS),
      [WALLET_CARDS_KEY]: JSON.stringify(CARDS), [LIVE_KEY]: JSON.stringify(live),
      [PUSH_STATE_KEY]: JSON.stringify({device: DEVICE, subscribed: true, sent: null})};
    const puts = () => srv.pushes.filter(p => p.method === 'PUT');
    const waitPut = async (c, after, what) => {
      for (let i = 0; i < 600 && puts().length <= after; i++) await c.pause(100);
      assert.ok(puts().length > after, `no PUT /v1/push for ${what}: ${JSON.stringify({pushes: srv.pushes, errors: c.errors})}`);
      return puts()[after].body;
    };
    await withPhone(async c => {
      await c.goto('/#overview');
      const first = await waitPut(c, 0, 'the first open');
      assert.ok(first.times.some(t => t.kind === 'payment'), 'the bill has a fire time: ' + JSON.stringify(first.times));
      assert.deepEqual(srv.records.get(DEVICE)?.times, first.times);

      // The push service refused the device: the gateway deletes the record. The phone is not told.
      srv.records.clear();
      // A day and a bit passes before the next open (the last send time is moved back rather than the clock forward).
      await c.evaluate(`(()=>{const k=${JSON.stringify(PUSH_STATE_KEY)},s=JSON.parse(localStorage.getItem(k));s.at-=${25 * 3600000};localStorage.setItem(k,JSON.stringify(s));})()`);
      // Reopen: a real page load (the same URL with only a hash would not reload the page).
      await c.goto('/?reopen=1#overview');
      assert.equal(await c.evaluate(`sessionStorage.getItem('loads')`), '2');
      const again = await waitPut(c, 1, 'the reopen past the interval');
      assert.deepEqual(again.times, first.times, 'the same fire times');
      assert.deepEqual(srv.records.get(DEVICE)?.times, first.times, 'the record is back');
      assert.equal(puts().length, 2);

      // Web red line: the bodies hold the device id, the subscription and fire times only.
      for (const p of puts()) {
        assert.deepEqual(Object.keys(p.body).sort(), ['device', 'subscription', 'times']);
        for (const t of p.body.times) assert.deepEqual(Object.keys(t).sort(), ['at', 'kind']);
        for (const s of ['Synthetic', 'bank-', '1111', '2222', 'Chase', DUE, '"100"']) assert.ok(!p.raw.includes(s), s);
      }
      assert.deepEqual(c.errors, []);
    }, {origin: srv.origin, init: init(seed)});
  } finally { srv.server.closeAllConnections?.(); srv.server.close(); }
});

// #948: the Web Push line on the reminder card says what the phone's fire times cover: the bills it held at its last sync.
// Page expression: the line's text, and the time of the last sync as the page formats it (the same options as the card).
const SCOPE = `(()=>{const e=document.querySelector('.reminder-settings .reminder-push-scope');const s=JSON.parse(localStorage.getItem('cardybara-sync-v1')||'{}');
return {line:e?e.innerText:null,syncedAt:s.syncedAt??null,when:s.syncedAt==null?null:new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(s.syncedAt))}})()`;

test('phone: the Web Push line names the time of the last sync, moves with the next sync, and is absent with push off', {timeout: 240000, skip}, async () => {
  const srv = await startServer();
  try {
    const a = await nodeDevice(srv.fetchFn);
    a.set(WALLET_CARDS_KEY, CARDS);
    a.set(REMINDER_SETTINGS_KEY, SETTINGS);
    await a.syncOnce();

    const b = await nodeDevice(srv.fetchFn);
    const base = {'cardybara-language': 'zh-CN', [GUIDE_KEY]: '1', [REMINDER_SETTINGS_KEY]: JSON.stringify(SETTINGS)};
    for (const k of b.storage.keys()) base[k] = b.storage.getItem(k);
    const puts = () => srv.pushes.filter(p => p.method === 'PUT');

    // Push on: the line carries the time of B's last sync.
    const seedOn = {...base, [PUSH_STATE_KEY]: JSON.stringify({device: 'F'.repeat(22), subscribed: true, sent: null})};
    await withPhone(async c => {
      await c.goto('/#settings');
      await c.until(`document.querySelector('.reminder-settings .reminder-push-scope')`, 'the Web Push line');
      await c.until(`JSON.parse(localStorage.getItem('cardybara-sync-v1')||'{}').syncedAt`, 'the first sync', 20000);
      await c.until(`(${SCOPE}).line&&(${SCOPE}).line.includes((${SCOPE}).when)`, 'the line names the last sync time');
      const first = await c.evaluate(SCOPE);
      assert.match(first.line, /同步/);
      assert.match(first.line, /其他设备/);

      // A reads a new due date and syncs; B pulls. The line's time follows B's new sync and the next PUT carries the fire time.
      const before = puts().length;
      await new Promise(r => setTimeout(r, 1100));
      a.set(LIVE_KEY, {Chase: mergeBankResult(undefined, {bank: 'Chase', status: 'updated', attemptedAt: new Date(NOW).toISOString(), patches: [
        {id: 'bank-1', capturedAt: new Date(NOW).toISOString(), fields: {due: DUE, statement: 100}}]})});
      await a.syncOnce();
      await c.evaluate(`dispatchEvent(new Event('online'))`);
      await c.until(`(${SCOPE}).syncedAt>${first.syncedAt}`, 'a newer sync time', 20000);
      await c.until(`(${SCOPE}).line.includes((${SCOPE}).when)`, 'the line shows the newer time');
      for (let i = 0; i < 600 && puts().length <= before; i++) await c.pause(100);
      assert.ok(puts().length > before, 'a new PUT /v1/push after the sync');
      assert.ok(puts().at(-1).body.times.some(t => t.kind === 'payment'), 'the new due date has a fire time');
      assert.deepEqual(c.errors, []);
    }, {origin: srv.origin, init: init(seedOn)});

    // Signed out (no session, sync off): the line says the reminders cover this device's bills only.
    const seedOut = {...seedOn};
    for (const k of Object.keys(seedOut)) if (/account|sync/i.test(k)) delete seedOut[k];
    await withPhone(async c => {
      await c.goto('/#settings');
      await c.until(`document.querySelector('.reminder-settings .reminder-push-scope')`, 'the Web Push line');
      const line = (await c.evaluate(SCOPE)).line;
      assert.match(line, /只覆盖这台设备/);
      assert.ok(!/同步/.test(line), line);
    }, {origin: srv.origin, init: init(seedOut)});

    // Negative control: push off shows no such line.
    await withPhone(async c => {
      await c.goto('/#settings');
      await c.until(`document.querySelector('.reminder-settings button[role=switch]')`, 'the reminder card');
      assert.equal((await c.evaluate(SCOPE)).line, null);
    }, {origin: srv.origin, init: init(base)});
  } finally { srv.server.closeAllConnections?.(); srv.server.close(); }
});
