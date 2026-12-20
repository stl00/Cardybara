// #1262 (part of #410): the cross-device path in real Chrome, with no extension page. The signed-in desktop PWA (profile A,
// desktop width) reads the synthetic bank through the packaged connector's bridge (#1114) and syncs; the phone PWA (profile B,
// phone width, two manual cards, one of them the same product and last digits as a bank-read card with a hand-entered fee date)
// signs in, syncs once, and shows the bank amounts with the "From your bank" label, keeps the fee date and has no duplicate card.
// This replaces the sign-in-from-the-extension path of tests/extension-sync.test.mjs (#471), which #1120 retires once this is green.
// The gateway is the gateway's own code on in-memory D1 and mail (as extension-sync does), behind the same HTTPS server as the PWA
// (its production origin on loopback) and the synthetic bank. Synthetic data only; no bank, no live gateway.
// Controls: a desktop PWA that never signed in leaves the phone without the bank amounts; a phone card with other digits is shown
// twice. In both the positive assertions must fail, which proves they are live.
// Runs in CI's `npm run test:web`, where release/ is built.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync, execFileSync} from 'node:child_process';
import {createHash, createPublicKey, generateKeyPairSync} from 'node:crypto';
import {existsSync, readFileSync} from 'node:fs';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:https';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {withPhone} from './helpers/mobile-chrome.mjs';
import {staticHandler} from '../scripts/web-chrome.mjs';
import {locateZip, extractPackage, GATEWAY_HOST} from '../scripts/e2e-extension.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {productVersion} from '../scripts/version.mjs';
import {localGateway, memoryD1, memoryMail} from '../gateway/src/local.mjs';
import {createAccountClient} from '../src/accountClient.js';
import {newWalletCard, WALLET_CARDS_KEY} from '../src/walletRegistry.js';
import {CARD_EDITS_KEY} from '../src/cardEdits.js';
import {APP_ORIGIN} from '../src/extensionSignIn.js';
import {GUIDE_KEY} from '../src/webFirstLaunch.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const RELEASE = join(root, 'release');
const required = process.env.npm_lifecycle_event === 'test:web';
const APP_HOST = new URL(APP_ORIGIN).hostname, BANK_HOST = 'secure.chase.com', GATEWAY = 'https://' + GATEWAY_HOST;
const DESKTOP = {width: 1280, height: 900};
const EMAIL = 'synthetic.connector@example.test', PASSWORD = 'synthetic-pass-1262';
const MIGRATION = ['0001_accounts', '0002_passkeys', '0003_plaid', '0004_plaid_created'].map(f => readFileSync(join(root, 'gateway/migrations', f + '.sql'), 'utf8')).join('\n');
// What the synthetic bank shows: "Synthetic Rewards" (digits 1234) and "Synthetic Cash" (5678).
const BANK_AMOUNTS = ['1,234.56', '67.89'];
const FEE_DATE = {month: 3, day: 15};
const skip = (!required && !existsSync(RELEASE) && 'release/ is not built; npm run test:web runs this')
  // Under `npm run test:web` a missing Chrome fails the test instead of skipping it.
  || (!required && await findChrome().then(() => false, () => 'no Chrome on this machine'));

