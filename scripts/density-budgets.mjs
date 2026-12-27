// The quiet-UI budgets of stl00/Cardybara#682, the one place they live. What is counted: elements visible on a 375x812
// phone with a synthetic 5-card wallet (scripts/density-check.mjs): screen totals in the first viewport only, per-row and
// filter-row numbers over every rendered row of the page, below the fold included.
//
// `baseline` records the numbers of the day the check landed (2026-11-27), before any screen was changed.
// mode 'report': the numbers are printed, nothing fails. mode 'enforce': a count over its budget fails the check. Each
// screen issue flips its own screen to 'enforce' once it meets the budget.
//
// Metrics: buttons/tags/alerts = visible .ant-btn/.ant-tag/.ant-alert; paragraphs = secondary typography that is a
// Paragraph, or runs to PARAGRAPH_CHARS characters of English (CJK_WEIGHT per Chinese character); tagsPerRow/buttonsPerRow = the most in any one row
// (`rows`, minus `rowButtonExclude`); filterRows = visible filter chip groups.
// `paragraphExclude` (#1033): secondary text inside these is data, not an explanation, and is not a paragraph. On Credits:
// the ledger's per-card amount lines (.wallet-ledger-figures, .wallet-ledger-offcycle). The one paragraph left is the page
// subtitle; the fee-date caveat of a card sits behind its ⓘ. Baselines recorded 2026-12-08 before the change, counted
// without the exclusion, as the issue measured them (5 and 8).
// `buttonExclude` (#1050): buttons inside it are not counted in the screen's `buttons`; the Assistant's prompt chips, one
// role="group" row counted as a filter row, like Credits. Baseline recorded 2026-12-09 before the change: 7 buttons, chips included.
// The ⓘ of InfoTip is not an .ant-btn and is not counted; the ⋯ of MoreMenu is, except per credit row. A wallet tile's ⋯
// shows only on hover, keyboard focus or while its menu is open (#684), so at rest there is none to count.
// primaries (#749) = visible .ant-btn-primary, minus NOT_PRIMARY: the ⋯ of MoreMenu and the ⌄ half of the add-card split
// button open a menu of the same action and are not a second primary. Every screen allows one.
// The screen `buttons` budgets of #749 (wallet, credits, rewards, guide, catalog: one primary + three actions, rule 2 of
// #682) are counted within the page body, like the empty screens of #740: the header's buttons (hide amounts, sign in) are
// the same on every screen. Their baselines were recorded 2026-12-03 within the same body, before the change.
//
// #1052: wallet, wallet-busy, drawer, drawer-busy and their ext- mirrors have paragraphs: 1 (rule 4). Baselines recorded
// 2026-12-09 before the change: 0 on every one, so no caveat moved; the budget keeps a future always-on caveat out.
//
// #1053: unnamed = visible, enabled button / [role="button"] / a[href] / .ant-btn on the whole screen (not just the first
// viewport) with no accessible name: no text, aria-label, aria-labelledby or title (an antd icon's own aria-label is not text).
// Budget 0 everywhere. Baselines recorded 2026-12-09 before the change: 1 on Overview (the Plaid offer's close button), Rewards,
// Guide and Catalog (the Tabs overflow button; the catalog search button) and ext-rewards, 0 elsewhere.
//
// The busy screens (#750) measure the same pages with the busy synthetic wallet of scripts/density-check.mjs (an overdue
// bill, a yearless due date, a stale bank reading, a credit balance, a Plaid-linked card), with the calm screen's budgets.
// `mustShow` is the red line of #682: a row (`row`, optionally the one whose text has `rowText`) shows the tag `tag`,
// within the first viewport when `firstViewport`. A missing one fails the check in either mode.
//
// The desktop screens (#1169, ids `desktop-`) measure dist/web at 1280x800: the PWA, the only interface since #1112. The same
// budgets, `within`, rows and filters as the phone screen named by `route`, and the provenance guard of its `ext-` mirror.
// desktop-connections is the PWA's Bank connections page for desktop Chrome with no connector (the install entry, #1117): the
// budgets of ext-connections without tagsPerRow, as that state has no bank rows. Baselines recorded 2026-12-14, before any
// UI change.
//
// The extension screens (#751, ids `ext-`) measure the packaged extension's wallet page at a 1280x800 desktop viewport:
// the same page, budgets, `within`, rows and filters as the phone screen named by `route`, with what only the extension
// shows (bank refresh, Manage banks, the "refresh bank" notice). Recorded 2026-12-03 before any change. ext-wallet went
// from 5 to 4 buttons when Manage banks moved into the Data menu on desktop (it is also in the side navigation).
// ext-overview and ext-credits enforce since #764. At desktop width on the Overview, Add card is in the Data menu, the
// unjudged-bills notice leaves refreshing to the heading's Refresh all banks, View all is behind the credit card's ⓘ, and
// a payment row's ⋯ and a credit row's actions show on hover or keyboard focus; so does a row's ⋯ on Credits.
export const PARAGRAPH_CHARS = 40;
// A Chinese character or full-width mark counts as three English ones, so a one-line caveat of 14 or more is a paragraph
// and a date or a short label is not. English text has none, so its counts do not change (#1079).
export const CJK_CHAR = /[\p{sc=Han}\u3000-\u303f\uff00-\uffef]/gu;
export const CJK_WEIGHT = 3;
export const OVERDUE_TAG = 'Due date passed';
export const OVERDUE_TAG_ZH = '还款日已过';
export const NOT_PRIMARY = '.more-menu-trigger,.add-card-more';
// #1080, rule 5 of #682: where a figure came from is detail, not headline. `mustNotShow` is its guard: no text matching
// `phrase` is visible, in the first viewport, in any of `in` (a row or the page heading). `collapsed` names a section that
// is there and closed when the screen opens. Like `mustShow`, a failure fails the check in either mode.
export const PROVENANCE = new RegExp([
  '来自银行', '來自銀行', 'From your bank',
  '读取于', '讀取於', '\\bRead (?:\\d|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\\b)',
  '余额更新于', '餘額更新於', 'Balance updated',
  '年份按读取日期推断', '年份按讀取日期推斷', '[Yy]ear inferred',
  '本地导入记录', '本地匯入記錄', 'Locally imported',
].join('|'));
const noProvenance = rows => [{name: 'no provenance on a row or the heading', in: `${rows},.page-heading`, rows, phrase: PROVENANCE.source}];
const DATA_SOURCE_CLOSED = [{name: 'data source collapsed', collapsed: '.card-data-source'}];
// The phone header's language button (owner 2026-12-24, #1465) is on every page, so the screens measured with their header do
// not count it against the page's own buttons. Desktop has a Select there, so its mirrors lose nothing.
const HEADER_LANGUAGE = '.app-header .language-button';
const LEDGER_AMOUNTS = '.wallet-ledger-figures,.wallet-ledger-offcycle';
// Credits since the ledger moved behind its Ledger button: the work list starts on the first screen. Its rows' facts line
// (cap · period end · next cycle) is data, like the ledger amounts, and the buttons in a row count against buttonsPerRow,
// not against the screen's `buttons`, which keeps for the page's own controls (Ledger, ⋯, Filter).
const CREDIT_DATA = LEDGER_AMOUNTS + ',.credit-row-facts';
const CREDIT_ROWS = '.credit-row';
// #1288: the Ledger panel behind the Credits page's Ledger button (bottom sheet on a phone, side panel at desktop width),
// header included. Its figures, the per-currency totals too, are data. Every count was 0 when first measured (2026-12-20,
// before any change); paragraphs is 0, so one always-on caveat line fails.
const LEDGER = {mode: 'enforce', within: '.wallet-ledger-drawer.ant-drawer-open .ant-drawer-section', paragraphExclude: LEDGER_AMOUNTS + ',.wallet-ledger-totals',
  budget: {buttons: 4, tags: 2, alerts: 0, paragraphs: 0, primaries: 1, unnamed: 0},
  baseline: {buttons: 0, tags: 0, alerts: 0, paragraphs: 0, primaries: 0, unnamed: 0}};

