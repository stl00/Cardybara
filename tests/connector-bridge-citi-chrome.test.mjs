// #1193 in real Chrome: a Citi US read started from the PWA's Connections page reaches the wallet card with its due date,
// statement date and no-payment wording. Sibling of tests/connector-bridge-chrome.test.mjs (Chase), same shape: the PWA built
// as `npm run build:web` builds it, served at its production origin (mapped to loopback), and the connector, unpacked, with a
// test `key` so both sides derive the id Chrome gives it. No extension page is opened and nothing leaves loopback.
// The release scope offers only Chase and Amex US (release.json `banks`), so both sides are built with every bank
// (CARDYBARA_ALL_BANKS=1, as scripts/build-scope.mjs supports); release.json itself is not touched. The connector is the dev
// build (scripts/build-dev-extension.mjs, into a temp dir) because the release package is scoped at build time.
// online.citi.com and www.citi.com are mapped to loopback and served tests/fixtures/synthetic-citi.html, with one card set
// to the no-payment wording. Negative controls: the release-scoped PWA build shows no Citi US connect entry; a connector
// that drops the statement closing label, or the due label, makes the same flow fail.
// Synthetic data only; real Citi reads stay not_run (they need the owner's login). Runs in CI's `npm run test:web`.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync, execFileSync} from 'node:child_process';
import {createHash, createPublicKey, generateKeyPairSync} from 'node:crypto';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:https';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {withPhone} from './helpers/mobile-chrome.mjs';
import {staticHandler} from '../scripts/web-chrome.mjs';
import {dropCitiClosing, CITI_HOSTS} from '../scripts/e2e-extension.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {APP_ORIGIN} from '../src/extensionSignIn.js';
import {GUIDE_KEY} from '../src/webFirstLaunch.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const required = process.env.npm_lifecycle_event === 'test:web';
const APP_HOST = new URL(APP_ORIGIN).hostname;
const DESKTOP = {width: 1280, height: 900};
// Under `npm run test:web` a missing Chrome fails the test instead of skipping it.
const skip = !required && await findChrome().then(() => false, () => 'no Chrome on this machine');
const NO_PAYMENT = 'No payment due';
// The fixture's default cards, the second with a no-payment line and no due date (the reader drops the notice when a due date is also read; all made up).
const CARDS = [
  {name: 'Wallaby Traveler Card', tail: '2345', balance: '$1,234.56', available: '$8,765.44', limit: '$10,000.00', last: '$321.00', min: '$35.00', due: 'Dec 19, 2030', close: 'Nov 25, 2030'},
  {name: 'Dingo Card', tail: '6789', balance: '-$7.20', available: '$4,932.11', limit: '$5,000.00', last: '$0.00', min: '$0.00', due: '', close: 'Nov 26, 2030', status: NO_PAYMENT},
];

