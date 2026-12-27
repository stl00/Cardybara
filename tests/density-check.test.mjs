// #683: the density check itself. The budgets file has the screens of #682; report mode never fails; enforcing mode fails
// on a deliberately noisy page in real headless Chrome (a static fixture on loopback, no app build).
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {OVERDUE_TAG, OVERDUE_TAG_ZH, PROVENANCE, SCREENS} from '../scripts/density-budgets.mjs';
import {DESKTOP, formatTable, judge, runDensity} from '../scripts/density-check.mjs';
import {withPhone} from './helpers/mobile-chrome.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';

const dir = await mkdtemp(join(tmpdir(), 'cardybara-density-'));
test.after(() => rm(dir, {recursive: true, force: true}));
const tag = '<span class="ant-tag">tag</span>', btn = '<button class="ant-btn">act</button>';
// Noisy: 3 buttons, an alert, a long secondary line and a row with 2 tags and 2 buttons. None of the hidden ones, the one
// below the first viewport or the ⋯ in the row may count.
const NOISY = `<!doctype html><meta name="viewport" content="width=device-width"><div id="root">
  <div class="ant-alert">alert</div>
  <div class="ant-typography ant-typography-secondary">A paragraph.</div>
  <span class="ant-typography ant-typography-secondary">short label</span>
  <div class="row">${tag}${tag}${btn}<button class="ant-btn more-menu-trigger">...</button></div>
  ${btn}
  <div style="display:none">${btn}${tag}</div><div aria-hidden="true">${btn}</div><div style="opacity:0">${btn}</div>
  <div style="margin-top:2000px">${btn}<div class="row">${tag}${tag}${tag}</div></div>
</div>`;
await writeFile(join(dir, 'index.html'), NOISY);
// #749: two visible primaries (a second one slipped into a banner); the ⋯ of MoreMenu, the ⌄ of the add-card split button,
// a hidden primary and one below the fold are not counted.
const PRIMARY = '<button class="ant-btn ant-btn-primary">go</button>';
const TWO_PRIMARIES = `<!doctype html><meta name="viewport" content="width=device-width"><div id="root">
  ${PRIMARY}<button class="ant-btn ant-btn-primary add-card-more">v</button>
  <div class="ant-alert">${PRIMARY}<button class="ant-btn ant-btn-primary more-menu-trigger">...</button></div>
  <div style="display:none">${PRIMARY}</div><div style="margin-top:2000px">${PRIMARY}</div>
</div>`;
await writeFile(join(dir, 'two-primaries.html'), TWO_PRIMARIES);
// #750: the red line. A tile with the overdue tag, and the same tile without it (the tag on another card, one below the
// fold, and a hidden one do not count).
const overdueTile = withTag => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><div id="root">
  <div class="tile">•••• 2222 <span class="ant-tag">${OVERDUE_TAG}</span></div>
  <div class="tile">•••• 1111 ${withTag ? `<span class="ant-tag">${OVERDUE_TAG}</span>` : '<span class="ant-tag">11/28 payment</span>'}<span class="ant-tag" style="display:none">${OVERDUE_TAG}</span></div>
  <div style="margin-top:2000px" class="tile">•••• 1111 <span class="ant-tag">${OVERDUE_TAG}</span></div>
</div>`;
// #1080: provenance on a tile or a row, and the same screen without it. The sentence in a hidden or transparent child, or
// below the first viewport, or outside a row and the heading, is not on screen. The data source section open or closed.
const provenance = (name, shown, expanded) => writeFile(join(dir, name + '.html'), `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><div id="root">
  <div class="page-heading">Overview</div>
  <div class="tile">•••• 1111 <span>Due 2026-11-28 (inferred)</span> <span>Not read</span>${shown}
    <span style="display:none">Read 2026-11-08</span><span style="opacity:0">Balance updated 2026-11-08</span></div>
  <p>From your bank · read 2026-11-08</p>
  <div style="margin-top:2000px" class="tile">Year inferred from the read date</div>
  <div class="card-data-source"><div role="button" aria-expanded="${expanded}">Data source</div></div>
