// #585 (split from #580): bank readings taken on the desktop show on the phone's card detail with the day they were read,
// also when the phone already holds a Plaid-added twin of the same card. Two fresh phone-width profiles (the #452 harness)
// on the built PWA in real headless Chrome, against the gateway's own account code (in-memory D1 and mail stand-ins).
// Profile A is an extension-style wallet: a card the bank page listed, with readings. Profile B signs in to the same account.
// The readings are older than the payment assistant's staleness window: they must still show, dated and labelled as old,
// not turn into "not collected". Plaid is a fixed synthetic answer on the same loopback origin. Synthetic data only.
// Runs only in `npm run test:web` (SEPARATE in scripts/run-tests.mjs).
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
import {createAccountClient} from '../src/accountClient.js';
import {LIVE_KEY, mergeBankResult} from '../src/live.js';
import {STALE_DAYS} from '../src/paymentStates.js';
import {REWARD_READINGS_KEY, storeCollectorRewards} from '../src/rewardReadings.js';
import {assertWalletBody} from './helpers/account-body.mjs';
import {GUIDE_KEY} from '../src/webFirstLaunch.js';
import {WALLET_CARDS_KEY, newWalletCard} from '../src/walletRegistry.js';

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
const EMAIL = 'synthetic.user@example.test', PASSWORD = 'synthetic-pass-0001';

const DAY = 86400000, NOW = Date.now();
const walletDayOf = ms => new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit'}).format(new Date(ms));
// The desktop read the bank 30 days ago; Plaid's own read is older still, so the desktop amounts must win over it.
const BANK_READ = NOW - 30 * DAY, PLAID_READ = NOW - 40 * DAY;
const BANK_DAY = walletDayOf(BANK_READ), PLAID_DAY = walletDayOf(PLAID_READ), PLAID_DUE = walletDayOf(NOW - 10 * DAY);
// Plaid's closing day proves that both reads are of one statement; without it the due date is not put beside the desktop's amounts (#1615).
const PLAID_CLOSED = walletDayOf(NOW - 41 * DAY);

const BANK_CARD = {id: 'bank-1', bank: 'Chase', name: 'Synthetic Bank Card', tail: '1111', region: 'US', currency: 'USD', identitySource: 'bank-page'};
const READINGS = {Chase: mergeBankResult(undefined, {bank: 'Chase', status: 'updated', attemptedAt: new Date(BANK_READ).toISOString(),
  patches: [{id: 'bank-1', capturedAt: new Date(BANK_READ).toISOString(), fields: {balance: 250.5, statement: 200, minimum: 35}, locale: 'en-US'}]})};
const TWIN = newWalletCard({bank: 'Chase', name: 'Synthetic Plaid Name', tail: '1111'}, 'plaid-1');
const PLAID = {items: [{itemId: 'item_1', institution: 'Chase', status: 'ok', historicalComplete: true}],
  cards: [{itemId: 'item_1', accountId: 'acc_1', institution: 'Chase', name: 'Synthetic Plaid Name', mask: '1111', subtype: 'credit card', currency: 'USD',
    balance: 999.99, available: null, limit: null, statementBalance: 888.88, statementDate: PLAID_CLOSED, minimumPayment: 77, dueDate: PLAID_DUE, aprs: [], readAt: Math.floor(PLAID_READ / 1000)}]};

