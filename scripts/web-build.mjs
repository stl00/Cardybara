// `npm run build:web` (stl00/Cardybara#374): the wallet as a static, installable web app in dist/web.
// Same Vite app from src/ as the extension build; only this plugin and web/shell.js differ. Output is a deployable
// folder, nothing is published from here. The site headers allow only this origin plus, when set, the gateway.
import {copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {extname, join} from 'node:path';
import {build as esbuild} from 'esbuild';
import {GATEWAY_ORIGIN, gatewayConfigured} from '../extension-next/model-client.js';
import {connectorId, devConnectorId} from './connector-id.mjs';
import {productVersion} from './version.mjs';

export const WEB_OUT = 'dist/web';
const IMAGES = new Set(['.png', '.jpg', '.jpeg', '.svg', '.webp', '.ico']);
export const THEME = {light: '#6b4529', dark: '#211c18'};

// CARDYBARA_GATEWAY_ORIGIN: the gateway's https origin, nothing more. Unset means no other origin is allowed.
export function gatewayOrigin(env = process.env) {
  const raw = (env.CARDYBARA_GATEWAY_ORIGIN || '').trim();
  if (!raw) return null;
  let url;
  try { url = new URL(raw); } catch { throw new Error('CARDYBARA_GATEWAY_ORIGIN is not a URL'); }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) || url.origin !== raw.replace(/\/$/, '') || url.username || url.password) {
    throw new Error('CARDYBARA_GATEWAY_ORIGIN must be a bare https origin such as https://gateway.example');
  }
  return url.origin;
}

// The web build talks to the hosted assistant at the same gateway as the extension (#389), so that origin is the default.
// CARDYBARA_GATEWAY_ORIGIN overrides it (a test or staging gateway).
export function webGatewayOrigin(env = process.env) {
  return gatewayOrigin(env) ?? (gatewayConfigured ? GATEWAY_ORIGIN : null);
}