</div>`);
await provenance('quiet', '', false);
await provenance('noisy-row', '<span class="ant-tag">Balance updated 2026-11-08</span>', true);
await writeFile(join(dir, 'with-tag.html'), overdueTile(true));
await writeFile(join(dir, 'without-tag.html'), overdueTile(false));
// #1053: icon-only controls. The first page has five unnamed ones (a bare icon button, a link, a role=button, an icon whose own
// aria-label is not a name, a title-less ant-btn) and every kind of name that does count; hidden, disabled and below-the-fold
// ones count or not as the rule says. The second names the unnamed ones.
const ICON = '<span class="anticon" role="img" aria-label="close"><svg width="10" height="10" aria-hidden="true"></svg></span>';
const NAMED = `<button aria-label="Close">${ICON}</button><button title="Info">${ICON}</button><span id="lbl">Search</span><button aria-labelledby="lbl">${ICON}</button>
  <button>Pay</button><button>${ICON}<span class="visually-hidden">More</span></button><a href="#x" aria-label="Home">${ICON}</a>`;
const SKIPPED = `<button style="display:none">${ICON}</button><div aria-hidden="true"><button>${ICON}</button></div><button disabled>${ICON}</button><a>${ICON}</a>`;
const unnamedPage = body => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><div id="root">${body}${SKIPPED}</div>`;
await writeFile(join(dir, 'unnamed.html'), unnamedPage(`${NAMED}<button>${ICON}</button><a href="#y">${ICON}</a><div role="button" tabindex="0">${ICON}</div>
  <button class="ant-btn ant-btn-icon-only">${ICON}</button><div style="margin-top:2000px"><button>${ICON}</button></div>`));
await writeFile(join(dir, 'named.html'), unnamedPage(`${NAMED}<button aria-label="Add">${ICON}</button><a href="#y" aria-label="Back">${ICON}</a><div role="button" tabindex="0" aria-label="Open">${ICON}</div>
  <button class="ant-btn ant-btn-icon-only" aria-label="Go">${ICON}</button><div style="margin-top:2000px"><button aria-label="End">${ICON}</button></div>`));
// #1079: secondary Text spans. A 20-character Chinese caveat is a paragraph; a label and a date are not. Of the English
// lines only the one of 40 characters counts, not the one of 39.
const secondary = (name, lines) => writeFile(join(dir, name + '.html'), `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><div id="root">
  ${lines.map(t => `<span class="ant-typography ant-typography-secondary">${t}</span>`).join('<br>')}</div>`);
await secondary('zh-caveat', ['积分价值只是估算，实际兑换请以银行页面为准']);
await secondary('zh-labels', ['待更新', '2026年11月13日', '读取时间未知']);
await secondary('en-lines', ['x'.repeat(39), 'x'.repeat(40)]);
await writeFile(join(dir, '_headers'), '/*\n');
// #1169: three buttons at the left and one at x=1000, inside 1280x800 and outside a phone's 375.
const WIDE = `<!doctype html><meta charset="utf-8"><div id="root">${btn}${btn}${btn}<button class="ant-btn" style="position:absolute;left:1000px;top:10px">far</button></div>`;
await writeFile(join(dir, 'wide.html'), WIDE);
// #751: a minimal unpacked extension whose wallet page (index.html) is noisy. One of its buttons sits at x=1000, inside
// the 1280x800 desktop viewport and outside a phone's 375.
const extDir = join(dir, 'extension');
await mkdir(extDir);
await writeFile(join(extDir, 'manifest.json'), JSON.stringify({manifest_version: 3, name: 'Synthetic density fixture', version: '1.0'}));
await writeFile(join(extDir, 'index.html'), `<!doctype html><meta charset="utf-8"><div id="root">${btn}${btn}${btn}<button class="ant-btn" style="position:absolute;left:1000px;top:10px">far</button></div>`);
const chrome = await findChrome().then(() => withPhone(async () => true, {dir})).catch(err => {
  if (process.env.GITHUB_ACTIONS) throw err;
  console.warn('no working Chrome, density fixture test skipped: ' + err.message);
  return false;
});
// #751's extension screen needs a Chrome that can install an unpacked extension over CDP (Extensions.loadUnpacked).
// chrome-headless-shell opens pages but has no Extensions domain; there the extension test is skipped, never on CI.
const extensionChrome = chrome && await withPhone(async () => true, {extension: extDir, viewport: {width: 1280, height: 800}, mobile: false}).catch(err => {
  if (process.env.GITHUB_ACTIONS) throw err;
  console.warn('this Chrome cannot load an unpacked extension, extension density test skipped: ' + err.message);
  return false;
});

