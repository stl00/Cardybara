// #1114 in real Chrome: the built PWA, served at its production origin (https://cardybara.dev, mapped to loopback), and the
// packaged connector (release/, unpacked) against the synthetic bank. The PWA starts a read through platform.collection, the
// connector opens and reads the bank page, and the PWA shows the fixture amounts. No extension page is ever opened.
// The package is the release ZIP with only a test `key` added to its manifest (generated at run time, so the test does not depend on release.json's
// connector key); the PWA is built with that key, so the id both sides derive is the one Chrome gives the extension.
// #1117: the PWA's own Connections page drives the whole flow: connect, stop a run, read, back to the bank tab and the problem
// report (which the connector builds; only its redacted structure crosses). A no-payment notice reaches the card as its wording.
// Negative controls: the same PWA without the connector, and the connector with the PWA on another origin, have no collection;
// on a desktop Chrome they show the install entry instead, and on a phone Settings says reading needs the computer's connector.
// Synthetic data only; no bank, no network beyond loopback. Runs in CI's `npm run test:web`, where release/ is built.
// CARDYBARA_BRIDGE_SHOTS=<dir> also saves screenshots of the Connections area (for a PR; synthetic values only).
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
import {INSTALL_GUIDE} from '../src/connectorInstall.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const RELEASE = join(root, 'release');
const required = process.env.npm_lifecycle_event === 'test:web';
const APP_HOST = new URL(APP_ORIGIN).hostname, BANK_HOST = 'secure.chase.com', OTHER_HOST = 'wallet.cardybara.test';
const DESKTOP = {width: 1280, height: 900};
const PLAIN_CARD = {internal: '300', tail: '9012', name: 'Synthetic Plain', balance: '$5.00', available: '$95.00', statement: '$3.00', points: '7', plain: true};
// Nothing billed and no due date printed: completely read (#1633).
const ZERO_CARD = {internal: '400', tail: '3456', name: 'Synthetic Zero', balance: '$6.00', available: '$94.00', statement: '$0.00', points: '8', plain: true};
const skip = (!required && !existsSync(RELEASE) && 'release/ is not built; npm run test:web runs this')
  // Under `npm run test:web` a missing Chrome fails the test instead of skipping it.
  || (!required && await findChrome().then(() => false, () => 'no Chrome on this machine'));

