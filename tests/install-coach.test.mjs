// #1464: the install coach. Which picture and arrow each phone browser gets is pure (src/installCoach.js); the screen runs
// in real headless Chrome at 375 px with that browser's user agent (dist/web, loopback only, synthetic state).
// #1465: the header's language button. Whether the arrow meets the real browser button is a device check.
import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {PHONE, withPhone} from './helpers/mobile-chrome.mjs';
import {prepareWebTestBuild} from './helpers/web-test-build.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {GUIDE_KEY, detectPlatform} from '../src/webFirstLaunch.js';
import {COACH_KEY, installCoach} from '../src/installCoach.js';

const ios = (os, rest) => `Mozilla/5.0 (iPhone; CPU iPhone OS ${os} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ${rest}`;
const UA = {
  safari27: ios('18_7', 'Version/27.3 Mobile/15E148 Safari/604.1'),
  safari26: ios('18_6', 'Version/26.0 Mobile/15E148 Safari/604.1'),
  safari18: ios('18_5', 'Version/18.5 Mobile/15E148 Safari/604.1'),
  chromeIos: ios('18_5', 'CriOS/140.0.0.0 Mobile/15E148 Safari/604.1'),
  wechatIos: ios('18_5', 'Mobile/15E148 MicroMessenger/8.0.50(0x1800) NetType/WIFI Language/zh_CN'),
  android: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
  wechatAndroid: 'Mozilla/5.0 (Linux; Android 15; Pixel 9; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0.0.0 Mobile Safari/537.36 MicroMessenger/8.0.50',
};
const coach = (userAgent, extra = {}) => installCoach({userAgent, platform: detectPlatform({userAgent}), standalone: false, small: true, ...extra});

test('each phone browser gets its own steps and arrow; a desktop and the installed app get none', () => {
  assert.deepEqual(coach(UA.safari27), {kind: 'safari-27', steps: ['lines', 'share', 'expand', 'add'], arrow: 'bottom-left'});
  assert.deepEqual(coach(UA.safari26), {kind: 'safari-26', steps: ['more', 'share', 'add'], arrow: 'bottom-right'});
  assert.deepEqual(coach(UA.safari18), {kind: 'safari', steps: ['share', 'add'], arrow: 'bottom'});
  assert.deepEqual(coach(UA.chromeIos), {kind: 'ios-top', steps: ['share', 'add'], arrow: 'top-right'});
  assert.equal(coach('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/26.0 Safari/605.1.15', {platform: 'ios', small: false}).kind, 'ios-top', 'an iPad that calls itself a Mac');
  assert.equal(coach('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/26.0 Safari/605.1.15', {platform: 'ios'}).kind, 'safari-26', 'an iPhone asking for desktop pages');
  assert.deepEqual(coach(UA.android), {kind: 'android', steps: ['menu', 'add'], arrow: 'top-right'});
  for (const ua of [UA.wechatIos, UA.wechatAndroid]) assert.equal(coach(ua).kind, 'in-app');
  // Unknown in-app browsers: open in the browser, and no arrow at a button that may not be there.
  for (const ua of [ios('18_5', 'Mobile/15E148 Twitter for iPhone/10.1'), ios('18_5', 'Mobile/15E148 AlipayClient/10.6'), ios('18_5', 'Mobile/15E148'), ios('18_5', 'GSA/330.0 Mobile/15E148 Safari/604.1'), UA.android.replace('Pixel 9)', 'Pixel 9; wv)')])
    assert.deepEqual(coach(ua), {kind: 'in-app', steps: ['browser'], arrow: 'none'}, ua);
  assert.deepEqual(coach(UA.android.replace('Chrome/', 'SamsungBrowser/28.0 Chrome/')), {kind: 'android', steps: ['bars', 'add'], arrow: 'bottom-right'});
  for (const ua of [UA.android + ' EdgA/140.0', ios('18_5', 'FxiOS/140.0 Mobile/15E148 Safari/605.1.15')]) assert.equal(coach(ua).arrow, 'none', ua);
  assert.equal(coach(UA.safari26, {standalone: true}), null);
  assert.equal(coach('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/140.0 Safari/537.36'), null);
});