const noisy = mode => ({id: 'noisy', label: 'Noisy', mode, rows: '.row', rowButtonExclude: '.more-menu-trigger', budget: {buttons: 1, tags: 1, alerts: 0, paragraphs: 0, tagsPerRow: 1, buttonsPerRow: 1}});
const routes = {noisy: c => c.goto('/')};

test('enforcing mode fails a noisy page; report mode only prints it', {timeout: 90000, skip: !chrome && 'no working Chrome on this machine'}, async () => {
  const enforced = await runDensity({dir, screens: [noisy('enforce')], routes, init: ''});
  assert.deepEqual(enforced.measured.noisy, {buttons: 3, primaries: 0, tags: 2, alerts: 1, paragraphs: 1, unnamed: 0, rows: 2, tagsPerRow: 3, buttonsPerRow: 1});
  assert.equal(enforced.failed, true);
  assert.deepEqual(enforced.rows.filter(r => r.failed).map(r => r.metric), ['buttons', 'tags', 'alerts', 'paragraphs', 'tagsPerRow']);
  assert.match(formatTable(enforced), /\| Noisy \| buttons \| 3 \| <= 1 \| - \| enforce \| FAIL \|/);
  const reported = await runDensity({dir, screens: [noisy('report')], routes, init: ''});
  assert.equal(reported.failed, false);
  assert.match(formatTable(reported), /\| report \| over \|/);
});

test('an enforcing screen with two visible primaries fails', {timeout: 90000, skip: !chrome && 'no working Chrome on this machine'}, async () => {
  const screen = {id: 'two', label: 'Two primaries', mode: 'enforce', budget: {primaries: 1, buttons: 4}};
  const result = await runDensity({dir, screens: [screen], routes: {two: c => c.goto('/two-primaries.html')}, init: ''});
  assert.equal(result.measured.two.primaries, 2);
  assert.equal(result.measured.two.buttons, 4);
  assert.equal(result.failed, true);
  assert.deepEqual(result.rows.filter(r => r.failed).map(r => r.metric), ['primaries']);
});

test('an enforcing extension screen over budget fails (#751), measured at the desktop viewport', {timeout: 90000, skip: !extensionChrome && 'no Chrome that can load an unpacked extension on this machine'}, async () => {
  const screen = mode => ({id: 'ext-noisy', label: 'Noisy extension', route: 'noisy', runtime: 'extension', mode, budget: {buttons: 3}});
  const routes = {noisy: async c => { await c.goto('/#noisy'); await c.until(`location.protocol==='chrome-extension:'&&innerWidth===1280&&innerHeight===800`, 'the extension page at 1280x800'); }};
  const enforced = await runDensity({extension: extDir, screens: [screen('enforce')], routes, init: ''});
  assert.equal(enforced.measured['ext-noisy'].buttons, 4, 'the button at x=1000 is in the desktop viewport');
  assert.equal(enforced.failed, true);
  assert.match(formatTable(enforced), /\| Noisy extension \| buttons \| 4 \| <= 3 \| - \| enforce \| FAIL \|/);
  const reported = await runDensity({extension: extDir, screens: [screen('report')], routes, init: ''});
  assert.equal(reported.failed, false);
});

test('a desktop- screen (#1169) runs at 1280x800 on the web build, and an over-budget one fails in enforce mode', {timeout: 90000, skip: !chrome && 'no working Chrome on this machine'}, async () => {
  const screen = mode => ({id: 'desktop-wide', label: 'Wide', route: 'wide', runtime: 'desktop', mode, budget: {buttons: 3}});
  // Served over http, not from an extension, at the desktop size, as desktop Chrome with no connector.
  const routes = {wide: async c => { await c.goto('/wide.html'); await c.until(`location.protocol==='http:'&&innerWidth===${DESKTOP.width}&&innerHeight===${DESKTOP.height}&&navigator.userAgentData.mobile===false&&navigator.userAgentData.platform==='macOS'`, 'the web page at 1280x800'); }};
  const enforced = await runDensity({dir, screens: [screen('enforce')], routes, init: ''});
  assert.equal(enforced.measured['desktop-wide'].buttons, 4, 'the button at x=1000 is in the desktop viewport');
  assert.equal(enforced.failed, true);
  assert.match(formatTable(enforced), /\| Wide \| buttons \| 4 \| <= 3 \| - \| enforce \| FAIL \|/);
  assert.equal((await runDensity({dir, screens: [screen('report')], routes, init: ''})).failed, false);
});

