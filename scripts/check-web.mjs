// `npm run check:web`: audits dist/web, the folder `npm run build:web` makes for static hosting (stl00/Cardybara#374).
// It fails when the app cannot be installed or reloaded offline, or when the folder holds a third-party request,
// a data.json or any file type the web app does not ship. It reads files only: no network, no browser.
import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {extname, join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {webGatewayOrigin} from './web-build.mjs';
import {expandWalletWire} from '../src/walletWire.js';
import {cleanChangeLog} from '../src/changeLog.js';

const SHIPPED = new Set(['.html', '.js', '.css', '.svg', '.png', '.jpg', '.jpeg', '.webp', '.ico', '.webmanifest']);
const NAMESPACES = /^https?:\/\/www\.w3\.org\//;
const URL_RE = /(?:https?:)?\/\/[A-Za-z0-9][A-Za-z0-9.-]*\.[A-Za-z]{2,}[^\s"'`)<>\\]*/g;
// Calls that fetch something at run time. Reference links shown to the person (bank and programme pages inside the
// bundle) are text, not requests, and the Content-Security-Policy stops anything else.
const LOADS = /(?:\bfetch|\bimport|importScripts|\bWebSocket|\bEventSource|sendBeacon|\bXMLHttpRequest[^;]{0,40}\bopen)\(\s*(?:[`"'])(?:https?:)?\/\//;
const SECRETS = [/gh[pousr]_[A-Za-z0-9]{25,}/, /github_pat_[A-Za-z0-9_]{30,}/, /sk-[A-Za-z0-9_-]{24,}/, /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/, /\/Users\/[A-Za-z0-9_.-]+\//];

// Account sync boundary (stl00/Cardybara#410, #418). The `PUT /v2/account/wallet` request body may hold the wallet document and
// nothing else (the sign-up, sign-in and password routes carry a password by design): never a bank credential, a one-time code, a cookie or bank page evidence. `checkAccountBody` is the
// check the sync tests run on every captured wallet body (tests/helpers/account-body.mjs, #420, #547); `allowed` is the wallet document's field list (#411) when known.
export const ACCOUNT_FORBIDDEN_KEY = /pass(?:word|code)|^pwd$|cookie|one[-_]?time|^otp$|^code$|session[-_]?token|auth(?:orization|[-_]?code)|^secret$|api[-_]?key|evidence|raw[-_]?(?:text|html|page)|^html$|page[-_]?text/i;
// The bank readings in that document (#416, #721), listed here apart from the code that writes them: amounts, the due
// date (full, or month and day as printed), autopay, the bank's no-payment statement and the statement date, each with its
// read time. Point balances (#1001) are listed the same way: one row per card and programme, nothing from the page.
const amount = v => typeof v === 'number' && Number.isFinite(v);
const text = re => v => typeof v === 'string' && v.length <= 80 && re.test(v);
const READING_VALUES = {
  balance: amount, available: amount, statement: amount, statementClosing: amount, minimum: amount, creditLimit: amount, bankRawBalance: amount, offers: amount,
  due: text(/^\d{4}-\d{2}-\d{2}$/),
  statementDate: text(/^\d{4}-\d{2}-\d{2}$/),
  duePartial: text(/^(?:\d{1,2}\s*月\s*\d{1,2}\s*日|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.? +\d{1,2})$/i),
  autopay: text(/^(?:on|off)$/),
  paymentStatus: text(/^(?:暫時毋須付款|暂时毋须付款|No payment (?:is )?(?:required|due)|Payment not required at this time|You (?:don['’]t|do not) have a payment due right now)[。.!！]?$/i),
};
const PATCH_KEYS = ['id', 'capturedAt', 'fields', 'fieldCapturedAt', 'fieldSources'];
function checkReadings(section, add) {
  for (const entry of Object.values(section?.banks ?? {})) for (const patch of entry?.patches ?? []) {
    for (const key of Object.keys(patch)) if (!PATCH_KEYS.includes(key)) add(`account body carries a bank reading key ${key}`);
    for (const [key, v] of Object.entries(patch.fields ?? {})) if (!Object.hasOwn(READING_VALUES, key) || !READING_VALUES[key](v)) add(`account body carries a bank reading ${key} that is not an allowed value`);
  }
}
const REWARD_KEYS = ['card', 'bank', 'label', 'amount', 'unit', 'capturedAt', 'method'];
function checkRewards(section, add) {
  for (const row of section?.rows ?? []) {
    for (const key of Object.keys(row)) if (!REWARD_KEYS.includes(key)) add(`account body carries a point reading key ${key}`);
    if (!amount(row.amount) || row.amount < 0 || !text(/^[^<>\r\n]{1,60}$/)(row.label)) add('account body carries a point reading that is not an allowed value');
  }
}
// Point balances the user typed in (#775): card, programme, a whole number or null (cleared) and the entry time.
const MANUAL_KEYS = ['card', 'programmeId', 'amount', 'at'];
const MANUAL_VALUES = {
  card: text(/^[a-zA-Z0-9-]{1,64}$/),
  programmeId: text(/^programme\.(?:amex-membership-rewards-us|chase-ultimate-rewards)$/),
  amount: v => v === null || (Number.isSafeInteger(v) && v >= 0),
  at: text(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})$/),
};
function checkManualBalances(section, add) {
  if (section === undefined) return;
  if (section?.schema !== 1 || !Array.isArray(section.rows) || Object.keys(section).some(k => k !== 'schema' && k !== 'rows')) return add('account body carries a typed balance section that is not schema 1 rows');
  for (const row of section.rows) {
    for (const key of Object.keys(row ?? {})) if (!MANUAL_KEYS.includes(key)) add(`account body carries a typed balance key ${key}`);
    for (const key of MANUAL_KEYS) if (!MANUAL_VALUES[key](row?.[key])) add(`account body carries a typed balance ${key} that is not an allowed value`);
  }
}
// Card offers (#1121): per bank and card, the list of the last complete read; merchant and value are short lines.
const OFFER_CARD_KEYS = ['bank', 'card', 'readAt', 'offers'];
const OFFER_KEYS = ['merchant', 'valueText', 'endDate', 'status', 'readAt', 'source'];
const OFFER_VALUES = {
  merchant: text(/^[^<>\u0000-\u001f]{1,80}$/),
  valueText: text(/^[^<>\u0000-\u001f]{1,60}$/),
  endDate: v => v === null || text(/^\d{4}-\d{2}-\d{2}$/)(v),
  status: text(/^(?:added|available)$/),
  readAt: text(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})$/),
  source: text(/^[A-Za-z0-9_.:-]{1,60}$/),
};
function checkOffers(section, add) {
  if (section === undefined) return;
  if (section?.schema !== 1 || !Array.isArray(section.cards) || Object.keys(section).some(k => k !== 'schema' && k !== 'cards')) return add('account body carries an offer section that is not schema 1 cards');
  for (const entry of section.cards) {
    for (const key of Object.keys(entry ?? {})) if (!OFFER_CARD_KEYS.includes(key)) add(`account body carries an offer card key ${key}`);
    for (const row of Array.isArray(entry?.offers) ? entry.offers : []) {
      for (const key of Object.keys(row ?? {})) if (!OFFER_KEYS.includes(key)) add(`account body carries an offer key ${key}`);
      for (const key of OFFER_KEYS) if (!OFFER_VALUES[key](row?.[key])) add(`account body carries an offer ${key} that is not an allowed value`);
    }
  }
}
export function checkAccountBody(body, {allowed = null} = {}) {
  const problems = [];
  let doc = body;
  if (typeof body === 'string') { try { doc = JSON.parse(body); } catch { return ['account body is not valid JSON']; } }
  const visit = (value, path) => {
    if (Array.isArray(value)) return value.forEach((v, i) => visit(v, `${path}[${i}]`));
    if (!value || typeof value !== 'object') return;
    for (const [key, v] of Object.entries(value)) {
      if (ACCOUNT_FORBIDDEN_KEY.test(key)) problems.push(`account body carries ${path}.${key}, which is not wallet data`);
      visit(v, `${path}.${key}`);
    }
  };
  visit(doc, 'body');
  // Sync sends some sections in the shorter form of src/walletWire.js; the value checks read the full form.
  let full = doc?.document ?? doc;
  try { full = expandWalletWire(full); } catch { problems.push('account body carries a short form that does not expand'); }
  checkReadings(full?.bankReadings, message => problems.push(message));
  checkRewards(full?.rewardReadings, message => problems.push(message));
  checkManualBalances(full?.manualBalances, message => problems.push(message));
  checkOffers(full?.offerReadings, message => problems.push(message));
  // The change log (#1393) is exactly what src/changeLog.js would keep: any other key or value is outside it.
  if (full?.changeLog !== undefined && !isDeepStrictEqual(full.changeLog, cleanChangeLog(full.changeLog))) problems.push('account body carries a change log with a key or value that is not allowed');
  if (allowed && doc && typeof doc === 'object') {
    const wallet = doc.document ?? doc;
    for (const key of Object.keys(wallet)) if (!allowed.includes(key)) problems.push(`account body carries ${key}, which is outside the wallet document`);
  }
  return problems;
}

const walk = (dir, base = dir) => readdirSync(dir, {withFileTypes: true}).flatMap(e =>
  e.isDirectory() ? walk(join(dir, e.name), base) : [join(dir, e.name).slice(base.length + 1).split('\\').join('/')]);

export function checkWeb(dir, {gateway = null} = {}) {
  const problems = [];
  const add = message => problems.push(message);
  if (!existsSync(dir)) return [`${dir} does not exist; run npm run build:web first`];
  const files = walk(dir);
  const has = f => files.includes(f);
  const text = f => readFileSync(join(dir, f), 'utf8');

  for (const f of ['index.html', '404.html', 'manifest.webmanifest', 'sw.js', '_headers', 'cardybara.svg', 'apple-touch-icon.png']) if (!has(f)) add(`missing ${f}`);
  if (!files.some(f => /^assets\/[^/]+\.js$/.test(f))) add('missing the wallet script in assets/');

  for (const f of files) {
    const base = f.split('/').pop();
    if (base === 'data.json' || /^data\..*json$/.test(base)) add(`${f}: a wallet snapshot must not ship; the web app starts from its built-in empty seed`);
    else if (f.split('/').some(p => p.startsWith('.') || p === 'archive')) add(`${f}: private or hidden path`);
    else if (f === 'version.json') { if (!/^\{"version":"\d+\.\d+\.\d+"\}\n$/.test(text(f))) add('version.json must hold the product version and nothing else'); }
    else if (base !== '_headers' && base !== 'sw.js' && !SHIPPED.has(extname(base).toLowerCase())) add(`${f}: file type is not part of the web app`);
  }

  const manifestText = has('manifest.webmanifest') ? text('manifest.webmanifest') : null;
  if (manifestText) {
    let m = null;
    try { m = JSON.parse(manifestText); } catch { add('manifest.webmanifest is not valid JSON'); }
    if (m) {
      for (const k of ['name', 'short_name', 'start_url', 'theme_color', 'background_color']) if (!m[k]) add(`manifest.webmanifest has no ${k}`);
      if (m.display !== 'standalone') add('manifest display must be standalone');
      if (!Array.isArray(m.icons) || !m.icons.length) add('manifest has no icons');
      for (const icon of m.icons || []) if (!icon.src || !has(String(icon.src).replace(/^\//, ''))) add(`manifest icon ${icon.src} is not in the folder`);
      const png = size => (m.icons || []).some(i => i.type === 'image/png' && String(i.sizes).split(' ').includes(size));
      for (const size of ['192x192', '512x512']) if (!png(size)) add(`manifest has no ${size} PNG icon`);
      if (!(m.icons || []).some(i => i.type === 'image/png' && /maskable/.test(i.purpose || ''))) add('manifest has no maskable PNG icon');
    }
  }

  if (has('_headers') && /immutable/.test(text('_headers'))) add('_headers marks files immutable: a wrong answer during a deploy would be kept as well (#1556)');
  if (has('index.html') && has('404.html') && text('404.html') !== text('index.html')) add('404.html is not the page');

  if (has('index.html')) {
    const html = text('index.html');
    if (!/<link[^>]+rel="manifest"[^>]+href="\/manifest\.webmanifest"/.test(html)) add('index.html does not link the manifest');
    if (!/<link[^>]+rel="apple-touch-icon"[^>]+href="\/apple-touch-icon\.png"/.test(html)) add('index.html does not link the apple-touch-icon');
    if (!/name="theme-color"[^>]+media="\(prefers-color-scheme: dark\)"/.test(html) || !/name="theme-color"[^>]+media="\(prefers-color-scheme: light\)"/.test(html)) add('index.html lacks light and dark theme-color');
    // Browsers take the first match, so one without a media query hides the dark one.
    if ((html.match(/<meta[^>]+name="theme-color"[^>]*>/g) || []).some(tag => !/media=/.test(tag))) add('index.html has a theme-color without a media query');
    if (/<script(?![^>]*\bsrc=)[^>]*>[^<]/.test(html)) add('index.html has an inline script, which the Content-Security-Policy forbids');
  }

  if (has('sw.js')) {
    const sw = text('sw.js');
    const shell = /const SHELL = (\[.*?\]);/s.exec(sw);
    let list = null;
    try { list = shell && JSON.parse(shell[1]); } catch { /* reported below */ }
    if (!list?.length) add('sw.js lists no app shell files');
    else for (const f of list) if (f !== '/' && !has(f.replace(/^\//, ''))) add(`sw.js caches ${f}, which is not in the folder`);
    // The page is cached as / (Pages answers /index.html with a 308, and a redirected copy breaks every reload).
    if (list && !list.includes('/')) add('sw.js does not cache /, so an offline reload has no page');
    if (list?.includes('/index.html')) add('sw.js caches /index.html, which Pages redirects: a navigation answered with it fails');
    if (!/addEventListener\('fetch'/.test(sw)) add('sw.js does not answer fetches');
    for (const m of sw.matchAll(/importScripts\('([^']+)'\)/g)) if (!has(m[1].replace(/^\//, ''))) add(`sw.js imports ${m[1]}, which is not in the folder`);
    if (has('push-worker.js') && !/importScripts\('\/push-worker\.js'\)/.test(sw)) add('push-worker.js is shipped but sw.js does not load it');
  }

  const connectSrc = has('_headers') ? /connect-src\s+([^;\n]*)/.exec(text('_headers'))?.[1].trim().split(/\s+/) ?? [] : [];
  const hasGatewayConnect = connectSrc.some(o => /^https?:\/\//.test(o));
  // Third-party URLs: none in anything but the wallet bundle; the bundle may hold reference links but never a request.
  for (const f of files) {
    const ext = extname(f);
    if (!['.html', '.css', '.js', '.svg', '.webmanifest'].includes(ext) && f !== 'sw.js' && f !== '_headers') continue;
    const body = text(f);
    for (const re of SECRETS) if (re.test(body)) add(`${f}: credential-like value or personal path`);
    if (ext === '.js' && f !== 'sw.js') {
      if (LOADS.test(body)) add(`${f}: requests a third-party URL`);
      // Read-health reports (#1132) are the connector's alone: the web wallet only sets the switch over the bridge.
      if (body.includes('/v1/connector/health')) add(`${f}: the web wallet sends no read-health report`);
      if (/\/v2\/account/.test(body) && !hasGatewayConnect) add(`${f}: talks to /v2/account but the CSP connect-src names no gateway origin`);
      continue;
    }
    for (const url of body.match(URL_RE) || []) {
      if (NAMESPACES.test(url) || (gateway && f === '_headers' && url.startsWith(gateway))) continue;
      add(`${f}: third-party URL ${url.slice(0, 60)}`);
    }
  }

  if (has('_headers')) {
    const headers = text('_headers');
    const csp = /Content-Security-Policy:\s*(.+)/.exec(headers)?.[1] ?? '';
    const directive = name => new RegExp(`(?:^|;)\\s*${name}\\s+([^;]*)`).exec(csp)?.[1].trim().split(/\s+/) ?? null;
    if (!csp) add('_headers has no Content-Security-Policy');
    if (!/default-src 'none'/.test(csp)) add("CSP must start from default-src 'none'");
    const script = directive('script-src');
    if (!script || script.join(' ') !== "'self'") add("CSP script-src must be 'self' only");
    const connect = directive('connect-src');
    const origins = (connect || []).filter(s => s !== "'self'");
    if (!connect || !connect.includes("'self'")) add("CSP connect-src must include 'self'");
    if (origins.length > 1 || origins.some(o => !/^https?:\/\/[^*/\s]+$/.test(o) || (gateway && o !== gateway))) add('CSP connect-src may name only the gateway origin');
    if (/[*]|unsafe-eval|data:\s*;?$/.test(directive('script-src')?.join(' ') ?? '')) add('CSP script-src is too open');
    if (!/frame-ancestors 'none'/.test(csp)) add("CSP must set frame-ancestors 'none'");
  }
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = fileURLToPath(new URL('../dist/web', import.meta.url));
  const problems = checkWeb(dir, {gateway: webGatewayOrigin()});
  if (problems.length) { console.error('dist/web check failed:\n' + problems.map(p => '  ' + p).join('\n')); process.exit(1); }
  console.log(`dist/web ok: ${walk(dir).length} files`);
}
