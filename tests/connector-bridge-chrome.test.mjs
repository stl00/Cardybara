// #1114 in real Chrome: the built PWA, served at its production origin (https://cardybara.dev, mapped to loopback), and the
// packaged connector (release/, unpacked) against the synthetic bank. The PWA starts a read through platform.collection, the
// connector opens and reads the bank page, and the PWA shows the fixture amounts. No extension page is ever opened.
// The package is the release ZIP with only a test `key` added to its manifest (generated at run time, so the test does not depend on release.json's
// connector key); the PWA is built with that key, so the id both sides derive is the one Chrome gives the extension.
// Negative controls: the same PWA without the connector, and the connector with the PWA on another origin, have no collection.
// Synthetic data only; no bank, no network beyond loopback. Runs in CI's `npm run test:web`, where release/ is built.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync, execFileSync} from 'node:child_process';
import {createHash, createPublicKey, generateKeyPairSync} from 'node:crypto';
import {existsSync} from 'node:fs';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:https';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {withPhone} from './helpers/mobile-chrome.mjs';
import {staticHandler} from '../scripts/web-chrome.mjs';
import {locateZip, extractPackage} from '../scripts/e2e-extension.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {idFromKey} from '../scripts/connector-id.mjs';
import {productVersion} from '../scripts/version.mjs';
import {APP_ORIGIN} from '../src/extensionSignIn.js';
import {GUIDE_KEY} from '../src/webFirstLaunch.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const RELEASE = join(root, 'release');
const required = process.env.npm_lifecycle_event === 'test:web';
const APP_HOST = new URL(APP_ORIGIN).hostname, BANK_HOST = 'secure.chase.com', OTHER_HOST = 'wallet.cardybara.test';
const DESKTOP = {width: 1280, height: 900};
const skip = (!required && !existsSync(RELEASE) && 'release/ is not built; npm run test:web runs this')
  // Under `npm run test:web` a missing Chrome fails the test instead of skipping it.
  || (!required && await findChrome().then(() => false, () => 'no Chrome on this machine'));

async function setup(t) {
  const work = await mkdtemp(join(tmpdir(), 'cardybara-bridge-'));
  t.after(() => rm(work, {recursive: true, force: true, maxRetries: 5, retryDelay: 200}));
  // The packaged connector, as released, with a test key: a fixed id without a production key.
  // The package this checkout builds, named by its product version (a local release/ may also hold older ones).
  const {zip, sums} = await locateZip(join(RELEASE, `cardybara-${productVersion()}.zip`));
  const ext = await extractPackage(zip, sums, join(work, 'connector'));
  const manifest = JSON.parse(await readFile(join(ext, 'manifest.json'), 'utf8'));
  assert.deepEqual(manifest.externally_connectable, {matches: [APP_ORIGIN + '/*']}, 'the package answers the PWA origin only');
  const key = generateKeyPairSync('rsa', {modulusLength: 2048}).publicKey.export({type: 'spki', format: 'der'}).toString('base64');
  await writeFile(join(ext, 'manifest.json'), JSON.stringify({...manifest, key}, null, 2));
  // The PWA, built as `npm run build:web` builds it, with the connector key of this test.
  const web = join(work, 'web');
  const built = spawnSync(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'build', '--mode', 'web', '--outDir', web, '--emptyOutDir', '--bypass-lock', '--logLevel', 'error'], {cwd: root, encoding: 'utf8', env: {...process.env, CARDYBARA_CONNECTOR_KEY: key, CARDYBARA_CONNECTOR_ID: ''}});
  assert.equal(built.status, 0, built.stderr);
  // One HTTPS server for the PWA's origin, another web origin and the synthetic bank, routed by Host.
  const certKey = join(work, 'key.pem'), cert = join(work, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', certKey, '-out', cert, '-days', '1', '-subj', '/CN=' + APP_HOST, '-addext', `subjectAltName=DNS:${APP_HOST},DNS:${OTHER_HOST},DNS:${BANK_HOST}`], {stdio: 'ignore'});
  const app = await staticHandler(web), bankPage = await readFile(join(root, 'tests/fixtures/synthetic-bank.html'));
  const requests = [];
  const server = createServer({key: await readFile(certKey), cert: await readFile(cert)}, (req, res) => {
    const host = (req.headers.host || '').split(':')[0];
    requests.push(host + req.url);
    if (host === APP_HOST || host === OTHER_HOST) return app(req, res);
    if (host === BANK_HOST && req.url !== '/favicon.ico') return res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store'}).end(bankPage);
    res.writeHead(404).end();
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => { server.close(r); server.closeAllConnections(); }));
  const spki = createHash('sha256').update(createPublicKey(await readFile(cert)).export({type: 'spki', format: 'der'})).digest('base64');
  const port = server.address().port;
  const args = [`--host-rules=MAP ${APP_HOST} 127.0.0.1:${port}, MAP ${OTHER_HOST} 127.0.0.1:${port}, MAP ${BANK_HOST} 127.0.0.1:${port}, MAP * ~NOTFOUND`, '--ignore-certificate-errors-spki-list=' + spki];
  return {ext, web, key, args, requests};
}