const DESKTOP_IDS = ['overview', 'wallet', 'drawer', 'credits', 'ledger', 'rewards', 'advisor', 'settings', 'account', 'overview-busy', 'credits-busy'].map(id => 'desktop-' + id).concat('desktop-connections');

test('the desktop- screens (#1169) mirror the phone screens\' budgets and guards; none is left in report', () => {
  for (const id of DESKTOP_IDS.slice(0, -1)) {
    const phone = SCREENS.find(s => 'desktop-' + s.id === id), wide = SCREENS.find(s => s.id === id);
    assert.equal(wide.runtime, 'desktop', id);
    assert.equal(wide.route, phone.id);
    assert.deepEqual(wide.budget, phone.budget, id);
    for (const k of ['within', 'rows', 'rowButtonExclude', 'buttonExclude', 'filters', 'paragraphExclude', 'mustShow']) assert.deepEqual(wide[k], phone[k], `${id} ${k}`);
  }
  for (const id of ['overview', 'wallet', 'credits', 'overview-busy', 'credits-busy'])
    assert.equal(SCREENS.find(s => s.id === 'desktop-' + id).mustNotShow?.[0].phrase, PROVENANCE.source, id);
  const connections = SCREENS.find(s => s.id === 'desktop-connections'), {tagsPerRow, ...mirrored} = SCREENS.find(s => s.id === 'ext-connections').budget;
  assert.equal(connections.route, 'connector-install');
  assert.deepEqual(connections.budget, mirrored);
  // #1289: the connected screens carry the budgets of their no-connector or extension mirrors.
  assert.deepEqual(SCREENS.find(s => s.id === 'desktop-connections-connected').budget, SCREENS.find(s => s.id === 'ext-connections').budget);
  assert.deepEqual(SCREENS.find(s => s.id === 'desktop-overview-connected').budget, SCREENS.find(s => s.id === 'desktop-overview').budget);
  // #1170: every desktop screen enforces.
  // #1289: except the connected Bank connections page, recorded over budget with a follow-up (see density-budgets.mjs).
  assert.deepEqual(SCREENS.filter(s => s.runtime === 'desktop' && s.mode === 'report').map(s => s.id), ['desktop-connections-connected']);
});

test('the extension screens (#751) mirror the phone screens\' budgets; the ones left in report are named', () => {
  for (const id of ['overview', 'wallet', 'drawer', 'credits', 'rewards', 'advisor']) {
    const phone = SCREENS.find(s => s.id === id), ext = SCREENS.find(s => s.id === 'ext-' + id);
    assert.equal(ext.runtime, 'extension', id);
    assert.equal(ext.route, id);
    assert.deepEqual(ext.budget, phone.budget, id);
    for (const k of ['within', 'rows', 'rowButtonExclude', 'buttonExclude', 'filters', 'paragraphExclude']) assert.equal(ext[k], phone[k], `${id} ${k}`);
  }
  assert.deepEqual(SCREENS.filter(s => s.runtime === 'extension' && s.mode === 'report').map(s => s.id), []);
});

test('every screen allows one primary; the screens of #749 have a button budget of 4', () => {
  for (const s of SCREENS) assert.equal(s.budget.primaries, 1, s.id);
  for (const id of ['wallet', 'credits', 'rewards', 'guide', 'catalog']) {
    const s = SCREENS.find(x => x.id === id);
    assert.equal(s.budget.buttons, 4, id);
    assert.equal(s.mode, 'enforce', id);
  }
  // #1518: a third, shorter bill row fits the phone's first viewport; the wide screens keep 6.
  for (const [id, max] of Object.entries({overview: 7, 'overview-busy': 7, 'ext-overview': 6, 'desktop-overview': 6, 'desktop-overview-busy': 6})) assert.equal(SCREENS.find(x => x.id === id).budget.buttons, max, id);
});

