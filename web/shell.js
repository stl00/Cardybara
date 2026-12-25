// Web build only (npm run build:web): runs before the wallet starts. It gives the wallet its empty built-in seed in
// place of the /data.json the local server and the extension supply, asks the browser to keep the wallet's storage,
// and registers the service worker that caches the app shell. Nothing here talks to another origin.
import seed from '../public/data.example.json' with {type: 'json'};
import {translations} from '../src/i18n/index.js';
import {initialLanguage, LANGUAGES} from '../src/i18n-core.js';

export const PERSIST_KEY = 'cardybara-web-storage-persist';

// A copy per call: the wallet may change what it gets back.
export function seedResponse() {
  return new Response(JSON.stringify(seed), {status: 200, headers: {'content-type': 'application/json'}});
}

export function isSeedRequest(input, base = globalThis.location?.href) {
  try {
    const raw = typeof input === 'string' || input instanceof URL ? input : input?.url;
    const url = new URL(raw, base);
    return url.origin === new URL(base).origin && url.pathname === '/data.json';
  } catch { return false; }
}

export function installSeed(target = globalThis) {
  const real = target.fetch?.bind(target);
  target.fetch = (input, init) => isSeedRequest(input, target.location?.href) ? Promise.resolve(seedResponse()) : real(input, init);
}

// Called on every load until the browser says yes, so a later visit can still be granted; the answer is kept for the
// settings page (a wallet that is not persistent can be evicted by the browser under storage pressure).
export async function recordPersistence(nav = globalThis.navigator, store = globalThis.localStorage) {
  let persisted = null;
  try {
    if (!nav?.storage?.persist) persisted = 'unsupported';
    else if (await nav.storage.persisted?.()) persisted = true;
    else persisted = await nav.storage.persist();
  } catch { persisted = 'error'; }
  try {
    const before = JSON.parse(store?.getItem(PERSIST_KEY) || 'null');
    if (before?.persisted !== true || persisted === true) store?.setItem(PERSIST_KEY, JSON.stringify({persisted, checkedAt: new Date().toISOString()}));
  } catch { /* storage unavailable: the wallet still runs */ }
  return persisted;
}

export function registerServiceWorker(nav = globalThis.navigator) {
  if (!nav?.serviceWorker) return null;
  return nav.serviceWorker.register('/sw.js', {scope: '/'}).catch(() => null);
}

// A new deploy (stl00/Cardybara#767). The new worker takes control of open pages at once (skipWaiting, clients.claim)
// and deletes the old cache, so a page that is still open keeps running the old build: its lazily loaded files are
// gone from the cache and from the new deploy. Such a page is told once, quietly, that a new version is ready; a page
// that is hidden with nothing being edited reloads by itself instead. A lazily loaded file of the old build that
// fails to load leads to the same notice, not to a broken view or an uncaught error.
export const UPDATE_READY = '新版本已就绪，重新加载即可使用。';
export const UPDATE_RELOAD = '重新加载';
export const UPDATE_NOTICE_ID = 'cardybara-update';

// The wallet's own rule (src/i18n.jsx): a saved language wins, otherwise the browser's language list decides. A
// detected language is never saved, so reading storage alone would show Chinese to someone who sees English.
export function noticeLanguage(store = globalThis.localStorage, languages = globalThis.navigator?.languages) {
  let saved = null;
  try { saved = store?.getItem('cardybara-language'); } catch { /* No storage: the browser's language decides. */ }
  return initialLanguage(saved, languages);
}
export const say = (key, language) => language === 'zh-CN' ? key : translations[language]?.[key] ?? key;

// Chrome, Safari and Firefox word a failed dynamic import differently; Vite's own preload error adds a CSS case.
export const isChunkLoadError = reason => /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS/i.test(String(reason?.message ?? reason ?? ''));

// Something the user could lose by a reload: a focused field or an open dialog or drawer.
export function isEditing(doc = globalThis.document) {
  const a = doc?.activeElement;
  if (a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName || ''))) return true;
  return [...(doc?.querySelectorAll?.('.ant-modal-wrap,.ant-drawer-open') || [])].some(e => e.style?.display !== 'none');
}