const opts = (env, extra) => ({dir: env.web, args: env.args, viewport: DESKTOP, mobile: false, init: `localStorage.setItem(${JSON.stringify(GUIDE_KEY)},'1')`, ...extra});
const bankWords = `['连接银行','連接銀行','Connect bank']`;
// The wallet's own Chase connect button on its connections page, which exists only with collection.
const clickConnect = `(()=>{const want=${bankWords};const card=[...document.querySelectorAll('.account-connection')].find(c=>c.querySelector('.ant-card-head')?.textContent.includes('Chase'));const b=card&&[...card.querySelectorAll('button')].find(b=>want.includes(b.textContent.trim()));if(!b)return false;b.click();return true;})()`;
const hasConnections = `!!document.querySelector('.account-connection')||[...document.querySelectorAll('.ant-menu-item,.mobile-tab')].some(e=>/银行连接|銀行連接|Bank connections/.test(e.textContent))`;

test('the PWA reads the synthetic bank through the packaged connector, with no extension page', {skip, timeout: 180000}, async t => {
  const env = await setup(t);
  const targets = [];
  await withPhone(async c => {
    assert.equal(c.connectorId, idFromKey(env.key), 'the id the web build derived is the one Chrome gave the extension');
    await c.browser('Target.setDiscoverTargets', {discover: true});
    await c.goto('/');
    assert.equal(await c.evaluate('location.origin'), APP_ORIGIN);
    // platform.collection exists: the connections page shows the bank cards, and Chase connects from it.
    await c.evaluate('location.hash="connections"');
    await c.until(clickConnect, 'the Chase connect button on the PWA connections page', 20000);
    // The connector opens the bank; the synthetic page asks for a sign-in, which the owner would do.
    let bank;
    for (let i = 0; i < 200 && !bank; i++) { bank = (await c.browser('Target.getTargets')).targetInfos.find(x => x.type === 'page' && new URL(x.url || 'about:blank').hostname === BANK_HOST); if (!bank) await c.pause(100); }
    assert.ok(bank, 'the connector opened the bank tab');
    const {sessionId} = await c.browser('Target.attachToTarget', {targetId: bank.targetId, flatten: true});
    const onBank = async expression => (await c.browser('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true}, sessionId)).result.value;
    for (let i = 0; i < 200 && !await onBank('!!document.getElementById("sign-in")'); i++) await c.pause(100);
    for (let i = 0; i < 200 && !await onBank('!!document.getElementById("cardybara-bank-guide")'); i++) await c.pause(100);
    assert.equal(await onBank('!!document.getElementById("cardybara-bank-guide")'), true, 'the connector shows its guide on the bank page');
    await onBank('document.getElementById("sign-in").click()');
    // The readings reach the PWA's own wallet through the bridge: the fixture amounts are on its wallet page.
    await c.browser('Target.activateTarget', {targetId: (await c.browser('Target.getTargets')).targetInfos.find(x => x.type === 'page' && x.url.startsWith(APP_ORIGIN)).targetId});
    await c.evaluate('location.hash="wallet"');
    await c.until(`document.body.innerText.includes('1,234.56')&&document.body.innerText.includes('67.89')`, 'the fixture amounts on the PWA wallet', 60000);
    // They are in the PWA's local store (signed out), where account sync would carry them on.
    const live = await c.evaluate(`JSON.parse(localStorage.getItem('cardybara-bank-live-v1')||'{}')`);
    const stored = JSON.stringify(live);
    assert.ok(stored.includes('1234.56'), 'the live store holds the reading: ' + stored.slice(0, 300));
    assert.ok(!/"tabId"|evidence/.test(stored), 'no tab id or evidence reached the PWA');
    targets.push(...(await c.browser('Target.getTargets')).targetInfos);
    assert.deepEqual(c.errors.filter(e => !/favicon|ERR_NAME_NOT_RESOLVED|net::/.test(e)), [], 'no page errors');
  }, opts(env, {origin: APP_ORIGIN, connector: env.ext, onEvent: m => { if (m.method === 'Target.targetCreated') targets.push(m.params.targetInfo); }}));
  assert.ok(env.requests.some(r => r.startsWith(BANK_HOST)), 'the synthetic bank was read');
  const extensionPages = targets.filter(x => x.type !== 'service_worker' && x.url.startsWith('chrome-extension://'));
  assert.deepEqual(extensionPages.map(x => x.type + ' ' + x.url), [], 'no extension page was opened');
});

test('negative controls: no connector, or the PWA on another origin, leave collection absent', {skip, timeout: 180000}, async t => {
  const env = await setup(t);
  // The same PWA build with no extension installed: no bridge, no connections page, no bank read.
  await withPhone(async c => {
    await c.goto('/');
    await c.until(`!!document.querySelector('.ant-layout')`, 'the wallet', 20000);
    assert.equal(await c.evaluate(`typeof chrome==='object'&&!!chrome.runtime?.connect`), false);
    await c.evaluate('location.hash="connections"');await c.pause(1500);
    assert.equal(await c.evaluate(hasConnections), false, 'no connections page without the connector');
  }, opts(env, {origin: APP_ORIGIN}));
  // The connector installed, the PWA on an origin it does not list: Chrome offers the page no bridge.
  await withPhone(async c => {
    await c.goto('/');
    await c.until(`!!document.querySelector('.ant-layout')`, 'the wallet', 20000);
    assert.equal(await c.evaluate(`typeof chrome==='object'&&!!chrome.runtime?.connect`), false);
    await c.evaluate('location.hash="connections"');await c.pause(1500);
    assert.equal(await c.evaluate(hasConnections), false, 'no connections page on another origin');
  }, opts(env, {origin: 'https://' + OTHER_HOST, connector: env.ext}));
  assert.ok(!env.requests.some(r => r.startsWith(BANK_HOST)), 'no bank page was requested');
});