test('the red line: a missing overdue tag fails, in either mode', {timeout: 90000, skip: !chrome && 'no working Chrome on this machine'}, async () => {
  const screen = (id, mode) => ({id, label: id, mode, budget: {}, mustShow: [{name: 'overdue tag', row: '.tile', rowText: '•••• 1111', tag: OVERDUE_TAG, firstViewport: true}]});
  const routes = {with: c => c.goto('/with-tag.html'), without: c => c.goto('/without-tag.html')};
  const shown = await runDensity({dir, screens: [screen('with', 'enforce')], routes, init: ''});
  assert.equal(shown.failed, false);
  assert.match(formatTable(shown), /\| with \| overdue tag \| 1 \| >= 1 \| - \| enforce \| ok \|/);
  for (const mode of ['enforce', 'report']) {
    const missing = await runDensity({dir, screens: [screen('without', mode)], routes, init: ''});
    assert.equal(missing.failed, true, mode);
    assert.match(formatTable(missing), /\| without \| overdue tag \| 0 \| >= 1 \| - \| \w+ \| FAIL \|/);
  }
  assert.equal(judge([screen('with', 'enforce')], {}).failed, true, 'not measured');
});

test('a provenance line on a tile or row, or an open data source, fails in either mode (#1080)', {timeout: 90000, skip: !chrome && 'no working Chrome on this machine'}, async () => {
  const screen = (id, mode) => ({id, label: id, mode, budget: {}, mustNotShow: [
    {name: 'no provenance', in: '.tile,.page-heading', rows: '.tile', phrase: PROVENANCE.source},
    {name: 'data source collapsed', collapsed: '.card-data-source'}]});
  const routes = {quiet: c => c.goto('/quiet.html'), 'noisy-row': c => c.goto('/noisy-row.html')};
  const quiet = await runDensity({dir, screens: [screen('quiet', 'enforce')], routes, init: ''});
  assert.deepEqual(quiet.measured.quiet.hidden, {'no provenance': 0, 'data source collapsed': 0});
  assert.equal(quiet.failed, false);
  for (const mode of ['enforce', 'report']) {
    const noisy = await runDensity({dir, screens: [screen('noisy-row', mode)], routes, init: ''});
    assert.equal(noisy.failed, true, mode);
    assert.match(formatTable(noisy), /\| noisy-row \| no provenance \| 1 \| <= 0 \| - \| \w+ \| FAIL \|/);
    assert.match(formatTable(noisy), /\| noisy-row \| data source collapsed \| 1 \| <= 0 \| - \| \w+ \| FAIL \|/);
  }
  assert.equal(judge([screen('quiet', 'enforce')], {}).failed, true, 'not measured');
});

test('the provenance guard is on the busy screens, their zh-CN runs and the extension mirrors (#1080)', () => {
  for (const id of ['overview-busy', 'wallet-busy', 'credits-busy', 'overview-busy-zh', 'wallet-busy-zh', 'credits-busy-zh', 'ext-overview', 'ext-wallet', 'ext-credits'])
    assert.equal(SCREENS.find(s => s.id === id).mustNotShow?.[0].phrase, PROVENANCE.source, id);
  for (const id of ['drawer-busy', 'drawer-busy-zh']) assert.equal(SCREENS.find(s => s.id === id).mustNotShow?.[0].collapsed, '.card-data-source', id);
  for (const text of ['来自银行 · 读取于 11/08', '來自銀行 · 尚未讀取金額', 'Read 2026-11-08', '余额更新于 11/08', 'Balance updated Nov 8', '（年份按读取日期推断）', ' (year inferred from the read date)', '本地导入记录'])
    assert.match(text, PROVENANCE);
  for (const text of ['（推断）', ' (inferred)', 'Not read', '还款日未读取', 'Read time unknown', '2 cards were not read']) assert.doesNotMatch(text, PROVENANCE);
});

test('the busy screens (#750) have the calm budgets and check the overdue tag', () => {
  for (const id of ['overview', 'wallet', 'drawer', 'credits', 'ledger']) {
    const calm = SCREENS.find(s => s.id === id), busy = SCREENS.find(s => s.id === id + '-busy');
    assert.deepEqual(busy.budget, calm.budget, id);
    for (const k of ['within', 'rows', 'rowButtonExclude', 'buttonExclude', 'filters', 'paragraphExclude']) assert.equal(busy[k], calm[k], `${id} ${k}`);
  }
  for (const id of ['overview-busy', 'wallet-busy', 'drawer-busy', 'credits-busy', 'ledger-busy']) assert.equal(SCREENS.find(s => s.id === id).mode, 'enforce', id);
  assert.deepEqual(SCREENS.find(s => s.id === 'overview-busy').mustShow.map(m => [m.row, m.tag, m.firstViewport]), [['.payment-row[data-state="overdue"]', OVERDUE_TAG, true]]);
  assert.deepEqual(SCREENS.find(s => s.id === 'wallet-busy').mustShow.map(m => [m.row, m.rowText, m.tag]), [['.wallet-card', '•••• 1111', OVERDUE_TAG]]);
});