// The desktop and extension Overview keep 6 (wideBudget).
const wideBudget = phone => phone.id.startsWith('overview') && phone.budget.buttons === 7 ? {budget: {...phone.budget, buttons: 6}} : {};
// #1518: Overview's buttons went from 6 to 7. No control was added: bills take fewer lines, so a third one, with its ⋯, is in the first viewport.
export const SCREENS = [
  {
    id: 'overview', label: 'Overview', mode: 'enforce',
    buttonExclude: HEADER_LANGUAGE,
    budget: {buttons: 7, tags: 4, alerts: 1, paragraphs: 1, primaries: 1, unnamed: 0},
    baseline: {buttons: 8, tags: 1, alerts: 1, paragraphs: 2, primaries: 2, unnamed: 1},
  },
  {
    id: 'wallet', label: 'Wallet list', mode: 'enforce', within: '.app-content', rows: '.wallet-card',
    budget: {tagsPerRow: 1, buttonsPerRow: 0, alerts: 1, paragraphs: 1, buttons: 4, primaries: 1, unnamed: 0},
    baseline: {tagsPerRow: 4, buttonsPerRow: 2, alerts: 1, paragraphs: 0, buttons: 5, primaries: 2, unnamed: 0},
  },
  {
    id: 'drawer', label: 'Card drawer', mode: 'enforce', within: '.ant-drawer-open .ant-drawer-section', rows: '.credit-row', rowButtonExclude: '.more-menu-trigger', buttonExclude: CREDIT_ROWS,
    budget: {buttonsPerRow: 1, buttons: 4, tags: 2, alerts: 0, paragraphs: 1, primaries: 1, unnamed: 0},
    baseline: {buttonsPerRow: 0, buttons: 7, tags: 6, alerts: 0, paragraphs: 0, primaries: 1, unnamed: 0},
  },
  {
    id: 'credits', label: 'Credits', mode: 'enforce', within: '.app-content', rows: '.credit-row', rowButtonExclude: '.more-menu-trigger', buttonExclude: CREDIT_ROWS, filters: '.credit-filters [role="group"]', paragraphExclude: CREDIT_DATA,
    budget: {tagsPerRow: 1, buttonsPerRow: 1, filterRows: 1, alerts: 1, paragraphs: 1, buttons: 4, primaries: 1, unnamed: 0},
    baseline: {tagsPerRow: 4, buttonsPerRow: 2, filterRows: 2, alerts: 0, paragraphs: 5, buttons: 1, primaries: 0, unnamed: 0},
  },
  {id: 'ledger', label: 'Credit ledger', ...LEDGER},
  {
    id: 'rewards', label: 'Rewards', mode: 'enforce', within: '.app-content',
    budget: {paragraphs: 0, alerts: 1, buttons: 4, primaries: 1, unnamed: 0},
    baseline: {paragraphs: 3, alerts: 0, buttons: 0, primaries: 0, unnamed: 1},
  },
  {
    // #741: one banner and no always-on paragraph on Guide and Catalog. Recorded 2026-12-03 before the change.
    id: 'guide', label: 'Guide', mode: 'enforce', within: '.app-content',
    budget: {alerts: 1, paragraphs: 0, buttons: 4, primaries: 1, unnamed: 0},
    baseline: {alerts: 0, paragraphs: 0, buttons: 0, primaries: 0, unnamed: 1},
  },
  {
    id: 'catalog', label: 'Catalog', mode: 'enforce', within: '.app-content',
    budget: {alerts: 1, paragraphs: 0, buttons: 4, primaries: 1, unnamed: 0},
    baseline: {alerts: 0, paragraphs: 0, buttons: 1, primaries: 0, unnamed: 1},
  },
  {
    // #679: not in the table of #682; its rules (one tag per row, one banner) with the Overview's button budget. Measured
    // signed in with three Plaid cards; a row's own tap target is not an .ant-btn.
    id: 'settings', label: 'Settings', mode: 'enforce', rows: '.plaid-row',
    buttonExclude: HEADER_LANGUAGE,
    budget: {buttons: 6, tags: 3, alerts: 1, paragraphs: 1, tagsPerRow: 1, buttonsPerRow: 0, primaries: 1, unnamed: 0},
    baseline: {buttons: 4, tags: 0, alerts: 0, paragraphs: 4, tagsPerRow: 1, buttonsPerRow: 1, primaries: 1, unnamed: 0},
  },
  {
    // #740: the empty wallet on the web build, 0 cards: one line and one action (the primary and its ⋯). Counted within
    // the page body; the header's own buttons (hide amounts, sign in) are the same on every screen and not the empty
    // state's. Recorded 2026-12-03 before the change, within the same body.
    id: 'overview-empty', label: 'Overview, no cards', mode: 'enforce', within: '.app-content',
    budget: {buttons: 2, alerts: 1, paragraphs: 0, primaries: 1, unnamed: 0},
    baseline: {buttons: 2, alerts: 1, paragraphs: 0, primaries: 1, unnamed: 0},
  },
  {
    id: 'wallet-empty', label: 'Wallet, no cards', mode: 'enforce', within: '.app-content',
    budget: {buttons: 2, alerts: 1, paragraphs: 0, primaries: 1, unnamed: 0},
    baseline: {buttons: 3, alerts: 1, paragraphs: 0, primaries: 1, unnamed: 0},
  },
  {
    // #1050: the Assistant's first viewport before anything is asked (no network: the hosted assistant is not called).
    id: 'advisor', label: 'Assistant', mode: 'enforce', within: '.app-content', filters: '.chat-prompts[role="group"]', buttonExclude: '.chat-prompts',
    budget: {alerts: 1, paragraphs: 1, buttons: 4, primaries: 1, filterRows: 1, unnamed: 0},
    baseline: {alerts: 0, paragraphs: 1, buttons: 7, primaries: 1, filterRows: 0, unnamed: 0},
  },
  {
    // #1051: Account and sync (page 'account'), signed in, sync on, last sync in the past. Recorded 2026-12-09 before any change: the always-on
    // sync sentence and the export caveat were two paragraphs (the caveat now sits behind an ⓘ), five buttons, no banner.
    id: 'account', label: 'Account and sync', mode: 'enforce', within: '.app-content',
    budget: {alerts: 1, paragraphs: 1, buttons: 6, primaries: 1, unnamed: 0},
    baseline: {alerts: 0, paragraphs: 2, buttons: 5, primaries: 0, unnamed: 0},
  },
  // #750: the busy wallet (see above), the calm screens' budgets and rows. Recorded 2026-12-03 before any change.
  // overview-busy: with the busy wallet the page's banner is the short "cannot judge" notice instead of the Plaid offer,
  // so two payment rows fit in the first viewport; with Mark handled and ⋯ on each that was 7 buttons. Since #759 only the
  // first payment row shows Mark handled as a button; on the others it is the first item of the row's ⋯.
  {
    id: 'overview-busy', label: 'Overview, busy', mode: 'enforce',
    buttonExclude: HEADER_LANGUAGE,
    budget: {buttons: 7, tags: 4, alerts: 1, paragraphs: 1, primaries: 1, unnamed: 0},
    baseline: {buttons: 7, tags: 2, alerts: 1, paragraphs: 0, primaries: 1, unnamed: 0},
    mustShow: [{name: 'overdue row in first viewport', row: '.payment-row[data-state="overdue"]', tag: OVERDUE_TAG, firstViewport: true}],
    mustNotShow: noProvenance('.payment-row'),
  },
  {
    id: 'wallet-busy', label: 'Wallet list, busy', mode: 'enforce', within: '.app-content', rows: '.wallet-card',
    budget: {tagsPerRow: 1, buttonsPerRow: 0, alerts: 1, paragraphs: 1, buttons: 4, primaries: 1, unnamed: 0},
    baseline: {tagsPerRow: 1, buttonsPerRow: 0, alerts: 1, paragraphs: 0, buttons: 4, primaries: 1, unnamed: 0},
    mustShow: [{name: 'overdue tag on its tile', row: '.wallet-card', rowText: '•••• 1111', tag: OVERDUE_TAG}],
    mustNotShow: noProvenance('.wallet-card'),
  },
  {
    id: 'drawer-busy', label: 'Card drawer, busy (overdue card)', mode: 'enforce', within: '.ant-drawer-open .ant-drawer-section', rows: '.credit-row', rowButtonExclude: '.more-menu-trigger', buttonExclude: CREDIT_ROWS,
    budget: {buttonsPerRow: 1, buttons: 4, tags: 2, alerts: 0, paragraphs: 1, primaries: 1, unnamed: 0},
    baseline: {buttonsPerRow: 0, buttons: 2, tags: 1, alerts: 0, paragraphs: 0, primaries: 1, unnamed: 0},
    mustNotShow: DATA_SOURCE_CLOSED,
  },
  {
    id: 'credits-busy', label: 'Credits, busy', mode: 'enforce', within: '.app-content', rows: '.credit-row', rowButtonExclude: '.more-menu-trigger', buttonExclude: CREDIT_ROWS, filters: '.credit-filters [role="group"]', paragraphExclude: CREDIT_DATA,
    budget: {tagsPerRow: 1, buttonsPerRow: 1, filterRows: 1, alerts: 1, paragraphs: 1, buttons: 4, primaries: 1, unnamed: 0},
    baseline: {tagsPerRow: 1, buttonsPerRow: 1, filterRows: 1, alerts: 0, paragraphs: 8, buttons: 1, primaries: 0, unnamed: 0},
    mustNotShow: noProvenance('.credit-row'),
  },
  // #1288: the busy wallet has cards with no fee date, so the panel shows their ⓘ.
  {id: 'ledger-busy', label: 'Credit ledger, busy', ...LEDGER},
];