// The packaged connector with a test key, the PWA built with that key, and one HTTPS server for the PWA's origin, the
// synthetic bank and the gateway, routed by Host.
async function setup(t, gateway) {
  const work = await mkdtemp(join(tmpdir(), 'cardybara-sync-'));
  t.after(() => rm(work, {recursive: true, force: true, maxRetries: 5, retryDelay: 200}));
  const {zip, sums} = await locateZip(join(RELEASE, `cardybara-${productVersion()}.zip`));
  const ext = await extractPackage(zip, sums, join(work, 'connector'));
  const manifest = JSON.parse(await readFile(join(ext, 'manifest.json'), 'utf8'));
  const key = generateKeyPairSync('rsa', {modulusLength: 2048}).publicKey.export({type: 'spki', format: 'der'}).toString('base64');
  await writeFile(join(ext, 'manifest.json'), JSON.stringify({...manifest, key}, null, 2));
  const web = join(work, 'web');
  const built = spawnSync(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'build', '--mode', 'web', '--outDir', web, '--emptyOutDir', '--bypass-lock', '--logLevel', 'error'], {cwd: root, encoding: 'utf8', env: {...process.env, CARDYBARA_CONNECTOR_KEY: key, CARDYBARA_CONNECTOR_ID: ''}});
  assert.equal(built.status, 0, built.stderr);
  const certKey = join(work, 'key.pem'), cert = join(work, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', certKey, '-out', cert, '-days', '1', '-subj', '/CN=' + APP_HOST, '-addext', `subjectAltName=DNS:${APP_HOST},DNS:${BANK_HOST},DNS:${GATEWAY_HOST}`], {stdio: 'ignore'});
  const app = await staticHandler(web), bankPage = await readFile(join(root, 'tests/fixtures/synthetic-bank.html'));
  const gatewayRequests = [];
  const server = createServer({key: await readFile(certKey), cert: await readFile(cert)}, async (req, res) => {
    const host = (req.headers.host || '').split(':')[0];
    if (host === APP_HOST) return app(req, res);
    if (host === BANK_HOST && req.url !== '/favicon.ico') return res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store'}).end(bankPage);
    if (host === GATEWAY_HOST) {
      const chunks = []; for await (const c of req.on('error', () => {})) chunks.push(c);
      const body = Buffer.concat(chunks);
      gatewayRequests.push({method: req.method, path: req.url.split('?')[0], body: body.toString('utf8')});
      // No Plaid in this test (the gateway has no Plaid configuration here): the PWA's list of linked cards is empty.
      if (req.url.startsWith('/v2/plaid/cards')) {
        const cors = {'access-control-allow-origin': APP_ORIGIN, 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, OPTIONS'};
        if (req.method === 'OPTIONS') return res.writeHead(204, cors).end();
        return res.writeHead(200, {...cors, 'content-type': 'application/json', 'cache-control': 'no-store'}).end(JSON.stringify({items: [], cards: []}));
      }
      const headers = Object.fromEntries(['origin', 'authorization', 'content-type', 'access-control-request-method', 'access-control-request-headers'].filter(h => req.headers[h]).map(h => [h, req.headers[h]]));
      const r = await gateway.handle(new Request(GATEWAY + req.url, {method: req.method, headers, ...(['GET', 'HEAD'].includes(req.method) ? {} : {body})}));
      return res.writeHead(r.status, Object.fromEntries(r.headers)).end(Buffer.from(await r.arrayBuffer()));
    }
    res.writeHead(404).end();
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => { server.close(r); server.closeAllConnections(); }));
  const spki = createHash('sha256').update(createPublicKey(await readFile(cert)).export({type: 'spki', format: 'der'})).digest('base64');
  const port = server.address().port;
  const args = [`--host-rules=MAP ${APP_HOST} 127.0.0.1:${port}, MAP ${BANK_HOST} 127.0.0.1:${port}, MAP ${GATEWAY_HOST} 127.0.0.1:${port}, MAP * ~NOTFOUND`, '--ignore-certificate-errors-spki-list=' + spki];
  return {ext, web, key, args, gatewayRequests};
}

const bankWords = `['连接银行','連接銀行','Connect bank']`;
const clickConnect = `(()=>{const want=${bankWords};const card=[...document.querySelectorAll('.account-connection')].find(c=>c.querySelector('.ant-card-head')?.textContent.includes('Chase'));const b=card&&[...card.querySelectorAll('button')].find(b=>want.includes(b.textContent.trim()));if(!b)return false;b.click();return true;})()`;
const connectorReady = `!!document.querySelector('.page-connections .connection-indicator.ready')`;
const noise = e => /favicon|ERR_NAME_NOT_RESOLVED|net::/.test(e);

async function signIn(c) {
  await c.goto('/#account');
  await c.until(`document.querySelector('.account-settings input[type=email]')`, 'the sign-in form');
  await c.type('.account-settings input[type=email]', EMAIL);
  await c.type('.account-settings input[autocomplete=current-password]', PASSWORD);
  await c.tap('.account-settings .account-email-submit');
  await c.until(`document.querySelector('.account-email')`, 'the PWA to sign in', 20000);
  // Sync is on by default after sign-in (#579): no tap.
  await c.until(`JSON.parse(localStorage.getItem('cardybara-sync-v1')||'{}').syncedAt`, 'the first sync', 30000);
}

// signedIn: the desktop PWA signs in before it reads. sharedDigits: the digits of the phone's hand-typed copy of the bank's first card.
async function scenario(t, {signedIn, sharedDigits = '1234'}) {
  const db = memoryD1(); await db.exec(MIGRATION);
  const mail = memoryMail();
  const gateway = localGateway({vars: {ALLOWED_ORIGINS: APP_ORIGIN, PASSKEY_ORIGIN: APP_ORIGIN, ACCOUNT_EMAIL_FROM: 'Cardybara <no-reply@mail.cardybara.test>'}, bindings: {DB: db, EMAIL: mail}, log: () => {}});
  const env = await setup(t, gateway);
  // The account exists already (sign-up needs the emailed code); both PWAs then sign in with email and password.
  const api = createAccountClient({gateway: GATEWAY, storage: {getItem: () => null, setItem() {}, removeItem() {}}, fetchFn: (url, init) => gateway.handle(new Request(url, {method: init.method, body: init.body, headers: {Origin: APP_ORIGIN, ...init.headers}}))});
  assert.equal((await api.signUp(EMAIL, PASSWORD)).ok, true);
  const code = /\b(\d{6})\b/.exec(mail.sent.at(-1)?.text || '')?.[1];
  assert.ok(code, 'the verification mail carried a code');
  assert.equal((await api.verify(EMAIL, code)).ok, true);
  const walletDoc = () => JSON.stringify([...(db.tables.get('wallets') || [])]);
  const out = {targets: [], errors: []};

  // Profile A: the desktop PWA, with the connector.
  await withPhone(async c => {
    await c.browser('Target.setDiscoverTargets', {discover: true});
    if (signedIn) await signIn(c); else await c.goto('/');
    await c.evaluate('location.hash="connections"');
    await c.until(connectorReady, 'the connector ready on the PWA connections page', 30000);
    await c.until(clickConnect, 'the Chase connect button on the PWA connections page', 20000);
    let bank;
    for (let i = 0; i < 200 && !bank; i++) { bank = (await c.browser('Target.getTargets')).targetInfos.filter(x => x.type === 'page' && new URL(x.url || 'about:blank').hostname === BANK_HOST).at(-1); if (!bank) await c.pause(100); }
    assert.ok(bank, 'the connector opened the bank tab');
    const {sessionId} = await c.browser('Target.attachToTarget', {targetId: bank.targetId, flatten: true});
    const onBank = async expression => (await c.browser('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true}, sessionId)).result.value;
    const waitOnBank = async (expression, what) => { for (let i = 0; i < 200; i++) { if (await onBank(expression)) return; await c.pause(100); } assert.fail('timed out on the bank page waiting for ' + what); };
    // The synthetic page asks for a sign-in, which the owner would do.
    await waitOnBank(`!!document.getElementById("cardybara-bank-guide")`, 'the guide');
    await waitOnBank(`(()=>{const b=document.getElementById("sign-in");if(b)b.click();return sessionStorage.getItem('synthetic-signed-in')==='1';})()`, 'the sign-in');
    await c.browser('Target.activateTarget', {targetId: (await c.browser('Target.getTargets')).targetInfos.find(x => x.type === 'page' && x.url.startsWith(APP_ORIGIN)).targetId});
    await c.evaluate('location.hash="wallet"');
    await c.until(BANK_AMOUNTS.map(a => `document.body.innerText.includes('${a}')`).join('&&'), 'the fixture amounts on the desktop wallet', 60000);
    if (signedIn) {
      // The readings and the cards they belong to reach the server in separate pushes (each after a 5 s quiet moment), the
      // amounts first; the phone needs both, so wait for the document to hold the amounts and both bank cards. On a loaded
      // runner give the auto push 40 s, then ask for the sync the "Sync now" link asks for (the same event) and give that 60 s.
      const pushed = () => ['1234.56', '67.89', 'Synthetic Rewards', 'Synthetic Cash'].every(x => walletDoc().includes(x));
      for (let i = 0; i < 400 && !pushed(); i++) await c.pause(100);
      if (!pushed()) {
        await c.evaluate(`window.dispatchEvent(new Event('cardybara-sync-now'))`);
        for (let i = 0; i < 600 && !pushed(); i++) await c.pause(100);
      }
      assert.ok(pushed(), 'the desktop wallet with the bank amounts and cards reached the server');
    } else await c.pause(2000);
    out.errors.push(...c.errors.filter(e => !noise(e)));
  }, {dir: env.web, args: env.args, origin: APP_ORIGIN, viewport: DESKTOP, mobile: false, connector: env.ext, language: 'en-US',
    init: `localStorage.setItem('cardybara-language','en-US');localStorage.setItem(${JSON.stringify(GUIDE_KEY)},'1')`,
    onEvent: m => { if (m.method === 'Target.targetCreated') out.targets.push(m.params.targetInfo); }});

  // Profile B: the phone PWA, no connector, two manual cards; the first is the bank's first card typed in by hand with a fee date.
  const seed = (key, value) => `if(!localStorage.getItem(${JSON.stringify(key)}))localStorage.setItem(${JSON.stringify(key)},${JSON.stringify(JSON.stringify(value))});`;
  const cards = [newWalletCard({bank: 'Chase', name: 'Synthetic Rewards', tail: sharedDigits}, 'manual-1'), newWalletCard({bank: 'Chase', name: 'Synthetic Manual Two', tail: '2222'}, 'manual-2')];
  out.phone = await withPhone(async c => {
    await signIn(c);
    await c.evaluate(`location.hash='wallet'`);
    await c.until(`document.querySelector('.wallet-card .card-title')`, 'the cards on the phone', 20000);
    await c.pause(1500);
    // The bank cards arrive with the first sync; wait for their amounts (the controls expect none, so a timeout is not an error).
    await c.until(BANK_AMOUNTS.map(a => `document.body.innerText.includes('${a}')`).join('&&'), 'the bank amounts on the phone', 20000).catch(() => {});
    const text = await c.text();
    const titles = await c.evaluate(`[...document.querySelectorAll('.wallet-card .card-title')].map(e=>e.innerText.trim())`);
    const registry = await c.evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(WALLET_CARDS_KEY)})||'[]').map(x=>({id:x.id,bank:x.bank,tail:x.tail}))`);
    const edits = await c.evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(CARD_EDITS_KEY)})||'[]')`);
    // Where a card's amounts came from is in its detail's collapsed "Data source" section.
    const sources = [];
    for (let i = 0; i < titles.length; i++) {
      await c.evaluate(`document.querySelectorAll('.wallet-card .card-title')[${i}].click()`);
      await c.until(`document.querySelector('.ant-drawer-open .card-data-source .ant-collapse-header')`, 'the data source section');
      await c.evaluate(`document.querySelector('.ant-drawer-open .card-data-source .ant-collapse-header').click()`);
      await c.until(`document.querySelector('.ant-drawer-open .card-data-source .source-note')`, 'the data source');
      sources.push(...await c.evaluate(`[...document.querySelectorAll('.ant-drawer-open .card-source')].map(e=>e.innerText)`));
      await c.evaluate(`document.querySelector('.ant-drawer-open .ant-drawer-close').click()`);
      await c.until(`!document.querySelector('.ant-drawer-open')`, 'the detail to close');
    }
    out.errors.push(...c.errors.filter(e => !noise(e)));
    return {text, titles, registry, edits, sources};
  }, {dir: env.web, args: env.args, origin: APP_ORIGIN, language: 'en-US',
    init: `localStorage.setItem('cardybara-language','en-US');localStorage.setItem(${JSON.stringify(GUIDE_KEY)},'1');${seed(WALLET_CARDS_KEY, cards)}${seed(CARD_EDITS_KEY, [{cardId: 'manual-1', feeDate: FEE_DATE}])}`});
  out.gatewayRequests = env.gatewayRequests;
  out.document = walletDoc();
  return out;
}