test('within budget passes; an enforcing screen that was not measured fails', () => {
  const screen = {id: 's', label: 'S', mode: 'enforce', budget: {buttons: 2, tagsPerRow: 1}};
  assert.equal(judge([screen], {s: {buttons: 2, rows: 1, tagsPerRow: 1}}).failed, false);
  assert.equal(judge([screen], {s: {buttons: 2, rows: 0, tagsPerRow: 0}}).failed, true, 'no rows on screen');
  assert.equal(judge([screen], {}).failed, true);
});

const PHONE_IDS = ['overview', 'wallet', 'drawer', 'credits', 'ledger', 'rewards', 'guide', 'catalog', 'settings', 'overview-empty', 'wallet-empty', 'advisor', 'account', 'overview-busy', 'wallet-busy', 'drawer-busy', 'credits-busy', 'ledger-busy'];

test('the budgets cover the screens of #683, each with today\'s numbers recorded', () => {
  assert.deepEqual(SCREENS.map(s => s.id), ['overview', 'wallet', 'drawer', 'credits', 'ledger', 'rewards', 'guide', 'catalog', 'settings', 'overview-empty', 'wallet-empty', 'advisor', 'account', 'overview-busy', 'wallet-busy', 'drawer-busy', 'credits-busy', 'ledger-busy', 'ext-connections', 'ext-overview', 'ext-wallet', 'ext-drawer', 'ext-credits', 'ext-rewards', 'ext-advisor', ...PHONE_IDS.map(id => id + '-zh'), ...DESKTOP_IDS, 'desktop-connections-connected', 'desktop-overview-connected']);
  for (const s of SCREENS) {
    assert.ok(['report', 'enforce'].includes(s.mode), s.id);
    assert.deepEqual(Object.keys(s.baseline), Object.keys(s.budget), s.id);
  }
});

test('the Assistant screens (#1050) stay in SCREENS and enforce, with the chips as one filter row', () => {
  for (const id of ['advisor', 'ext-advisor']) {
    const s = SCREENS.find(x => x.id === id);
    assert.ok(s, id + ' is measured');
    assert.equal(s.mode, 'enforce', id);
    assert.deepEqual(s.budget, {alerts: 1, paragraphs: 1, buttons: 4, primaries: 1, filterRows: 1, unnamed: 0}, id);
    assert.equal(s.buttonExclude, '.chat-prompts', id);
  }
  assert.equal(SCREENS.find(x => x.id === 'ext-advisor').runtime, 'extension');
});

test('the Account and extension Bank connections screens (#1051) stay in SCREENS and enforce', () => {
  for (const id of ['account', 'ext-connections']) {
    const s = SCREENS.find(x => x.id === id);
    assert.ok(s, id + ' is measured');
    assert.equal(s.mode, 'enforce', id);
    for (const [metric, max] of Object.entries({alerts: 1, paragraphs: 1, primaries: 1, buttons: 6})) assert.equal(s.budget[metric], max, `${id} ${metric}`);
  }
  const connections = SCREENS.find(x => x.id === 'ext-connections');
  assert.equal(connections.runtime, 'extension');
  assert.equal(connections.rows, '.connection-card');
  assert.equal(connections.budget.tagsPerRow, 1);
  assert.equal(SCREENS.find(x => x.id === 'account').runtime, undefined, 'the Account page is measured on the phone web build');
});

