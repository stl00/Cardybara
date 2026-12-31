// Card merges through the real wallet page (stl00/Cardybara#457): `npm run dev`'s page (Vite dev server, so the page has bank
// collection) in headless Chrome, synthetic cards only, no bank and no network beyond loopback. The extension's state message is
// posted the way the real extension posts it. Needs Chrome that can start; skipped otherwise, never on GitHub Actions.
import test from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {cardProducts} from '../src/productCatalog.js';
import {ACTIVE_BANKS} from '../extension-next/providers.js';
import {withPhone} from './helpers/mobile-chrome.mjs';
import {runCardMerges} from '../src/cardMergeFlow.js';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';

const A = cardProducts.find(p => ACTIVE_BANKS.includes(p.bank));
const manual = (id, tail) => ({id, bank: A.bank, region: A.region, name: A.name, currency: A.currency || 'USD', identitySource: 'manual', ...(tail ? {tail} : {})});
const bankCard = {id: `discovered-${A.bank.toLowerCase().replaceAll(' ', '-')}-4321`, bank: A.bank, region: A.region, currency: A.currency || 'USD', tail: '4321', name: A.name, identitySource: 'bank-page'};
const state = (revision, runId) => ({channel: 'cardybara-extension', version: '1.1.0', ok: true, state: {schema: 2, revision, discoveredCards: [bankCard], run: {id: runId, status: 'complete', startedAt: Date.now(), jobs: []}, records: {}, disabled: [], lastBankJobs: {}, agentRecords: []}});
const seed = (cards, edits) => `localStorage.setItem('cardybara-wallet-cards-v1', ${JSON.stringify(JSON.stringify(cards))});localStorage.setItem('cardybara-card-edits-v1', ${JSON.stringify(JSON.stringify(edits))});`;

const ok = await findChrome().then(() => withPhone(async () => true, {origin: 'http://127.0.0.1:1'}), () => false).catch(err => {
  if (process.env.GITHUB_ACTIONS) throw err;
  console.warn('Chrome cannot start here, merge page test skipped: ' + err.message);
  return false;
});

