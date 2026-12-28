// #767: the installed web app moves to a new deploy. Two `build:web` outputs that differ only in their commit SHA and
// build number (A and B) are served in turn from one loopback origin to headless Chrome at 375x812 with a synthetic wallet. A adds a card
// and its worker caches the shell; the server then switches to B and the app is reopened. The page that opens is A's
// (the shell is cache-first) while B's worker installs, takes control and deletes A's cache; the open page shows the
// "new version" notice, and a lazily loaded file of the old build that is gone neither breaks the page nor throws.
// The notice's reload then shows B: B's product version on the About page (#1137), A's card still there, only B's cache left.
// It runs in test:web, so in CI (its own `Web checks and mobile E2E` job, not the time-limited package job) and in the
// web deploy gate.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {withPhone, openManualAdd} from './helpers/mobile-chrome.mjs';
import {staticHandler} from '../scripts/web-chrome.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {GUIDE_KEY} from '../src/webFirstLaunch.js';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const SHA = {A: 'aaaaaaa', B: 'bbbbbbb'};
// A new deploy is a new commit, so its build number is one more (scripts/version.mjs).
const BUILD = {aaaaaaa: '101', bbbbbbb: '102'};
const {version: BASE} = JSON.parse(readFileSync(join(root, 'release.json'), 'utf8'));
const TAIL = '4321';
// A lazily loaded file of the old build that the new deploy no longer has.
const GONE = '/assets/old-build-chunk-767.js';

function build(sha, outDir) {
  const r = spawnSync('npx', ['vite', 'build', '--mode', 'web', '--outDir', outDir, '--emptyOutDir', '--bypass-lock'], {cwd: root, encoding: 'utf8', env: {...process.env, CARDYBARA_COMMIT_SHA: sha, CARDYBARA_BUILD_NUMBER: BUILD[sha]}});
  assert.equal(r.status, 0, `build:web (${sha}) failed:\n` + r.stdout.slice(-2000) + r.stderr.slice(-2000));
  const sw = readFileSync(join(outDir, 'sw.js'), 'utf8');
  return {dir: outDir, cache: sw.match(/const CACHE = "([^"]+)"/)[1], entry: readFileSync(join(outDir, 'index.html'), 'utf8').match(/src="(\/assets\/index-[^"]+\.js)"/)[1]};
}

// Same rule as the other phone tests: skip when Chrome cannot start here, never on GitHub Actions.
const chrome = await findChrome().then(() => withPhone(async () => true, {origin: 'http://127.0.0.1:9'}), () => false).then(ok => ok || false, err => {
  if (process.env.GITHUB_ACTIONS) throw err;
  console.warn('Chrome found but cannot start here, update test skipped: ' + err.message);
  return false;
});

