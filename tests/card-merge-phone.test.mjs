// #1057: a card typed in by hand on the phone and the same card the desktop read are one card after one sync.
// The sync merge (walletSync dedupeRegistry) already folds them into one card, keeping the hand-typed row and
// the desktop's readings, and keeps a declined pair as two cards. This locks that in. Two fresh phone-width
// profiles (the #452 / readings-phone harness) in real headless Chrome against the gateway's own account code.
// Profile A is the desktop: a bank-read card with readings. Profile B is the phone: the same bank, product and digits
// typed in by hand, with a display name and a fee date set by hand. Synthetic data only.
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
import {GUIDE_KEY} from '../src/webFirstLaunch.js';
import {WALLET_CARDS_KEY} from '../src/walletRegistry.js';
import {CARD_EDITS_KEY} from '../src/cardEdits.js';
import {MERGE_DECLINED_KEY} from '../src/cardMergeFlow.js';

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
const EMAIL = 'synthetic.merge@example.test', PASSWORD = 'synthetic-pass-0002';

const NOW = Date.now(), READ = NOW - 86400000;
const PRODUCT = {bank: 'Chase', name: 'Sapphire Reserve', region: 'US', currency: 'USD'};
const BANK_CARD = {id: 'bank-1', ...PRODUCT, tail: '1111', identitySource: 'bank-page'};
const MANUAL = {id: 'manual-1', ...PRODUCT, tail: '1111', identitySource: 'manual'};
const READINGS = {Chase: mergeBankResult(undefined, {bank: 'Chase', status: 'updated', attemptedAt: new Date(READ).toISOString(),
  patches: [{id: 'bank-1', capturedAt: new Date(READ).toISOString(), fields: {balance: 250.5, statement: 200, minimum: 35}, locale: 'en-US'}]})};
const PHONE_EDITS = [{cardId: 'manual-1', name: 'Phone Name', feeDate: {month: 3, day: 15}}];

async function startServer() {
  const files = await staticHandler(buildDir);
  const db = memoryD1(); await db.exec(MIGRATION);
  const mail = memoryMail();
  let gateway;
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    const json = (status, body) => res.writeHead(status, {'content-type': 'application/json', 'cache-control': 'no-store'}).end(body);
    if (path === '/v2/plaid/cards') return json(200, JSON.stringify({items: [], cards: []}));
    if (!path.startsWith('/v2/account')) return files(req, res);
    const chunks = []; for await (const c of req.on('error', () => {})) chunks.push(c);
    const body = Buffer.concat(chunks);
    const r = await gateway.handle(new Request('https://gateway.test' + req.url, {method: req.method, body: body.length ? body : undefined,
      headers: {Origin: 'https://app.cardybara.test', ...(req.headers.authorization ? {Authorization: req.headers.authorization} : {}), ...(body.length ? {'Content-Type': 'application/json'} : {})}}));
    json(r.status, Buffer.from(await r.arrayBuffer()));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  gateway = localGateway({vars: {ALLOWED_ORIGINS: 'https://app.cardybara.test', PASSKEY_ORIGIN: origin, ACCOUNT_EMAIL_FROM: 'Cardybara <no-reply@mail.cardybara.test>'}, bindings: {DB: db, EMAIL: mail}, log: () => {}});
  const api = createAccountClient({gateway: 'https://gateway.test', storage: {getItem: () => null, setItem() {}, removeItem() {}},
    fetchFn: (url, init) => gateway.handle(new Request(url, {method: init.method, body: init.body, headers: {Origin: 'https://app.cardybara.test', ...init.headers}}))});
  assert.equal((await api.signUp(EMAIL, PASSWORD)).ok, true);
  assert.equal((await api.verify(EMAIL, /\b(\d{6})\b/.exec(mail.sent.at(-1)?.text || '')?.[1])).ok, true);
  return {server, origin, document: () => JSON.stringify([...(db.tables.get('wallets') || [])])};
}

const seed = (key, value) => `localStorage.setItem(${JSON.stringify(key)},${JSON.stringify(JSON.stringify(value))});`;
const init = ({cards, live, edits, declined} = {}) => `(()=>{const real=window.fetch.bind(window);navigator.serviceWorker.register=()=>new Promise(()=>{});
const get=navigator.credentials?.get?.bind(navigator.credentials);
if(get)navigator.credentials.get=o=>o?.mediation==='conditional'?new Promise((_,no)=>o.signal?.addEventListener('abort',()=>no(new DOMException('aborted','AbortError')))):get(o);
window.fetch=(url,init={})=>{url=String(url);const k=url.indexOf('/v2/');return real(k<0?url:url.slice(k),init);};
if(!sessionStorage.getItem('seeded')){sessionStorage.setItem('seeded','1');
localStorage.setItem('cardybara-language','zh-CN');localStorage.setItem(${JSON.stringify(GUIDE_KEY)},'1');
${cards ? seed(WALLET_CARDS_KEY, cards) : ''}${live ? seed(LIVE_KEY, live) : ''}${edits ? seed(CARD_EDITS_KEY, edits) : ''}
${declined ? seed(MERGE_DECLINED_KEY, {schema: 1, declined}) : ''}}})();`;