let buildDir;
const chrome = await findChrome().then(() => { buildDir = prepareWebTestBuild(); return withPhone(async () => true, {dir: buildDir}); }, () => false).then(ok => ok || false, err => {
  if (process.env.GITHUB_ACTIONS) throw err;
  console.warn('Chrome found but cannot start here, phone tests skipped: ' + err.message);
  return false;
});
const skip = !chrome && 'no working Chrome on this machine';
// Headless Chrome offers its own real install prompt; it is kept out, so a test decides whether there is one.
const init = (ua, lang) => `window.addEventListener('beforeinstallprompt',e=>{if(e.isTrusted)e.stopImmediatePropagation()},true);Object.defineProperty(navigator,'userAgent',{get:()=>${JSON.stringify(ua)}});if(!localStorage.getItem('cardybara-language'))localStorage.setItem('cardybara-language',${JSON.stringify(lang)});`;
const seen = (c, key = COACH_KEY) => c.evaluate(`localStorage.getItem(${JSON.stringify(key)})`);
const box = (c, sel) => c.evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return {l:r.left,t:r.top,r:r.right,b:r.bottom}})()`);
const apart = (a, b) => a.r <= b.l || b.r <= a.l || a.b <= b.t || b.b <= a.t;

for (const [name, lang] of [['safari27', 'en-US'], ['safari26', 'zh-CN'], ['safari18', 'zh-TW'], ['chromeIos', 'en-US'], ['wechatIos', 'zh-CN'], ['android', 'en-US']]) {
  test(`${name} ${lang}: first launch shows the coach, nothing overlaps or overflows, Skip leaves for good`, {timeout: 90000, skip}, async () => {
    await withPhone(async c => {
      // The page area of a small iPhone in Safari, not the whole 812 px screen.
      await c.page('Emulation.setDeviceMetricsOverride', {width: PHONE.width, height: 600, deviceScaleFactor: 2, mobile: true});
      await c.goto('/');
      await c.until(`document.querySelector('.install-coach')`, 'the coach');
      assert.equal(await c.evaluate(`!!document.querySelector('.web-guide')`), false, 'no text guide on top');
      const audit = await c.audit();
      assert.ok(audit.scrollWidth <= PHONE.width); assert.deepEqual(audit.overflow, []);
      const page = await box(c, '.install-coach');
      assert.deepEqual([page.l, page.t, page.r, page.b].map(Math.round), [0, 0, PHONE.width, 600], 'the coach fills the page area');
      assert.equal(await c.evaluate(`(()=>{for(let e=document.querySelector('.install-coach').parentElement;e;e=e.parentElement){const s=getComputedStyle(e),r=e.getBoundingClientRect();if(s.overflowY!=='visible'&&r.bottom<599)return e.className}return null})()`), null, 'nothing around it cuts it off');
      const arrow = await box(c, '.install-coach-arrow');
      assert.ok(arrow.t >= 0 && arrow.b <= 600, 'the whole arrow is on screen');
      for (const sel of ['.install-coach-steps', '.install-coach-skip', '.install-coach-language', '.install-coach h2']) assert.ok(apart(arrow, await box(c, sel)), `${sel} is clear of the arrow`);
      assert.ok((await box(c, '.install-coach-skip')).b <= 600, 'Skip is on the first screen');
      if (process.env.CARDYBARA_SHOTS) await c.shot(join(process.env.CARDYBARA_SHOTS, `coach-${name}.png`));
      // Focus moves in afterOpenChange, after the modal has opened, so wait for it rather than racing it under load.
      await c.until(`document.activeElement.tagName==='H2'&&!!document.activeElement.closest('.install-coach')`, 'focus in the dialog');
      assert.equal(await c.evaluate(`document.activeElement.tagName+(document.activeElement.closest('.install-coach')?' in':' out')`), 'H2 in', 'focus moved into the dialog');
      assert.ok(await c.evaluate(`document.querySelector('.install-coach').closest('[role=dialog][aria-label]')?.getAttribute('aria-label')`), 'the dialog has a name');
      // The smallest iPhone in Safari: the arrow stays, and still covers nothing.
      await c.page('Emulation.setDeviceMetricsOverride', {width: PHONE.width, height: 547, deviceScaleFactor: 2, mobile: true});
      const small = await box(c, '.install-coach-arrow');
      assert.ok(small.b - small.t > 60 && small.t >= 0 && small.b <= 547, 'the arrow is there on an iPhone SE');
      for (const sel of ['.install-coach-steps', '.install-coach-skip', '.install-coach h2']) assert.ok(apart(small, await box(c, sel)), `${sel} is clear of the arrow on an iPhone SE`);
      if (process.env.CARDYBARA_SHOTS) await c.shot(join(process.env.CARDYBARA_SHOTS, `coach-se-${name}.png`));
      // Landscape or a very small page area: no arrow, and Skip can still be reached and tapped.
      await c.page('Emulation.setDeviceMetricsOverride', {width: PHONE.width, height: 400, deviceScaleFactor: 2, mobile: true});
      assert.equal(await c.evaluate(`getComputedStyle(document.querySelector('.install-coach-arrow')).display`), 'none');
      assert.ok((await box(c, '.install-coach h2')).t >= 0, 'the top is not cut off');
      await c.evaluate(`document.querySelector('.install-coach-skip').scrollIntoView()`);
      await c.tap('.install-coach-skip');
      await c.until(`!document.querySelector('.install-coach')`, 'the coach to close');
      await c.page('Emulation.setDeviceMetricsOverride', {width: PHONE.width, height: PHONE.height, deviceScaleFactor: 2, mobile: true});
      assert.equal(await seen(c), '1');assert.equal(await seen(c, GUIDE_KEY), null, 'the text guide is still to come in the installed app');
      await c.goto('/'); await c.pause(500);
      assert.equal(await c.evaluate(`!!document.querySelector('.install-coach,.web-guide')`), false);
      await c.tap('.mobile-tabbar [data-nav-key="more"]');
      await c.until(`document.querySelector('.more-drawer [data-action="install"]')`, 'the More entry'); await c.settle();
      await c.tap('.more-drawer [data-action="install"]');
      await c.until(`document.querySelector('.install-coach')`, 'the coach again');
      assert.deepEqual(c.errors, []);
    }, {dir: buildDir, init: init(UA[name], lang)});
  });
}
test('Android with the browser install prompt: one button, no arrow, and it calls the prompt', {timeout: 90000, skip}, async () => {
  await withPhone(async c => {
    await c.goto('/');
    await c.until(`document.querySelector('.install-coach')`, 'the coach');
    await c.evaluate(`(()=>{const e=new Event('beforeinstallprompt',{cancelable:true});e.prompt=async()=>{window.__prompted=true};e.userChoice=Promise.resolve({outcome:'accepted'});window.dispatchEvent(e)})()`);
    await c.until(`document.querySelector('.install-coach-go')`, 'the install button');
    assert.equal(await c.evaluate(`!!document.querySelector('.install-coach-arrow,.install-coach-steps')`), false);
    await c.tap('.install-coach-go');
    await c.until(`window.__prompted&&!document.querySelector('.install-coach')`, 'the prompt, then the wallet');
  }, {dir: buildDir, init: init(UA.android, 'en-US')});
});
test('the header language button switches between the three languages, on the wallet and in the coach', {timeout: 90000, skip}, async () => {
  await withPhone(async c => {
    const pick = async (root, lang) => {
      await c.tap(`${root} .language-button`);
      await c.until(`document.querySelector('.language-menu [data-language="${lang}"]')?.getClientRects().length`, 'the menu'); await c.settle();
      await c.tap(`.language-menu [data-language="${lang}"]`);
      await c.until(`document.documentElement.lang==='${lang}'`, lang); await c.pause(400);
    };
    await c.goto('/');
    await c.until(`document.querySelector('.install-coach')`, 'the coach');
    await pick('.install-coach', 'en-US');
    assert.match(await c.evaluate(`document.querySelector('.install-coach').innerText`), /Home Screen/);
    await c.tap('.install-coach-skip');
    await c.until(`!document.querySelector('.install-coach')`, 'the wallet');
    for (const lang of ['zh-TW', 'zh-CN', 'en-US']) {
      await pick('.app-header', lang);
      const a = await c.audit(); assert.ok(a.scrollWidth <= PHONE.width); assert.deepEqual(a.overflow, []);
      const r = await box(c, '.app-header .language-button'); assert.ok(r.r - r.l >= 43.5 && r.b - r.t >= 43.5, '44 px target');
    }
    if (process.env.CARDYBARA_SHOTS) await c.shot(join(process.env.CARDYBARA_SHOTS, 'header-language.png'));
  }, {dir: buildDir, init: init(UA.safari26, 'zh-CN')});
});
test('Android: the installed app, which shares this storage, still shows the text guide after the coach', {timeout: 90000, skip}, async () => {
  await withPhone(async c => {
    await c.goto('/');
    await c.until(`document.querySelector('.web-guide')`, 'the text guide');
    assert.equal(await c.evaluate(`!!document.querySelector('.install-coach')`), false);
  }, {dir: buildDir, init: init(UA.android, 'en-US') + `localStorage.setItem(${JSON.stringify(COACH_KEY)},'1');(()=>{const real=window.matchMedia.bind(window);window.matchMedia=q=>/display-mode:\\s*standalone/.test(q)?{...real('all'),matches:true,media:q}:real(q)})();`});
});
