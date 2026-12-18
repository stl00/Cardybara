// #802: "Download what the server holds" on the account screen of a 375x812 phone, in real headless Chrome (dist/web, loopback
// only), against the gateway's real account and export code (in-memory D1 and mail stand-ins) behind the page's own loopback
// origin. Signed out, the action is not shown; signed in with sync on, pressing it downloads a real file (Chrome's own download,
// saved to a temporary folder) whose JSON holds the synthetic wallet document and the account email and no password hash.
// The export is a GET with no body: it sends no wallet data. Synthetic data only.
// Screenshots: CARDYBARA_SHOTS=<dir> node --test tests/account-export-phone.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {PHONE, withPhone} from './helpers/mobile-chrome.mjs';
import {prepareWebTestBuild} from './helpers/web-test-build.mjs';
import {staticHandler} from '../scripts/web-chrome.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {localGateway, memoryD1, memoryMail} from '../gateway/src/local.mjs';
import {GUIDE_KEY} from '../src/webFirstLaunch.js';
import {WALLET_CARDS_KEY, newWalletCard} from '../src/walletRegistry.js';
import {cardProducts} from '../src/productCatalog.js';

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
const shots = process.env.CARDYBARA_SHOTS ? resolve(process.env.CARDYBARA_SHOTS) : null;
const EMAIL = 'synthetic.user@example.test', PASSWORD = 'synthetic-pass-0001';

// The wallet and the gateway on one loopback origin; only the /v2/account routes go to the gateway.
async function startServer() {
  const files = await staticHandler(buildDir);
  const db = memoryD1(); await db.exec(MIGRATION);
  const mail = memoryMail();
  let gateway;
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    if (!path.startsWith('/v2/account')) return files(req, res);
    const chunks = []; for await (const c of req.on('error', () => {})) chunks.push(c);
    const body = Buffer.concat(chunks);
    const r = await gateway.handle(new Request('https://gateway.test' + req.url, {method: req.method, body: body.length ? body : undefined,
      headers: {Origin: 'https://app.cardybara.test', ...(req.headers.authorization ? {Authorization: req.headers.authorization} : {}), ...(body.length ? {'Content-Type': 'application/json'} : {})}}));
    res.writeHead(r.status, {'content-type': 'application/json', 'cache-control': 'no-store'}).end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  gateway = localGateway({vars: {ALLOWED_ORIGINS: 'https://app.cardybara.test', PASSKEY_ORIGIN: origin, ACCOUNT_EMAIL_FROM: 'Cardybara <no-reply@mail.cardybara.test>'}, bindings: {DB: db, EMAIL: mail}});
  const lastCode = to => /\b(\d{6})\b/.exec([...mail.sent].reverse().find(x => x.to === to)?.text || '')?.[1] ?? null;
  return {server, origin, db, lastCode};
}

// Runs before the page: sends the gateway calls to this page's own origin and records them. No service worker: it would answer a
// repeated same-origin GET from its cache, which the real gateway (another origin) never gets. A conditional passkey request waits
// (there is no authenticator here), so the sign-in button is what signs in.
const INIT = `(()=>{const real=window.fetch.bind(window);window.__calls=[];navigator.serviceWorker.register=()=>new Promise(()=>{});
const get=navigator.credentials?.get?.bind(navigator.credentials);
if(get)navigator.credentials.get=o=>o?.mediation==='conditional'?new Promise((_,no)=>o.signal?.addEventListener('abort',()=>no(new DOMException('aborted','AbortError')))):get(o);
window.fetch=(url,init={})=>{url=String(url);const k=url.indexOf('/v2/account');if(k<0)return real(url,init);window.__calls.push((init.method||'GET')+' '+url.slice(k));window.__bodies=window.__bodies||[];window.__bodies.push([(init.method||'GET')+' '+url.slice(k),init.body==null?null:String(init.body)]);return real(url.slice(k),init);};})();`;