// The wallet, the account routes and the Plaid card list on one loopback origin.
async function startServer() {
  const files = await staticHandler(buildDir);
  const db = memoryD1(); await db.exec(MIGRATION);
  const mail = memoryMail();
  let gateway;
  const puts = [];
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    const json = (status, body) => res.writeHead(status, {'content-type': 'application/json', 'cache-control': 'no-store'}).end(body);
    if (path === '/v2/plaid/cards') return json(200, JSON.stringify(server.plaid || {items: [], cards: []}));
    if (!path.startsWith('/v2/account')) return files(req, res);
    const chunks = []; for await (const c of req.on('error', () => {})) chunks.push(c);
    const body = Buffer.concat(chunks);
    if (path === '/v2/account/wallet' && req.method === 'PUT') puts.push(body.toString());
    const r = await gateway.handle(new Request('https://gateway.test' + req.url, {method: req.method, body: body.length ? body : undefined,
      headers: {Origin: 'https://app.cardybara.test', ...(req.headers.authorization ? {Authorization: req.headers.authorization} : {}), ...(body.length ? {'Content-Type': 'application/json'} : {})}}));
    json(r.status, Buffer.from(await r.arrayBuffer()));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  gateway = localGateway({vars: {ALLOWED_ORIGINS: 'https://app.cardybara.test', PASSKEY_ORIGIN: origin, ACCOUNT_EMAIL_FROM: 'Cardybara <no-reply@mail.cardybara.test>'}, bindings: {DB: db, EMAIL: mail}, log: () => {}});
  // The account exists before either device opens (sign-up screens are covered by account-phone.test.mjs).
  const api = createAccountClient({gateway: 'https://gateway.test', storage: {getItem: () => null, setItem() {}, removeItem() {}},
    fetchFn: (url, init) => gateway.handle(new Request(url, {method: init.method, body: init.body, headers: {Origin: 'https://app.cardybara.test', ...init.headers}}))});
  assert.equal((await api.signUp(EMAIL, PASSWORD)).ok, true);
  assert.equal((await api.verify(EMAIL, /\b(\d{6})\b/.exec(mail.sent.at(-1)?.text || '')?.[1])).ok, true);
  return {server, origin, puts, document: () => JSON.stringify([...(db.tables.get('wallets') || [])])};
}

// Before the page: Chinese, no first-run guide, gateway calls sent to this origin, no service worker, no passkey prompt.
const init = (cards, live, rewards) => `(()=>{const real=window.fetch.bind(window);navigator.serviceWorker.register=()=>new Promise(()=>{});
const get=navigator.credentials?.get?.bind(navigator.credentials);
if(get)navigator.credentials.get=o=>o?.mediation==='conditional'?new Promise((_,no)=>o.signal?.addEventListener('abort',()=>no(new DOMException('aborted','AbortError')))):get(o);
window.fetch=(url,init={})=>{url=String(url);const k=url.indexOf('/v2/');return real(k<0?url:url.slice(k),init);};
if(!sessionStorage.getItem('seeded')){sessionStorage.setItem('seeded','1');
localStorage.setItem('cardybara-language','zh-CN');localStorage.setItem(${JSON.stringify(GUIDE_KEY)},'1');
${cards ? `localStorage.setItem(${JSON.stringify(WALLET_CARDS_KEY)},${JSON.stringify(JSON.stringify(cards))});` : ''}
${live ? `localStorage.setItem(${JSON.stringify(LIVE_KEY)},${JSON.stringify(JSON.stringify(live))});` : ''}
${rewards ? `localStorage.setItem(${JSON.stringify(REWARD_READINGS_KEY)},${JSON.stringify(rewards)});` : ''}}})();`;

async function signIn(c) {
  await c.goto('/#account');
  await c.until(`document.querySelector('.account-settings input[type=email]')`, 'the sign-in form');
  await c.type('.account-settings input[type=email]', EMAIL);
  await c.type('.account-settings input[autocomplete=current-password]', PASSWORD);
  await c.tap('.account-settings .account-email-submit');
  await c.until(`document.querySelector('.account-email')`, 'signed in', 15000);
  await c.until(`JSON.parse(localStorage.getItem('cardybara-sync-v1')||'{}').syncedAt`, 'the first sync', 20000);
}

// The card detail drawer's rows as {name: {label, value}}; the label carries the read day ("余额 · 2026-01-31").
const detailRows = c => c.evaluate(`Object.fromEntries([...document.querySelectorAll('.ant-drawer .ant-descriptions-item')].map(e=>{
  const label=e.querySelector('.ant-descriptions-item-label')?.innerText.trim()||'';
  return [label.split(' · ')[0],{label,value:e.querySelector('.ant-descriptions-item-content')?.innerText.trim()||''}];}))`);

