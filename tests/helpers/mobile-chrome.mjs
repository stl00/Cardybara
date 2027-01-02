// A small Chrome DevTools driver for the phone-width tests: dist/web served from loopback in headless Chrome at
// 375x812 (mobile emulation), synthetic state only, no bank and no network beyond 127.0.0.1.
import {spawn} from 'node:child_process';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {WEB_DIR, serve, errorCollector} from '../../scripts/web-chrome.mjs';
import {findChrome, SANDBOX_SAFE_ARGS} from '../../scripts/dev-collector/chrome-launcher.mjs';
import {holdFileSlot} from './chrome-slot.mjs';
import {CHROME_GROUP, stopChrome} from '../../scripts/stop-chrome.mjs';

export {WEB_DIR};
export const PHONE = {width: 375, height: 812};
const wait = ms => new Promise(r => setTimeout(r, ms));
const TAP_SETTLE_MS = 20000;
// How long `until` waits by default, and `goto` for the first render. Same reasoning as TAP_SETTLE_MS: under full-suite load a page
// can need far more than 8 s of wall time to boot or to get through a render, and a longer deadline costs nothing when the
// page is quick (#1267).
const UNTIL_MS = 20000;

// A run's browser test files take turns at Chrome, a few at a time (#1002); see tests/helpers/chrome-slot.mjs. This file's
// slot is taken here, at import, before any test timer starts.
await holdFileSlot();

// What DevTools answers when the document an evaluation ran in was replaced under it (a reload or another navigation).
const NAVIGATED = /Inspected target navigated or closed|Execution context was destroyed|Cannot find context with specified id/;

// Calls `check` until it answers truthy (true) or `ms` have passed (false). A check cut off by a navigation has no answer
// yet, so it is asked again on the new document (#1184); any other error is thrown.
export async function poll(check, ms) {
  for (let t = 0; t < ms / 50; t++) {
    try { if (await check()) return true; } catch (e) { if (!NAVIGATED.test(e.message)) throw e; }
    await wait(50);
  }
  return false;
}

// Makes sure the page renders before a test uses it. On macOS a headless Chrome started from an SSH session that has since
// closed (a run left behind with nohup) draws no frame by itself: requestAnimationFrame never fires and no transition moves,
// so focus set when a dialog has opened never arrives and a switch knob stays put. One screenshot starts the frames, and they
// keep coming after a reload or a navigation. If none come even then it says so and goes on: many files take an error while
// they look for a working Chrome as a reason to skip, and a test that needs a frame should fail instead.
const FRAME = ms => `new Promise(r=>{requestAnimationFrame(()=>r(true));setTimeout(()=>r(false),${ms})})`;
export async function startFrames(evaluate, page) {
  if (await evaluate(FRAME(1000))) return;
  await page('Page.captureScreenshot', {format: 'jpeg', quality: 1, clip: {x: 0, y: 0, width: 1, height: 1, scale: 1}});
  if (!await evaluate(FRAME(10000))) console.warn('Chrome renders no frames here, even after a screenshot: tests that need one will fail');
}

function cdpPipe(child) {
  let next = 0, buffer = Buffer.alloc(0), gone = null;
  const pending = new Map(), listeners = [];
  const fail = reason => { gone = gone || reason; for (const [id, p] of pending) { pending.delete(id); p.reject(Error(`${p.method}: ${gone}`)); } };
  child.on('error', e => fail('Chrome failed to start (' + e.message + ')'));
  child.on('exit', (code, signal) => fail(`Chrome exited (${signal || code})`));
  for (const s of [child.stdio[3], child.stdio[4]]) s.on('error', e => fail('pipe closed (' + e.message + ')'));
  child.stdio[4].on('data', chunk => {
    buffer = Buffer.concat([buffer, chunk]);
    let i;
    while ((i = buffer.indexOf(0)) >= 0) {
      const msg = JSON.parse(buffer.subarray(0, i).toString('utf8'));
      buffer = buffer.subarray(i + 1);
      if (msg.id === undefined) { listeners.forEach(l => l(msg)); continue; }
      const p = pending.get(msg.id);
      if (p) { pending.delete(msg.id); msg.error ? p.reject(Error(msg.error.message)) : p.resolve(msg.result); }
    }
  });
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    if (gone) return reject(Error(`${method}: ${gone}`));
    const id = ++next, timer = setTimeout(() => { pending.delete(id); reject(Error(method + ': no answer in 30 s')); }, 30000);
    pending.set(id, {resolve: v => { clearTimeout(timer); resolve(v); }, reject: e => { clearTimeout(timer); reject(e); }, method});
    child.stdio[3].write(JSON.stringify({id, method, params, ...(sessionId ? {sessionId} : {})}) + '\0');
  });
  send.on = fn => listeners.push(fn);
  return send;
}