async function withDevPage(init, fn) {
  process.env.CARDYBARA_DEV_COLLECTOR = '0';
  const snapshot = readFileSync(new URL('../public/data.example.json', import.meta.url), 'utf8');
  const server = await createServer({server: {host: '127.0.0.1', port: 0, strictPort: false}, logLevel: 'silent', plugins: [{name: 'test-wallet', configureServer(s) { s.middlewares.use((req, res, next) => req.url?.split('?')[0] === '/data.json' ? (res.setHeader('content-type', 'application/json'), res.end(snapshot)) : next()); }}]});
  await server.listen();
  try { return await withPhone(fn, {origin: `http://127.0.0.1:${server.config.server.port}`, init}); } finally { await server.close(); }
}
const stored = (c, key) => c.evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(key)})||'[]')`);
const ids = async c => (await stored(c, 'cardybara-wallet-cards-v1')).map(x => x.id).sort();

test('a manual card and the bank card of its product merge once, keep what the user set, and can be undone', {skip: !ok && 'no usable Chrome', timeout: 120000}, async () => {
  await withDevPage(seed([manual('manual-1', '4321')], [{cardId: 'manual-1', feeDate: {month: 3, day: 15}}]), async c => {
    await c.goto('/');
    // A cost and a benefit record on the manual card, written by the page's own stores.
    await c.evaluate(`(async()=>{const cost=await import('/src/costStore.js');await cost.appendCostEvent('fee','manual-1',{start:'2026-01-01',end:'2026-12-31',currency:'USD',listedFee:95,charged:95,refund:0,waiver:'none',note:''});const p=await import('/src/personalStore.js');await p.appendBenefitEvent(JSON.stringify(['manual-1','rule.x','2026-01-01','2026-12-31']),'used','rule.x@1');})()`);
    await c.evaluate(`window.postMessage(${JSON.stringify(state(1, 'run-1'))},location.origin)`);
    await c.until(`document.querySelector('.card-merge-notice')`, 'the merge notice');
    assert.deepEqual(await ids(c), [bankCard.id], 'one card, no duplicate');
    const edits = await stored(c, 'cardybara-card-edits-v1');
    assert.deepEqual(edits.find(e => e.cardId === bankCard.id)?.feeDate?.month, 3, 'the fee date the user set is kept');
    const moved = await c.evaluate(`(async()=>{const cost=await import('/src/costStore.js'),p=await import('/src/personalStore.js');return {cost:(await cost.readCostEvents()).map(e=>e.cardId),benefit:(await p.readBenefitEvents()).map(e=>JSON.parse(e.key)[0])}})()`);
    assert.deepEqual(moved, {cost: [bankCard.id], benefit: [bankCard.id]});
    // The same state again (a later refresh) changes nothing.
    await c.evaluate(`window.postMessage(${JSON.stringify(state(2, 'run-1'))},location.origin)`);
    await c.pause(500);
    assert.deepEqual(await ids(c), [bankCard.id]);
    await c.tap('.card-merge-notice button.ant-btn');
    await c.until(`!document.querySelector('.card-merge-notice')`, 'the merge notice to go');
    assert.deepEqual(await ids(c), [bankCard.id, 'manual-1'].sort());
    const back = await c.evaluate(`(async()=>{const cost=await import('/src/costStore.js');return (await cost.readCostEvents()).map(e=>e.cardId)})()`);
    assert.deepEqual(back, ['manual-1']);
    // The undone pair is not suggested again by the next refresh.
    await c.evaluate(`window.postMessage(${JSON.stringify(state(3, 'run-2'))},location.origin)`);
    await c.pause(500);
    assert.deepEqual(await ids(c), [bankCard.id, 'manual-1'].sort());
  });
});

test('two manual cards of one product: the page asks once, and the answer leaves no duplicate', {skip: !ok && 'no usable Chrome', timeout: 120000}, async () => {
  await withDevPage(seed([manual('manual-1', '4321'), manual('manual-2', '4321')], []), async c => {
    await c.goto('/');
    await c.evaluate(`window.postMessage(${JSON.stringify(state(1, 'run-1'))},location.origin)`);
    await c.until(`document.querySelector('.card-merge-modal')`, 'the prompt');
    assert.equal(await c.evaluate(`document.querySelectorAll('.card-merge-modal .card-merge-question').length`), 1, 'one question');
    assert.equal((await ids(c)).length, 3, 'nothing was merged before the answer');
    await c.tap('.card-merge-modal .ant-radio-wrapper', {text: A.name});
    await c.tap('.card-merge-ok');
    await c.until(`!document.querySelector('.card-merge-modal')`, 'the prompt to close');
    await c.until(`document.querySelector('.card-merge-notice')`, 'the merge notice');
    assert.equal((await ids(c)).length, 2, 'the chosen card merged, the other stays');
  });
});

// #704: the friction pass (#680) on the same page. The likely card is already chosen, so one tap on OK answers; the
// dialog has no field to type in. A manual card that two bank cards claim is not chosen for either.
const radios = c => c.evaluate(`[...document.querySelectorAll('.card-merge-modal input[type=radio]')].map(r=>[r.value,r.checked])`);
const typeable = `document.querySelectorAll('.card-merge-modal input:not([type=radio]),.card-merge-modal textarea,.card-merge-modal [contenteditable=true]').length`;

test('the merge question comes with the likely card chosen; one tap on OK merges it', {skip: !ok && 'no usable Chrome', timeout: 120000}, async () => {
  await withDevPage(seed([manual('manual-1', '4321'), manual('manual-2', '4321')], []), async c => {
    await c.goto('/');
    await c.evaluate(`window.postMessage(${JSON.stringify(state(1, 'run-1'))},location.origin)`);
    await c.until(`document.querySelector('.card-merge-modal .card-merge-ok')`, 'the prompt');
    assert.deepEqual(await radios(c), [['manual-1', true], ['manual-2', false], ['none', false]], 'the first candidate is chosen');
    assert.equal(await c.evaluate(typeable), 0, 'nothing to type');
    assert.equal(await c.evaluate(`document.querySelector('.card-merge-ok').disabled`), false, 'OK is ready');
    await c.tap('.card-merge-ok');
    await c.until(`!document.querySelector('.card-merge-modal')`, 'the prompt to close');
    await c.until(`document.querySelector('.card-merge-notice')`, 'the merge notice');
    assert.deepEqual(await ids(c), [bankCard.id, 'manual-2'].sort(), 'the chosen card merged, the other stays');
  });
});

test('a manual card claimed by two bank cards is not chosen for either; OK waits for an answer', {skip: !ok && 'no usable Chrome', timeout: 120000}, async () => {
  const twin = {...bankCard, id: bankCard.id + '-b'};
  const two = (revision, runId) => { const s = state(revision, runId); s.state.discoveredCards = [bankCard, twin]; return s; };
  await withDevPage(seed([manual('manual-1', '4321')], []), async c => {
    await c.goto('/');
    await c.evaluate(`window.postMessage(${JSON.stringify(two(1, 'run-1'))},location.origin)`);
    await c.until(`document.querySelectorAll('.card-merge-modal .card-merge-question').length===2`, 'one question per bank card');
    assert.ok((await radios(c)).every(([, checked]) => !checked), 'nothing is chosen');
    assert.equal(await c.evaluate(typeable), 0, 'nothing to type');
    assert.equal(await c.evaluate(`document.querySelector('.card-merge-ok').disabled`), true, 'OK waits for an answer');
    assert.ok((await ids(c)).includes('manual-1'), 'nothing merged before the answer');
  });
});

// #1637: one notice for all new merges, once, closing itself; the undo stays on the merged card's ⋯ menu.
const tails = ['1001', '1002', '1003', '1004', '1005'];
const manuals = tails.map(t => manual('manual-' + t, t));
const banks = tails.map(t => ({...bankCard, id: bankCard.id.replace('4321', t), tail: t, name: A.name}));
const later = {...bankCard, id: bankCard.id.replace('4321', '1006'), tail: '1006'};
const discovered = (revision, runId, cards) => { const s = state(revision, runId); s.state.discoveredCards = cards; return s; };
const post = (c, s) => c.evaluate(`window.postMessage(${JSON.stringify(s)},location.origin)`);
// The init script runs on every load: seed only the first one.
const seedOnce = entries => `if(!localStorage.getItem('test-seeded')){localStorage.setItem('test-seeded','1');${Object.entries(entries).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)},${JSON.stringify(JSON.stringify(v))});`).join('')}}`;
const notices = c => c.evaluate(`document.querySelectorAll('.card-merge-notice .ant-alert').length`);
const noticeText = c => c.evaluate(`document.querySelector('.card-merge-notice')?.innerText||''`);
const headingTop = c => c.evaluate(`Math.round(document.querySelector('.page-heading').getBoundingClientRect().top+scrollY)`);
const visibility = (c, value) => c.evaluate(`Object.defineProperty(document,'visibilityState',{value:'${value}',configurable:true});document.dispatchEvent(new Event('visibilitychange'))`);
const ITEM = '.ant-dropdown:not(.ant-dropdown-hidden) .ant-dropdown-menu-item';
async function openCardMenu(c, id) {
  await c.evaluate(`location.hash='wallet'`);
  await c.until(`document.querySelector('.wallet-card .card-title')`, 'the wallet');
  const cards = await stored(c, 'cardybara-wallet-cards-v1');
  const at = cards.find(x => x.id === id);
  await c.evaluate(`[...document.querySelectorAll('.wallet-card')].find(e=>e.innerText.includes(${JSON.stringify(at.tail)})).querySelector('.card-title').setAttribute('data-test-open','1')`);
  await c.tap('[data-test-open]');
  await c.until(`document.querySelector('.card-drawer .ant-drawer-extra .more-menu-trigger')`, 'the card drawer');
  await c.settle();
  await c.tap('.card-drawer .ant-drawer-extra .more-menu-trigger');
  await c.until(`document.querySelector('${ITEM}')`, 'the menu');
}
const menuText = c => c.evaluate(`[...document.querySelectorAll('${ITEM}')].map(e=>e.innerText.trim()).join('|')`);

