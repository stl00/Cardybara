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
// #1284: an expired Citi session (the synthetic page signs out and reloads, as expireBankSession does for the packaged-extension E2E)
// sends the PWA back to needs-login with both cards' readings and read dates kept, and a sign-in lets the next read finish.
// Synthetic data only; real Citi reads stay not_run (they need the owner's login). Runs in CI's `npm run test:web`.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync, execFileSync} from 'node:child_process';
import {createHash, createPublicKey, generateKeyPairSync} from 'node:crypto';
import {mkdtemp, readdir, readFile, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:https';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {withPhone} from './helpers/mobile-chrome.mjs';
import {staticHandler} from '../scripts/web-chrome.mjs';
import {dropCitiClosing, expireBankSession, CITI_HOSTS, CITI_LOGIN_PHASES, citiRewardsProblem, findGuide, stubGuideOn} from '../scripts/e2e-extension.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {reportProblems} from '../extension-next/bridge.js';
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
async function setup(t, {mutate, allBanks = true, cards = CARDS} = {}) {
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
    .replace('<body>', `<body><script>if(!sessionStorage.getItem('synthetic-cards'))sessionStorage.setItem('synthetic-cards',${JSON.stringify(JSON.stringify(cards))});</script>`);
  assert.ok(fixture.includes('<body><script>if(!sessionStorage') && fixture.includes(cards[1].name), 'the fixture carries the cards');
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
const clickButton = text => `(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.offsetParent&&b.textContent.includes(${JSON.stringify(text)}));if(!b||b.disabled)return false;b.click();return true;})()`;
// The reading guide the connector draws on a bank page sits in a closed shadow root; the debugging protocol reaches it with pierce.
// Returns {phase, stop} for the guide on the page behind `sessionId`, or null when the guide or its stop button is missing.
async function guideOn(c, sessionId) {
  const found = findGuide((await c.browser('DOM.getDocument', {depth: -1, pierce: true}, sessionId)).root);
  if (!found) return null;
  const phase = await c.browser('DOM.resolveNode', {backendNodeId: found.phase.backendNodeId}, sessionId);
  const text = await c.browser('Runtime.callFunctionOn', {objectId: phase.object.objectId, functionDeclaration: 'function(){return this.textContent}', returnByValue: true}, sessionId);
  return {phase: text.result.value || '', stop: found.stop.backendNodeId};
}
// The three languages' words for the reward tag and its not-collected note, from the PWA's own dictionary.
const REWARD_WORDS = {reward: ['积分', '積分', 'Points'], notCollected: ['此版本不采集', '此版本不採集', 'Not collected in this version']};
const citiConnection = `(()=>{const c=[...document.querySelectorAll('.account-connection')].find(c=>c.querySelector('.ant-card-head')?.textContent.includes('Citi'));if(!c||!c.querySelector('.bank-card-coverage'))return null;const text=s=>[...c.querySelectorAll(s)].map(t=>t.innerText.trim());return {bank:text('.bank-section-progress .ant-tag'),cards:text('.bank-card-coverage .ant-tag')};})()`;
const buttonShown = text => `[...document.querySelectorAll('button')].some(b=>b.offsetParent&&b.textContent.includes(${JSON.stringify(text)}))`;
const errors = c => c.errors.filter(e => !/favicon|ERR_NAME_NOT_RESOLVED|net::/.test(e));

// A card's drawer on the PWA wallet: balance, minimum, due date and statement date, with the data-source section open.
async function openDrawer(c, name) {
  await c.evaluate(`[...document.querySelectorAll('.page-wallet *')].find(e=>!e.children.length&&e.textContent.includes(${JSON.stringify(name)})).click()`);
  await c.until(`!!document.querySelector('.ant-drawer-open .card-drawer .card-key-numbers')`, name + ' drawer', 20000);
  await c.evaluate(`document.querySelector('.ant-drawer-open .card-section-source .ant-collapse-header')?.click()`);
  await c.pause(600);
  return c.evaluate(`(()=>{const d=document.querySelector('.ant-drawer-open .card-drawer');const n=k=>d.querySelector('[data-number="'+k+'"]')?.innerText.replace(/\\s+/g,' ')||'';return {text:d.innerText,due:n('due'),minimum:n('minimum'),noPayment:d.querySelector('.card-no-payment')?.innerText||'',labels:[...d.querySelectorAll('.ant-descriptions-item-label')].map(e=>e.textContent)};})()`);
}
async function closeDrawer(c) { await c.evaluate(`document.querySelector('.ant-drawer-open .card-drawer .ant-drawer-close,.ant-drawer-open .ant-drawer-close')?.click()`); await c.pause(600); }

// Connects Citi US from the PWA, signs in on the synthetic page as the owner would, and checks each card in the wallet.
// The connector's own worker reports the manifest the browser loaded (not the file on disk): both Citi hosts must be in its host permissions.
async function assertCitiHostPermissions(c) {
  let worker;
  for (let i = 0; i < 100 && !worker; i++) { worker = (await c.browser('Target.getTargets')).targetInfos.find(x => x.type === 'service_worker' && x.url.startsWith(`chrome-extension://${c.connectorId}/`)); if (!worker) await c.pause(100); }
  assert.ok(worker, 'the connector worker is running');
  const {sessionId} = await c.browser('Target.attachToTarget', {targetId: worker.targetId, flatten: true});
  const hosts = (await c.browser('Runtime.evaluate', {expression: 'chrome.runtime.getManifest().host_permissions', returnByValue: true}, sessionId)).result.value || [];
  await c.browser('Target.detachFromTarget', {sessionId}).catch(() => {});
  for (const h of CITI_HOSTS) assert.ok(hosts.includes(`https://${h}/*`), `no host permission for https://${h}/* in the installed connector`);
}
// The stop from the Citi guide: one press of its stop button on the page behind `sessionId`. Injectable so a negative control can send nothing.
async function stopFromCitiGuide(c, sessionId) {
  const g = await guideOn(c, sessionId).catch(() => null);
  if (!g) return;
  const node = await c.browser('DOM.resolveNode', {backendNodeId: g.stop}, sessionId).catch(() => null);
  if (node) await c.browser('Runtime.callFunctionOn', {objectId: node.object.objectId, functionDeclaration: 'function(){this.click()}'}, sessionId).catch(() => {});
}

async function readCitiFromPwa(env, t, {stopGuide = stopFromCitiGuide} = {}) {
  const targets = [];
  await withPhone(async c => {
    await c.browser('Target.setDiscoverTargets', {discover: true});
    await c.goto('/');
    assert.equal(await c.evaluate('location.origin'), APP_ORIGIN);
    const pwaTarget = async () => (await c.browser('Target.getTargets')).targetInfos.find(x => x.type === 'page' && x.url.startsWith(APP_ORIGIN)).targetId;
    const citiTabs = async () => (await c.browser('Target.getTargets')).targetInfos.filter(x => x.type === 'page' && CITI_HOSTS.includes(new URL(x.url || 'about:blank').hostname));
    await c.evaluate('location.hash="connections"');
    await c.until(connectorReady, 'the connector ready on the PWA connections page', 20000);
    await assertCitiHostPermissions(c);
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
    // #867: the reading guide is on the www sign-in page, in its needs-login phase.
    assert.equal(await onBank('location.hostname'), 'www.citi.com', 'the sign-in page is on www.citi.com');
    let signInGuide = null;
    for (let i = 0; i < 200 && !signInGuide; i++) { const g = await guideOn(c, sessionId); if (g && CITI_LOGIN_PHASES.includes(g.phase)) signInGuide = g; else await c.pause(100); }
    assert.ok(signInGuide, 'the reading guide with a needs-login phase on www.citi.com');
    await onBank('document.getElementById("sign-in").click()');
    // The sign-in moves the tab to online.citi.com, where the guide must come back while the cards are read.
    let onlineGuide = null;
    for (let i = 0; i < 300 && !onlineGuide; i++) {
      for (const tab of (await citiTabs()).filter(x => new URL(x.url).hostname === 'online.citi.com')) {
        const {sessionId: s} = await c.browser('Target.attachToTarget', {targetId: tab.targetId, flatten: true});
        try { onlineGuide = await guideOn(c, s); } catch { /* the page is still loading */ } finally { await c.browser('Target.detachFromTarget', {sessionId: s}).catch(() => {}); }
        if (onlineGuide) break;
      }
      if (!onlineGuide) await c.pause(100);
    }
    assert.ok(onlineGuide, 'the reading guide on online.citi.com');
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
    // #827: the Citi connection and both cards show rewards as not collected, the reward section is not_collected and no reward is read.
    await c.evaluate('location.hash="connections"');
    await c.until(`!!(${citiConnection})`, 'the Citi US connection with its card coverage', 20000);
    const tags = await c.evaluate(citiConnection);
    assert.equal(citiRewardsProblem(tags, REWARD_WORDS), null, JSON.stringify(tags));
    // The bank's reward tag carries the note only for the `not_collected` section status (src/BankConnections.jsx), so the check above is that status.
    const rewardRows = await c.evaluate(`(JSON.parse(localStorage.getItem('cardybara-reward-readings-v1')||'null')?.rows||[]).filter(r=>r.bank==='Citi US').length`);
    assert.equal(rewardRows, 0, 'the wallet holds no reward reading for a Citi card');
    // #867: after the session lapses, a refresh waits for a sign-in; stopping from the guide cancels the run and keeps the records.
    const sorted = v => Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sorted(v[k])])) : v;
    // The readings kept (each card's patches); the attempt time of the new run moves and is not a reading.
    const liveOf = async () => JSON.stringify(sorted(await c.evaluate(`(JSON.parse(localStorage.getItem('cardybara-bank-live-v1')||'{}')['Citi US']?.patches||[])`)));
    const before = await liveOf();
    for (const tab of await citiTabs()) {
      const {sessionId: s} = await c.browser('Target.attachToTarget', {targetId: tab.targetId, flatten: true});
      await c.browser('Runtime.evaluate', {expression: 'sessionStorage.removeItem("synthetic-signed-in");location.reload();true'}, s).catch(() => {});
      await c.browser('Target.detachFromTarget', {sessionId: s}).catch(() => {});
    }
    await c.browser('Target.activateTarget', {targetId: await pwaTarget()});
    await c.until(`(()=>{const c=[...document.querySelectorAll('.account-connection')].find(c=>c.querySelector('.ant-card-head')?.textContent.includes('Citi'));const b=c&&[...c.querySelectorAll('button')].find(b=>b.textContent.trim()==='刷新银行');if(!b||b.disabled)return false;b.click();return true;})()`, 'the Citi refresh button', 20000);
    let stopTab = null, stopSession = null;
    for (let i = 0; i < 300 && !stopTab; i++) {
      for (const tab of await citiTabs()) {
        const {sessionId: s} = await c.browser('Target.attachToTarget', {targetId: tab.targetId, flatten: true});
        let g = null;
        try { g = (await c.browser('Runtime.evaluate', {expression: '!!document.getElementById("sign-in")', returnByValue: true}, s)).result.value && await guideOn(c, s); } catch { /* loading */ }
        if (g && CITI_LOGIN_PHASES.includes(g.phase)) { stopTab = {tab, g}; stopSession = s; break; }
        await c.browser('Target.detachFromTarget', {sessionId: s}).catch(() => {});
      }
      if (!stopTab) await c.pause(100);
    }
    assert.ok(stopTab, 'the reading guide waits for a sign-in on a Citi page');
    // The guide mounts again when the reloaded page finishes loading, so the stop button is found afresh for each press.
    const cancelled = `!(${buttonShown('停止本轮刷新')})&&document.querySelector('.page-connections')?.innerText.includes('已取消')`;
    let stopped = false;
    for (let i = 0; i < 100 && !stopped; i++) {
      await stopGuide(c, stopSession);
      for (let k = 0; k < 10 && !stopped; k++) { stopped = await c.evaluate(cancelled); if (!stopped) await c.pause(100); }
    }
    await c.browser('Target.activateTarget', {targetId: await pwaTarget()});
    await c.until(`!(${buttonShown('停止本轮刷新')})&&document.querySelector('.page-connections')?.innerText.includes('已取消')`, 'the Citi run cancelled from the guide, shown on the PWA', 20000);
    assert.equal(await liveOf(), before, 'the Citi records are kept after the stop');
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

// #1201: the problem report a Citi read hands the PWA through the bridge keeps each card's own page and Citi's billing words, and
// `debug:bank --report` turns it into card fixtures. Two synthetic cards each miss their minimum and due date on the card page,
// one showing an AutoPay line and one a no-payment line. Every name, tail and amount below is made up and must not cross.
const REPORT_CARDS = [
  {name: 'Quokka Voyager Card', tail: '4417', balance: '$4,417.31', available: '$5,582.69', limit: '$10,000.00', last: '$4,417.31', min: '', due: '', close: 'Nov 25, 2030', status: 'AutoPay is on'},
  {name: 'Numbat Cashback Card', tail: '8826', balance: '$8,826.62', available: '$1,173.38', limit: '$10,000.00', last: '$8,826.62', min: '', due: '', close: 'Nov 26, 2030', status: 'No payment is required'},
];
const NEVER = ['4,417.31', '4417', '5,582.69', '8,826.62', '8826', '1,173.38', '10,000', 'Quokka', 'Numbat', 'Voyager', 'Cashback', 'evidence', 'tabId'];

async function citiReportFromPwa(env, {complete = false} = {}) {
  let shown;
  await withPhone(async c => {
    await c.browser('Target.setDiscoverTargets', {discover: true});
    await c.goto('/');
    const pwaTarget = async () => (await c.browser('Target.getTargets')).targetInfos.find(x => x.type === 'page' && x.url.startsWith(APP_ORIGIN)).targetId;
    await c.evaluate('location.hash="connections"');
    await c.until(connectorReady, 'the connector ready on the PWA connections page', 20000);
    await c.until(clickConnect('Citi'), 'the Citi US connect button', 20000);
    let bank;
    for (let i = 0; i < 200 && !bank; i++) { bank = (await c.browser('Target.getTargets')).targetInfos.filter(x => x.type === 'page' && CITI_HOSTS.includes(new URL(x.url || 'about:blank').hostname)).at(-1); if (!bank) await c.pause(100); }
    assert.ok(bank, 'the connector opened a Citi tab');
    const {sessionId} = await c.browser('Target.attachToTarget', {targetId: bank.targetId, flatten: true});
    const onBank = async expression => (await c.browser('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true}, sessionId)).result.value;
    for (let i = 0; i < 200 && !(await onBank('!!document.getElementById("sign-in")')); i++) await c.pause(100);
    await onBank('document.getElementById("sign-in").click()');
    await c.browser('Target.activateTarget', {targetId: await pwaTarget()});
    // The report button shows once the read has ended with a card missing a field; ask for it until the connector has both card pages.
    if (complete) await c.until(`[...document.querySelectorAll('.account-connection')].some(x => x.querySelector('.ant-card-head')?.textContent.includes('Citi') && x.querySelectorAll('.bank-card-coverage .ant-tag').length >= 2)`, 'the finished read on the Citi connection', 120000);
    await c.until(clickButton('生成问题报告'), 'the problem report button', 120000);
    await c.until(`document.querySelector('.problem-report-json')?.textContent.includes('cardybara-problem-report')`, 'the report preview', 20000);
    shown = JSON.parse(await c.evaluate(`document.querySelector('.problem-report-json').textContent`));
    if (complete) assert.equal(await c.evaluate(`document.querySelector('.problem-report-hint')?.textContent||''`) !== '', true, 'the not-verified hint beside the button; run ' + JSON.stringify(shown.run) + JSON.stringify(shown.cards));
    assert.deepEqual(errors(c), [], 'no page errors');
  }, opts(env, {origin: APP_ORIGIN, connector: env.ext}));
  return shown;
}

test('a Citi US problem report from the PWA keeps each card page and the Citi billing words, and debug:bank turns it into fixtures', {skip, timeout: 360000}, async t => {
  const env = await setup(t, {cards: REPORT_CARDS});
  const shown = await citiReportFromPwa(env);
  const report = JSON.stringify(shown);
  assert.equal(shown.bank, 'Citi US');
  assert.deepEqual(reportProblems(shown), [], 'the report passes the bridge check');
  const pages = shown.structure?.cards || [];
  assert.ok(pages.length >= 2 && pages.every(p => /^card-\d+$/.test(p.card)), 'card pages in the report: ' + pages.map(p => p.card));
  const texts = pages.flatMap(p => p.rows.map(r => r.text || ''));
  assert.ok(texts.some(x => /^Statement closing \w+ ##, ####$/.test(x)), 'Statement closing with # for each digit: ' + texts.slice(0, 40).join(' | '));
  assert.ok(texts.some(x => x === 'AutoPay is on'), 'the AutoPay line');
  assert.ok(texts.some(x => x === 'No payment is required'), 'the no-payment line');
  assert.ok(texts.some(x => /^Payment due on/.test(x)), 'the due wording');
  assert.ok(!texts.some(x => /\[word\]/.test(x) && /closing|payment|autopay/i.test(x)), 'no billing line turned into [word]: ' + texts.filter(x => /\[word\]/.test(x)).join(' | '));
  for (const never of NEVER) assert.ok(!report.includes(never), never + ' in the report');
  // The shown report, saved as is, becomes card fixtures in the issuerBilling schema.
  const dir = await mkdtemp(join(tmpdir(), 'cardybara-report-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  await writeFile(join(dir, 'report.json'), JSON.stringify(shown));
  const run = spawnSync(process.execPath, [join(root, 'scripts/debug-bank.mjs'), '--parse-only', '--report', join(dir, 'report.json'), '--out', join(dir, 'fixtures')], {cwd: root, encoding: 'utf8', timeout: 60000});
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const names = (await readdir(join(dir, 'fixtures'))).filter(n => /^report-citi-us-.*-card-\d+\.json$/.test(n));
  assert.ok(names.length >= 2, 'a fixture per card page: ' + names);
  const fixtures = await Promise.all(names.map(async n => JSON.parse(await readFile(join(dir, 'fixtures', n), 'utf8'))));
  for (const f of fixtures) assert.equal(f.billingRules, true, f.id);
  const keys = new Set(fixtures.flatMap(f => Object.keys(f.expected)));
  for (const k of ['statementDate', 'paymentStatus']) assert.ok(keys.has(k), k + ' expected in a card fixture: ' + [...keys]);
  for (const f of fixtures) assert.ok(Object.keys(f.expected).every(k => /^(balance|statement|available|limit|minimum|due|statementDate|paymentStatus|duePartial)$/.test(k)), 'issuerBilling keys only: ' + Object.keys(f.expected));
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

// #1283 negative controls for the two new checks: the same flow against a connector that reads a Citi reward, and against one with no
// guide on online.citi.com.
for (const [name, mutate, fails] of [
  ['records a Citi reward reading', async dir => {
    const file = join(dir, 'mvp.js'), rule = "const readCards=new Set(items.filter(i=>i.kind==='reward').map(i=>i.cardId));", text = await readFile(file, 'utf8');
    assert.equal(text.split(rule).length - 1, 1, 'the reward coverage line is in the packaged mvp.js once');
    await writeFile(file, text.replace(rule, "const readCards=new Set([...items.filter(i=>i.kind==='reward').map(i=>i.cardId),...cards.filter(c=>c.bank==='Citi US').map(c=>c.id)]);"));
  }, /connection does not show its rewards as not collected|cards do not both show/],
  ['shows no reading guide on online.citi.com', dir => stubGuideOn(dir, 'online.citi.com'), /the reading guide on online\.citi\.com/],
]) {
  test(`negative control: a connector that ${name} fails the PWA Citi flow`, {skip, timeout: 300000}, async t => {
    const env = await setup(t, {mutate});
    await assert.rejects(readCitiFromPwa(env, t), fails);
  });
}

// #1308: the two Citi negative controls the packaged-extension E2E (BROKEN_CITI) had and this suite lacked.
test('negative control: a connector without the online.citi.com host permission fails the PWA Citi flow', {skip, timeout: 300000}, async t => {
  const env = await setup(t, {mutate: async dir => {
    const file = join(dir, 'manifest.json'), manifest = JSON.parse(await readFile(file, 'utf8'));
    assert.ok(manifest.host_permissions.includes('https://online.citi.com/*'), 'the manifest holds the online.citi.com host permission before the mutation');
    manifest.host_permissions = manifest.host_permissions.filter(h => !h.includes('online.citi.com'));
    await writeFile(file, JSON.stringify(manifest, null, 2));
  }});
  await assert.rejects(readCitiFromPwa(env, t), /no host permission for https:\/\/online\.citi\.com\/\* in the installed connector/);
});

test('negative control: a Citi guide stop that is never sent fails the PWA Citi flow', {skip, timeout: 300000}, async t => {
  await assert.rejects(readCitiFromPwa(await setup(t), t, {stopGuide: async () => {}}), /the Citi run cancelled from the guide, shown on the PWA/);
});

// #1284: the session lapses after a first read. The PWA must show Citi US as needing a sign-in (with the guide asking for it), both
// cards must keep their balance, due date and statement date with the read dates they had, and after the sign-in the read finishes
// and moves the dates. `whileWaiting` is the negative control's change to the stored readings while the run waits for a sign-in.
const sortedKeys = v => Array.isArray(v) ? v.map(sortedKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sortedKeys(v[k])])) : v;
const citiPatches = c => c.evaluate(`(JSON.parse(localStorage.getItem('cardybara-bank-live-v1')||'{}')['Citi US']?.patches||[])`);
const citiStatusTag = `(()=>{const c=[...document.querySelectorAll('.account-connection')].find(c=>c.querySelector('.ant-card-head')?.textContent.includes('Citi'));return c?c.querySelector('.connection-card-summary .ant-tag')?.innerText.trim()||'':''})()`;
const citiNextStep = `(()=>{const c=[...document.querySelectorAll('.account-connection')].find(c=>c.querySelector('.ant-card-head')?.textContent.includes('Citi'));return c?.querySelector('.bank-next-step')?.innerText||''})()`;
const citiRefresh = `(()=>{const c=[...document.querySelectorAll('.account-connection')].find(c=>c.querySelector('.ant-card-head')?.textContent.includes('Citi'));const b=c&&[...c.querySelectorAll('button')].find(b=>b.textContent.trim()==='刷新银行');if(!b||b.disabled)return false;b.click();return true;})()`;
// The readings that must survive: per card its id, the due date, statement date, payment wording and available credit, and every read time.
const kept = patches => patches.map(p => ({id: p.id, capturedAt: p.capturedAt, fieldCapturedAt: p.fieldCapturedAt, fields: Object.fromEntries(['available', 'due', 'statementDate', 'minimum', 'paymentStatus'].filter(k => p.fields?.[k] !== undefined).map(k => [k, p.fields[k]]))})).sort((a, b) => a.id < b.id ? -1 : 1);

async function expiredCitiFromPwa(env, {whileWaiting} = {}) {
  await withPhone(async c => {
    await c.browser('Target.setDiscoverTargets', {discover: true});
    await c.goto('/');
    const pwaTarget = async () => (await c.browser('Target.getTargets')).targetInfos.find(x => x.type === 'page' && x.url.startsWith(APP_ORIGIN)).targetId;
    const citiTabs = async () => (await c.browser('Target.getTargets')).targetInfos.filter(x => x.type === 'page' && CITI_HOSTS.includes(new URL(x.url || 'about:blank').hostname));
    await c.evaluate('location.hash="connections"');
    await c.until(connectorReady, 'the connector ready on the PWA connections page', 20000);
    await c.until(clickConnect('Citi'), 'the Citi US connect button', 20000);
    let bank;
    for (let i = 0; i < 200 && !bank; i++) { bank = (await citiTabs()).at(-1); if (!bank) await c.pause(100); }
    assert.ok(bank, 'the connector opened a Citi tab');
    const {sessionId} = await c.browser('Target.attachToTarget', {targetId: bank.targetId, flatten: true});
    const onBank = async expression => (await c.browser('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true}, sessionId)).result.value;
    for (let i = 0; i < 200 && !(await onBank('!!document.getElementById("sign-in")')); i++) await c.pause(100);
    await onBank('document.getElementById("sign-in").click()');
    await c.browser('Target.activateTarget', {targetId: await pwaTarget()});
    // The first read: both cards, each with its own reading, and the run over (the refresh button is back).
    await c.until(CARDS_READ, 'both Citi cards read through the connector', 90000);
    await c.until(`(()=>{const c=[...document.querySelectorAll('.account-connection')].find(c=>c.querySelector('.ant-card-head')?.textContent.includes('Citi'));const b=c&&[...c.querySelectorAll('button')].find(b=>b.textContent.trim()==='刷新银行');return !!b&&!b.disabled;})()`, 'the first Citi run finished', 90000);
    const before = kept(await citiPatches(c));
    assert.equal(before.length, 2, 'both cards hold a reading: ' + JSON.stringify(before));
    const [first, second] = before.map(p => p.fields), tails = before.map(p => p.id.slice(-4));
    assert.deepEqual(tails, ['2345', '6789']);
    assert.equal(first.due, '2030-12-19'); assert.equal(first.statementDate, '2030-11-25'); assert.equal(first.available, 8765.44);
    assert.equal(second.statementDate, '2030-11-26'); assert.ok(second.paymentStatus, 'the no-payment card keeps its wording'); assert.equal(second.due, undefined);
    assert.ok(before.every(p => Number.isFinite(Date.parse(p.capturedAt))), 'each reading has its read date');
    // The session lapses: every open Citi page is signed out and reloaded; a fresh tab would start signed out and prove nothing.
    const expired = await expireBankSession({cdp: {send: (m, p, s) => c.browser(m, p, s)}, targets: citiTabs});
    assert.ok(expired >= 1, 'an open Citi page was expired');
    await c.pause(1500);
    await c.browser('Target.activateTarget', {targetId: await pwaTarget()});
    await c.until(citiRefresh, 'the Citi refresh button', 20000);
    // The PWA asks for a sign-in: the connection's state says so and its next step tells the user to sign in on the bank's site.
    await c.until(`${citiStatusTag}.includes('需要登录')`, 'Citi US back at needs-login on the PWA', 60000);
    assert.match(await c.evaluate(citiNextStep), /请在银行官网登录/, 'the guide asks the user to sign in');
    if (whileWaiting) await whileWaiting(c);
    assert.deepEqual(sortedKeys(kept(await citiPatches(c))), sortedKeys(before), 'both Citi cards keep their readings and read dates at needs-login');
    // The reading guide on the bank's sign-in page asks for the same sign-in.
    let signIn = null, signInSession = null;
    for (let i = 0; i < 300 && !signIn; i++) {
      for (const tab of await citiTabs()) {
        const {sessionId: s} = await c.browser('Target.attachToTarget', {targetId: tab.targetId, flatten: true});
        let g = null;
        try { g = (await c.browser('Runtime.evaluate', {expression: '!!document.getElementById("sign-in")', returnByValue: true}, s)).result.value && await guideOn(c, s); } catch { /* loading */ }
        if (g && CITI_LOGIN_PHASES.includes(g.phase)) { signIn = tab; signInSession = s; break; }
        await c.browser('Target.detachFromTarget', {sessionId: s}).catch(() => {});
      }
      if (!signIn) await c.pause(100);
    }
    assert.ok(signIn, 'the reading guide asks for a sign-in on a Citi page');
    // The wallet still shows both cards with their balance, due date and statement date.
    await c.browser('Target.activateTarget', {targetId: await pwaTarget()});
    await c.evaluate('location.hash="wallet"');
    await c.until(`document.body.innerText.includes('1,234.56')`, 'the Citi balance still on the wallet', 20000);
    const first2 = await openDrawer(c, 'Wallaby');
    assert.match(first2.text, /1,234\.56/, 'the balance is kept');
    assert.match(first2.due, /2030-12-19|Dec 19|12-19|12月19/, 'the due date is kept: ' + first2.due);
    assert.match(first2.text, /2030-11-25|Nov 25|11-25|11月25/, 'the statement date is kept');
    await closeDrawer(c);
    const second2 = await openDrawer(c, 'Dingo');
    assert.match(second2.text, /2030-11-26|Nov 26|11-26|11月26/, 'the second card keeps its statement date');
    await closeDrawer(c);
    await c.evaluate('location.hash="connections"');
    // The owner signs in again on the synthetic page: the read finishes and moves the dates.
    await c.browser('Runtime.evaluate', {expression: 'document.getElementById("sign-in").click()', returnByValue: true}, signInSession);
    await c.until(`${citiStatusTag}.includes('本次刷新完成')`, 'the second Citi read finished on the PWA', 120000);
    const after = kept(await citiPatches(c));
    assert.equal(after.length, 2);
    for (const [i, p] of after.entries()) {
      assert.deepEqual(p.fields, before[i].fields, 'the card reads the same synthetic values again: ' + p.id);
      assert.ok(Date.parse(p.capturedAt) > Date.parse(before[i].capturedAt), 'the read date moved forward for ' + p.id);
      for (const k of Object.keys(p.fields)) assert.ok(Date.parse(p.fieldCapturedAt[k]) > Date.parse(before[i].fieldCapturedAt[k]), `${k} read date moved forward for ${p.id}`);
    }
    assert.deepEqual(errors(c), [], 'no page errors');
  }, opts(env, {origin: APP_ORIGIN, connector: env.ext}));
}
const CARDS_READ = `Object.values(JSON.parse(localStorage.getItem('cardybara-bank-live-v1')||'{}')).some(e=>['2345','6789'].every(t=>e.patches?.some(p=>p.id.endsWith('-'+t)&&Object.keys(p.fields||{}).some(k=>k!=='available'))))`;

test('an expired Citi US session goes back to needs-login in the PWA, keeps both cards and their read dates, and reads again after a sign-in', {skip, timeout: 420000}, async t => {
  await expiredCitiFromPwa(await setup(t));
});

// #1284 negative controls: stored Citi readings cleared while the run waits at needs-login, and a connector that no longer sees the
// expired page's sign-in form (it reads the page as an empty read instead of asking for a sign-in).
test('negative control: Citi readings cleared at needs-login fail the expired-session flow', {skip, timeout: 420000}, async t => {
  await assert.rejects(expiredCitiFromPwa(await setup(t), {whileWaiting: c => c.evaluate(`(()=>{const k='cardybara-bank-live-v1',l=JSON.parse(localStorage.getItem(k)||'{}');delete l['Citi US'];localStorage.setItem(k,JSON.stringify(l));return true;})()`)}), /keep their readings and read dates at needs-login/);
});

test('negative control: a connector that reads the expired page as an empty read fails the expired-session flow', {skip, timeout: 420000}, async t => {
  const env = await setup(t, {mutate: async dir => {
    for (const file of ['discovery.js', 'reader.js']) {
      const path = join(dir, file), text = await readFile(path, 'utf8'), next = text.replace(/(input\[type=["']?password["']?\]['"`)\]]*)\.some\((visible|shown)\)/g, '$1.some(()=>false)');
      assert.notEqual(next, text, file + ' tests for a visible password field');
      await writeFile(path, next);
    }
  }});
  await assert.rejects(expiredCitiFromPwa(env), /back at needs-login on the PWA|asks the user to sign in|asks for a sign-in/);
});

// #1307: after a complete synthetic Citi read (every card has its due date or the no-payment line, nothing partial), the Citi
// connection still shows the report button because Citi US is not verified on a real account, and the saved report keeps the
// per-card pages and the Statement closing wording (the #1201 checks). Negative control: tests/problem-report.test.mjs fails
// when the button is gated on needsReport alone.
test('a complete Citi US read still offers the structure report with the card pages', {skip, timeout: 360000}, async t => {
  const env = await setup(t);
  const shown = await citiReportFromPwa(env, {complete: true});
  assert.equal(shown.bank, 'Citi US');
  assert.notEqual(shown.run?.status, 'partial', 'the read was complete, not partial');
  assert.deepEqual(reportProblems(shown), [], 'the report passes the bridge check');
  const pages = shown.structure?.cards || [];
  assert.ok(pages.length >= 2 && pages.every(p => /^card-\d+$/.test(p.card)), 'card pages in the report: ' + pages.map(p => p.card));
  const texts = pages.flatMap(p => p.rows.map(r => r.text || ''));
  assert.ok(texts.some(x => /^Statement closing \w+ ##, ####$/.test(x)), 'Statement closing with # for each digit: ' + texts.slice(0, 40).join(' | '));
  const report = JSON.stringify(shown);
  for (const never of ['1,234.56', '2345', '6789', 'Wallaby', 'Dingo', 'tabId']) assert.ok(!report.includes(never), never + ' in the report');
});