// Desktop first (uploads its readings), then the phone: one sync, the card detail, then the overview's payment row.
async function scenario({live = READINGS, twin = false, settings = false} = {}) {
  const srv = await startServer();
  try {
    if (twin) srv.server.plaid = PLAID;
    const errors = [];
    await withPhone(async c => {
      await signIn(c);
      // Signing in pushes at once (#579); wait until the server copy holds the card.
      for (let i = 0; i < 200 && !srv.document().includes('bank-1'); i++) await c.pause(100);
      assert.ok(srv.document().includes('bank-1'), 'the desktop wallet reached the server');
      errors.push(...c.errors);
    }, {origin: srv.origin, init: init([BANK_CARD], live)});
    const seen = await withPhone(async c => {
      // A phone's Chrome: client hints say mobile, so this browser cannot have the connector and Settings carries the hint (#1117).
      if (settings) await c.page('Emulation.setUserAgentOverride', {userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
        userAgentMetadata: {brands: [{brand: 'Google Chrome', version: '131'}, {brand: 'Chromium', version: '131'}], platform: 'Android', platformVersion: '14', architecture: '', model: 'Pixel 8', mobile: true}});
      await signIn(c);
      await c.evaluate(`location.hash='wallet'`);
      await c.until(`document.querySelector('.wallet-card .card-title')`, 'the card on the phone', 15000);
      // With a twin, the due date arrives from the Plaid read the wallet makes by itself.
      if (twin) await c.until(`document.querySelector('.wallet-card .card-bottom').innerText.includes(${JSON.stringify(PLAID_DUE.slice(5).replace('-', '/'))})`, 'the Plaid due date', 15000);
      const cards = await c.evaluate(`document.querySelectorAll('.wallet-card').length`);
      await c.tap('.wallet-card .card-title');
      await c.until(`document.querySelector('.ant-drawer .card-data-source .ant-collapse-header')`, 'the card detail');
      await c.tap('.ant-drawer .card-data-source .ant-collapse-header');
      await c.until(`document.querySelector('.ant-drawer .ant-descriptions-item')`, 'the readings');
      await c.pause(400);
      const detail = await detailRows(c);
      await c.evaluate(`location.hash='overview'`);
      await c.until(`document.querySelector('.payment-assistant')&&!document.querySelector('.ant-drawer-open')`, 'the overview');
      if (await c.evaluate(`!!document.querySelector('.payment-rest .ant-collapse-header')`)) await c.tap('.payment-rest .ant-collapse-header');
      await c.until(`document.querySelector('.payment-row')`, 'the payment row');
      const row = await c.evaluate(`document.querySelector('.payment-row').innerText`);
      const state = await c.evaluate(`document.querySelector('.payment-row').dataset.state`);
      // Minimum and read day sit one tap away, behind the row's info tip (#686).
      await c.tap('.payment-row .info-tip');
      await c.until(`document.querySelector('.info-tip-content')?.innerText.includes('读取')`, 'the row facts');
      const facts = await c.evaluate(`document.querySelector('.info-tip-content').innerText`);
      // #1291: Settings on a device that cannot read banks lists each bank the computer read, and what its last attempt needs.
      let reads = null;
      if (settings) {
        await c.evaluate(`location.hash='settings'`);
        await c.until(`document.querySelector('.connector-synced-read')`, 'the read status line', 15000);
        reads = await c.evaluate(`({text:document.querySelector('.connector-synced-read').innerText,status:document.querySelector('.connector-synced-read').dataset.status,lines:document.querySelectorAll('.connector-synced-read').length,buttons:document.querySelectorAll('.connector-desktop-hint button').length,overflow:document.documentElement.scrollWidth>window.innerWidth})`);
      }
      errors.push(...c.errors);
      return {cards, detail, row, facts, state, reads};
    }, {origin: srv.origin, init: init(twin ? [TWIN] : null, null)});
    return {...seen, errors};
  } finally { srv.server.closeAllConnections?.(); srv.server.close(); }
}