const extension = (route, mode, baseline) => {
  const phone = SCREENS.find(s => s.id === route);
  return {...phone, id: 'ext-' + route, label: phone.label + ', extension 1280x800', route, runtime: 'extension', mode, ...wideBudget(phone), baseline};
};
// The `ext-` screens below are removed by #1119/#1120, once the package has no wallet page; the `desktop-` screens at the
// end of this file (#1169) measure the same pages of the PWA.
SCREENS.push(
  // #1051: the extension's Bank connections page (page 'connections'), 1280x800, the synthetic wallet, no bank page opened,
  // the collector idle. Not a phone screen: the page exists only where the runtime collects. Each bank is one row (card).
  // Recorded 2026-12-09 before any change: 3 paragraphs (subtitle, intro, the Plaid sign-in line), 8 buttons and 3 primaries
  // (Refresh all banks plus one Refresh bank per bank), 3 tags per bank row (status plus the two section tags).
  {id: 'ext-connections', label: 'Bank connections, extension 1280x800', route: 'ext-connections', runtime: 'extension', mode: 'enforce', within: '.app-content', rows: '.connection-card',
    budget: {alerts: 1, paragraphs: 1, buttons: 6, primaries: 1, tagsPerRow: 1, unnamed: 0},
    baseline: {alerts: 0, paragraphs: 3, buttons: 8, primaries: 3, tagsPerRow: 3, unnamed: 0}},
  extension('overview', 'enforce', {buttons: 15, tags: 4, alerts: 1, paragraphs: 1, primaries: 2, unnamed: 0}),
  extension('wallet', 'enforce', {tagsPerRow: 1, buttonsPerRow: 0, alerts: 0, paragraphs: 0, buttons: 5, primaries: 1, unnamed: 0}),
  extension('drawer', 'enforce', {buttonsPerRow: 0, buttons: 3, tags: 0, alerts: 0, paragraphs: 0, primaries: 1, unnamed: 0}),
  extension('credits', 'enforce', {tagsPerRow: 1, buttonsPerRow: 1, filterRows: 1, alerts: 0, paragraphs: 5, buttons: 6, primaries: 1, unnamed: 0}),
  extension('rewards', 'enforce', {paragraphs: 0, alerts: 0, buttons: 2, primaries: 0, unnamed: 1}),
  extension('advisor', 'enforce', {alerts: 0, paragraphs: 1, buttons: 7, primaries: 1, filterRows: 0, unnamed: 0}),
);