test('five merges: one floating notice that leaves by itself without moving the page, and is not said again', {skip: !ok && 'no usable Chrome', timeout: 180000}, async () => {
  await withDevPage(seedOnce({'cardybara-wallet-cards-v1': [...manuals, manual('manual-1006', '1006')]}), async c => {
    await c.goto('/');
    await post(c, discovered(1, 'run-1', banks));
    await c.until(`document.querySelector('.card-merge-notice')`, 'the merge notice');
    const shownAt = Date.now(), top = await headingTop(c);
    assert.equal(await notices(c), 1, 'one notice, not one per card');
    assert.match(await noticeText(c), /5 张卡已和银行读到的合并/);
    assert.match(await noticeText(c), /撤销合并/, 'says where undo is');
    assert.equal(await c.evaluate(`document.querySelectorAll('.card-merge-notice button.ant-btn').length`), 0, 'no undo button for several');
    await c.until(`!document.querySelector('.card-merge-notice')`, 'the notice to leave by itself', 16000);
    const lasted = Date.now() - shownAt;
    assert.ok(lasted > 8000 && lasted < 14000, 'about 10 s, was ' + lasted);
    assert.equal(await headingTop(c), top, 'the heading did not move');
    // A page change, a reload and a new read: nothing again.
    await c.evaluate(`location.hash='wallet'`);
    await c.pause(300);
    assert.equal(await notices(c), 0);
    await c.goto('/');
    await post(c, discovered(2, 'run-1', banks));
    await c.pause(800);
    assert.equal(await notices(c), 0, 'not said again after a reload');
    // A later merge is said alone.
    await post(c, discovered(3, 'run-1', [...banks, later]));
    await c.until(`document.querySelector('.card-merge-notice')`, 'the notice for the new merge');
    assert.equal(await notices(c), 1);
    assert.match(await noticeText(c), /已和银行读到的同一张卡合并/);
    assert.doesNotMatch(await noticeText(c), /张卡已和/);
    assert.equal(await c.evaluate(`document.querySelectorAll('.card-merge-notice button.ant-btn').length`), 1, 'undo button for one');
    await c.tap('.card-merge-notice .ant-alert-close-icon');
    await c.until(`!document.querySelector('.card-merge-notice')`, 'the closed notice to go');
  });
});