function assertReadings({cards, detail}) {
  assert.equal(cards, 1, 'one card for the bank and digits');
  for (const [name, amount] of [['余额', '250.50'], ['账单金额', '200.00'], ['最低还款', '35.00']]) {
    assert.ok(detail[name]?.value.includes(amount), `${name} shows the desktop reading: ${JSON.stringify(detail[name])}`);
    assert.equal(detail[name].label, `${name} · ${BANK_DAY}`, `${name} carries the day it was read`);
  }
}

test('the readings are older than the staleness window', () => {
  assert.ok((NOW - BANK_READ) / DAY > STALE_DAYS + 1);
});

test('phone: old desktop readings show on the card detail with their read day, labelled old, never as zero or a made-up date', {timeout: 150000, skip}, async () => {
  const r = await scenario();
  assertReadings(r);
  // This bank reading holds no due date: it stays "not collected", with no date made up for it.
  assert.deepEqual(r.detail['还款日'], {label: '还款日 · 未采集', value: '未采集'});
  for (const s of ['200.00', '读数已过期']) assert.ok(r.row.includes(s), `the overview row is missing ${s}: ${r.row}`);
  for (const s of ['35.00', `读取于 ${BANK_DAY}`]) assert.ok(r.facts.includes(s), `the row facts are missing ${s}: ${r.facts}`);
  assert.deepEqual(r.errors, []);
});

test('phone with a Plaid-added twin: one card, the newer desktop amounts and the Plaid due date, each with its read day', {timeout: 150000, skip}, async () => {
  const r = await scenario({twin: true});
  assertReadings(r);
  assert.equal(r.detail['还款日'].label, `还款日 · ${PLAID_DAY}`);
  assert.ok(r.detail['还款日'].value.includes(PLAID_DUE), 'the due date as Plaid gave it: ' + r.detail['还款日'].value);
  // The row is as old as its oldest reading, and an old past due date is not called overdue.
  for (const s of ['200.00', PLAID_DUE, '读数已过期']) assert.ok(r.row.includes(s), `the overview row is missing ${s}: ${r.row}`);
  for (const s of ['35.00', `读取于 ${PLAID_DAY}`]) assert.ok(r.facts.includes(s), `the row facts are missing ${s}: ${r.facts}`);
  assert.equal(r.state, 'stale');
  assert.deepEqual(r.errors, []);
});

// #1291: the computer's last read of Chase stopped at the sign-in page, after an earlier successful read. After one sync the
// phone still shows the earlier amounts with their day, and its Settings says the computer needs a sign-in. No button on the phone.
const FAILED_AT = NOW - 2 * DAY;
const FAILED = {Chase: {...READINGS.Chase, status: 'needs_login', attemptedAt: new Date(FAILED_AT).toISOString()}};
test('phone: the desktop\'s failed last read shows as "sign in on your computer" beside the earlier readings and their day', {timeout: 150000, skip}, async () => {
  const r = await scenario({live: FAILED, settings: true});
  assertReadings(r);
  assert.equal(r.reads.lines, 1);
  assert.equal(r.reads.status, 'needs_login');
  assert.ok(r.reads.text.includes(`在电脑上读取于 ${BANK_DAY}`), r.reads.text);
  assert.ok(r.reads.text.includes(`最近一次尝试 ${walletDayOf(FAILED_AT)}：请在电脑上登录`), r.reads.text);
  assert.equal(r.reads.buttons, 0, 'nothing to press on the phone');
  assert.equal(r.reads.overflow, false);
  assert.deepEqual(r.errors, []);
});

test('negative control: a desktop with no readings leaves the phone without amounts, so the checks fail', {timeout: 150000, skip}, async () => {
  const r = await scenario({live: null});
  assert.equal(r.detail['余额']?.label, '余额 · 未采集');
  assert.throws(() => assertReadings(r));
});