// #1080: the extension screens that mirror a guarded busy screen carry the same provenance guard.
for (const [id, rows] of [['ext-overview', '.payment-row'], ['ext-wallet', '.wallet-card'], ['ext-credits', '.credit-row']]) SCREENS.find(s => s.id === id).mustNotShow = noProvenance(rows);

// #1079: every phone screen again in zh-CN, the wallet's source language, with the same budgets and must-show items. The
// numbers are what zh-CN showed when it was first measured (2026-12-14), before any UI change. Overview showed 7 buttons
// against 6, as the shorter Chinese Plaid offer let a second payment row's menu into the first viewport. #1154 removed the
// offer's button, which repeated the heading's "Add card", so every zh-CN screen enforces.
const ZH_BASELINE = {
  overview: {buttons: 7, tags: 2, alerts: 1, paragraphs: 1, primaries: 1, unnamed: 0},
  wallet: {tagsPerRow: 1, buttonsPerRow: 0, alerts: 1, paragraphs: 0, buttons: 4, primaries: 1, unnamed: 0},
  drawer: {buttonsPerRow: 0, buttons: 2, tags: 0, alerts: 0, paragraphs: 0, primaries: 1, unnamed: 0},
  credits: {tagsPerRow: 1, buttonsPerRow: 1, filterRows: 1, alerts: 0, paragraphs: 0, buttons: 1, primaries: 0, unnamed: 0},
  ledger: {buttons: 0, tags: 0, alerts: 0, paragraphs: 0, primaries: 0, unnamed: 0},
  rewards: {paragraphs: 0, alerts: 0, buttons: 1, primaries: 0, unnamed: 0},
  guide: {alerts: 0, paragraphs: 0, buttons: 0, primaries: 0, unnamed: 0},
  catalog: {alerts: 0, paragraphs: 0, buttons: 0, primaries: 0, unnamed: 0},
  settings: {buttons: 6, tags: 3, alerts: 1, paragraphs: 0, tagsPerRow: 1, buttonsPerRow: 0, primaries: 1, unnamed: 0},
  'overview-empty': {buttons: 2, alerts: 1, paragraphs: 0, primaries: 1, unnamed: 0},
  'wallet-empty': {buttons: 2, alerts: 1, paragraphs: 0, primaries: 1, unnamed: 0},
  advisor: {alerts: 0, paragraphs: 0, buttons: 4, primaries: 1, filterRows: 1, unnamed: 0},
  account: {alerts: 0, paragraphs: 1, buttons: 5, primaries: 0, unnamed: 0},
  'overview-busy': {buttons: 6, tags: 2, alerts: 1, paragraphs: 1, primaries: 1, unnamed: 0},
  'wallet-busy': {tagsPerRow: 1, buttonsPerRow: 0, alerts: 1, paragraphs: 0, buttons: 4, primaries: 1, unnamed: 0},
  'drawer-busy': {buttonsPerRow: 0, buttons: 2, tags: 1, alerts: 0, paragraphs: 0, primaries: 1, unnamed: 0},
  'credits-busy': {tagsPerRow: 1, buttonsPerRow: 1, filterRows: 1, alerts: 0, paragraphs: 0, buttons: 1, primaries: 0, unnamed: 0},
  'ledger-busy': {buttons: 0, tags: 0, alerts: 0, paragraphs: 0, primaries: 0, unnamed: 0},
};
const chinese = phone => ({...phone, id: phone.id + '-zh', label: phone.label + ', zh-CN', route: phone.id, language: 'zh-CN', baseline: ZH_BASELINE[phone.id],
  ...(phone.mustShow && {mustShow: phone.mustShow.map(m => ({...m, tag: m.tag === OVERDUE_TAG ? OVERDUE_TAG_ZH : m.tag}))})});