async function setup(t, {dev = false} = {}) {
  const work = await mkdtemp(join(tmpdir(), 'cardybara-bridge-'));
  t.after(() => rm(work, {recursive: true, force: true, maxRetries: 5, retryDelay: 200}));
  let ext, key = '';
  if (dev) {
    ext = join(work, 'connector');
    const r = spawnSync(process.execPath, [join(root, 'scripts/build-dev-extension.mjs'), '--no-wallet'], {cwd: root, encoding: 'utf8', env: {...process.env, CARDYBARA_DEV_EXTENSION_DIR: ext}});
    assert.equal(r.status, 0, r.stderr);
  } else {
    // The packaged connector, as released, with a test key: a fixed id without a production key.
    // The package this checkout builds, named by its product version (a local release/ may also hold older ones).
    const {zip, sums} = await locateZip(join(RELEASE, `cardybara-${productVersion()}.zip`));
    ext = await extractPackage(zip, sums, join(work, 'connector'));
    const manifest = JSON.parse(await readFile(join(ext, 'manifest.json'), 'utf8'));
    assert.deepEqual(manifest.externally_connectable, {matches: [APP_ORIGIN + '/*']}, 'the package answers the PWA origin only');
    key = generateKeyPairSync('rsa', {modulusLength: 2048}).publicKey.export({type: 'spki', format: 'der'}).toString('base64');
    await writeFile(join(ext, 'manifest.json'), JSON.stringify({...manifest, key}, null, 2));
  }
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
const hasConnections = `!!document.querySelector('.account-connection')`;
// The connector's ready answer has reached the wallet. The connect button shows as soon as the bridge exists, but a click
// before this opens the setup dialog instead of starting a read, so the tests wait for it before the first click.
const connectorReady = `!!document.querySelector('.page-connections .connection-indicator.ready')`;
const navHasConnections = `[...document.querySelectorAll('.ant-menu-item,.mobile-tab')].some(e=>/银行连接|銀行連接|Bank connections/.test(e.textContent))`;
// Clicks the visible button whose text includes `text` (inside `scope`), if there is one.
const clickButton = (text, scope = 'body') => `(()=>{const b=[...document.querySelectorAll(${JSON.stringify(scope + ' button')})].find(b=>b.offsetParent&&b.textContent.includes(${JSON.stringify(text)}));if(!b||b.disabled)return false;b.click();return true;})()`;
const buttonShown = text => `[...document.querySelectorAll('button')].some(b=>b.offsetParent&&b.textContent.includes(${JSON.stringify(text)}))`;
// Every button and link in the entry does something: none disabled, every link has a target.
const deadControls = scope => `[...document.querySelectorAll(${JSON.stringify(scope + ' button,' + scope + ' a')})].filter(e=>e.disabled||e.getAttribute('aria-disabled')==='true'||(e.tagName==='A'&&!e.getAttribute('href'))).map(e=>e.outerHTML.slice(0,80))`;
const shots = process.env.CARDYBARA_BRIDGE_SHOTS;
const shot = async (c, name) => { if (!shots) return; await c.pause(800); await c.shot(join(shots, name + '.png')); };
// #1225: the connector's status mark in the desktop header. null when there is none.
const markState = `(()=>{const m=document.querySelector('.app-header .connector-mark');return m&&m.offsetParent?m.dataset.status:null})()`;

const connectionsArea = `document.querySelector('.connector-entry,.connection-intro')?.scrollIntoView({block:'start',behavior:'instant'})`;

test('the PWA connects, stops, reads, shows the bank tab and makes a problem report through the packaged connector, with no extension page', {skip, timeout: 240000}, async t => {
  const env = await setup(t);
  const targets = [];
  await withPhone(async c => {
    assert.equal(c.connectorId, idFromKey(env.key), 'the id the web build derived is the one Chrome gave the extension');
    await c.browser('Target.setDiscoverTargets', {discover: true});
    await c.goto('/');
    assert.equal(await c.evaluate('location.origin'), APP_ORIGIN);
    const pwaTarget = async () => (await c.browser('Target.getTargets')).targetInfos.find(x => x.type === 'page' && x.url.startsWith(APP_ORIGIN)).targetId;
    const bankTargets = async () => (await c.browser('Target.getTargets')).targetInfos.filter(x => x.type === 'page' && new URL(x.url || 'about:blank').hostname === BANK_HOST);
    const attachBank = async () => {
      let bank;
      for (let i = 0; i < 200 && !bank; i++) { bank = (await bankTargets()).at(-1); if (!bank) await c.pause(100); }
      assert.ok(bank, 'the connector opened the bank tab');
      const {sessionId} = await c.browser('Target.attachToTarget', {targetId: bank.targetId, flatten: true});
      return async expression => (await c.browser('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true}, sessionId)).result.value;
    };
    const waitOnBank = async (onBank, expression, what) => { for (let i = 0; i < 200; i++) { if (await onBank(expression)) return; await c.pause(100); } assert.fail('timed out on the bank page waiting for ' + what); };
    // platform.collection exists: the connections page shows the bank cards, and Chase connects from it.
    await c.evaluate('location.hash="connections"');
    await c.until(connectorReady, 'the connector ready on the PWA connections page', 20000);
    await c.until(clickConnect, 'the Chase connect button on the PWA connections page', 20000);
    // The connector opens the bank; the synthetic page asks for a sign-in, which the owner would do.
    let onBank = await attachBank();
    await waitOnBank(onBank, '!!document.getElementById("sign-in")', 'the sign-in form');
    await waitOnBank(onBank, '!!document.getElementById("cardybara-bank-guide")', 'the guide');
    // Stop: the PWA's own stop button cancels the run while the bank waits for the sign-in.
    await c.until(clickButton('停止本轮刷新'), 'the stop button on the PWA', 20000);
    await c.until(`!(${buttonShown('停止本轮刷新')})&&document.querySelector('.page-connections')?.innerText.includes('已取消')`, 'the run stopped, shown as cancelled', 20000);
    // Connect again; the owner signs in this time.
    await c.until(clickConnect, 'the Chase connect button again', 20000);
    onBank = await attachBank();
    await waitOnBank(onBank, '!!document.getElementById("cardybara-bank-guide")', 'the guide of the second run');
    // Two more cards without payment wording. One has an amount billed: its bill stays incomplete, so a report is offered.
    // The other has a zero statement: nothing is left to read (#1633).
    await onBank(`cards.push(${JSON.stringify(PLAIN_CARD)},${JSON.stringify(ZERO_CARD)});sessionStorage.setItem('synthetic-cards',JSON.stringify(cards))`);
    await waitOnBank(onBank, `(()=>{const b=document.getElementById("sign-in");if(b)b.click();return sessionStorage.getItem('synthetic-signed-in')==='1';})()`, 'the sign-in');
    // The readings reach the PWA's own wallet through the bridge: the fixture amounts are on its wallet page.
    await c.browser('Target.activateTarget', {targetId: await pwaTarget()});
    await c.evaluate('location.hash="wallet"');
    await c.until(`document.body.innerText.includes('1,234.56')&&document.body.innerText.includes('67.89')`, 'the fixture amounts on the PWA wallet', 60000);
    // They are in the PWA's local store (signed out), where account sync would carry them on.
    const live = await c.evaluate(`JSON.parse(localStorage.getItem('cardybara-bank-live-v1')||'{}')`);
    const stored = JSON.stringify(live);
    assert.ok(stored.includes('1234.56'), 'the live store holds the reading: ' + stored.slice(0, 300));
    assert.ok(!/"tabId"|evidence/.test(stored), 'no tab id or evidence reached the PWA');
    assert.equal(live.Chase?.hasTab, true, 'only whether the bank tab is there');
    // The card whose page says no payment is due shows that notice (#1117: checked by the connector, sent as its wording).
    await c.evaluate(`[...document.querySelectorAll('.page-wallet *')].find(e=>!e.children.length&&e.textContent.includes('Synthetic Cash')).click()`);
    await c.until(`!!document.querySelector('.ant-drawer-open .card-drawer .card-no-payment')`, 'the no-payment notice on the card', 20000);
    await c.evaluate(`document.querySelector('.ant-drawer-open .card-drawer .ant-drawer-close')?.click()`);
    // Back to the bank tab: the PWA asks, the connector brings forward the tab it holds.
    await c.evaluate('location.hash="connections"');
    await c.until(buttonShown('返回银行页面'), 'the back-to-bank button', 20000);
    // Headless Chrome shows every tab as visible, so which tab is in front is asked of the connector's own worker.
    const worker = (await c.browser('Target.getTargets')).targetInfos.find(x => x.type === 'service_worker' && x.url.startsWith(`chrome-extension://${c.connectorId}/`));
    assert.ok(worker, 'the connector worker is running');
    const {sessionId: workerSession} = await c.browser('Target.attachToTarget', {targetId: worker.targetId, flatten: true});
    const activeHost = async () => (await c.browser('Runtime.evaluate', {expression: `chrome.tabs.query({active:true}).then(t=>t.map(x=>x.url?new URL(x.url).hostname:'another tab').join())`, awaitPromise: true, returnByValue: true}, workerSession)).result.value;
    await c.browser('Target.activateTarget', {targetId: await pwaTarget()});
    // (The connector sees only the bank tab's address: its host permissions do not cover the PWA's.)
    for (let i = 0; i < 50 && await activeHost() === BANK_HOST; i++) await c.pause(100);
    assert.notEqual(await activeHost(), BANK_HOST, 'the PWA is in front, the bank tab behind it');
    await shot(c, 'desktop-connector-present');
    await c.until(clickButton('返回银行页面'), 'a click on back-to-bank');
    for (let i = 0; i < 100 && await activeHost() !== BANK_HOST; i++) await c.pause(100);
    assert.equal(await activeHost(), BANK_HOST, 'the connector brought the bank tab to the front');
    // The problem report: the connector holds the page structure and builds it; the PWA shows it for the person to save.
    await c.browser('Target.activateTarget', {targetId: await pwaTarget()});
    // The report is offered once the run is over; reading four cards one by one takes longer than 20 seconds on a busy machine.
    await c.until(`!(${buttonShown('停止本轮刷新')})`, 'the read to finish', 120000);
    const cardRow = name => c.evaluate(`[...document.querySelectorAll('.bank-card-coverage>*')].find(e=>e.textContent.includes(${JSON.stringify(name)}))?.textContent||''`);
    assert.match(await cardRow('Synthetic Zero'), /银行没有显示还款日.*余额与账单 ✓/);
    assert.match(await cardRow('Synthetic Plain'), /余额与账单 · 待补齐/);
    await c.until(clickButton('生成问题报告'), 'the problem report button', 20000);
    await c.until(`document.querySelector('.problem-report-json')?.textContent.includes('cardybara-problem-report')`, 'the report preview', 20000);
    const shown = JSON.parse(await c.evaluate(`document.querySelector('.problem-report-json').textContent`));
    assert.equal(shown.bank, 'Chase');
    assert.ok(shown.structure?.rows?.length > 0, 'the page structure came from the connector: ' + JSON.stringify(shown).slice(0, 300));
    // Only the billed card without payment wording misses fields, each with a reason; the complete cards miss nothing (#1617).
    const gaps = shown.cards.filter(x => Object.values(x.fields).includes('missing'));
    assert.equal(shown.cards.length, 4);
    assert.deepEqual(shown.cards.filter(x => Object.values(x.fields).includes('not_shown')).map(x => x.fields), [{balance: 'read', statement: 'read', minimum: 'not_shown', due: 'not_shown'}]);
    assert.equal(gaps.length, 1, JSON.stringify(shown.cards));
    assert.ok(Object.entries(gaps[0].fields).every(([k, v]) => v !== 'missing' || gaps[0].reasons?.[k]), JSON.stringify(gaps));
    const report = JSON.stringify(shown);
    for (const never of ['1,234.56', '1234', '67.89', '5678', 'Synthetic Rewards', 'Synthetic Cash', 'Synthetic Plain', '9012', 'Synthetic Zero', '3456', 'secure.chase.com', 'evidence', 'tabId']) assert.ok(!report.includes(never), never + ' in the report');
    assert.match(await c.evaluate(`document.querySelector('.ant-modal-wrap:not([style*="display: none"]) .ant-modal-body')?.innerText||''`), /不会自动发送/);
    // Headless Chrome stops a hidden tab's animations, so the dialog could never finish closing: the person is looking at the PWA here.
    await c.browser('Target.activateTarget', {targetId: await pwaTarget()});
    // Closed without saving: the report stays in this page and is gone with the preview.
    await c.evaluate(`document.querySelector('.ant-modal-wrap .ant-modal-close').click()`);
    await c.until(`!document.querySelector('.problem-report-json')||!document.querySelector('.problem-report-json').offsetParent`, 'the preview closed without saving', 20000);
    targets.push(...(await c.browser('Target.getTargets')).targetInfos);
    assert.deepEqual(c.errors.filter(e => !/favicon|ERR_NAME_NOT_RESOLVED|net::/.test(e)), [], 'no page errors');
  }, opts(env, {origin: APP_ORIGIN, connector: env.ext, onEvent: m => { if (m.method === 'Target.targetCreated') targets.push(m.params.targetInfo); }}));
  assert.ok(env.requests.some(r => r.startsWith(BANK_HOST)), 'the synthetic bank was read');
  const extensionPages = targets.filter(x => x.type !== 'service_worker' && x.url.startsWith('chrome-extension://'));
  assert.deepEqual(extensionPages.map(x => x.type + ' ' + x.url), [], 'no extension page was opened');
});

// #1165: the local dev build, loaded unpacked with the key it was built with (release.json devConnectorKey, no test key), and
// the PWA built as deployed. Chrome gives it the second id the PWA knows; the release connector is not installed.
test('the PWA finds the unpacked dev build by its own id and starts a read through it', {skip, timeout: 240000}, async t => {
  const env = await setup(t, {dev: true});
  await withPhone(async c => {
    const release = JSON.parse(await readFile(join(root, 'release.json'), 'utf8'));
    assert.equal(c.connectorId, idFromKey(release.devConnectorKey), 'Chrome gave the dev build the id of release.json devConnectorKey');
    await c.goto('/');
    await c.evaluate('location.hash="connections"');
    await c.until(connectorReady, 'the dev connector ready on the PWA connections page', 30000);
    await c.until(clickConnect, 'the Chase connect button on the PWA connections page', 30000);
    for (let i = 0; i < 300 && !env.requests.some(r => r.startsWith(BANK_HOST)); i++) await c.pause(100);
    if (!env.requests.some(r => r.startsWith(BANK_HOST))) {
      // What the page and the dev worker saw, so a failure on CI says why (synthetic data only).
      const page = await c.evaluate(`document.querySelector('.page-connections')?.innerText.slice(0,600)||''`).catch(e => String(e));
      const worker = (await c.browser('Target.getTargets')).targetInfos.filter(x => x.url.startsWith(`chrome-extension://${c.connectorId}/`));
      let stored = '';
      const sw = worker.find(x => x.type === 'service_worker');
      if (sw) { const {sessionId} = await c.browser('Target.attachToTarget', {targetId: sw.targetId, flatten: true}); stored = (await c.browser('Runtime.evaluate', {expression: `chrome.storage.local.get(null).then(s=>JSON.stringify(s).slice(0,1500))`, awaitPromise: true, returnByValue: true}, sessionId)).result.value; }
      assert.fail('the dev build opened the synthetic bank; page: ' + JSON.stringify(page) + '; targets: ' + JSON.stringify(worker.map(x => x.type + ' ' + x.url)) + '; storage: ' + stored + '; requests: ' + JSON.stringify(env.requests.slice(-10)) + '; errors: ' + JSON.stringify(c.errors.slice(-5)));
    }
    await c.until(clickButton('停止本轮刷新'), 'the stop button on the PWA', 20000);
    await c.until(`!(${buttonShown('停止本轮刷新')})`, 'the run stopped', 20000);
  }, opts(env, {origin: APP_ORIGIN, connector: env.ext}));
});

test('with the connector, every desktop page shows the connected mark; it opens Connections, which lists what the connector reads', {skip, timeout: 180000}, async t => {
  const env = await setup(t);
  await withPhone(async c => {
    await c.goto('/');
    await c.until(`!!document.querySelector('.app-header .connector-mark.connected')`, 'the connected mark', 30000);
    for (const page of ['overview', 'wallet', 'advisor', 'settings']) {
      await c.evaluate(`location.hash=${JSON.stringify(page)}`);
      await c.until(`location.hash==='#${page}'&&!!document.querySelector('.app-content.page-${page}')`, page + ' page', 20000);
      assert.equal(await c.evaluate(markState), 'connected', page + ': the mark says connected');
    }
    await c.evaluate(`document.querySelector('.app-header .connector-mark').click()`);
    await c.until(connectorReady, 'the mark opens Connections', 20000);
    assert.equal(await c.evaluate(`document.querySelector('.page-connections').innerText.includes('插件已连接')`), true);
    const reads = await c.evaluate(`Object.fromEntries([...document.querySelectorAll('.page-connections .connector-reads-row')].map(r=>[r.dataset.read,r.dataset.on]))`);
    assert.deepEqual(reads, {statement: 'yes', points: 'yes', offers: 'no'}, 'offers read "not yet" on this build');
    assert.match(await c.evaluate(`document.querySelector('.page-connections .connector-reads').innerText`), /暂未支持/, 'offers read "not yet"; the read-only note sits behind the info tip');
    assert.doesNotMatch(await c.evaluate(`document.querySelector('.page-connections').innerText`), /扩展|连接器/, 'one word: 插件');
    await shot(c, 'desktop-connector-mark');
    assert.deepEqual(c.errors.filter(e => !/favicon|ERR_NAME_NOT_RESOLVED|net::/.test(e)), [], 'no page errors');
  }, opts(env, {origin: APP_ORIGIN, connector: env.ext}));
});

test('negative controls: no connector, or the PWA on another origin, leave collection absent and show the install entry', {skip, timeout: 180000}, async t => {
  const env = await setup(t);
  const installEntry = async (c, what) => {
    await c.goto('/');
    await c.until(`!!document.querySelector('.ant-layout')`, 'the wallet', 20000);
    assert.equal(await c.evaluate(`typeof chrome==='object'&&!!chrome.runtime?.connect`), false);
    // Desktop Chrome could have the connector: the Connections page is there, with one entry saying how to get it.
    assert.equal(await c.evaluate(navHasConnections), true, what + ': Connections in the menu');
    // #1225: the header says the connector is not connected, and the mark opens the install entry.
    assert.equal(await c.evaluate(markState), 'none', what + ': not-connected mark');
    await c.evaluate(`document.querySelector('.app-header .connector-mark').click()`);
    await c.until(`location.hash==='#connections'`, what + ': the mark opens Connections', 20000);
    await c.evaluate('location.hash="connections"');
    await c.until(`!!document.querySelector('.page-connections .connector-install')`, what + ': the install entry', 20000);
    assert.equal(await c.evaluate(hasConnections), false, what + ': no bank connections without the connector');
    assert.equal(await c.evaluate(`document.querySelectorAll('.page-connections .connector-entry').length`), 1, 'one entry');
    const entry = await c.evaluate(`document.querySelector('.connector-install').innerText`);
    assert.match(entry, /卡疲扒拉插件装在电脑版 Chrome 里/); assert.match(entry, /余额、账单金额、最低还款、还款日和积分/); assert.match(entry, /只读/); assert.match(entry, /还没有应用商店版本/);
    assert.equal(await c.evaluate(`document.querySelector('.connector-install a.connector-install-guide').href`), INSTALL_GUIDE, 'the install guide, no store URL');
    assert.equal(await c.evaluate(`document.querySelector('.connector-install a.connector-install-guide').target`), '_blank');
    assert.deepEqual(await c.evaluate(deadControls('.connector-entry')), [], 'no dead or disabled control');
    // Nothing on the page starts a bank read: no connect or refresh button anywhere.
    for (const word of ['连接银行', '刷新银行', '刷新全部银行', '停止本轮刷新']) assert.equal(await c.evaluate(buttonShown(word)), false, word);
    await shot(c, what === 'no connector' ? 'desktop-connector-absent' : 'desktop-other-origin');
    // "Installed, reload" reloads the page (where web.connect asks the connector again).
    await c.evaluate('window.__beforeReload=1');
    assert.equal(await c.evaluate(clickButton('已安装，重新载入', '.connector-install')), true);
    await c.until(`window.__beforeReload===undefined&&!!document.querySelector('.connector-install')`, what + ': the reloaded page', 20000);
    assert.deepEqual(c.errors.filter(e => !/favicon|ERR_NAME_NOT_RESOLVED|net::/.test(e)), [], 'no page errors');
  };
  // The same PWA build with no extension installed: no bridge, no bank read, the install entry.
  await withPhone(c => installEntry(c, 'no connector'), opts(env, {origin: APP_ORIGIN}));
  // The connector installed, the PWA on an origin it does not list: Chrome offers the page no bridge.
  await withPhone(c => installEntry(c, 'another origin'), opts(env, {origin: 'https://' + OTHER_HOST, connector: env.ext}));
  assert.ok(!env.requests.some(r => r.startsWith(BANK_HOST)), 'no bank page was requested');
});

test('on a phone, Settings says bank reading needs the connector on a computer, beside Plaid, and there is no Connections page', {skip, timeout: 120000}, async t => {
  const env = await setup(t);
  await withPhone(async c => {
    // A phone's Chrome: client hints say mobile, so this browser cannot have the connector.
    await c.page('Emulation.setUserAgentOverride', {userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
      userAgentMetadata: {brands: [{brand: 'Google Chrome', version: '131'}, {brand: 'Chromium', version: '131'}], platform: 'Android', platformVersion: '14', architecture: '', model: 'Pixel 8', mobile: true}});
    await c.goto('/');
    await c.until(`!!document.querySelector('.mobile-tabbar')`, 'the phone wallet', 20000);
    assert.equal(await c.evaluate('navigator.userAgentData.mobile'), true);
    await c.evaluate('location.hash="connections"'); await c.pause(800);
    assert.equal(await c.evaluate(`!!document.querySelector('.page-connections')`), false, 'no Connections page on a phone');
    assert.equal(await c.evaluate(`!!document.querySelector('.connector-mark')`), false, 'no connector mark on a phone');
    await c.evaluate('location.hash="settings"');
    await c.until(`!!document.querySelector('.page-settings .connector-desktop-hint')`, 'the desktop hint in Settings', 20000);
    const hint = await c.evaluate(`document.querySelector('.connector-desktop-hint').innerText`);
    assert.match(hint, /读取银行页面需要电脑上的插件/); assert.match(hint, /只读取余额、账单金额、最低还款、还款日和积分/);
    assert.doesNotMatch(hint, /Chrome/, 'the phone hint names no browser product');
    // Beside Plaid, when this build offers Plaid: the hint is the next card after it.
    const plaid = await c.evaluate(`(()=>{const p=document.querySelector('.page-settings .plaid-cards');if(!p)return null;return p.nextElementSibling?.classList.contains('connector-desktop-hint');})()`);
    if (plaid !== null) assert.equal(plaid, true, 'the hint follows the Plaid entry');
    assert.equal(await c.evaluate(`document.querySelector('.connector-desktop-hint a.connector-install-guide').href`), INSTALL_GUIDE);
    assert.deepEqual(await c.evaluate(deadControls('.connector-entry')), [], 'no dead or disabled control');
    assert.equal(await c.evaluate(`document.querySelectorAll('.connector-desktop-hint button').length`), 0, 'no button: there is nothing to do on the phone');
    await c.evaluate(`document.querySelector('.connector-desktop-hint').scrollIntoView({block:'center',behavior:'instant'})`); await c.pause(300);
    const audit = await c.audit();
    assert.deepEqual(audit.overflow.filter(o => /connector/.test(o)), [], 'the hint fits the phone screen');
    await shot(c, 'phone-settings-hint');
    assert.deepEqual(c.errors.filter(e => !/favicon|ERR_NAME_NOT_RESOLVED|net::/.test(e)), [], 'no page errors');
  }, {dir: env.web, args: env.args, origin: APP_ORIGIN, init: `localStorage.setItem(${JSON.stringify(GUIDE_KEY)},'1')`});
  assert.ok(!env.requests.some(r => r.startsWith(BANK_HOST)), 'no bank page was requested');
});