// #1001: point balances and the Citi statement date the desktop read reach the phone in one sync.
// Hong Kong MR is one account per card, so its tile names the card (a US MR shared pool shows one total, #204).
const MR_CARD = {id: 'bank-mr', bank: 'Amex HK', name: 'Synthetic MR Card', tail: '22222', region: 'HK', currency: 'HKD', identitySource: 'bank-page'};
const UR_CARD = {id: 'bank-1', bank: 'Chase', name: 'Synthetic UR Card', tail: '1111', region: 'US', currency: 'USD', identitySource: 'bank-page'};
const CITI_CARD = {id: 'bank-citi', bank: 'Citi US', name: 'Synthetic Citi Card', tail: '3333', region: 'US', currency: 'USD', identitySource: 'bank-page'};
const AT = new Date(BANK_READ).toISOString();
const reward = (card, key, value) => ({kind: 'reward', cardId: card.id, bank: card.bank, key, value, currency: 'points', capturedAt: AT, method: 'rules', evidence: 'SYNTHETIC PAGE TEXT', page: 'https://example.test/rewards'});
// What the wallet stores for the collector's reward records, made by the same function the extension page uses.
const rewardStore = () => {
  let saved = null;
  storeCollectorRewards({getItem: () => saved, setItem: (k, v) => { saved = v; }}, [reward(MR_CARD, 'Membership Rewards', 12345), reward(UR_CARD, 'Ultimate Rewards', 6789)], [MR_CARD, UR_CARD]);
  return saved;
};
const CITI_LIVE = {'Citi US': mergeBankResult(undefined, {bank: 'Citi US', status: 'updated', attemptedAt: AT,
  patches: [{id: 'bank-citi', capturedAt: AT, fields: {balance: 12.34, statementDate: '2030-11-25'}, locale: 'en-US'}]})};

test('phone: the point balances and the statement date the desktop read show after one sync, with no page text uploaded', {timeout: 150000, skip}, async () => {
  const srv = await startServer();
  try {
    const errors = [];
    await withPhone(async c => {
      await signIn(c);
      for (let i = 0; i < 200 && !srv.document().includes('bank-citi'); i++) await c.pause(100);
      errors.push(...c.errors);
    }, {origin: srv.origin, init: init([MR_CARD, UR_CARD, CITI_CARD], CITI_LIVE, rewardStore())});
    assert.ok(srv.puts.length, 'the desktop wallet was uploaded');
    for (const body of srv.puts) {
      assertWalletBody(body);
      assert.ok(!/"evidence"|SYNTHETIC PAGE TEXT|example\.test\/rewards/.test(body), 'no page text in the upload');
    }
    await withPhone(async c => {
      await signIn(c);
      await c.evaluate(`location.hash='rewards'`);
      await c.until(`document.querySelectorAll('.reward-card').length>=2`, 'the point balances', 15000);
      // A combinable programme (Ultimate Rewards) lists its cards behind "view by card".
      await c.evaluate(`document.querySelectorAll('.reward-card .ant-collapse-header').forEach(e=>e.click())`);
      await c.pause(600);
      const points = await c.evaluate(`[...document.querySelectorAll('.reward-card')].map(e=>e.innerText)`);
      for (const [amount, name] of [['12,345', MR_CARD.name], ['6,789', UR_CARD.name]]) {
        const tiles = points.filter(t => t.includes(amount));
        assert.ok(tiles.some(t => t.includes(name) && t.includes(BANK_DAY)), `${amount} is on the Points page with its card and read day: ${JSON.stringify(points)}`);
      }
      await c.evaluate(`location.hash='wallet'`);
      await c.until(`document.querySelector('.wallet-card .card-title')`, 'the cards', 15000);
      await c.evaluate(`[...document.querySelectorAll('.wallet-card')].find(e=>e.innerText.includes('3333')).querySelector('.card-title').click()`);
      await c.until(`document.querySelector('.ant-drawer .card-data-source .ant-collapse-header')`, 'the card detail');
      await c.tap('.ant-drawer .card-data-source .ant-collapse-header');
      await c.until(`document.querySelector('.ant-drawer .ant-descriptions-item')`, 'the readings');
      await c.pause(400);
      const detail = await detailRows(c);
      assert.deepEqual(detail['账单日'], {label: `账单日 · ${BANK_DAY}`, value: '2030-11-25'});
      errors.push(...c.errors);
    }, {origin: srv.origin, init: init(null, null)});
    assert.deepEqual(errors, []);
  } finally { srv.server.closeAllConnections?.(); srv.server.close(); }
});
