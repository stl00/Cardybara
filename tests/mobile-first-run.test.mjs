// #377: the first-run path on a 375x812 phone, in real headless Chrome (dist/web, synthetic wallet, loopback only):
// empty wallet -> add a card from the catalogue -> set its fee date -> card detail -> credits -> enter a due date.
// At every step: no horizontal scroll, nothing sticking out of the viewport, every control at least 44 px, and any
// modal or drawer inside the screen. Screenshots: CARDYBARA_SHOTS=<dir> node --test tests/mobile-first-run.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, readdirSync, statSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {WEB_DIR, PHONE as PHONE_375, withPhone, openManualAdd} from './helpers/mobile-chrome.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {GUIDE_KEY} from '../src/webFirstLaunch.js';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const newest = dir => readdirSync(dir, {withFileTypes: true}).reduce((m, e) => Math.max(m, e.isDirectory() ? newest(join(dir, e.name)) : statSync(join(dir, e.name)).mtimeMs), 0);
// The test reads the real web build; build it when it is missing or older than the source.
function ensureBuild() {
  const index = join(WEB_DIR, 'index.html');
  if (existsSync(index) && statSync(index).mtimeMs >= Math.max(newest(join(root, 'src')), statSync(join(root, 'index.html')).mtimeMs)) return;
  const built = spawnSync('npm', ['run', 'build:web'], {cwd: root, encoding: 'utf8'});
  assert.equal(built.status, 0, 'npm run build:web failed:\n' + built.stdout.slice(-2000) + built.stderr.slice(-2000));
}
// Chrome must be found AND able to start. Some sandboxes ship a Chrome that aborts (SIGABRT) at launch: skip there with the
// reason, but never skip on GitHub Actions, where a broken Chrome has to fail the build (the local verifier sandbox also sets CI, so CI alone is not the signal).
const chrome = await findChrome().then(() => { ensureBuild(); return withPhone(async () => true); }, () => false).then(ok => ok || false, err => {
  if (process.env.GITHUB_ACTIONS) throw err;
  console.warn('Chrome found but cannot start here, phone tests skipped: ' + err.message);
  return false;
});
const shots = process.env.CARDYBARA_SHOTS ? resolve(process.env.CARDYBARA_SHOTS) : null;

// #610: nothing on the phone path may throw or log an error, and the web page has no extension `chrome.*` API (headless Chrome itself defines a bare `chrome` object).
async function assertCleanConsole(c, what) {
  assert.equal(await c.evaluate(`typeof (globalThis.chrome && (chrome.storage || chrome.tabs || chrome.runtime?.id))`), 'undefined', `${what}: the web page has no extension API (chrome.storage, tabs, runtime.id)`);
  assert.deepEqual(c.errors, [], `${what}: uncaught exceptions, console.error or error-level browser logs`);
}