// Profile A starts with two manual cards; profile B starts with none.
const CARDS = [newWalletCard({bank: cardProducts[0].bank, name: 'Synthetic One', tail: '1111'}, 'card-1'), newWalletCard({bank: cardProducts[0].bank, name: 'Synthetic Two', tail: '2222'}, 'card-2')];
const seed = (lang, cards) => `localStorage.setItem('cardybara-language',${JSON.stringify(lang)});localStorage.setItem(${JSON.stringify(GUIDE_KEY)},'1');${cards ? `if(!localStorage.getItem(${JSON.stringify(WALLET_CARDS_KEY)}))localStorage.setItem(${JSON.stringify(WALLET_CARDS_KEY)},${JSON.stringify(JSON.stringify(cards))});` : ''}${INIT}`;

const TEXT = {
  'zh-CN': {signup: '注册', download: '下载服务器上保存的数据'},
  'en-US': {signup: 'Sign up', download: 'Download what the server holds'},
};
const A = '.account-settings';

function checker(c, lang, prefix, log) {
  return async step => {
    // The fixed pause lets the page react; settle then waits out any modal or drawer animation, so a modal is measured
    // open, not mid zoom (under full-suite load its animation can outlast the pause, #794).
    await c.pause(450);
    await c.settle(`${lang} ${step}`);
    const a = await c.audit();
    if (shots) { mkdirSync(shots, {recursive: true}); await c.shot(join(shots, `${prefix}-${lang}-${String(log.length + 1).padStart(2, '0')}-${step}.png`)); }
    log.push(step);
    assert.equal(a.vw, PHONE.width, `${lang} ${step}: phone width`);
    assert.ok(a.scrollWidth <= PHONE.width && a.bodyScrollWidth <= PHONE.width, `${lang} ${step}: horizontal scroll (${a.scrollWidth}px)`);
    assert.deepEqual(a.overflow, [], `${lang} ${step}: elements outside the viewport: ${a.overflow.join('; ')}`);
    assert.deepEqual(a.small, [], `${lang} ${step}: controls under 44 px: ${a.small.join('; ')}`);
    for (const m of a.modals) assert.ok(m.l >= 0 && m.r <= PHONE.width && m.t >= 0 && m.b <= PHONE.height + 1, `${lang} ${step}: ${m.cls} is outside the screen`);
  };
}

// Chrome's own download events (Browser.downloadWillBegin / Browser.downloadProgress), by guid. The file is read only once Chrome
// reports it `completed`: before that it can still be a partial `.crdownload` (or not on disk yet) under full-suite load.
function downloadWatcher() {
  const seen = new Map();
  const onEvent = m => {
    if (m.method === 'Browser.downloadWillBegin') seen.set(m.params.guid, {...seen.get(m.params.guid), name: m.params.suggestedFilename});
    else if (m.method === 'Browser.downloadProgress') seen.set(m.params.guid, {...seen.get(m.params.guid), state: m.params.state, filePath: m.params.filePath});
  };
  return {seen, onEvent};
}