test('the notice waits while the page is hidden, or the keyboard or the mouse is on it', {skip: !ok && 'no usable Chrome', timeout: 180000}, async () => {
  await withDevPage(seedOnce({'cardybara-wallet-cards-v1': [manual('manual-1', '4321')]}), async c => {
    await c.goto('/');
    await visibility(c, 'hidden');
    await post(c, state(1, 'run-1'));
    await c.until(`(JSON.parse(localStorage.getItem('cardybara-card-merge-state-v1'))?.undos||[]).length===1`, 'the merge');
    await c.pause(500);
    assert.equal(await notices(c), 0, 'not shown to a hidden page');
    assert.equal((await c.evaluate(`JSON.parse(localStorage.getItem('cardybara-card-merge-state-v1')).undos[0].announced`)), false, 'not counted as told');
    await visibility(c, 'visible');
    await c.until(`document.querySelector('.card-merge-notice')`, 'the notice on the visible page');
    await c.pause(2000);
    await visibility(c, 'hidden');
    await c.pause(11000);
    assert.equal(await notices(c), 1, 'no time passes while hidden');
    await visibility(c, 'visible');
    await c.evaluate(`document.querySelector('.card-merge-notice .ant-alert-close-icon').focus({focusVisible:true})`);
    await c.pause(11000);
    assert.equal(await notices(c), 1, 'waits while focused');
    await c.evaluate(`document.activeElement.blur();document.querySelector('.card-merge-notice').dispatchEvent(new PointerEvent('pointerover',{bubbles:true,pointerType:'mouse'}))`);
    await c.pause(11000);
    assert.equal(await notices(c), 1, 'waits while hovered');
    await c.evaluate(`document.querySelector('.card-merge-notice').dispatchEvent(new PointerEvent('pointerout',{bubbles:true,pointerType:'mouse',relatedTarget:document.body}))`);
    await c.until(`!document.querySelector('.card-merge-notice')`, 'the notice to leave after', 14000);
  });
});