const NOTICE_STYLE = `#${UPDATE_NOTICE_ID}{position:fixed;z-index:2000;top:calc(env(safe-area-inset-top,0px) + 8px);left:8px;right:8px;max-width:440px;margin:0 auto;box-sizing:border-box;display:flex;align-items:center;gap:8px;padding:4px 4px 4px 16px;border-radius:8px;background:#fff;color:rgba(0,0,0,.88);box-shadow:0 6px 16px rgba(0,0,0,.08),0 3px 6px -4px rgba(0,0,0,.12),0 9px 28px 8px rgba(0,0,0,.05);font:14px/1.5714 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,"Noto Sans",sans-serif}
#${UPDATE_NOTICE_ID} span{flex:1;min-width:0}
#${UPDATE_NOTICE_ID} button{flex:none;min-height:44px;min-width:44px;padding:0 12px;border:0;border-radius:6px;background:transparent;color:#1677ff;font:inherit;cursor:pointer}
@media (prefers-color-scheme:dark){#${UPDATE_NOTICE_ID}{background:#1f1f1f;color:rgba(255,255,255,.85);box-shadow:0 6px 16px rgba(0,0,0,.32)}#${UPDATE_NOTICE_ID} button{color:#65a9f3}}`;

// The notice is plain DOM: it runs outside the wallet, which may be the part that failed to load. Shown once.
export function showUpdateNotice({doc = globalThis.document, language = noticeLanguage(), reload = () => globalThis.location.reload()} = {}) {
  const shown = doc.getElementById(UPDATE_NOTICE_ID);
  if (shown) return shown;
  const style = doc.createElement('style');
  style.textContent = NOTICE_STYLE;
  doc.head.appendChild(style);
  const box = doc.createElement('div');
  box.id = UPDATE_NOTICE_ID;
  box.setAttribute('role', 'status');
  box.setAttribute('aria-live', 'polite');
  const text = doc.createElement('span');
  const button = doc.createElement('button');
  button.type = 'button';
  const write = to => { text.textContent = say(UPDATE_READY, to); button.textContent = say(UPDATE_RELOAD, to); };
  write(language);
  // The wallet puts its language on <html>; a notice already on screen follows a switch made in the header.
  const Observer = doc.defaultView?.MutationObserver;
  if (Observer) new Observer(() => { const to = doc.documentElement.lang; if (LANGUAGES.includes(to)) write(to); }).observe(doc.documentElement, {attributes: true, attributeFilter: ['lang']});
  button.addEventListener('click', () => reload());
  box.append(text, button);
  doc.body.appendChild(box);
  return box;
}

/**
 * Listens for a new worker taking over and for old lazily loaded files that are gone. The first worker to control
 * the page (a first visit) is not an update. `onUpdate` is told 'reloaded' or 'notice' each time it acts.
 */
export function watchForUpdates({nav = globalThis.navigator, doc = globalThis.document, win = globalThis.window, store = globalThis.localStorage, reload = () => win.location.reload(), onUpdate = () => {}} = {}) {
  const sw = nav?.serviceWorker;
  let controller = sw?.controller || null, noticed = false, reloading = false, lastCheck = Date.now();
  const reloadNow = () => { if (reloading) return; reloading = true; onUpdate('reloaded'); reload(); };
  const offer = () => {
    if (doc.visibilityState === 'hidden' && !isEditing(doc)) return reloadNow();
    if (noticed) return;
    noticed = true;
    showUpdateNotice({doc, language: noticeLanguage(store, nav?.languages), reload: reloadNow});
    onUpdate('notice');
  };
  sw?.addEventListener?.('controllerchange', () => {
    const before = controller;
    controller = sw.controller || null;
    if (before) offer();
  });
  doc.addEventListener?.('visibilitychange', () => {
    if (doc.visibilityState === 'hidden') { if (noticed && !isEditing(doc)) reloadNow(); return; }
    // A Home Screen app is resumed rather than reloaded, so the browser may not look for a new worker by itself.
    if (Date.now() - lastCheck > 60000) { lastCheck = Date.now(); sw?.getRegistration?.().then(r => r?.update()).catch(() => {}); }
  });
  // Vite reports a lazily loaded file that failed (the error still reaches the code that asked for it).
  win?.addEventListener?.('vite:preloadError', () => offer());
  win?.addEventListener?.('unhandledrejection', event => { if (isChunkLoadError(event.reason)) { event.preventDefault(); offer(); } });
}

if (typeof window !== 'undefined' && !globalThis.__CARDYBARA_WEB_TEST__) {
  installSeed();
  recordPersistence();
  watchForUpdates();
  window.addEventListener('load', () => registerServiceWorker());
}