async function exportFlow(c, srv, lang, downloads, watcher) {
  const w = TEXT[lang], log = [], check = checker(c, lang, 'account-export', log);
  // The browser-level call (Page.setDownloadBehavior is deprecated) with events on, so the test can wait for `completed`.
  await c.page('Browser.setDownloadBehavior', {behavior: 'allow', downloadPath: downloads, eventsEnabled: true});
  await c.goto('/#account');
  await c.until(`document.querySelector('${A} input[type=email]')`, 'the sign-in form');
  assert.equal(await c.evaluate(`!!document.querySelector('.account-export-button')`), false, `${lang}: signed out, no download action`);
  assert.ok(!(await c.text()).includes(w.download), `${lang}: signed out, the action's text is absent`);
  await check('signed-out');
  await c.tap(`${A} .ant-segmented-item`, w.signup);
  await c.pause(200);
  await c.type(`${A} input[type=email]`, EMAIL);
  await c.type(`${A} input[autocomplete=new-password]`, PASSWORD);
  await c.tap(`${A} .account-email-submit`);
  await c.until(`document.querySelector('${A} input[autocomplete=one-time-code]')`, 'the code step');
  await c.type(`${A} input[autocomplete=one-time-code]`, srv.lastCode(EMAIL));
  await c.tap(`${A} .ant-btn-primary`);
  await c.until(`document.querySelector('${A} .account-email')`, 'the signed-in view');
  await c.until(`window.__calls.some(x=>x.startsWith('PUT')&&x.endsWith('/wallet'))`, 'the wallet copy upload');
  await c.until(`document.querySelector('${A} .account-export-button')`, 'the download action');
  await check('signed-in');
  const before = await c.evaluate(`window.__bodies.length`);
  await c.tap(`${A} .account-export-button`, w.download);
  // Up to 60 s for Chrome to finish the download (a loaded CI machine is slow), then the finished file must be on disk with no
  // partial `.crdownload` left beside it.
  const done = () => [...watcher.seen.values()].find(d => d.state === 'completed' || d.state === 'canceled');
  for (let i = 0; i < 600 && !done(); i++) await c.pause(100);
  const finished = done();
  assert.equal(finished?.state, 'completed', `${lang}: a file was downloaded (download events: ${JSON.stringify([...watcher.seen.values()])})`);
  const files = readdirSync(downloads);
  assert.deepEqual(files.filter(f => f.endsWith('.crdownload')), [], `${lang}: no partial download left`);
  const file = files.find(f => f.endsWith('.json')) || null;
  assert.ok(file, `${lang}: a file was downloaded (${files.join(', ')})`);
  assert.equal(file, finished.name, `${lang}: the file on disk is the one Chrome finished`);
  assert.match(file, /^cardybara-account-export-\d{4}-\d{2}-\d{2}\.json$/, `${lang}: date-only file name`);
  assert.ok(!file.includes('@') && !file.includes('synthetic'), `${lang}: no email in the file name`);
  const text = readFileSync(join(downloads, file), 'utf8'), out = JSON.parse(text);
  assert.equal(out.account.email, EMAIL, `${lang}: the export names the account email`);
  const doc = JSON.stringify(out.wallet?.document || {});
  assert.ok(doc.includes('Synthetic One') && doc.includes('Synthetic Two'), `${lang}: the export holds the synthetic wallet document`);
  const user = srv.db.tables.get('users')[0];
  for (const k of ['password_hash', 'password_salt']) assert.ok(user[k] && !text.includes(user[k]), `${lang}: the export does not contain the ${k} value`);
  const sent = (await c.evaluate(`window.__bodies`)).slice(before);
  assert.deepEqual(sent.filter(([k]) => k.endsWith('/export')), [['GET /v2/account/export', null]], `${lang}: one GET export with no body`);
  await check('downloaded');
  return log;
}

for (const lang of ['zh-CN', 'en-US']) {
  test(`account export at 375 px (${lang}): hidden signed out, signed in it downloads what the server holds`, {timeout: 180000, skip: !chrome && 'no working Chrome on this machine'}, async () => {
    const srv = await startServer();
    const downloads = mkdtempSync(join(tmpdir(), 'cardybara-export-')), watcher = downloadWatcher();
    // On macOS Chrome writes the download through its own temp folder, NSTemporaryDirectory() (/var/folders/...), not TMPDIR.
    // Where only TMPDIR is writable (the verifier's sandbox) that write is refused and Chrome reports the download `canceled`.
    // MAC_CHROMIUM_TMPDIR points Chrome's temp folder under this test's TMPDIR; elsewhere it changes nothing.
    const chromeTmp = mkdtempSync(join(tmpdir(), 'cardybara-chrome-tmp-')), envBefore = process.env.MAC_CHROMIUM_TMPDIR;
    process.env.MAC_CHROMIUM_TMPDIR = chromeTmp;
    try {
      // withPhone kills its Chrome and removes its profile in its own finally; this test removes the download folder.
      const log = await withPhone(c => exportFlow(c, srv, lang, downloads, watcher), {origin: srv.origin, init: seed(lang, CARDS), onEvent: watcher.onEvent});
      assert.equal(log.length, 3);
    } finally { srv.server.closeAllConnections?.(); srv.server.close(); rmSync(downloads, {recursive: true, force: true});
      if (envBefore === undefined) delete process.env.MAC_CHROMIUM_TMPDIR; else process.env.MAC_CHROMIUM_TMPDIR = envBefore;
      rmSync(chromeTmp, {recursive: true, force: true});
    }
  });
}