// Runs inside the page. `overflow`: a visible element that sticks out of the 375 px viewport and is not clipped by a
// scroll container of its own. `small`: a visible control whose hit area is under 44 px either way.
export const AUDIT = `(()=>{
  const vw=document.documentElement.clientWidth,round=n=>Math.round(n*10)/10;
  const label=el=>el.tagName.toLowerCase()+(el.id?'#'+el.id:'')+[...el.classList].slice(0,3).map(c=>'.'+c).join('')+' "'+(el.getAttribute('aria-label')||el.innerText||el.value||'').trim().replace(/\\s+/g,' ').slice(0,30)+'"';
  const shown=el=>{const s=getComputedStyle(el);if(s.display==='none'||s.visibility==='hidden'||+s.opacity===0)return false;const r=el.getBoundingClientRect();return r.width>0&&r.height>0;};
  const hidden=e=>{const s=getComputedStyle(e);return s.display==='none'||s.visibility==='hidden'||+s.opacity===0;};
  const reallyShown=el=>{for(let e=el;e&&e!==document.body;e=e.parentElement)if(hidden(e))return false;return !el.closest('[aria-hidden="true"],[inert]');};
  const clipped=el=>{for(let p=el.parentElement;p&&p!==document.body&&p!==document.documentElement;p=p.parentElement){const o=getComputedStyle(p).overflowX;if(o!=='visible'){const r=p.getBoundingClientRect();if(r.left>=-1&&r.right<=vw+1)return true;}}return false;};
  const overflow=[],small=[];
  for(const el of document.body.querySelectorAll('*')){
    if(/^(SCRIPT|STYLE|LINK|META|HEAD|TITLE|PATH|G|DEFS|CIRCLE|RECT|LINE|POLYLINE)$/i.test(el.tagName)||el instanceof SVGElement&&el.tagName!=='svg')continue;
    if(!shown(el)||!reallyShown(el))continue;
    const r=el.getBoundingClientRect();
    if((r.right>vw+1||r.left<-1)&&!clipped(el)){
      // Only the outermost offender: a child of an element already reported adds nothing.
      if(!overflow.some(o=>o.el.contains(el)))overflow.push({el,why:label(el)+' '+round(r.left)+'..'+round(r.right)});
    }
  }
  const sel='button,a[href],input:not([type=hidden]):not([type=radio]):not([type=checkbox]),select,textarea,[role=button],[role=tab],[role=menuitem],[role=option],[role=switch],[role=checkbox],[role=radio],.ant-select-selector,.ant-checkbox-wrapper,.ant-radio-wrapper,.ant-segmented-item,.ant-tabs-tab';
  for(const el of document.body.querySelectorAll(sel)){
    if(!shown(el)||!reallyShown(el))continue;
    if(el.closest('.ant-select-selector')&&!el.matches('.ant-select-selector'))continue;
    if(el.matches('.ant-select-selection-search-input,[disabled],.ant-btn-icon-only[aria-hidden]'))continue;
    // An inline link inside a sentence is exempt (WCAG 2.5.8); every other control is measured by the box a finger hits.
    if(el.matches('a:not(.ant-btn)')&&getComputedStyle(el).display==='inline')continue;
    const box=el.matches('input,.ant-switch,.ant-segmented-item')?(el.closest('.ant-input-number,.ant-input-affix-wrapper,.ant-picker,.ant-select,label,.ant-segmented-item')||el):el;
    if(el.closest('[role=tablist]')&&el.matches('[role=tab]')===false&&el.matches('button'))continue;
    const r=box.getBoundingClientRect();
    if(r.bottom<0||r.top>innerHeight*3)continue;
    if((r.width<43.5||r.height<43.5)&&!small.some(o=>o.el===box))small.push({el:box,why:label(box)+' '+round(r.width)+'x'+round(r.height)});
  }
  const strip=l=>l.map(o=>o.why);
  return {scrollWidth:document.documentElement.scrollWidth,vw,bodyScrollWidth:document.body.scrollWidth,overflow:strip(overflow),small:strip(small),
    modals:[...document.querySelectorAll('.ant-modal-container,.ant-drawer-section')].filter(e=>!hidden(e)&&reallyShown(e)).map(e=>{const r=e.getBoundingClientRect();return {cls:(e.closest('.ant-modal,.ant-drawer')||e).className.replace(/css-\S+/g,'').trim().slice(0,60),l:round(r.left),r:round(r.right),t:round(r.top),b:round(r.bottom)};})};
})()`;