test('records stored before the change: no notice, and the card menu undoes until the window ends', {skip: !ok && 'no usable Chrome', timeout: 180000}, async () => {
  // The wallet as the old build left it: merged cards and undo records with no `announced`.
  const m = new Map([['cardybara-wallet-cards-v1', JSON.stringify([...manuals, ...banks])]]);
  const storage = {getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k)};
  const none = async () => [];
  await runCardMerges({storage, io: {readCostEvents: none, readBenefitEvents: none, rewriteCostEvents: none, rewriteBenefitEvents: none}});
  const saved = Object.fromEntries([...m].map(([k, v]) => [k, JSON.parse(v)]));
  const old = saved['cardybara-card-merge-state-v1'];
  assert.equal(old.undos.length, 5);
  old.undos.forEach(u => delete u.announced);
  await withDevPage(seedOnce(saved), async c => {
    await c.goto('/');
    await post(c, discovered(1, 'run-1', banks));
    await c.pause(800);
    assert.equal(await notices(c), 0, 'old records count as told');
    await openCardMenu(c, banks[0].id);
    assert.match(await menuText(c), /撤销合并/);
    await c.tap(ITEM, {text: '撤销合并'});
    await c.until(`(JSON.parse(localStorage.getItem('cardybara-wallet-cards-v1'))||[]).some(x=>x.id==='manual-1001')`, 'the manual card back');
    await c.tap('.card-drawer .ant-drawer-extra .more-menu-trigger');
    await c.until(`document.querySelector('${ITEM}')`, 'the menu again');
    assert.doesNotMatch(await menuText(c), /撤销合并/, 'undone');
    // The next cycle ends the undo window of the others.
    await c.goto('/');
    await post(c, discovered(2, 'run-2', banks));
    await c.until(`JSON.parse(localStorage.getItem('cardybara-card-merge-state-v1')).undos.length===0`, 'the window to end');
    await openCardMenu(c, banks[1].id);
    assert.doesNotMatch(await menuText(c), /撤销合并/, 'gone with the window');
  });
});

test('a merge that joins an open notice gets the full time', {skip: !ok && 'no usable Chrome', timeout: 120000}, async () => {
  await withDevPage(seedOnce({'cardybara-wallet-cards-v1': [manual('manual-1001', '1001'), manual('manual-1002', '1002')]}), async c => {
    await c.goto('/');
    await post(c, discovered(1, 'run-1', banks.slice(0, 1)));
    await c.until(`document.querySelector('.card-merge-notice')`, 'the merge notice');
    await c.pause(8000);
    await post(c, discovered(2, 'run-1', banks.slice(0, 2)));
    await c.until(`document.querySelector('.card-merge-notice')?.innerText.includes('2 张卡')`, 'both merges in one notice', 1500);
    await c.pause(7000);
    assert.equal(await notices(c), 1, 'still there');
    await c.until(`!document.querySelector('.card-merge-notice')`, 'the notice to leave', 8000);
  });
});