// Every step of the path, with what must be on screen; run once per language because the long strings are what overflow.
async function walk(c, lang, PHONE = PHONE_375) {
  const log = [];
  const check = async step => {
    await c.pause(450);
    const a = await c.audit();
    if (shots) { mkdirSync(shots, {recursive: true}); await c.shot(join(shots, `${lang}-${String(log.length + 1).padStart(2, '0')}-${step}.png`)); }
    log.push(step);
    assert.equal(a.vw, PHONE.width, `${lang} ${step}: phone width`);
    assert.ok(a.scrollWidth <= PHONE.width && a.bodyScrollWidth <= PHONE.width, `${lang} ${step}: horizontal scroll (${a.scrollWidth}px)`);
    assert.deepEqual(a.overflow, [], `${lang} ${step}: elements outside the viewport`);
    assert.deepEqual(a.small, [], `${lang} ${step}: controls under 44 px`);
    for (const m of a.modals) assert.ok(m.l >= 0 && m.r <= PHONE.width && m.t >= 0 && m.b <= PHONE.height + 1, `${lang} ${step}: ${m.cls} is outside the screen (${m.l},${m.t} to ${m.r},${m.b})`);
    return a;
  };
  await c.goto('/');
  await c.until(`document.querySelector('.empty-wallet-manual')`, 'the empty wallet');
  await check('empty-wallet');
  await openManualAdd(c, '.empty-wallet-manual');
  await c.until(`document.querySelector('.product-tile')`, 'the card catalogue');
  assert.equal((await check('catalogue')).modals.length, 1);
  await c.tap('.product-tile');
  await c.until(`document.querySelector('.add-card-tail')`, 'the add-card form');
  await c.type('.add-card-tail', '1234');
  const month = await c.evaluate(`[...document.querySelectorAll('.add-card-form .ant-input-number-input')].length`);
  assert.equal(month, 3, 'the fee date has month, day and year inputs');
  // #966: fee month, day and year open the number pad.
  assert.deepEqual(await c.evaluate(`[...document.querySelectorAll('.add-card-form .ant-input-number-input')].map(i=>i.getAttribute('inputmode'))`), ['numeric', 'numeric', 'numeric'], `${lang}: the fee date inputs use inputmode=numeric`);
  await c.evaluate(`document.querySelectorAll('.add-card-form .ant-input-number-input')[0].focus()`);
  await c.page('Input.insertText', {text: '12'});
  await c.evaluate(`document.querySelectorAll('.add-card-form .ant-input-number-input')[1].focus()`);
  await c.page('Input.insertText', {text: '15'});
  await check('add-card-form');
  await c.tap('.add-card-modal .ant-btn-primary');
  await c.until(`!document.querySelector('.add-card-modal') && document.querySelector('.payment-assistant')`, 'the saved card');
  await c.pause(600);
    await check('card-saved');
  await c.tap('.mobile-tabbar [data-nav-key="wallet"]');
  await c.until(`document.querySelector('.card-title')`, 'the card list');
  await check('card-list');
  await c.tap('.card-title');
  await c.until(`document.querySelector('.ant-drawer .card-section-edit .ant-collapse-header')`, 'the card detail');
  await check('card-detail');
  const credits = await c.evaluate(`(()=>{const e=document.querySelector('.ant-drawer .ant-drawer-body');const h=[...e.querySelectorAll('*')].find(x=>x.children.length===0&&/Credit/.test(x.textContent));if(h)h.scrollIntoView({block:'center',behavior:'instant'});return !!h})()`);
  assert.ok(credits, 'the card detail shows the Credit section');
  await check('card-credits');
  await c.tap('.ant-drawer .card-section-edit .ant-collapse-header');
  await c.until(`document.querySelector('.ant-drawer .manual-bill-edit')`, 'the bill section');
  await c.tap('.ant-drawer .manual-bill-edit');
  await c.until(`document.querySelector('.manual-bill-modal input#due')`, 'the statement form');
  await c.setValue('.manual-bill-modal input#due', '2030-01-15');
  await check('due-date');
  await c.tap('.manual-bill-modal .ant-btn-primary');
  await c.until(`!document.querySelector('.manual-bill-modal .ant-modal-container')`, 'the statement form to close');
  await c.pause(400);
  const text = await c.text();
  assert.ok(text.includes('2030-01-15'), `${lang}: the due date shows on the card`);
  await check('due-date-saved');
  await assertCleanConsole(c, lang);
  return log;
}

// #943: the same path at the narrower phones: 360x740 (common Android) and 320x568 (4-inch iPhone, SE with Display Zoom).
const SIZES = [PHONE_375, {width: 360, height: 740}, {width: 320, height: 568}];
for (const size of SIZES) for (const lang of ['zh-CN', 'en-US']) {
  test(`first run at ${size.width} px (${lang}): add a card, fee date, detail, credits, due date`, {timeout: 120000, skip: !chrome && 'no working Chrome on this machine'}, async () => {
    ensureBuild();
    const steps = await withPhone(c => walk(c, lang, size), {viewport: size, init: `localStorage.setItem('cardybara-language',${JSON.stringify(lang)});localStorage.setItem(${JSON.stringify(GUIDE_KEY)},'1');`});
    assert.equal(steps.length, 9);
  });
}