test('an installed web app moves from build A to build B: notice on the open page, then B with A\'s data and no A cache', {timeout: 240000, skip: !chrome && 'no working Chrome on this machine'}, async () => {
  const work = mkdtempSync(join(tmpdir(), 'cardybara-update-'));
  let server;
  try {
    const A = build(SHA.A, join(work, 'a')), B = build(SHA.B, join(work, 'b'));
    assert.notEqual(A.cache, B.cache, 'a new commit changes the cache version');
    assert.notEqual(A.entry, B.entry, 'a new commit changes the entry file');
    const handlers = {A: await staticHandler(A.dir), B: await staticHandler(B.dir)};
    let live = 'A';
    // `window`: the seconds after a deploy when an edge has B's page but answers its script with that page (#1556).
    let wrong = 0;
    handlers.window = (req, res) => {
      if (req.url.split('?')[0] !== B.entry) return handlers.B(req, res);
      wrong++;
      return res.writeHead(200, {'content-type': 'text/html'}).end(readFileSync(join(B.dir, 'index.html')));
    };
    server = createServer((req, res) => handlers[live](req, res));
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${server.address().port}`;

    await withPhone(async c => {
      const entry = () => c.evaluate(`[...document.scripts].map(s=>s.getAttribute('src')).find(s=>/\\/assets\\/index-/.test(s||''))`);
      const cacheKeys = () => c.evaluate(`caches.keys()`);
      // c.until takes a plain expression; this one waits for the cache names to be exactly `want`.
      const cachesBecome = async (want, what) => {
        for (let i = 0; i < 200; i++) { if (JSON.stringify(await cacheKeys()) === JSON.stringify(want)) return; await c.pause(50); }
        assert.deepEqual(await cacheKeys(), want, what);
      };

      // Build A: a fresh install, one synthetic catalogue card with a fee date.
      await c.goto('/');
      await c.until(`document.querySelector('.empty-wallet-manual')`, 'the empty wallet');
      assert.equal(await entry(), A.entry);
      await openManualAdd(c, '.empty-wallet-manual');
      await c.until(`document.querySelector('.product-tile')`, 'the card catalogue');
      await c.tap('.product-tile');
      await c.until(`document.querySelector('.add-card-tail')`, 'the add-card form');
      await c.type('.add-card-tail', TAIL);
      await c.evaluate(`document.querySelectorAll('.add-card-form .ant-input-number-input')[0].focus()`);
      await c.page('Input.insertText', {text: '12'});
      await c.evaluate(`document.querySelectorAll('.add-card-form .ant-input-number-input')[1].focus()`);
      await c.page('Input.insertText', {text: '15'});
      await c.tap('.add-card-modal .ant-btn-primary');
      await c.until(`!document.querySelector('.add-card-modal')`, 'the add-card form to close');
      await c.until(`navigator.serviceWorker.controller`, 'A\'s worker to control the page', 15000);
      await cachesBecome([A.cache], 'A\'s cache');
      assert.equal(await c.evaluate(`!!document.getElementById('cardybara-update')`), false, 'a first install is not an update');

      // Reopened in the deploy's first seconds: B's worker must not install, and A keeps working, a reload included.
      live = 'window';
      for (const visit of ['reopened', 'reopened again']) {
        const before = wrong;
        await c.goto('/');
        for (let i = 0; i < 200 && wrong === before; i++) await c.pause(50);
        assert.ok(wrong > before, visit + ': B\'s worker asked for the script');
        await c.pause(500);
        assert.equal(await entry(), A.entry, visit + ': the page is still A');
        assert.deepEqual(await cacheKeys(), [A.cache], visit + ': nothing of B is kept');
      }

      // The deploy: the origin now serves B. Reopening the app shows A's cached page while B's worker takes over.
      live = 'B';
      await c.goto('/');
      assert.equal(await entry(), A.entry, 'the reopened page is still A (the shell is cache-first)');
      await c.until(`document.getElementById('cardybara-update')`, 'the new-version notice on the open page', 20000);
      const notice = await c.evaluate(`(()=>{const e=document.getElementById('cardybara-update'),r=e.getBoundingClientRect();return {text:e.innerText,role:e.getAttribute('role'),l:r.left,r:r.right,t:r.top,count:document.querySelectorAll('#cardybara-update').length}})()`);
      assert.match(notice.text, /新版本已就绪，重新加载即可使用。/);
      assert.equal(notice.role, 'status', 'a quiet, non-blocking notice');
      assert.ok(notice.l >= 0 && notice.r <= 375 && notice.t >= 0, `the notice is on screen (${notice.l}..${notice.r})`);
      // A language switched in the header reaches the notice that is already on screen.
      const switched = async (lang, want) => { await c.evaluate(`document.documentElement.lang='${lang}'`); await c.until(`document.getElementById('cardybara-update').innerText.includes(${JSON.stringify(want)})`, `the notice in ${lang}`); };
      await switched('en-US', 'A new version is ready.');
      await switched('zh-CN', '新版本已就绪');
      // The controller changes as B starts activating, before its activate step has deleted the old caches.
      await cachesBecome([B.cache], 'B\'s worker deleted A\'s cache');
      const audit = await c.audit();
      assert.deepEqual(audit.small.filter(s => s.includes('cardybara-update')), [], 'the reload button is big enough to tap');
      assert.ok(audit.scrollWidth <= 375, 'no horizontal scroll');

      // The old page asks for one of its lazily loaded files, which neither the cache nor the deploy has any more.
      await c.evaluate(`setTimeout(()=>import(${JSON.stringify(GONE)}))`);
      await c.pause(1500);
      assert.equal(await c.evaluate(`document.querySelectorAll('#cardybara-update').length`), 1, 'still one notice');
      assert.ok(await c.evaluate(`!!document.querySelector('#root > *')`), 'the wallet is still shown');

      // Reload from the notice: B, with A's card, B's version on the About page and only B's cache.
      await c.tap('#cardybara-update button');
      await c.until(`document.querySelector('#root > *')&&[...document.scripts].some(s=>(s.getAttribute('src')||'')===${JSON.stringify(B.entry)})`, 'B after the reload', 15000);
      await c.tap('.mobile-tabbar [data-nav-key="wallet"]');
      await c.until(`document.querySelectorAll('.card-title').length === 1`, 'A\'s card in B');
      assert.ok((await c.text()).includes('•••• ' + TAIL), 'the card written by A is read by B');
      assert.equal(await c.evaluate(`!!document.getElementById('cardybara-update')`), false, 'no notice once B runs');
      await c.tap('.mobile-tabbar [data-nav-key="more"]');
      await c.tap('.more-links button', '关于 Cardybara');
      await c.until(`document.querySelector('.ant-modal-container')?.innerText.includes('版本 ${BASE}.${BUILD[SHA.B]}')`, 'B\'s version on the About page');
      assert.deepEqual(await cacheKeys(), [B.cache]);
      const expected = `log: Failed to load resource: the server responded with a status of 404 (Not Found) (${origin}${GONE})`;
      assert.deepEqual(c.errors.filter(e => e !== expected), [], 'no uncaught exception or console error, the missing old file included');
    }, {origin, init: `localStorage.setItem('cardybara-language','zh-CN');localStorage.setItem(${JSON.stringify(GUIDE_KEY)},'1');`});
  } finally {
    server?.closeAllConnections?.();
    server?.close();
    rmSync(work, {recursive: true, force: true});
  }
});