test('CI runs the check after building the web app and the extension package', async () => {
  const workflow = await readFile(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  assert.ok(workflow.indexOf('run: node scripts/density-check.mjs') > workflow.indexOf('run: npm run build:web'));
  assert.ok(workflow.indexOf('run: node scripts/density-check.mjs') > workflow.indexOf('run: npm run build:release'));
});

test('every enforced screen has a paragraphs budget, so no screen skips rule 4 (#1052)', () => {
  for (const s of SCREENS.filter(x => x.mode === 'enforce')) assert.equal(typeof s.budget.paragraphs, 'number', s.id);
  for (const s of SCREENS.filter(x => /^(ext-)?(wallet|drawer)(-busy)?$/.test(x.id))) assert.equal(s.budget.paragraphs, 1, s.id);
});

test('an icon-only control without an accessible name fails an enforcing screen; naming it passes (#1053)', {timeout: 90000, skip: !chrome && 'no working Chrome on this machine'}, async () => {
  const screen = mode => ({id: 'names', label: 'Names', mode, budget: {unnamed: 0}});
  const routes = {names: c => c.goto('/unnamed.html')};
  const bad = await runDensity({dir, screens: [screen('enforce')], routes, init: ''});
  assert.equal(bad.measured.names.unnamed, 5, 'five unnamed, including the one below the first viewport; hidden, disabled and href-less ones are not counted');
  assert.equal(bad.failed, true);
  assert.match(formatTable(bad), /\| Names \| unnamed \| 5 \| <= 0 \| - \| enforce \| FAIL \|/);
  assert.equal((await runDensity({dir, screens: [screen('report')], routes, init: ''})).failed, false);
  const good = await runDensity({dir, screens: [screen('enforce')], routes: {names: c => c.goto('/named.html')}, init: ''});
  assert.equal(good.measured.names.unnamed, 0);
  assert.equal(good.failed, false);
});

test('every screen budgets unnamed controls at 0 (#1053)', () => {
  for (const s of SCREENS) assert.equal(s.budget.unnamed, 0, s.id);
});

test('every phone screen is measured in zh-CN with the same budgets and must-show items (#1079)', () => {
  for (const id of PHONE_IDS) {
    const en = SCREENS.find(s => s.id === id), zh = SCREENS.find(s => s.id === id + '-zh');
    assert.equal(zh.language, 'zh-CN', id);
    assert.equal(zh.route, id);
    assert.deepEqual(zh.budget, en.budget, id);
    for (const k of ['within', 'rows', 'rowButtonExclude', 'buttonExclude', 'filters', 'paragraphExclude', 'runtime']) assert.equal(zh[k], en[k], `${id} ${k}`);
    assert.deepEqual((zh.mustShow || []).map(m => [m.name, m.row, m.rowText, m.tag]), (en.mustShow || []).map(m => [m.name, m.row, m.rowText, OVERDUE_TAG_ZH]), id);
  }
  // #1154 brought the Overview within budget, so no Chinese screen is left in report.
  assert.deepEqual(SCREENS.filter(s => s.language && s.mode !== 'enforce').map(s => s.id), []);
});

test('a one-line Chinese caveat is a paragraph; a short label or a date is not, and English counts by characters (#1079)', {timeout: 90000, skip: !chrome && 'no working Chrome on this machine'}, async () => {
  const count = async name => (await runDensity({dir, screens: [{id: name, label: name, mode: 'report', budget: {paragraphs: 0}}], routes: {[name]: c => c.goto(`/${name}.html`)}, init: ''})).measured[name].paragraphs;
  assert.equal(await count('zh-caveat'), 1);
  assert.equal(await count('zh-labels'), 0);
  assert.equal(await count('en-lines'), 1);
});

test('a zh-CN screen is opened in Chinese (#1079)', {timeout: 90000, skip: !chrome && 'no working Chrome on this machine'}, async () => {
  const screen = {id: 'lang', label: 'Language', mode: 'enforce', language: 'zh-CN', budget: {buttons: 1}};
  const routes = {lang: async c => { await c.goto('/named.html'); assert.equal(await c.evaluate(`localStorage.getItem('cardybara-language')`), 'zh-CN'); }};
  await runDensity({dir, screens: [screen], routes, init: `localStorage.setItem('cardybara-language','en-US');`});
});

// #1289: the connected desktop screens run against the test-only connector stand-in, and a run that does not see a connected
// state fails instead of measuring the install entry.
test('the connected desktop screens see a connected state; without the stand-in the route fails (#1289)', {timeout: 240000, skip: !chrome && 'no working Chrome on this machine'}, async () => {
  const {measured} = await runDensity({screens: SCREENS.filter(s => /-connected$/.test(s.id))});
  assert.ok(measured['desktop-connections-connected'].rows >= 2, 'at least two bank cards');
  assert.equal(measured['desktop-overview-connected'].unnamed, 0);
  const screen = SCREENS.find(s => s.id === 'desktop-connections-connected');
  await assert.rejects(runDensity({screens: [screen], setup: {}}), /connected Bank connections page/, 'no stand-in: the install entry is not measured');
  assert.equal(SCREENS.find(s => s.id === 'desktop-overview-connected').mode, 'enforce');
});