// Step 3: the phone shows the bank amounts with the "From your bank" label, keeps the hand-entered fee date, and its card count
// is the number of distinct cards (the bank's two plus the second manual one): 0 duplicates.
function assertPhone(r) {
  for (const amount of BANK_AMOUNTS) assert.ok(r.phone.text.includes(amount), `the phone shows the bank-read amount ${amount}`);
  assert.ok(r.phone.sources.some(s => s.includes('From your bank')), 'the bank cards carry the "From your bank" label: ' + JSON.stringify(r.phone.sources));
  assert.deepEqual(r.phone.edits.find(e => e.cardId === 'manual-1')?.feeDate, FEE_DATE, 'the hand-entered fee date is kept');
  const distinct = new Set(r.phone.registry.map(x => x.bank + ':' + x.tail));
  assert.equal(distinct.size, 3, 'three distinct cards: ' + JSON.stringify(r.phone.registry));
  assert.equal(r.phone.registry.length, distinct.size, '0 duplicates in the registry: ' + JSON.stringify(r.phone.registry));
  assert.equal(r.phone.titles.length, distinct.size, 'the phone lists one row per distinct card: ' + JSON.stringify(r.phone.titles));
  assert.equal(r.phone.titles.filter(x => x.includes('Synthetic Rewards')).length, 1, 'the shared card is shown once');
}