SCREENS.push(...SCREENS.filter(s => s.runtime !== 'extension').map(chinese));

// #1169: the PWA at desktop width. After the zh-CN copies above, so these are en-US only.
const desktop = (route, baseline, mode = 'enforce') => {
  const phone = SCREENS.find(s => s.id === route), mirror = SCREENS.find(s => s.id === 'ext-' + route);
  return {...phone, id: 'desktop-' + route, label: phone.label + ', web 1280x800', route, runtime: 'desktop', mode, ...wideBudget(phone), baseline,
    ...(mirror?.mustNotShow && {mustNotShow: mirror.mustNotShow})};
};
// Four of these were over budget when first measured (2026-12-14, recorded below); #1170 brought them within it and they enforce.
SCREENS.push(
  desktop('overview', {buttons: 6, tags: 4, alerts: 1, paragraphs: 1, primaries: 1, unnamed: 0}),
  desktop('wallet', {tagsPerRow: 1, buttonsPerRow: 0, alerts: 1, paragraphs: 0, buttons: 5, primaries: 1, unnamed: 0}),
  desktop('drawer', {buttonsPerRow: 0, buttons: 3, tags: 0, alerts: 0, paragraphs: 0, primaries: 1, unnamed: 0}),
  desktop('credits', {tagsPerRow: 1, buttonsPerRow: 1, filterRows: 1, alerts: 0, paragraphs: 1, buttons: 4, primaries: 1, unnamed: 0}),
  desktop('ledger', {buttons: 0, tags: 0, alerts: 0, paragraphs: 0, primaries: 0, unnamed: 0}),
  desktop('rewards', {paragraphs: 0, alerts: 0, buttons: 2, primaries: 0, unnamed: 0}),
  desktop('advisor', {alerts: 0, paragraphs: 1, buttons: 4, primaries: 1, filterRows: 1, unnamed: 0}),
  desktop('settings', {buttons: 8, tags: 3, alerts: 1, paragraphs: 0, tagsPerRow: 1, buttonsPerRow: 0, primaries: 1, unnamed: 0}),
  // #1182: the account panel at desktop width carries the use-on-phone entry (steps behind an ⓘ); baseline recorded 2026-12-19 with the steps in the open (2 paragraphs).
  desktop('account', {alerts: 0, paragraphs: 2, buttons: 5, primaries: 0, unnamed: 0}),
  desktop('overview-busy', {buttons: 6, tags: 3, alerts: 2, paragraphs: 1, primaries: 1, unnamed: 0}),
  desktop('credits-busy', {tagsPerRow: 1, buttonsPerRow: 1, filterRows: 1, alerts: 1, paragraphs: 1, buttons: 2, primaries: 0, unnamed: 0}),
  {id: 'desktop-connections', label: 'Bank connections, no connector, web 1280x800', route: 'connector-install', runtime: 'desktop', mode: 'enforce', within: '.app-content',
    budget: {alerts: 1, paragraphs: 1, buttons: 6, primaries: 1, unnamed: 0},
    baseline: {alerts: 0, paragraphs: 3, buttons: 5, primaries: 2, unnamed: 0}},
);

