// `node scripts/density-check.mjs`: the quiet-UI density check (stl00/Cardybara#683). Builds dist/web if stale, opens each
// screen at 375x812 in headless Chrome with a synthetic 5-card wallet and a fixed clock (loopback only; every other
// request is answered by an in-page stub), counts what is visible in the first viewport, and prints the table against
// scripts/density-budgets.mjs. The `-busy` screens use a busier synthetic wallet (#750) and also check that the overdue
// tag stays on screen and that no row or page heading says where a figure came from (#1080). Exits 1 when an enforcing screen is over budget, a screen cannot be measured, or a must-show
// item is missing, or a must-not-show one is there. `unnamed` (#1053) counts visible, enabled button / [role=button] / a[href] / .ant-btn on the whole screen
// with no accessible name (no text, aria-label, aria-labelledby or title; aria-hidden icons are not text).
// The `-zh` screens (#1079) are every phone screen again with the wallet in zh-CN.
// The `ext-` screens (#751) measure the packaged extension's wallet page (release/, installed unpacked in a clean profile
// the way scripts/e2e-extension.mjs does) at a 1280x800 desktop viewport, with the same wallet and clock; no bank page is
// opened. They need release/ built: without it they are left out locally and fail on GitHub Actions.
// The `desktop-` screens (#1169) measure dist/web, the PWA, at the same 1280x800 viewport. They need no release/. The browser
// is made to report desktop Chrome, so the wallet is as a desktop user without a connector sees it; no extension is loaded.
// Without Chrome it skips locally and fails on GitHub Actions.
import {existsSync, mkdtempSync, rmSync} from 'node:fs';
import {appendFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {PHONE, withPhone} from '../tests/helpers/mobile-chrome.mjs';
import {extractPackage, locateZip} from './e2e-extension.mjs';
import {prepareWebTestBuild} from '../tests/helpers/web-test-build.mjs';
import {findChrome} from './dev-collector/chrome-launcher.mjs';
import {GUIDE_KEY} from '../src/webFirstLaunch.js';
import {CJK_CHAR, CJK_WEIGHT, NOT_PRIMARY, PARAGRAPH_CHARS, SCREENS} from './density-budgets.mjs';

// ---- the synthetic wallet: made-up cards, tails, dates and amounts -------------------------------------------------
const NOW = '2026-11-10T18:00:00.000Z';
const card = (id, bank, name, tail, currency = 'USD') => ({id, bank, name, tail, currency, identitySource: 'manual'});
const CARDS = [
  card('synthetic-a', 'Amex US', 'The Platinum Card', '1111'),
  card('synthetic-b', 'Chase', 'Sapphire Reserve', '2222'),
  card('synthetic-c', 'Amex US', 'American Express Gold Card', '3333'),
  card('synthetic-d', 'Bilt', 'Synthetic Card', '4444'),
  card('synthetic-e', 'Amex HK', 'The Platinum Card', '5555', 'HKD'),
];
const bill = (statement, due) => ({statement, minimum: 10, due, at: '2026-11-08T12:00:00.000Z'});
const EDITS = [
  {cardId: 'synthetic-a', feeDate: {month: 3, day: 15}, bill: bill(120, '2026-11-13')},
  {cardId: 'synthetic-b', feeDate: {month: 8, day: 1}, bill: bill(80, '2026-11-08')},
  {cardId: 'synthetic-c', feeDate: {month: 6, day: 1}, bill: bill(60, '2026-11-25')},
  {cardId: 'synthetic-e', feeDate: {month: 12, day: 20}},
];
const set = (key, value) => `localStorage.setItem(${JSON.stringify(key)},${JSON.stringify(value)});`;
const FIXED_CLOCK = `(()=>{const Real=Date,shift=Real.parse(${JSON.stringify(NOW)})-Real.now();
  globalThis.Date=class extends Real{constructor(...a){super(...(a.length?a:[Real.now()+shift]));}static now(){return Real.now()+shift;}};})();`;
const NO_NETWORK = `(()=>{const real=window.fetch.bind(window);window.fetch=async(url,init)=>{url=String(url);if(url.startsWith(location.origin)||url.startsWith('/'))return real(url,init);return new Response('{}',{status:400,headers:{'Content-Type':'application/json'}});};})();`;
export const INIT = FIXED_CLOCK + NO_NETWORK + set('cardybara-language', 'en-US') + set(GUIDE_KEY, '1')
  + set('cardybara-wallet-cards-v1', JSON.stringify(CARDS)) + set('cardybara-card-edits-v1', JSON.stringify(EDITS))
  + set('cardybara-backup-nudge-v1', JSON.stringify({firstCardAt: Date.parse(NOW) - 10 * 86400000}));

// Settings (#679) is measured signed in with three synthetic Plaid cards over two institutions, one needing a new login.
// Sync is off, and the gateway's card list is answered in the page.
const READ = Date.parse(NOW) / 1000 - 3600;
const plaidCard = (n, itemId, institution, extra) => ({itemId, accountId: 'acc_' + n, institution, name: `Synthetic Card ${n}`, mask: String(n).repeat(4), currency: 'USD',
  balance: 10 * n, statementBalance: 5 * n, minimumPayment: 1, dueDate: '2026-12-0' + n, isOverdue: false, aprs: [], readAt: READ, ...extra});
export const PLAID = {
  items: [{itemId: 'item_1', institution: 'Chase', status: 'ok', historicalComplete: true}, {itemId: 'item_2', institution: 'Synthetic Platypus Bank', status: 'login_required', historicalComplete: true}],
  cards: [plaidCard(6, 'item_1', 'Chase'), plaidCard(7, 'item_1', 'Chase'), plaidCard(8, 'item_2', 'Synthetic Platypus Bank')],
};
const SETTINGS_SETUP = `(()=>{const real=window.fetch;window.fetch=async(url,init)=>String(url).includes('/v2/plaid/cards')?new Response(JSON.stringify(${JSON.stringify(PLAID)}),{status:200,headers:{'Content-Type':'application/json'}}):real(url,init);})();`
  + set('cardybara-account-session-v1', JSON.stringify({token: 'cbs_' + 'A'.repeat(43), expiresAt: 4000000000, email: 'synthetic.user@example.test'}))
  + set('cardybara-sync-v1', JSON.stringify({on: false})) + set('cardybara-plaid-cards-v1', JSON.stringify(PLAID));

// #1051: the Account page, signed in with the same synthetic session, sync on, the last sync an hour ago. The gateway is not
// reached (no network), so the page shows the signed-in card as stored.
const SYNCED_AT = Date.parse(NOW) - 3600000;
const ACCOUNT_SETUP = set('cardybara-account-session-v1', JSON.stringify({token: 'cbs_' + 'A'.repeat(43), expiresAt: 4000000000, email: 'synthetic.user@example.test'}))
  + set('cardybara-sync-v1', JSON.stringify({on: true, revision: 1, changedAt: null, syncedAt: SYNCED_AT}));

// #750: the busy wallet. The same five cards in the states that add tags, lines and banners, one per card: an overdue
// bill (a), a Plaid-linked card (b, matched by issuer and last four), a due date the bank printed without a year (c), a
// credit balance (d), and a sixth card found on a bank page whose last reading is weeks old (f). All made up.
export const BUSY_OVERDUE_TAIL = '1111';
const BUSY_CARDS = [...CARDS, {id: 'synthetic-f', bank: 'Chase', name: 'Freedom Unlimited', tail: '6666', currency: 'USD', identitySource: 'bank-page'}];
const BUSY_EDITS = [
  {cardId: 'synthetic-a', feeDate: {month: 3, day: 15}, bill: {statement: 120, minimum: 10, due: '2026-11-05', at: '2026-11-04T12:00:00.000Z'}},
  {cardId: 'synthetic-e', feeDate: {month: 12, day: 20}},
];
const reading = (id, capturedAt, fields) => ({id, capturedAt, fields, fieldCapturedAt: Object.fromEntries(Object.keys(fields).map(k => [k, capturedAt]))});
const bankEntry = (attemptedAt, patches) => ({status: 'updated', attemptedAt, receivedCount: patches.length, patches});
// In the shape of the live store (src/live.js), which src/bankReadings.js reads and writes.
export const BUSY_LIVE = {
  'Amex US': bankEntry('2026-11-09T15:00:00.000Z', [reading('synthetic-c', '2026-11-09T15:00:00.000Z', {balance: 60, statement: 60, minimum: 10, duePartial: 'Nov 28'})]),
  Bilt: bankEntry('2026-11-09T15:00:00.000Z', [reading('synthetic-d', '2026-11-09T15:00:00.000Z', {balance: -25.5, statement: 0, minimum: 0})]),
  Chase: bankEntry('2026-10-01T15:00:00.000Z', [reading('synthetic-f', '2026-10-01T15:00:00.000Z', {balance: 300, statement: 90, minimum: 25, due: '2026-10-26'})]),
};
export const BUSY_PLAID = {items: [{itemId: 'item_1', institution: 'Chase', status: 'ok', historicalComplete: true}],
  cards: [plaidCard(2, 'item_1', 'Chase', {mask: '2222', name: 'Synthetic Chase Card', dueDate: '2026-11-28'})]};
export const BUSY_SETUP = set('cardybara-wallet-cards-v1', JSON.stringify(BUSY_CARDS)) + set('cardybara-card-edits-v1', JSON.stringify(BUSY_EDITS))
  + set('cardybara-bank-live-v1', JSON.stringify(BUSY_LIVE)) + set('cardybara-plaid-cards-v1', JSON.stringify(BUSY_PLAID));

// #1289: the desktop PWA with a connector connected. A test-only stand-in for the bridge port, in the page: a loopback page may
// name the connector id in localStorage (src/platform/connector.js), and `chrome.runtime.connect` answers hello with a
// synthetic `ready` and its schema-2 state. Nothing in src/ knows about it. The state: one bank read in full (Amex US), one
// partly read (Chase: a card with a missing field, points for some cards only), the others never read (Bilt, Amex HK).
export const CONNECTOR_STATE = {
  schema: 2, revision: 1, runtimeBuild: 'synthetic-1', run: {status: 'complete', jobs: [
    {bank: 'Amex US', status: 'updated', received: 2, finishedAt: Date.parse(NOW) - 3600000, phase: 'complete', pages: 3, rejected: 0, rejectReasons: {}, hasTab: false, sections: {
      card: {status: 'updated', count: 2, expected: 2, coverage: [{cardId: 'synthetic-a', complete: true, missing: []}, {cardId: 'synthetic-c', complete: true, missing: []}]},
      reward: {status: 'updated', count: 2, expected: 2, readCards: 2, coverage: [{cardId: 'synthetic-a', complete: true}, {cardId: 'synthetic-c', complete: true}]}}},
    {bank: 'Chase', status: 'partial', received: 1, finishedAt: Date.parse(NOW) - 3600000, phase: 'complete', pages: 2, rejected: 1, rejectReasons: {unconfirmed: 1}, hasTab: false, sections: {
      card: {status: 'partial', count: 1, expected: 1, coverage: [{cardId: 'synthetic-b', complete: false, missing: ['due']}]},
      reward: {status: 'partial', count: 0, expected: 1, readCards: 0, coverage: [{cardId: 'synthetic-b', complete: false, reason: 'reward_not_seen'}]}}},
  ]}, lastBankJobs: {}, records: {}, agentRecords: [],
};
const CONNECTOR_ID = 'a'.repeat(32);
export const CONNECTOR_STAND_IN = `(()=>{const state=${JSON.stringify(CONNECTOR_STATE)};
  const hub=()=>{const h=[];return {add:f=>h.push(f),all:()=>h};};
  const connect=(id,{name}={})=>{const onMessage=hub(),onDisconnect=hub();
    return {name,onMessage:{addListener:f=>onMessage.add(f)},onDisconnect:{addListener:f=>onDisconnect.add(f)},disconnect(){},
      postMessage(m){setTimeout(()=>{if(m.type==='hello')onMessage.all().forEach(f=>f({type:'ready',ok:true,requestId:m.requestId,version:'1.1.0',state}));},0);}};};
  window.chrome=Object.assign(window.chrome||{},{runtime:Object.assign(window.chrome?.runtime||{},{connect})});})();`
  + set('cardybara-dev-connector-id', CONNECTOR_ID);

// ---- how each screen is reached ------------------------------------------------------------------------------------
export const ROUTES = {
  overview: async c => { await c.goto('/#overview'); await c.until(`document.querySelector('.credit-manager')`, 'Overview'); },
  wallet: async c => { await c.goto('/#wallet'); await c.until(`document.querySelectorAll('.wallet-card').length===5`, 'five card tiles'); },
  drawer: async c => { await ROUTES.wallet(c); await c.tap('.wallet-card .card-title'); await c.until(`document.querySelector('.ant-drawer-open .ant-drawer-section')`, 'the card drawer'); },
  credits: async c => { await c.goto('/#credits'); await c.until(`document.querySelector('.credit-row')`, 'credit rows'); },
  // #1288: the wallet-wide Credit ledger, the side panel (bottom sheet on a phone) behind the Credits page's Ledger button.
  ledger: async c => { await ROUTES.credits(c); await c.tap('.wallet-ledger-open'); await c.until(`document.querySelector('.wallet-ledger-drawer.ant-drawer-open .wallet-ledger-row')`, 'the Ledger panel'); },
  'ledger-busy': async c => { await ROUTES.ledger(c); },
  rewards: async c => { await c.goto('/#rewards'); await c.until(`document.querySelector('.ant-layout-content')?.innerText.trim().length>0`, 'Rewards'); },
  guide: async c => { await c.goto('/#guide'); await c.until(`document.querySelector('.guide-details')`, 'Guide'); },
  catalog: async c => { await c.goto('/#catalog'); await c.until(`document.querySelector('.catalog-product')`, 'Catalog'); },
  'overview-empty': async c => { await c.goto('/#overview'); await c.until(`document.querySelector('.empty-wallet-manual')`, 'the empty Overview'); },
  'wallet-empty': async c => { await c.goto('/#wallet'); await c.until(`document.querySelector('.empty-wallet-manual')`, 'the empty wallet page'); },
  'overview-busy': async c => { await ROUTES.overview(c); await c.until(`document.querySelector('.payment-row[data-state="overdue"]')`, 'the overdue payment row'); },
  'wallet-busy': async c => { await c.goto('/#wallet'); await c.until(`document.querySelectorAll('.wallet-card').length===6`, 'six card tiles'); },
  'drawer-busy': async c => { await ROUTES['wallet-busy'](c); await c.evaluate(`[...document.querySelectorAll('.wallet-card')].find(e=>e.innerText.includes('•••• ${BUSY_OVERDUE_TAIL}')).classList.add('density-target')`); await c.tap('.density-target .card-title'); await c.until(`document.querySelector('.ant-drawer-open .ant-drawer-section')`, 'the overdue card\'s drawer'); },
  'credits-busy': async c => { await ROUTES.credits(c); },
  advisor: async c => { await c.goto('/#advisor'); await c.until(`document.querySelector('.chat-sender-actions')&&document.querySelector('.chat-prompts')`, 'the Assistant'); },
  account: async c => { await c.goto('/#account'); await c.until(`document.querySelector('.account-settings .account-sync-switch')`, 'the signed-in Account page'); },
  // #1169: the PWA's Connections page when no connector answered (#1117): the install entry.
  'connector-install': async c => { await c.goto('/#connections'); await c.until(`document.querySelector('.page-connections .connector-install')`, 'the install-the-connector entry'); },
  // #1289: the same page and the Overview with a connector connected (the stand-in above). Each waits for the connected state, so
  // a silent fall-back to the install entry or the none mark fails the check instead of being measured.
  'connections-connected': async c => { await c.goto('/#connections'); await c.until(`document.querySelector('.page-connections .connection-indicator.ready')&&document.querySelectorAll('.page-connections .connection-card').length>=2`, 'the connected Bank connections page (a connected indicator and at least two bank cards)'); },
  'overview-connected': async c => { await c.goto('/#overview'); await c.until(`document.querySelector('.credit-manager')&&document.querySelector('.app-header .connector-mark.connected')`, 'the Overview with the connected mark'); },
  'ext-connections': async c => { await c.goto('/#connections'); await c.until(`document.querySelector('.connection-card')`, 'the bank connection cards'); },
  settings: async c => { await c.goto('/#settings'); await c.until(`document.querySelector('.plaid-cards')?.innerText.includes('Synthetic Card 8')`, 'the connected cards'); },
};
// #740: the empty wallet, the first thing a new user sees. The same page with no cards stored.
const EMPTY_SETUP = `localStorage.removeItem('cardybara-wallet-cards-v1');localStorage.removeItem('cardybara-card-edits-v1');localStorage.removeItem('cardybara-backup-nudge-v1');`;
const SETUP = {settings: SETTINGS_SETUP, account: ACCOUNT_SETUP, 'overview-empty': EMPTY_SETUP, 'wallet-empty': EMPTY_SETUP,
  'overview-busy': BUSY_SETUP, 'wallet-busy': BUSY_SETUP, 'drawer-busy': BUSY_SETUP, 'credits-busy': BUSY_SETUP,
  'ledger-busy': BUSY_SETUP, 'connections-connected': CONNECTOR_STAND_IN, 'overview-connected': CONNECTOR_STAND_IN};

// Runs in the page.
const measureExpression = screen => `(()=>{
  const cfg=${JSON.stringify({within: screen.within || null, rows: screen.rows || null, rowButtonExclude: screen.rowButtonExclude || null, buttonExclude: screen.buttonExclude || null, filters: screen.filters || null, paragraphExclude: screen.paragraphExclude || null, mustShow: screen.mustShow || null, mustNotShow: screen.mustNotShow || null})};
  const root=cfg.within?document.querySelector(cfg.within):document.body;
  if(!root)return null;
  const rendered=el=>{const r=el.getBoundingClientRect();if(!(r.width>0&&r.height>0))return false;
    for(let e=el;e&&e!==document.documentElement;e=e.parentElement){const s=getComputedStyle(e);if(s.display==='none'||s.visibility==='hidden'||+s.opacity===0)return false;}
    return !el.closest('[aria-hidden="true"],[inert]');};
  const inView=el=>{const r=el.getBoundingClientRect();return r.bottom>0&&r.top<innerHeight&&r.right>0&&r.left<innerWidth;};
  const all=(sel,scope=root)=>[...scope.querySelectorAll(sel)].filter(rendered);
  const seen=sel=>all(sel).filter(inView);
  const weight=t=>t.length+(t.match(new RegExp(${JSON.stringify(CJK_CHAR.source)},'gu'))||[]).length*${CJK_WEIGHT - 1};
  const paragraphs=seen('.ant-typography-secondary').filter(e=>(e.tagName==='DIV'||weight(e.innerText.trim())>=${PARAGRAPH_CHARS})&&!e.parentElement.closest('.ant-typography-secondary')&&!(cfg.paragraphExclude&&e.closest(cfg.paragraphExclude)));
  const out={buttons:seen('.ant-btn').filter(b=>!cfg.buttonExclude||!b.closest(cfg.buttonExclude)).length,primaries:seen('.ant-btn-primary').filter(b=>!b.matches(${JSON.stringify(NOT_PRIMARY)})).length,tags:seen('.ant-tag').length,alerts:seen('.ant-alert').length,paragraphs:paragraphs.length};
  // #1053: the accessible name of every visible, focusable control on the whole screen (not only the first viewport).
  const textOf=n=>n.nodeType===3?n.textContent:n.nodeType===1&&!n.matches('[aria-hidden="true"],script,style')?(n.tagName==='IMG'?n.getAttribute('alt')||'':[...n.childNodes].map(textOf).join(' ')):'';
  const named=el=>{const labelled=(el.getAttribute('aria-labelledby')||'').split(/\s+/).map(id=>id&&document.getElementById(id)).filter(Boolean).map(textOf).join(' ');
    return [el.getAttribute('aria-label'),labelled,textOf(el),el.getAttribute('title')].some(t=>t&&t.trim().length>0);};
  out.unnamed=all('button,[role="button"],a[href],.ant-btn').filter(el=>!el.disabled&&el.getAttribute('aria-disabled')!=='true'&&!named(el)).length;
  if(cfg.rows){const rows=all(cfg.rows),most=f=>Math.max(0,...rows.map(f));out.rows=rows.length;
    out.tagsPerRow=most(r=>all('.ant-tag',r).length);
    out.buttonsPerRow=most(r=>all('.ant-btn',r).filter(b=>!cfg.rowButtonExclude||!b.matches(cfg.rowButtonExclude)).length);}
  if(cfg.filters)out.filterRows=all(cfg.filters).length;
  if(cfg.mustShow)out.shown=Object.fromEntries(cfg.mustShow.map(m=>[m.name,all(m.row).filter(r=>!m.rowText||r.innerText.includes(m.rowText)).some(r=>(!m.firstViewport||inView(r))&&all('.ant-tag',r).some(t=>t.innerText.trim()===m.tag&&(!m.firstViewport||inView(t))))]));
  // #1080: text nodes, so a transparent or hidden child of a row is not read as visible.
  const visibleText=el=>{const w=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);let s='';
    for(let n;(n=w.nextNode());)if(rendered(n.parentElement)&&inView(n.parentElement))s+=n.textContent;return s;};
  if(cfg.mustNotShow)out.hidden=Object.fromEntries(cfg.mustNotShow.map(m=>{
    const scope=sel=>[...document.querySelectorAll(sel)].filter(rendered);
    if(m.collapsed){const found=scope(m.collapsed);return [m.name,found.length?found.filter(e=>e.querySelector('[aria-expanded="true"]')).length:null];}
    // No row at all means the screen was not measured, so a renamed selector cannot pass quietly.
    return [m.name,scope(m.rows).length?scope(m.in).filter(e=>new RegExp(m.phrase,'u').test(visibleText(e))).length:null];
  }));
  return out;
})()`;

// Counts once the screen has stopped changing: the same numbers three times running, 300 ms apart.
export async function measure(c, screen) {
  let last = '', same = 0;
  for (let i = 0; i < 40; i++) {
    const counts = await c.evaluate(measureExpression(screen));
    const text = JSON.stringify(counts);
    same = counts && text === last ? same + 1 : 0;
    if (same >= 2) return counts;
    last = text;
    await c.pause(300);
  }
  throw Error(`${screen.id}: the counts never settled (last ${last})`);
}

export function judge(screens, measured) {
  const rows = [];
  for (const screen of screens) for (const [metric, budget] of Object.entries(screen.budget)) {
    const count = measured[screen.id]?.[metric];
    // A screen with rows to judge but none on screen has not met its per-row budget; it was not measured.
    const missing = count === undefined || (metric.endsWith('PerRow') && !measured[screen.id].rows);
    const over = !missing && count > budget;
    rows.push({screen: screen.label, metric, count: missing ? null : count, budget, baseline: screen.baseline?.[metric], mode: screen.mode, over, failed: screen.mode === 'enforce' && (over || missing)});
  }
  // The red line of #682: what must stay on screen however quiet the rest is. Missing fails in either mode.
  for (const screen of screens) for (const m of screen.mustShow || []) {
    const shown = measured[screen.id]?.shown?.[m.name];
    rows.push({screen: screen.label, metric: m.name, count: shown === undefined ? null : shown ? 1 : 0, need: 1, mode: screen.mode, over: shown === false, failed: shown !== true});
  }
  // #1080: and what must not: `count` is the rows that show provenance, or the sections found open.
  for (const screen of screens) for (const m of screen.mustNotShow || []) {
    const count = measured[screen.id]?.hidden?.[m.name];
    rows.push({screen: screen.label, metric: m.name, count: count ?? null, budget: 0, mode: screen.mode, over: count > 0, failed: count !== 0});
  }
  return {rows, failed: rows.some(r => r.failed)};
}

export function formatTable({rows}) {
  const status = r => r.failed ? 'FAIL' : r.count === null ? 'not measured' : r.over ? 'over' : 'ok';
  return ['| Screen | Metric | Now | Budget | Recorded | Mode | Result |', '|---|---|---|---|---|---|---|',
    ...rows.map(r => `| ${r.screen} | ${r.metric} | ${r.count ?? '-'} | ${r.need ? '>= ' + r.need : '<= ' + r.budget} | ${r.baseline ?? '-'} | ${r.mode} | ${status(r)} |`)].join('\n');
}

export const DESKTOP = {width: 1280, height: 800};
export const RELEASE_DIR = fileURLToPath(new URL('../release', import.meta.url));
// #1169: what platform.connectorInstallable reads (src/platform/web.js), the same on every machine: desktop Chrome. Only the
// browser's client hints are stubbed; no extension answers, so the wallet never collects.
export const DESKTOP_CHROME = `Object.defineProperty(Navigator.prototype,'userAgentData',{get:()=>({mobile:false,platform:'macOS',brands:[{brand:'Google Chrome',version:'140'},{brand:'Chromium',version:'140'}]}),configurable:true});`;

// The packaged extension from release/ (checked against its SHA256SUMS), unpacked into a temporary directory.
export async function prepareExtension(release = RELEASE_DIR) {
  const {zip, sums} = await locateZip(release);
  const dir = mkdtempSync(join(tmpdir(), 'cardybara-density-ext-'));
  process.once('exit', () => rmSync(dir, {recursive: true, force: true}));
  return extractPackage(zip, sums, dir);
}

// A screen's route and setup are its `route` (the web screen it mirrors, for the extension screens) or its id.
// `dir` is only built when a web screen needs it, `extension` only unpacked when an extension screen does.
export async function runDensity({dir, extension, screens = SCREENS, routes = ROUTES, init = INIT, setup = SETUP} = {}) {
  const measured = {};
  for (const screen of screens) {
    const key = screen.route || screen.id, ext = screen.runtime === 'extension', desktop = screen.runtime === 'desktop';
    const where = ext ? {extension: extension ??= await prepareExtension(), viewport: DESKTOP, mobile: false}
      : {dir: dir ??= prepareWebTestBuild(), ...(desktop && {viewport: DESKTOP, mobile: false})};
    // One browser per screen: no state carries over.
    await withPhone(async c => { await routes[key](c); measured[screen.id] = await measure(c, screen); }, {...where, init: init + (desktop ? DESKTOP_CHROME : '') + (screen.language ? set('cardybara-language', screen.language) : '') + (setup[key] || '')});
  }
  return {measured, ...judge(screens, measured)};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const usable = await findChrome().then(() => true).catch(() => false);
  if (!usable) {
    console.log('density-check: no Chrome on this machine, not run');
    process.exit(process.env.GITHUB_ACTIONS ? 1 : 0);
  }
  let screens = SCREENS;
  if (!existsSync(RELEASE_DIR)) {
    if (process.env.GITHUB_ACTIONS) { console.error('density-check: release/ is not built; run npm run build:release first'); process.exit(1); }
    console.log('density-check: release/ is not built, the extension screens are not run (npm run build:release)');
    screens = SCREENS.filter(s => s.runtime !== 'extension');
  }
  const result = await runDensity({screens});
  const table = formatTable(result);
  const title = `First viewport: web ${PHONE.width}x${PHONE.height}, web desktop (desktop-) and extension (ext-) ${DESKTOP.width}x${DESKTOP.height}; synthetic 5-card wallet (busy: 6 cards); en-US, -zh zh-CN`;
  console.log(`${title}\n\n${table}`);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `### UI density\n\n${title}\n\n${table}\n`);
  if (result.failed) { console.error('\ndensity-check: an enforcing screen is over its budget, a must-show item is missing or a must-not-show one is visible (scripts/density-budgets.mjs)'); process.exit(1); }
}