// mutate: an optional function that changes the extracted connector before Chrome loads it.
async function setup(t, {mutate, allBanks = true} = {}) {
  const work = await mkdtemp(join(tmpdir(), 'cardybara-bridge-citi-'));
  t.after(() => rm(work, {recursive: true, force: true, maxRetries: 5, retryDelay: 200}));
  const all = {...process.env, CARDYBARA_ALL_BANKS: '1'};
  // The connector with every bank and a test key (a fixed id without a production key).
  const ext = join(work, 'connector');
  const dev = spawnSync(process.execPath, [join(root, 'scripts/build-dev-extension.mjs'), '--no-wallet'], {cwd: root, encoding: 'utf8', env: {...all, CARDYBARA_DEV_EXTENSION_DIR: ext}});
  assert.equal(dev.status, 0, dev.stderr);
  const key = generateKeyPairSync('rsa', {modulusLength: 2048}).publicKey.export({type: 'spki', format: 'der'}).toString('base64');
  const manifest = JSON.parse(await readFile(join(ext, 'manifest.json'), 'utf8'));
  assert.ok(manifest.externally_connectable.matches.includes(APP_ORIGIN + '/*'), 'the connector answers the PWA origin');
  await writeFile(join(ext, 'manifest.json'), JSON.stringify({...manifest, key}, null, 2));
  if (mutate) await mutate(ext);
  // The PWA, built with the connector's test key; with every bank, or as the release scope has it.
  const web = join(work, 'web');
  const built = spawnSync(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'build', '--mode', 'web', '--outDir', web, '--emptyOutDir', '--bypass-lock', '--logLevel', 'error'], {cwd: root, encoding: 'utf8',
    env: {...(allBanks ? all : process.env), CARDYBARA_ALL_BANKS: allBanks ? '1' : '', CARDYBARA_CONNECTOR_KEY: key, CARDYBARA_CONNECTOR_ID: ''}});
  assert.equal(built.status, 0, built.stderr);
  // One HTTPS server for the PWA's origin and the Citi hosts, routed by Host.
  const certKey = join(work, 'key.pem'), cert = join(work, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', certKey, '-out', cert, '-days', '1', '-subj', '/CN=' + APP_HOST, '-addext', `subjectAltName=DNS:${APP_HOST},${CITI_HOSTS.map(h => 'DNS:' + h).join(',')}`], {stdio: 'ignore'});
  const app = await staticHandler(web);
  // The fixture reads its cards from sessionStorage 'synthetic-cards' when set: set it first, once per tab.
  const fixture = (await readFile(join(root, 'tests/fixtures/synthetic-citi.html'), 'utf8'))
    .replace('<body>', `<body><script>if(!sessionStorage.getItem('synthetic-cards'))sessionStorage.setItem('synthetic-cards',${JSON.stringify(JSON.stringify(CARDS))});</script>`);
  assert.ok(fixture.includes('Dingo Card') && fixture.includes('<body><script>if(!sessionStorage'), 'the fixture carries the cards');
  const requests = [];
  const server = createServer({key: await readFile(certKey), cert: await readFile(cert)}, (req, res) => {
    const host = (req.headers.host || '').split(':')[0];
    requests.push(host + req.url);
    if (host === APP_HOST) return app(req, res);
    if (CITI_HOSTS.includes(host) && req.url !== '/favicon.ico') return res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store'}).end(fixture);
    res.writeHead(404).end();
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => { server.close(r); server.closeAllConnections(); }));
  const spki = createHash('sha256').update(createPublicKey(await readFile(cert)).export({type: 'spki', format: 'der'})).digest('base64');
  const port = server.address().port;
  const args = [`--host-rules=MAP ${APP_HOST} 127.0.0.1:${port}, ${CITI_HOSTS.map(h => `MAP ${h} 127.0.0.1:${port}`).join(', ')}, MAP * ~NOTFOUND`, '--ignore-certificate-errors-spki-list=' + spki];
  return {ext, web, key, args, requests};
}

const opts = (env, extra) => ({dir: env.web, args: env.args, viewport: DESKTOP, mobile: false, init: `localStorage.setItem(${JSON.stringify(GUIDE_KEY)},'1')`, ...extra});
const bankWords = `['连接银行','連接銀行','Connect bank']`;
const connectorReady = `!!document.querySelector('.page-connections .connection-indicator.ready')`;
const entryNames = `[...document.querySelectorAll('.account-connection .ant-card-head')].map(h=>h.textContent)`;
const clickConnect = bank => `(()=>{const want=${bankWords};const card=[...document.querySelectorAll('.account-connection')].find(c=>c.querySelector('.ant-card-head')?.textContent.includes(${JSON.stringify(bank)}));const b=card&&[...card.querySelectorAll('button')].find(b=>want.includes(b.textContent.trim()));if(!b)return false;b.click();return true;})()`;
const errors = c => c.errors.filter(e => !/favicon|ERR_NAME_NOT_RESOLVED|net::/.test(e));