// The add-card dialog focuses the tail field when its open animation (and the catalogue's close animation) ends. On a slow
// phone the user, or a test, is already typing the fee date by then; focus must stay where they put it, or the day lands in
// the tail field and Save fails validation. This flaked CI as "timed out waiting for the saved card".
test('focus stays in the fee date when the add-card dialog finishes opening late', {timeout: 60000, skip: !chrome && 'no working Chrome on this machine'}, async () => {
  ensureBuild();
  await withPhone(async c => {
    await c.goto('/');
    await c.until(`document.querySelector('.empty-wallet-manual')`, 'the empty wallet');
    await openManualAdd(c, '.empty-wallet-manual');
    await c.until(`document.querySelector('.product-tile')`, 'the card catalogue');
    await c.tap('.product-tile');
    // As soon as the form exists, while the animations are still running, move into the month field and type.
    await c.until(`document.querySelector('.add-card-form .ant-input-number-input')`, 'the fee date fields');
    await c.evaluate(`document.querySelectorAll('.add-card-form .ant-input-number-input')[0].focus()`);
    await c.page('Input.insertText', {text: '12'});
    await c.pause(1200);
    assert.equal(await c.evaluate(`document.activeElement===document.querySelectorAll('.add-card-form .ant-input-number-input')[0]`), true, 'focus stayed in the month field');
    await c.page('Input.insertText', {text: '3'});
    assert.equal(await c.evaluate(`document.querySelector('.add-card-tail').value`), '', 'nothing typed after the animation went into the tail field');
    await assertCleanConsole(c, 'late-open dialog');
  }, {init: `localStorage.setItem('cardybara-language','en-US');localStorage.setItem(${JSON.stringify(GUIDE_KEY)},'1');`});
});

for (const PHONE of SIZES) for (const lang of ['zh-CN', 'en-US']) test(`the first-launch guide fits a ${PHONE.width} px phone (${lang})`, {timeout: 60000, skip: !chrome && 'no working Chrome on this machine'}, async () => {
  ensureBuild();
  await withPhone(async c => {
    await c.goto('/');
    await c.until(`document.querySelector('.web-guide .ant-modal-container')`, 'the guide');
    await c.pause(500);
    const fits = async label => {
      const a = await c.audit();
      assert.ok(a.scrollWidth <= PHONE.width, `${label}: horizontal scroll`);
      assert.deepEqual(a.overflow, [], `${label}: elements outside the viewport`);
      assert.deepEqual(a.small, [], `${label}: controls under 44 px`);
      for (const m of a.modals) assert.ok(m.l >= 0 && m.r <= PHONE.width && m.t >= 0 && m.b <= PHONE.height + 1, `${label}: outside the screen`);
    };
    await fits('guide');
    assert.equal(await c.evaluate(`document.querySelectorAll('.web-guide .ant-btn-primary').length`), 1, 'one primary action');
    await c.tap('.web-guide .ant-collapse-header');
    await c.pause(350);
    await fits('guide with a section open');
    // The primary action is not pressed here: with Plaid it opens sign-in, which asks the real gateway.
    await c.tap('.web-guide .guide-skip');
    await c.until(`!document.querySelector('.web-guide .ant-modal-container')`, 'the guide to close');
    await assertCleanConsole(c, 'first-launch guide');
  }, {viewport: PHONE, init: `localStorage.setItem('cardybara-language',${JSON.stringify(lang)});`});
});