// The gateway and ops identify the web build by its commit (stl00/Cardybara#666); the user sees the product version
// instead (scripts/version.mjs, #1137). The deploy workflow names the commit in CARDYBARA_COMMIT_SHA, other CI runs
// have GITHUB_SHA, and a local build asks git. With none of these the build still succeeds: the answer is ''.
export function commitSha(env = process.env, cwd = process.cwd()) {
  const short = value => /^[0-9a-f]{7,40}$/i.test((value || '').trim()) ? value.trim().slice(0, 7).toLowerCase() : '';
  const named = short(env.CARDYBARA_COMMIT_SHA) || short(env.GITHUB_SHA);
  if (named) return named;
  try { return short(execFileSync('git', ['rev-parse', 'HEAD'], {cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']})); } catch { return ''; }
}

export function webHeaders(gateway = null) {
  const csp = [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self'${gateway ? ' ' + gateway : ''}`,
    "manifest-src 'self'",
    "worker-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
  // /assets/* is not `immutable`, although its names carry a hash: for some seconds after a deploy an edge can have the new
  // page and not yet its files, and the rule applies to that wrong answer too, which browsers and Cloudflare then kept
  // under the file's name (#1556). The service worker keeps these files, so revalidating costs a first visit only.
  return `/*
  Content-Security-Policy: ${csp}
  Referrer-Policy: no-referrer
  X-Content-Type-Options: nosniff
  Permissions-Policy: interest-cohort=()
/sw.js
  Cache-Control: no-cache
/version.json
  Cache-Control: no-cache
/
  Cache-Control: no-cache
/index.html
  Cache-Control: no-cache
/manifest.webmanifest
  Cache-Control: no-cache
/assets/*
  Cache-Control: no-cache
`;
}

export const webManifest = () => ({
  name: 'Cardybara · 卡疲扒拉',
  short_name: 'Cardybara',
  description: 'Cardybara 卡疲扒拉，你的信用卡、积分与还款总览。',
  start_url: '/',
  scope: '/',
  id: '/',
  display: 'standalone',
  background_color: '#ffffff',
  theme_color: THEME.light,
  // PNGs first: Android needs 192 and 512 px PNGs to install, and a maskable one with a safe zone; the SVG stays for
  // browsers that prefer it. iOS ignores the manifest icons and uses the apple-touch-icon link (index.html).
  icons: [
    {src: '/brand/app-icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any'},
    {src: '/brand/app-icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any'},
    {src: '/brand/app-icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable'},
    {src: '/cardybara.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any'},
  ],
});

// Cache-first for the app shell, which is listed by file name and versioned by content, so an update replaces the
// whole cache at once. Everything else on this origin is cached when first used; other origins and non-GET
// requests, the gateway included, never touch the worker.
/**
 * The cache version: every shell file, the page itself (cached as /, its file is index.html) and the push worker. A
 * release that changes only index.html must still change sw.js, or installed copies keep the old page.
 */
export function shellVersion(outDir, shell) {
  const hash = createHash('sha256');
  for (const f of shell) hash.update(f).update(readFileSync(join(outDir, f === '/' ? 'index.html' : f)));
  hash.update('push-worker.js').update(readFileSync(join(outDir, 'push-worker.js')));
  return hash.digest('hex').slice(0, 12);
}
// `entry`: the wallet script this build's page loads. The worker installs only a complete set (#1556): a file answered with an
// error or with a page, or a page of another build, fails the install, the old worker keeps serving, and the browser tries
// again at the next visit. `no-cache` asks the server even when the browser holds a copy.
export function serviceWorkerSource(shell, version, entry = '') {
  return `// Generated by scripts/web-build.mjs. Do not edit.
// Web Push: the push and notificationclick handlers live in push-worker.js (web/push-worker.js, bundled by the build).
importScripts('/push-worker.js');
const CACHE = ${JSON.stringify('cardybara-web-' + version)};
const SHELL = ${JSON.stringify(shell)};
const ENTRY = ${JSON.stringify(entry)};
const isHtml = response => /^text\\/html\\b/i.test(response.headers.get('content-type') || '');
async function shellFile(path) {
  const response = await fetch(path, {cache: 'no-cache'});
  if (!response.ok || isHtml(response) !== (path === '/')) throw Error('unexpected answer for ' + path);
  if (path === '/' && !(await response.clone().text()).includes(ENTRY)) throw Error('/ is the page of another build');
  return [path, response];
}
async function install() {
  const files = await Promise.all(SHELL.map(shellFile)), cache = await caches.open(CACHE);
  await Promise.all(files.map(([path, response]) => cache.put(path, response)));
  await self.skipWaiting();
}
self.addEventListener('install', event => {
  event.waitUntil(install());
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('cardybara-web-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// Safari refuses a navigation answered with a response that followed a redirect ("Response served by service worker
// has redirections"); Pages 308-redirects /index.html to /. A navigation always gets a fresh, unredirected copy.
const unredirected = r => r && r.redirected ? new Response(r.body, {status: r.status, statusText: r.statusText, headers: r.headers}) : r;
self.addEventListener('fetch', event => {
  const request = event.request, url = new URL(request.url), page = request.mode === 'navigate';
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname === '/data.json' || url.pathname === '/sw.js') return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(page ? '/' : request, {ignoreSearch: !page});
    if (hit) return page ? unredirected(hit) : hit;
    try {
      const response = await fetch(request);
      if (response.ok && response.type === 'basic' && (page || !isHtml(response))) cache.put(request, response.clone());
      return page ? unredirected(response) : response;
    } catch (error) {
      if (page) { const shell = await cache.match('/'); if (shell) return unredirected(shell); }
      throw error;
    }
  })());
});
`;
}

const walk = dir => readdirSync(dir, {withFileTypes: true}).flatMap(e => e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]);

export function webAppPlugin({root, env = process.env}) {
  const rootDir = root instanceof URL ? root.pathname : root;
  const gateway = webGatewayOrigin(env);
  let outDir;
  return {
    name: 'cardybara-web-app',
    apply: 'build',
    enforce: 'pre',
    // Read by src/platform/web.js and src/platform/connector.js only. Each connector id is null until release.json names its key.
    config: () => ({define: {__WEB_COMMIT__: JSON.stringify(commitSha(env, rootDir)), __CONNECTOR_ID__: JSON.stringify(connectorId(env)), __DEV_CONNECTOR_ID__: JSON.stringify(devConnectorId())}}),
    configResolved(config) { outDir = config.build.outDir.startsWith('/') ? config.build.outDir : join(config.root, config.build.outDir); },
    transformIndexHtml: {
      order: 'pre',
      // The page's own theme-color has no media query, and browsers take the first match, so it would hide the dark one.
      handler: html => ({html: html.replace(/<meta name="theme-color"[^>]*>/, ''), tags: [
        {tag: 'meta', attrs: {name: 'theme-color', content: THEME.light, media: '(prefers-color-scheme: light)'}, injectTo: 'head'},
        {tag: 'meta', attrs: {name: 'theme-color', content: THEME.dark, media: '(prefers-color-scheme: dark)'}, injectTo: 'head'},
        {tag: 'link', attrs: {rel: 'manifest', href: '/manifest.webmanifest'}, injectTo: 'head'},
        // iOS Home Screen: a 180 px PNG on an opaque background (an SVG or transparent PNG shows as a blank tile).
        {tag: 'link', attrs: {rel: 'apple-touch-icon', sizes: '180x180', href: '/apple-touch-icon.png'}, injectTo: 'head'},
        {tag: 'meta', attrs: {name: 'apple-mobile-web-app-title', content: 'Cardybara'}, injectTo: 'head'},
        {tag: 'script', attrs: {type: 'module', src: '/web/shell.js'}, injectTo: 'head-prepend'},
      ]}),
    },
    async closeBundle() {
      // Static files the wallet links to by path. public/ is not copied wholesale: it can hold a local data.json
      // and review pages that are not part of the app.
      copyFileSync(join(rootDir, 'public/cardybara.svg'), join(outDir, 'cardybara.svg'));
      // Also at the root path, which iOS requests by itself when a page has no link.
      copyFileSync(join(rootDir, 'public/brand/app-icons/apple-touch-icon.png'), join(outDir, 'apple-touch-icon.png'));
      for (const folder of ['assets', 'brand']) {
        const from = join(rootDir, 'public', folder);
        if (existsSync(from)) cpSync(from, join(outDir, folder), {recursive: true, filter: p => !p.split('/').includes('archive') && (statSync(p).isDirectory() || IMAGES.has(extname(p).toLowerCase()))});
      }
      writeFileSync(join(outDir, 'manifest.webmanifest'), JSON.stringify(webManifest(), null, 2) + '\n');
      writeFileSync(join(outDir, '_headers'), webHeaders(gateway));
      // The version this deploy serves, for the gateway's list of versions the wallet check should have seen (#1618).
      writeFileSync(join(outDir, 'version.json'), JSON.stringify({version: productVersion({root: rootDir, env, strict: true})}) + '\n');
      // The service worker's Web Push handler, as one classic script (importScripts cannot load modules everywhere).
      await esbuild({entryPoints: [join(rootDir, 'web/push-worker.js')], outfile: join(outDir, 'push-worker.js'), bundle: true, format: 'iife', platform: 'browser', target: 'es2020', minify: true, legalComments: 'none', logLevel: 'silent'});
      // With a 404.html, Pages answers a missing file with 404 instead of the page and 200. It is the page itself, so an
      // unknown address still opens the wallet.
      copyFileSync(join(outDir, 'index.html'), join(outDir, '404.html'));
      const entry = /<script type="module"[^>]* src="(\/assets\/[^"]+\.js)"/.exec(readFileSync(join(outDir, 'index.html'), 'utf8'))?.[1];
      if (!entry) throw Error('index.html loads no wallet script');
      const files = walk(outDir).map(p => p.slice(outDir.length + 1)).sort();
      // Not /index.html: Pages answers it with a 308 to /, and / is the same document.
      const shell = ['/', ...files.filter(f => f === 'manifest.webmanifest' || f === 'cardybara.svg' || /^assets\/[^/]+\.(js|css)$/.test(f)).map(f => '/' + f)];
      writeFileSync(join(outDir, 'sw.js'), serviceWorkerSource(shell, shellVersion(outDir, shell), entry));
    },
  };
}