// Connects Citi US from the PWA, signs in on the synthetic page as the owner would, and checks each card in the wallet.
async function readCitiFromPwa(env, t) {
  const targets = [];
  await withPhone(async c => {
    await c.browser('Target.setDiscoverTargets', {discover: true});
    await c.goto('/');
    assert.equal(await c.evaluate('location.origin'), APP_ORIGIN);
    const pwaTarget = async () => (await c.browser('Target.getTargets')).targetInfos.find(x => x.type === 'page' && x.url.startsWith(APP_ORIGIN)).targetId;
    const citiTabs = async () => (await c.browser('Target.getTargets')).targetInfos.filter(x => x.type === 'page' && CITI_HOSTS.includes(new URL(x.url || 'about:blank').hostname));
    await c.evaluate('location.hash="connections"');
    await c.until(connectorReady, 'the connector ready on the PWA connections page', 20000);
    await c.until(`${entryNames}.some(n=>n.includes('Citi'))`, 'a Citi US entry on the PWA connections page', 20000);
    await c.until(clickConnect('Citi'), 'the Citi US connect button', 20000);
    // The connector opens the bank; the synthetic page asks for a sign-in on www.citi.com, which the owner would do.
    let bank;
    for (let i = 0; i < 200 && !bank; i++) { bank = (await citiTabs()).at(-1); if (!bank) await c.pause(100); }
    assert.ok(bank, 'the connector opened a Citi tab');
    const {sessionId} = await c.browser('Target.attachToTarget', {targetId: bank.targetId, flatten: true});
    const onBank = async expression => (await c.browser('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true}, sessionId)).result.value;
    for (let i = 0; i < 200 && !(await onBank('!!document.getElementById("sign-in")')); i++) await c.pause(100);
    assert.equal(await onBank('!!document.getElementById("sign-in")'), true, 'the synthetic sign-in form');
    await onBank('document.getElementById("sign-in").click()');
    // The readings reach the PWA's wallet through the bridge.
    await c.browser('Target.activateTarget', {targetId: await pwaTarget()});
    await c.evaluate('location.hash="wallet"');
    await c.until(`document.body.innerText.includes('1,234.56')`, 'the Citi fixture balance on the PWA wallet', 90000);
    // The connector reads the cards one after another: wait for the second card's own reading (more than the overview's available credit) before the drawers.
    await c.until(`Object.values(JSON.parse(localStorage.getItem('cardybara-bank-live-v1')||'{}')).some(e=>e.patches?.some(p=>p.id.endsWith('-6789')&&Object.keys(p.fields||{}).some(k=>k!=='available')))`, 'the second Citi card read through the connector', 90000);
    const live = JSON.stringify(await c.evaluate(`JSON.parse(localStorage.getItem('cardybara-bank-live-v1')||'{}')`));
    assert.ok(!/"tabId"|evidence/.test(live), 'no tab id or evidence reached the PWA');
    // Each card's drawer: balance, minimum, due date and statement date; the no-payment card shows its wording instead of a minimum.
    const drawer = async name => {
      await c.evaluate(`[...document.querySelectorAll('.page-wallet *')].find(e=>!e.children.length&&e.textContent.includes(${JSON.stringify(name)})).click()`);
      await c.until(`!!document.querySelector('.ant-drawer-open .card-drawer .card-key-numbers')`, name + ' drawer', 20000);
      // The data-source section holds every reading with its date (one section at a time: the sections share one open list).
      await c.evaluate(`document.querySelector('.ant-drawer-open .card-section-source .ant-collapse-header')?.click()`);
      await c.pause(600);
      return c.evaluate(`(()=>{const d=document.querySelector('.ant-drawer-open .card-drawer');const n=k=>d.querySelector('[data-number="'+k+'"]')?.innerText.replace(/\\s+/g,' ')||'';return {text:d.innerText,due:n('due'),minimum:n('minimum'),noPayment:d.querySelector('.card-no-payment')?.innerText||'',labels:[...d.querySelectorAll('.ant-descriptions-item-label')].map(e=>e.textContent)};})()`);
    };
    const closeDrawer = async () => { await c.evaluate(`document.querySelector('.ant-drawer-open .card-drawer .ant-drawer-close,.ant-drawer-open .ant-drawer-close')?.click()`); await c.pause(600); };
    const statementLabel = /账单日 · |帳單日 · |Statement date · /;
    const first = await drawer('Wallaby');
    assert.match(first.text, /1,234\.56/, 'the balance');
    assert.match(first.minimum, /35\.00/, 'the minimum');
    assert.match(first.due, /2030-12-19|Dec 19|12-19|12月19/, 'the due date: ' + first.due);
    assert.ok(first.labels.some(l => statementLabel.test(l)), 'a statement date row: ' + JSON.stringify(first.labels));
    assert.match(first.text, /2030-11-25|Nov 25|11-25|11月25/, 'the statement date');
    assert.equal(first.noPayment, '', 'a card with a minimum shows no no-payment notice');
    await closeDrawer();
    const second = await drawer('Dingo');
    assert.match(second.noPayment, /No payment due|无需还款|暂时毋须付款|無需還款/, 'the no-payment wording: ' + second.noPayment);
    assert.doesNotMatch(second.due, /2030/, 'no due date is invented for the no-payment card: ' + second.due);
    assert.ok(second.labels.some(l => statementLabel.test(l)), 'a statement date row on the second card: ' + JSON.stringify(second.labels));
    assert.match(second.text, /2030-11-26|Nov 26|11-26|11月26/, 'the statement date of the second card');
    await closeDrawer();
    targets.push(...(await c.browser('Target.getTargets')).targetInfos);
    assert.deepEqual(errors(c), [], 'no page errors');
  }, opts(env, {origin: APP_ORIGIN, connector: env.ext, onEvent: m => { if (m.method === 'Target.targetCreated') targets.push(m.params.targetInfo); }}));
  assert.ok(env.requests.some(r => r.startsWith('online.citi.com/')), 'the synthetic Citi page was read');
  assert.ok(env.requests.every(r => /^(cardybara\.dev|www\.citi\.com|online\.citi\.com)/.test(r)), 'no request beyond the PWA origin and the mapped Citi hosts: ' + env.requests.filter(r => !/^(cardybara\.dev|www\.citi\.com|online\.citi\.com)/.test(r)).join());
  const extensionPages = targets.filter(x => x.type !== 'service_worker' && x.url.startsWith('chrome-extension://'));
  assert.deepEqual(extensionPages.map(x => x.type + ' ' + x.url), [], 'no extension page was opened');
}

test('the PWA connects Citi US, reads the synthetic page through the connector and shows due date, statement date and no-payment wording', {skip, timeout: 300000}, async t => {
  await readCitiFromPwa(await setup(t), t);
});

test('negative control: the release-scoped PWA build offers no Citi US connect entry', {skip, timeout: 240000}, async t => {
  const env = await setup(t, {allBanks: false});
  await withPhone(async c => {
    await c.goto('/');
    await c.evaluate('location.hash="connections"');
    await c.until(connectorReady, 'the connector ready on the PWA connections page', 20000);
    await c.until(`${entryNames}.length>0`, 'the bank entries', 20000);
    const names = await c.evaluate(entryNames);
    assert.ok(names.some(n => n.includes('Chase')), 'Chase is offered: ' + names);
    assert.ok(!names.some(n => /Citi|花旗/.test(n)), 'no Citi US entry: ' + names);
    assert.equal(await c.evaluate(clickConnect('Citi')), false, 'no Citi US connect button');
    assert.deepEqual(errors(c), [], 'no page errors');
  }, opts(env, {origin: APP_ORIGIN, connector: env.ext}));
  assert.ok(!env.requests.some(r => CITI_HOSTS.some(h => r.startsWith(h))), 'no Citi page was requested');
});

// The mutation runs: the connector reads the same page with one Citi rule broken, and the PWA flow must notice.
for (const [name, mutate, fails] of [
  ['drops the statement closing label (no statementDate)', dropCitiClosing, /a statement date row: /],
  ['drops the due label (no due date)', async dir => {
    const file = join(dir, 'recipes-packaged.js'), rule = '"dueOn":"Payment due on"', text = await readFile(file, 'utf8');
    assert.equal(text.split(rule).length - 1, 1, 'the Citi due label is in the packaged recipe once');
    await writeFile(file, text.replace(rule, '"dueOn":"Due label dropped by the negative control"'));
  }, /the due date: /],
]) {
  test(`mutation: a connector that ${name} fails the PWA Citi flow`, {skip, timeout: 300000}, async t => {
    const env = await setup(t, {mutate});
    await assert.rejects(readCitiFromPwa(env, t), fails);
  });
}