// `origin`: an already running server (a Vite dev server for the collector flows) instead of serving `dir`.
// `args`: extra Chrome flags (a host rule that points a name at a loopback stub). `onEvent`: receives every protocol event.
// `viewport` and `mobile`: another screen than the phone (the density check's desktop extension screens, #751).
// `language`: what navigator.languages reports (#942: with nothing saved the wallet follows it; headless Chrome would say en-US, so the
// default pins zh-CN, which is what the tests written before that assumed).
// `extension`: an unpacked extension directory to install instead of serving `dir`; the origin is then its
// chrome-extension:// origin, and `goto('/#page')` opens its wallet page, index.html#page.
// `connector`: an unpacked extension directory to install beside the served page, which keeps its own origin (#1114); its id
// is `ctl.connectorId`. `ctl.browser(method, params, sessionId)` sends a browser-level DevTools command.
export async function withPhone(fn, {dir = WEB_DIR, init = '', origin: external = '', args = [], onEvent, viewport = PHONE, mobile = true, extension = '', connector = '', language = 'zh-CN'} = {}) {
  const work = await mkdtemp(join(tmpdir(), 'cardybara-phone-'));
  let server, child;
  try {
    if (!external && !extension) server = await serve(dir);
    let origin = external || (server ? `http://127.0.0.1:${server.address().port}` : '');
    const extensionArgs = extension || connector ? ['--enable-unsafe-extension-debugging', '--disable-sync', '--disable-component-update'] : [];
    child = spawn(await findChrome(), ['--user-data-dir=' + join(work, 'profile'), '--remote-debugging-pipe', '--headless=new', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--force-color-profile=srgb', ...extensionArgs, ...SANDBOX_SAFE_ARGS, ...args, 'about:blank'], {...CHROME_GROUP, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe']});
    const send = cdpPipe(child);
    if (extension) origin = 'chrome-extension://' + (await send('Extensions.loadUnpacked', {path: extension})).id;
    const connectorId = connector ? (await send('Extensions.loadUnpacked', {path: connector})).id : null;
    if (onEvent) send.on(onEvent);
    // Every uncaught exception, console.error and error-level browser log of the session, as `ctl.errors` (#610).
    const collected = errorCollector();
    send.on(collected.onEvent);
    const {targetId} = await send('Target.createTarget', {url: 'about:blank'});
    const {sessionId} = await send('Target.attachToTarget', {targetId, flatten: true});
    const page = (m, p) => send(m, p, sessionId);
    await page('Page.enable');
    await page('Runtime.enable');
    await page('Log.enable');
    await page('Emulation.setDeviceMetricsOverride', {...viewport, deviceScaleFactor: mobile ? 2 : 1, mobile});
    await page('Emulation.setEmulatedMedia', {features: [{name: 'prefers-color-scheme', value: 'light'}]});
    await page('Page.addScriptToEvaluateOnNewDocument', {source: `window.__taps=[];for(const k of ['mousedown','mouseup','click'])addEventListener(k,e=>window.__taps.push(k+'@'+Math.round(performance.now())+':'+(e.target.className?.toString?.()||e.target.tagName).replace(/css-\\S+/g,'').slice(0,50)),true);`});
    await page('Page.addScriptToEvaluateOnNewDocument', {source: `{const l=${JSON.stringify(language)};Object.defineProperty(Navigator.prototype,'languages',{get:()=>Object.freeze([l]),configurable:true});Object.defineProperty(Navigator.prototype,'language',{get:()=>l,configurable:true});}`});
    if (init) await page('Page.addScriptToEvaluateOnNewDocument', {source: init});
    const evaluate = async expression => {
      const r = await page('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
      if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    await startFrames(evaluate, page);
    const ctl = {
      origin, evaluate, page, errors: collected.errors, connectorId, browser: send,
      // Takes the static server away for good (a phone with no network): only the service worker's cache can answer after this.
      stopServer: async () => { if (!server) throw Error('stopServer needs the built-in static server'); await new Promise(r => server.close(r)); server.closeAllConnections?.(); },
      goto: async path => { await page('Page.navigate', {url: origin + (extension && path.startsWith('/#') ? '/index.html' + path.slice(1) : path)}); await ctl.until(`!!document.querySelector('#root > *')`, 'the root element'); },
      // Polls a page expression until it is truthy. A promise is awaited: `!!(promise)` is true before it has an answer.
      until: async (expr, what = expr, ms = UNTIL_MS) => {
        if (await poll(() => evaluate(`(async()=>!!(await (${expr})))()`), ms)) return;
        const state = await evaluate(`(()=>{const v=e=>e&&getComputedStyle(e).display!=='none';return JSON.stringify({modals:[...document.querySelectorAll('.ant-modal-wrap,.ant-drawer')].filter(v).map(e=>e.className.replace(/css-\\S+/g,'').trim().slice(0,80)),errors:[...document.querySelectorAll('.ant-form-item-explain-error,.ant-alert-error')].map(e=>e.innerText.slice(0,80)),focus:document.activeElement?.className?.toString().slice(0,60),hash:location.hash,taps:(window.__taps||[]).slice(-6),now:Math.round(performance.now())})})()`).catch(e => 'unreadable: ' + e.message);
        if (process.env.CARDYBARA_FAIL_SHOTS) await ctl.shot(join(process.env.CARDYBARA_FAIL_SHOTS, `fail-${Date.now()}.png`)).catch(() => {});
        throw Error('timed out waiting for ' + what + ' ' + state);
      },
      pause: wait,
      audit: () => evaluate(AUDIT),
      // Waits until every open modal and drawer has finished opening or closing: no running animation inside one, no
      // rc-motion appear/enter/leave class left on one, and their boxes unchanged for 150 ms and 2 rendered frames. An audit
      // taken mid zoom measures controls scaled down, which under full-suite load can outlast a fixed pause (#794).
      settle: async (what = 'modals and drawers to settle') => {
        const probe = `(async()=>{
          const roots=()=>[...document.querySelectorAll('.ant-modal-root,.ant-modal-wrap,.ant-drawer')];
          const inside=t=>t instanceof Element&&!!t.closest('.ant-modal-root,.ant-modal-wrap,.ant-drawer');
          const motion=/(^|\\s)\\S+-(appear|enter|leave)(-(prepare|start|active))?(\\s|$)/;
          const busy=()=>document.getAnimations().some(a=>a.playState==='running'&&a.effect?.getComputedTiming().endTime!==Infinity&&inside(a.effect.target))
            ||roots().some(r=>[r,...r.querySelectorAll('*')].some(e=>motion.test(e.className?.toString?.()||'')));
          const box=()=>roots().map(r=>r.querySelector('.ant-modal-container,.ant-drawer-section,.ant-modal-content')||r).map(e=>{const r=e.getBoundingClientRect();return [r.left,r.top,r.width,r.height].map(n=>Math.round(n*10)/10).join();}).join('|');
          const frame=()=>new Promise(r=>{requestAnimationFrame(()=>r(1));setTimeout(()=>r(0),100);}),t0=performance.now();let last=box(),since=t0,frames=0;
          for(;;){const f=await frame();frames+=f;const now=box();if(now!==last||busy()){last=now;since=performance.now();frames=0;}else if(performance.now()-since>=150&&frames>=2)return {ok:true};
            if(performance.now()-t0>1500)return {why:busy()?'still animating':'still moving'};}})()`;
        const end = Date.now() + TAP_SETTLE_MS;
        let at = await evaluate(probe);
        while (!at.ok && Date.now() < end) at = await evaluate(probe);
        if (!at.ok) throw Error(`timed out waiting for ${what}: ${at.why} after ${TAP_SETTLE_MS / 1000} s`);
      },
      text: () => evaluate(`document.body.innerText`),
      // A real tap: scrolls the element into view, waits until it has settled, then sends touch-style mouse events and checks
      // that the click reached it. Settled: nothing that could move it is animating (the element, an ancestor, or anything in
      // an open modal or drawer; the pet's waddle elsewhere on the page does not count), it has not moved for 150 ms, and
      // the point pressed is on screen with nothing on top of it. Less is not enough: a modal's open callback runs just after
      // its animation ends and can move the content (focusing the search box scrolls the card picker), and a press and
      // release that land on different elements send the click to their common ancestor, so the control never sees it.
      // `match.at`: [fx, fy], where to press as fractions of the element's box (default the centre), e.g. a mask's top
      // edge, whose centre lies under the sheet it belongs to.
      tap: async (selector, match) => {
        const text = typeof match === 'string' ? match : match?.text;
        const [fx, fy] = (typeof match === 'object' && match?.at) || [0.5, 0.5];
        const name = `${selector}${text ? ' / ' + text : ''}`;
        const find = `(async()=>{const all=[...document.querySelectorAll(${JSON.stringify(selector)})].filter(e=>{const r=e.getBoundingClientRect();const s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=='hidden'});const e=${text ? `all.find(e=>(e.innerText||e.value||e.getAttribute('aria-label')||'').includes(${JSON.stringify(text)}))` : 'all[0]'};if(!e)return {why:'not found'};e.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
          const box=()=>{const r=e.getBoundingClientRect();return [r.left,r.top,r.width,r.height].map(n=>Math.round(n*10)/10).join()};
          const moves=t=>t instanceof Element&&(t.contains(e)||!!t.closest('.ant-modal-root,.ant-modal-wrap,.ant-drawer'));
          const busy=()=>document.getAnimations().some(a=>a.playState==='running'&&a.effect?.getComputedTiming().endTime!==Infinity&&moves(a.effect.target));
          // A frame, or 100 ms if the busy machine renders none: a starved compositor must not hang this (the CDP call then
          // times out after 30 s). A timer tick is not a frame, though: the page's own motion (antd/rc-motion) advances in
          // animation frames, so 150 ms without a rendered frame says nothing about whether it is done. Settled therefore
          // needs 150 ms and at least 2 rendered frames with no movement; quiet is checked before the 1.5 s cap, so one slow
          // frame is not reported as moving, and a page that renders no frame is retried until the deadline (#794).
          const frame=()=>new Promise(r=>{requestAnimationFrame(()=>r(1));setTimeout(()=>r(0),100);}),t0=performance.now();let last=box(),since=t0,frames=0,drawn=0;
          for(;;){const f=await frame();frames+=f;drawn+=f;const now=box();if(now!==last||busy()){last=now;since=performance.now();frames=0;}else if(performance.now()-since>=150&&frames>=2)break;
            if(performance.now()-t0>1500)return drawn<2?{why:'no frame rendered'}:{why:'still moving',what:document.getAnimations().filter(a=>a.playState==='running'&&moves(a.effect?.target)).map(a=>a.animationName||a.transitionProperty).join()||'its box changed'};}
          // A finger can only tap what is on screen and on top there.
          const r=e.getBoundingClientRect(),x=r.left+r.width*${fx},y=r.top+r.height*${fy};
          if(x<0||y<0||x>innerWidth||y>innerHeight)return {why:'off screen at '+Math.round(x)+','+Math.round(y)};
          const top=document.elementFromPoint(x,y);if(!top||!e.contains(top))return {why:'covered by '+(top?(top.className?.toString?.()||top.tagName).replace(/css-\\S+/g,'').trim().slice(0,50):'nothing')};
          window.__tapTarget=e;return {x,y,ok:true}})()`;
        // One deadline for finding the element and for it to settle; a miss after the press is reported, never retried.
        // 20 s, not 8: what counts as settled is unchanged, but under full-suite load (load average 100+) the page can
        // take longer than 8 s of wall time to get through a drawer's animation (#794).
        const end = Date.now() + TAP_SETTLE_MS;
        // The press is two more round trips after the element was judged settled; on a starved machine the page can move in
        // between (a list that finishes rendering, a late scroll). So the point is checked once more in the same evaluation
        // that arms the click listener, and a target that moved is looked for again, not pressed at the old spot (#1267).
        // A miss after the press itself is still reported, never retried.
        // Armed only when the rect is identical across two rendered frames (a frame, or 100 ms on a starved machine, as in `find`)
        // right up to the moment the point is taken, so a layout that is still settling is looked for again, not pressed (#1299).
        const arm = `(async()=>{const e=window.__tapTarget;if(!e||!e.isConnected)return false;const rc=()=>{const r=e.getBoundingClientRect();return [r.left,r.top,r.width,r.height].join()};
          const frame=()=>new Promise(r=>{requestAnimationFrame(()=>r(1));setTimeout(()=>r(0),100);});
          const b0=rc();await frame();await frame();if(!e.isConnected||rc()!==b0)return false;
          const r=e.getBoundingClientRect(),x=r.left+r.width*${fx},y=r.top+r.height*${fy};
          const top=document.elementFromPoint(x,y);if(!top||!e.contains(top))return false;window.__tapPoint={x,y};window.__tapHit='no click';
          addEventListener('click',ev=>{window.__tapHit=e.contains(ev.target)?'':'the click went to '+(ev.target.className?.toString?.()||ev.target.tagName).replace(/css-\\S+/g,'').trim().slice(0,60);},{capture:true,once:true});return true})()`;
        let at = await evaluate(find);
        for (;;) {
          while (!at.ok && Date.now() < end) { await wait(50); at = await evaluate(find); }
          if (!at.ok) throw Error(`cannot tap ${name}: ${at.why}${at.what ? ' (' + at.what + ')' : ''} after ${TAP_SETTLE_MS / 1000} s`);
          if (await evaluate(arm)) { at = await evaluate(`window.__tapPoint`); break; }
          if (Date.now() >= end) throw Error(`cannot tap ${name}: it moved again and again after ${TAP_SETTLE_MS / 1000} s`);
          at = await evaluate(find);
        }
        for (const type of ['mousePressed', 'mouseReleased']) await page('Input.dispatchMouseEvent', {type, x: at.x, y: at.y, button: 'left', clickCount: 1});
        // A tap that navigates leaves a new document without the mark: the click was delivered, so that is not a miss.
        const hit = await evaluate(`window.__tapHit===undefined?'':window.__tapHit`).catch(() => '');
        if (hit) {
          const where = await evaluate(`(()=>{const r=window.__tapTarget.getBoundingClientRect(),p=document.elementFromPoint(${at.x},${at.y});return 'pressed at '+${Math.round(at.x)}+','+${Math.round(at.y)}+', target now at '+[r.left,r.top,r.width,r.height].map(Math.round).join()+', connected '+window.__tapTarget.isConnected+', scrollY '+Math.round(scrollY)+', at that point now: '+(p?(p.className?.toString?.()||p.tagName).replace(/css-\\S+/g,'').trim().slice(0,50):'nothing')})()`).catch(e => e.message);
          throw Error(`tap on ${name} missed: ${hit} (${where})`);
        }
        await wait(150);
      },
      // Focuses a field and types into it like a keyboard would.
      type: async (selector, value) => {
        await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.scrollIntoView({block:'center',behavior:'instant'});e.focus();if(e.select)e.select();})()`);
        await page('Input.insertText', {text: value});
        await wait(100);
      },
      // Sets a controlled input the way a date picker does, then lets React see it.
      setValue: async (selector, value) => evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}))})()`),
      shot: async file => writeFile(file, Buffer.from((await page('Page.captureScreenshot', {format: 'png'})).data, 'base64')),
    };
    return await fn(ctl);
  } finally {
    await stopChrome(child);
    server?.closeAllConnections?.();
    server?.close();
    await rm(work, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
  }
}

// The wallet's "Add card" button: with Plaid on the gateway it starts Plaid Link, and typing a card in (the catalogue) is the
// menu beside it; otherwise the button opens the catalogue itself. `scope` is the container holding the button.
export async function openManualAdd(c, scope) {
  if (await c.evaluate(`!!document.querySelector(${JSON.stringify(scope + ' .add-card-more')})`)) {
    await c.tap(`${scope} .add-card-more`);
    const item = '.ant-dropdown:not(.ant-dropdown-hidden) .ant-dropdown-menu-item[data-menu-id$="-manual"]';
    await c.until(`document.querySelector(${JSON.stringify(item)})`, 'the add-card menu');
    await c.tap(item);
  } else await c.tap(`${scope} button`);
}