// #1064: the browser refuses to save (full or blocked storage). The wallet says so, shows nothing it did not save, and
// throws nothing; once writes work again the same steps save and survive a reload.
for (const lang of ['zh-CN', 'en-US']) test(`a refused save is said, not lost silently (${lang}, 375 px)`, {timeout: 120000, skip: !chrome && 'no working Chrome on this machine'}, async () => {
  ensureBuild();
  // Refuses every wallet key while window.__blockSaves is set, as a full origin does.
  const init = `{localStorage.setItem('cardybara-language',${JSON.stringify(lang)});localStorage.setItem(${JSON.stringify(GUIDE_KEY)},'1');
    const set=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(window.__blockSaves&&String(k).startsWith('cardybara-'))throw new DOMException('full','QuotaExceededError');return set.call(this,k,v)};}`;
  const said = lang === 'en-US' ? 'save on this device' : '没能保存到本机';
  await withPhone(async c => {
    const block = on => c.evaluate(`window.__blockSaves=${on}`);
    const refused = async () => {
      await c.until(`document.querySelector('.ant-message')?.innerText.includes(${JSON.stringify(said)})`, 'the not-saved message');
      if (shots) { mkdirSync(shots, {recursive: true}); await c.shot(join(shots, `${lang}-not-saved-${Date.now()}.png`)); }
      await c.until(`!document.querySelector('.ant-message-notice')`, 'the message to go', 15000);
    };
    const stored = key => c.evaluate(`localStorage.getItem(${JSON.stringify(key)})`);
    await c.goto('/');
    await c.until(`document.querySelector('.empty-wallet-manual')`, 'the empty wallet');
    await openManualAdd(c, '.empty-wallet-manual');
    await c.until(`document.querySelector('.product-tile')`, 'the card catalogue');
    await c.tap('.product-tile');
    await c.until(`document.querySelector('.add-card-tail')`, 'the add-card form');
    await c.type('.add-card-tail', '1234');
    await c.pause(600);
    await block(true);
    await c.tap('.add-card-modal .ant-btn-primary');
    await refused();
    assert.equal(await stored('cardybara-wallet-cards-v1'), null, 'no card was stored');
    await c.tap('.add-card-modal .ant-modal-footer .ant-btn:not(.ant-btn-primary)');
    await c.until(`!document.querySelector('.add-card-modal .ant-modal-container')`, 'the add-card form to close');
    assert.ok(await c.evaluate(`!!document.querySelector('.empty-wallet-manual') && !document.querySelector('.payment-assistant')`), 'the unsaved card is not shown');

    await block(false);
    await openManualAdd(c, '.empty-wallet-manual');
    await c.until(`document.querySelector('.product-tile')`, 'the card catalogue again');
    await c.tap('.product-tile');
    await c.until(`document.querySelector('.add-card-tail')`, 'the add-card form again');
    await c.type('.add-card-tail', '1234');
    await c.pause(600);
    await c.tap('.add-card-modal .ant-btn-primary');
    await c.until(`!document.querySelector('.add-card-modal') && document.querySelector('.payment-assistant')`, 'the saved card');

    const openBill = async () => {
      await c.tap('.mobile-tabbar [data-nav-key="wallet"]');
      await c.until(`document.querySelector('.card-title')`, 'the card list');
      await c.tap('.card-title');
      await c.until(`document.querySelector('.ant-drawer .card-section-edit .ant-collapse-header')`, 'the card detail');
      await c.tap('.ant-drawer .card-section-edit .ant-collapse-header');
      await c.until(`document.querySelector('.ant-drawer .manual-bill-edit')`, 'the bill section');
      await c.tap('.ant-drawer .manual-bill-edit');
      await c.until(`document.querySelector('.manual-bill-modal input#due')`, 'the statement form');
      await c.setValue('.manual-bill-modal input#due', '2030-01-15');
    };
    await openBill();
    await block(true);
    await c.tap('.manual-bill-modal .ant-btn-primary');
    await refused();
    await c.tap('.manual-bill-modal .ant-modal-close');
    await c.until(`!document.querySelector('.manual-bill-modal .ant-modal-container')`, 'the statement form to close');
    assert.ok(!(await c.text()).includes('2030-01-15'), 'the unsaved due date is not shown');
    assert.ok(!String(await stored('cardybara-card-edits-v1')).includes('2030-01-15'), 'the due date was not stored');

    await block(false);
    await c.tap('.ant-drawer .manual-bill-edit');
    await c.until(`document.querySelector('.manual-bill-modal input#due')`, 'the statement form again');
    await c.setValue('.manual-bill-modal input#due', '2030-01-15');
    await c.tap('.manual-bill-modal .ant-btn-primary');
    await c.until(`!document.querySelector('.manual-bill-modal .ant-modal-container')`, 'the statement form to close');
    await c.until(`document.body.innerText.includes('2030-01-15')`, 'the saved due date');
    await assertCleanConsole(c, lang);

    await c.goto('/#wallet');
    await c.until(`document.querySelector('.card-title')`, 'the card after a reload');
    await c.tap('.card-title');
    await c.until(`document.querySelector('.ant-drawer .card-section-edit .ant-collapse-header')`, 'the card detail after a reload');
    await c.tap('.ant-drawer .card-section-edit .ant-collapse-header');
    await c.until(`document.querySelector('.ant-drawer .manual-bill-section')?.innerText.includes('2030-01-15')`, 'the due date after a reload');
    await assertCleanConsole(c, `${lang} after reload`);
  }, {init});
});