// #1289: the PWA at desktop width with a connector connected (the test-only stand-in of scripts/density-check.mjs: Amex US read in
// full, Chase partly read; this build's scope, release.json "banks", has only those two banks), so the connected Bank connections
// page and the status mark of #1264 have a budget before #1119/#1120 remove the ext- screens. Budgets are those of
// ext-connections and desktop-overview. Baselines recorded 2026-12-22, before any UI change.
// The connected Overview meets its budget and enforces. The connected Bank connections page is over on paragraphs (3) and
// tagsPerRow (7: status, two section tags and two per card); it stays `report` until its follow-up (#1419, Split from #1289) moves
// the section and coverage tags and the read notes behind the collapsed read detail. Its alerts, buttons, primaries and unnamed
// are within budget.
SCREENS.push(
  {id: 'desktop-connections-connected', label: 'Bank connections, connector connected, web 1280x800', route: 'connections-connected', runtime: 'desktop', mode: 'report', within: '.app-content', rows: '.connection-card',
    budget: {alerts: 1, paragraphs: 1, buttons: 6, primaries: 1, tagsPerRow: 1, unnamed: 0},
    baseline: {alerts: 0, paragraphs: 3, buttons: 4, primaries: 1, tagsPerRow: 7, unnamed: 0}},
  {...SCREENS.find(s => s.id === 'desktop-overview'), id: 'desktop-overview-connected', label: 'Overview, connector connected, web 1280x800', route: 'overview-connected', baseline: {buttons: 6, tags: 4, alerts: 1, paragraphs: 1, primaries: 1, unnamed: 0}},
);