test('the desktop PWA reads the bank through the connector and syncs; the phone shows the amounts with its manual cards', {timeout: 360000, skip}, async t => {
  const r = await scenario(t, {signedIn: true});
  assertPhone(r);
  assert.deepEqual(r.errors, [], 'no page errors');
  // 4: no /v2/account request body carries anything the bank gave or the connector holds; the wallet document's own routes
  // (/v2/account/wallet) carry wallet fields only, so not even the account password (the sign-in request alone has that).
  const bodies = r.gatewayRequests.filter(q => q.path.startsWith('/v2/account') && q.body);
  const wallet = bodies.filter(q => q.path === '/v2/account/wallet');
  assert.ok(wallet.some(q => q.body.includes('1234.56')), 'a captured wallet request carried the bank-read amounts');
  for (const q of bodies) {
    const body = q.body.toLowerCase();
    for (const bad of ['cookie', 'evidence', 'pagetext', 'html', 'tabid', 'one-time', 'passcode', 'secure.chase.com', 'synthetic-signed-in'].concat(q.path === '/v2/account/wallet' ? [PASSWORD, 'sign-in', 'authorization'] : []))
      assert.ok(!body.includes(bad.toLowerCase()), `${bad} is not in ${q.method} ${q.path}`);
  }
  assert.ok(!r.document.includes(PASSWORD), 'the account password is not in the document');
  for (const bad of ['cookie', 'evidence', 'pageText', 'html', 'tabId', 'sign-in', 'Sign in', 'one-time', 'passcode', 'Authorization'])
    assert.ok(!r.document.toLowerCase().includes(bad.toLowerCase()), `${bad} is not in the document`);
  // 5: no extension page was opened at any point.
  assert.deepEqual(r.targets.filter(x => x.type !== 'service_worker' && x.url.startsWith('chrome-extension://')).map(x => x.type + ' ' + x.url), [], 'no extension page was opened');
});

test('negative control: a desktop PWA that never signed in reads the bank, but the phone gets no bank amounts, so the checks fail', {timeout: 360000, skip}, async t => {
  const r = await scenario(t, {signedIn: false});
  assert.ok(!r.document.includes('1234.56'), 'nothing was synced from the desktop');
  assert.ok(!BANK_AMOUNTS.some(a => r.phone.text.includes(a)), 'the phone shows no bank amounts');
  assert.throws(() => assertPhone(r), 'the positive assertions fail on this phone');
});

test('merge control: with the shared card\'s digits changed on the phone it is shown twice, so the 0-duplicate check fails', {timeout: 360000, skip}, async t => {
  const r = await scenario(t, {signedIn: true, sharedDigits: '4321'});
  assert.equal(r.phone.titles.filter(x => x.includes('Synthetic Rewards')).length, 2, 'the card shows twice: ' + JSON.stringify(r.phone.titles));
  assert.throws(() => assertPhone(r), 'the 0-duplicate assertion fails on this phone');
});