async function signIn(c) {
  await c.goto('/#account');
  await c.until(`document.querySelector('.account-settings input[type=email]')`, 'the sign-in form');
  await c.type('.account-settings input[type=email]', EMAIL);
  await c.type('.account-settings input[autocomplete=current-password]', PASSWORD);
  await c.tap('.account-settings .account-email-submit');
  await c.until(`document.querySelector('.account-email')`, 'signed in', 15000);
  await c.until(`JSON.parse(localStorage.getItem('cardybara-sync-v1')||'{}').syncedAt`, 'the first sync', 20000);
}

// The desktop first (uploads its wallet), then the phone signs in and syncs once.
async function scenario({desktop, phone}) {
  const srv = await startServer();
  try {
    const errors = [];
    await withPhone(async c => {
      await signIn(c);
      for (let i = 0; i < 200 && !srv.document().includes('bank-1'); i++) await c.pause(100);
      assert.ok(srv.document().includes('bank-1'), 'the desktop wallet reached the server');
      errors.push(...c.errors);
    }, {origin: srv.origin, init: init(desktop)});
    const seen = await withPhone(async c => {
      await signIn(c);
      await c.evaluate(`location.hash='wallet'`);
      await c.until(`document.querySelector('.wallet-card .card-title')`, 'the cards on the phone', 15000);
      await c.pause(1500);
      const cards = await c.evaluate(`[...document.querySelectorAll('.wallet-card .card-title')].map(e=>e.innerText.trim())`);
      const registry = await c.evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(WALLET_CARDS_KEY)})||'[]').map(x=>x.id)`);
      const edits = await c.evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(CARD_EDITS_KEY)})||'[]')`);
      let balance = null;
      if (cards.length === 1) {
        await c.tap('.wallet-card .card-title');
        await c.until(`document.querySelector('.ant-drawer .card-data-source .ant-collapse-header')`, 'the card detail');
        await c.tap('.ant-drawer .card-data-source .ant-collapse-header');
        await c.until(`document.querySelector('.ant-drawer .ant-descriptions-item')`, 'the readings');
        await c.pause(400);
        balance = await c.evaluate(`[...document.querySelectorAll('.ant-drawer .ant-descriptions-item')].map(e=>e.innerText).join('|')`);
      }
      errors.push(...c.errors);
      return {cards, registry, edits, balance};
    }, {origin: srv.origin, init: init(phone)});
    return {...seen, errors};
  } finally { srv.server.closeAllConnections?.(); srv.server.close(); }
}

test('phone: a hand-typed card and the desktop bank-read card of the same digits are one card after one sync', {timeout: 150000, skip}, async () => {
  const r = await scenario({desktop: {cards: [BANK_CARD], live: READINGS}, phone: {cards: [MANUAL], edits: PHONE_EDITS}});
  assert.equal(r.cards.length, 1, 'one card: ' + JSON.stringify(r.cards));
  assert.ok(r.cards[0].includes('Phone Name'), 'the name set by hand on the phone: ' + r.cards[0]);
  assert.deepEqual(r.registry, ['manual-1'], 'sync keeps the hand-typed card (dedupeRegistry) and the bank-read copy is folded into it');
  assert.deepEqual(r.edits.find(e => e.cardId === 'manual-1')?.feeDate, {month: 3, day: 15}, 'the fee date set on the phone stays');
  assert.ok(r.balance.includes('250.50'), "the desktop's reading shows: " + r.balance);
  assert.deepEqual(r.errors, []);
});

test('phone: a pair declined on the desktop is not merged on the phone after sync', {timeout: 150000, skip}, async () => {
  const declined = [{manualId: 'manual-1', bankId: 'bank-1'}];
  const r = await scenario({desktop: {cards: [BANK_CARD, MANUAL], live: READINGS, declined}, phone: {}});
  // The page shows one row for two cards of the same digits, so the stored registry is what tells a merge apart.
  assert.deepEqual([...r.registry].sort(), ['bank-1', 'manual-1']);
  assert.deepEqual(r.errors, []);
});

test('control: without the declined pair the desktop merges and the phone gets one card', {timeout: 150000, skip}, async () => {
  const r = await scenario({desktop: {cards: [BANK_CARD, MANUAL], live: READINGS}, phone: {}});
  assert.equal(r.cards.length, 1);
  assert.equal(r.registry.length, 1, 'one card in the registry on the phone');
});
