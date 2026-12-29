// #1500: the pull-to-reveal sign-off is past the end of every page. Real headless Chrome with real touches and wheel events
// (dist/web, loopback only), the synthetic wallets of scripts/density-check.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {PHONE, withPhone} from './helpers/mobile-chrome.mjs';
import {prepareWebTestBuild} from './helpers/web-test-build.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {BUSY_SETUP, DESKTOP, INIT} from '../scripts/density-check.mjs';
import {navOrder} from '../src/navigation.js';

let buildDir;
const chrome = await findChrome().then(() => { buildDir = prepareWebTestBuild(); return withPhone(async () => true, {dir: buildDir}); }, () => false).then(ok => ok || false, err => {
  if (process.env.GITHUB_ACTIONS) throw err;
  console.warn('Chrome found but cannot start here, phone tests skipped: ' + err.message);
  return false;
});
const skip = !chrome && 'no working Chrome on this machine';
const PAGES = navOrder({collects: true});
const EMPTY = ['cardybara-wallet-cards-v1', 'cardybara-card-edits-v1', 'cardybara-bank-live-v1', 'cardybara-plaid-cards-v1'].map(k => `localStorage.removeItem('${k}');`).join('');
const END = `scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'})`;
// Goes to the end and stays there: late content (a lazy list, an image) can still make the page taller after the first jump.
async function toEnd(c) {
  for (let last = -1, same = 0, i = 0; same < 3 && i < 60; i++) {
    const h = await c.evaluate(`(()=>{${END};return document.documentElement.scrollHeight})()`);
    same = h === last ? same + 1 : 0; last = h;
    await c.pause(100);
  }
}
const height = c => c.evaluate(`document.querySelector('.signoff-reveal').getBoundingClientRect().height`);

async function open(c, page) {
  await c.goto('/#' + page);
  await c.until(`document.querySelector('.app-content.page-${page}')&&document.querySelectorAll('.signoff-reveal').length===1`, page);
  if (page === 'advisor') await c.until(`document.querySelector('.chat-thread')`, 'the conversation');
  await c.pause(400);
}
// A finger down at `from`, up by `by` pixels in small steps; `then` looks at the page before the finger lifts.
async function pull(c, by, then = height, from = {x: 187, y: 560}) {
  const touch = (type, y) => c.page('Input.dispatchTouchEvent', {type, touchPoints: type === 'touchEnd' ? [] : [{x: from.x, y}]});
  await touch('touchStart', from.y);
  for (let d = 10; Math.abs(d) <= Math.abs(by); d += 10) await touch('touchMove', from.y - Math.sign(by) * d);
  const seen = await then(c);
  await touch('touchEnd');
  return seen;
}
// What the person sees while it is pulled open: the whole signature on screen, above the tab bar, with nothing over it.
const SEEN = `(()=>{const r=e=>e.getBoundingClientRect(),s=r(document.querySelector('.settings-signoff span')),bar=document.querySelector('.mobile-tabbar'),
  comp=document.querySelector('.chat-composer-area');
  // Nothing may be drawn over it: asked with pointer events on, because the empty chat's one lets taps through.
  const v=document.querySelector('.signoff-reveal'),old=v.style.pointerEvents;v.style.pointerEvents='auto';const f=r(document.querySelector('.signoff-flag'));
  const above=[[f.left+f.width/2,f.top+2],[s.left+4,s.top+4]].every(([x,y])=>v.contains(document.elementFromPoint(x,y)));v.style.pointerEvents=old;
  return {above,h:r(v).height,top:s.top,bottom:s.bottom,limit:bar?Math.min(...[bar,...bar.querySelectorAll('*')].map(e=>r(e)).filter(b=>b.height&&b.left<s.right&&b.right>s.left).map(b=>b.top)):innerHeight,opacity:+getComputedStyle(document.querySelector('.settings-signoff')).opacity,composer:comp&&r(comp).top}})()`;
const seen = c => c.evaluate(SEEN);
const assertSeen = (s, page) => {
  assert.ok(s.h > 40, `${page}: opens (${JSON.stringify(s)})`);
  assert.ok(s.opacity > .7, `${page}: readable (${s.opacity})`);
  assert.ok(s.top >= 0 && s.bottom <= s.limit, `${page}: on screen, above the tab bar ${JSON.stringify(s)}`);
};
const touchOn = c => c.page('Emulation.setTouchEmulationEnabled', {enabled: true, maxTouchPoints: 1});

for (const [name, setup] of [['busy', BUSY_SETUP], ['empty', BUSY_SETUP + EMPTY]]) {
  test(`a full pull opens the sign-off on every page (${name} wallet)`, {timeout: 180000, skip}, async () => {
    await withPhone(async c => {
      await touchOn(c);
      for (const page of PAGES) {
        await open(c, page);
        await toEnd(c);
        const doc = await c.evaluate(`document.documentElement.scrollHeight`);
        assert.equal(await height(c), 0, page + ': closed at first');
        const composer = await c.evaluate(`document.querySelector('.chat-composer-area')?.getBoundingClientRect().top`);
        const s = await pull(c, 400, seen);
        assertSeen(s, page);
        if (page === 'advisor') assert.equal(s.composer, composer, 'the composer stays put');
        assert.ok(s.above, page + ': nothing is drawn over it');
        await c.until(`document.querySelector('.signoff-reveal').getBoundingClientRect().height===0`, page + ': closes by itself');
        assert.equal(await c.evaluate(`document.documentElement.scrollHeight`), doc, page + ': the page is as tall as before');
      }
    }, {dir: buildDir, init: INIT + setup});
  });
}

test('a pull to the end, a short pull and a sideways swipe show nothing', {timeout: 90000, skip}, async () => {
  await withPhone(async c => {
    await touchOn(c);
    await open(c, 'overview');
    assert.ok(await c.evaluate(`document.documentElement.scrollHeight>innerHeight+300`), 'a long page');
    assert.equal(await pull(c, 200), 0, 'not at the end');
    await c.evaluate(`scrollTo({top:document.documentElement.scrollHeight-innerHeight-60,behavior:'instant'})`);
    assert.equal(await pull(c, 400), 0, 'a drag that reaches the end and goes on');
    await c.pause(400);
    await toEnd(c);
    assert.equal(await pull(c, 40), 0, 'a short pull');
    assert.equal(await pull(c, -200), 0, 'back up');
    await toEnd(c);
    const touch = (type, x, y) => c.page('Input.dispatchTouchEvent', {type, touchPoints: type === 'touchEnd' ? [] : [{x, y}]});
    await touch('touchStart', 300, 560);
    for (let x = 290; x >= 200; x -= 10) await touch('touchMove', x, 558);
    for (let y = 540; y >= 160; y -= 20) await touch('touchMove', 200, y);
    assert.equal(await height(c), 0, 'a swipe that began sideways');
    await touch('touchEnd');
    // Tilted a little upward at first, on a filter row: the row's own swipe, not a pull. The page is at its end, where a pull would count.
    await open(c, 'credits');
    await toEnd(c);
    // Events made in the page: Chrome swallows a real touch's first few pixels, which are the point here; iOS does not.
    const tilted = await c.evaluate(`(()=>{const row=document.querySelector('.credit-cycles'),r=row.getBoundingClientRect(),y=r.top+r.height/2,t=row.firstElementChild;
      const send=(type,x,y)=>{const p=new Touch({identifier:1,target:t,clientX:x,clientY:y}),e=new TouchEvent(type,{touches:type==='touchend'?[]:[p],changedTouches:[p],cancelable:true,bubbles:true});t.dispatchEvent(e);return e.defaultPrevented};
      send('touchstart',300,y);const stopped=[send('touchmove',300,y-2)];for(let x=290;x>=120;x-=10)stopped.push(send('touchmove',x,y-3));
      send('touchend',120,y-3);return {scrolls:[row,...row.querySelectorAll('*')].some(e=>e.scrollWidth>e.clientWidth+1),stopped:stopped.filter(Boolean).length}})()`);
    assert.deepEqual(tilted, {scrolls: true, stopped: 0}, 'a tilted swipe on a row');
    assert.equal(await height(c), 0);
  }, {dir: buildDir, init: INIT + BUSY_SETUP});
});

test('desktop: a flick that runs into the end shows nothing, and a clicked filter does not block a pull', {timeout: 90000, skip}, async () => {
  await withPhone(async c => {
    await open(c, 'overview');
    // Synthetic events with set times: what counts is that a flick has no pause, whatever this machine's speed.
    const flick = (from, gap) => c.evaluate(`(()=>{let t=performance.now()+${from};for(let i=0;i<12;i++){const e=new WheelEvent('wheel',{deltaY:60,bubbles:true});Object.defineProperty(e,'timeStamp',{value:t+=${gap}});document.querySelector('.app-content').dispatchEvent(e);if(i===3)${END}}return document.querySelector('.signoff-reveal').getBoundingClientRect().height})()`);
    await c.evaluate(`scrollTo({top:0,behavior:'instant'})`);
    assert.ok(await c.evaluate(`document.documentElement.scrollHeight>innerHeight+100`), 'a long page');
    assert.equal(await flick(1000, 16), 0, 'the rest of the flick');
    assert.ok(await flick(5000, 16) > 40, 'a new one from the end');
    await open(c, 'offers');
    await c.evaluate(`(()=>{const i=document.createElement('input');i.type='checkbox';document.querySelector('.app-content').append(i);i.focus();${END}})()`);
    assert.ok(await flick(9000, 16) > 40, 'a focused checkbox');
  }, {dir: buildDir, viewport: DESKTOP, mobile: false, init: INIT + BUSY_SETUP});
});

test('the assistant: it comes after the last message of a long conversation, and the composer stays put', {timeout: 90000, skip}, async () => {
  await withPhone(async c => {
    await touchOn(c);
    await open(c, 'advisor');
    await c.evaluate(`(async()=>{const now=Date.now(),turns=Array.from({length:12},(_,i)=>({seq:i,role:i%2?'assistant':'user',content:'Synthetic message '+i+'. '+'More words here. '.repeat(12)}));
      const db=await new Promise((res,rej)=>{const r=indexedDB.open('cardybara-chats',1);r.onupgradeneeded=()=>r.result.createObjectStore('conversations',{keyPath:'id'});r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});
      await new Promise((res,rej)=>{const tx=db.transaction('conversations','readwrite');tx.objectStore('conversations').put({schema:1,id:'synthetic-chat-1',title:'Synthetic',createdAt:now,updatedAt:now,turns,history:[],memory:{}});tx.oncomplete=res;tx.onerror=()=>rej(tx.error)});db.close();localStorage.setItem('cardybara-chat-resume',JSON.stringify({at:now-60000,id:'synthetic-chat-1',failed:''}))})()`);
    await c.page('Page.reload');
    await c.until(`document.querySelectorAll('.chat-bubble').length===12`, 'the saved conversation');
    await c.pause(800);
    const thread = `document.querySelector('.chat-thread')`, composer = `document.querySelector('.chat-composer-area').getBoundingClientRect().top`;
    assert.ok(await c.evaluate(`${thread}.scrollHeight>${thread}.clientHeight+300`), 'a long conversation');
    const from = {x: 187, y: 480};
    await c.evaluate(`${thread}.scrollTo({top:0,behavior:'instant'})`);
    assert.equal(await pull(c, 150, height, from), 0, 'not at the end');
    await c.pause(600);
    await c.evaluate(`${thread}.scrollTo({top:${thread}.scrollHeight,behavior:'instant'})`);
    const before = await c.evaluate(composer);
    const s = await pull(c, 400, seen, from);
    assertSeen(s, 'advisor');
    assert.ok(s.bottom <= s.composer, 'above the composer');
    assert.equal(s.composer, before, 'the composer stays put');
    await c.until(`document.querySelector('.signoff-reveal').getBoundingClientRect().height===0`, 'closes by itself');
    await c.evaluate(`document.querySelector('.chat-composer-area textarea').focus()`);
    await c.pause(200);
    await c.evaluate(`${thread}.scrollTo({top:${thread}.scrollHeight,behavior:'instant'})`);
    assert.equal(await pull(c, 400, height, from), 0, 'the composer has focus');
  }, {dir: buildDir, init: INIT + BUSY_SETUP});
});

test('typing or an open drawer keeps it closed, and a page change resets it', {timeout: 90000, skip}, async () => {
  await withPhone(async c => {
    await touchOn(c);
    await open(c, 'credits');
    await c.evaluate(`document.querySelector('.credit-filters input').focus({preventScroll:true})`);
    await toEnd(c);
    assert.equal(await pull(c, 400), 0, 'a focused field');
    await open(c, 'wallet');
    await toEnd(c);
    assert.ok(await pull(c, 400) > 40);
    await c.evaluate(`location.hash='overview'`);
    await c.until(`document.querySelector('.app-content.page-overview')`, 'overview');
    assert.equal(await height(c), 0, 'a page change');
    await c.tap('.mobile-tabbar button:last-child');
    await c.until(`document.querySelector('.ant-drawer-open')`, 'the More drawer');
    await c.settle();
    await toEnd(c);
    assert.equal(await pull(c, 400, height, {x: 187, y: 700}), 0, 'an open drawer');
    assert.equal(await pull(c, 90, height, {x: 187, y: 120}), 0, 'its mask');
  }, {dir: buildDir, init: INIT + BUSY_SETUP});
});

test('desktop: the wheel opens it on every page and scrolling up closes it', {timeout: 180000, skip}, async () => {
  await withPhone(async c => {
    const wheel = deltaY => c.page('Input.dispatchMouseEvent', {type: 'mouseWheel', x: 700, y: 500, deltaX: 0, deltaY});
    for (const page of PAGES) {
      await open(c, page);
      await toEnd(c);
      await c.pause(300); // longer than the pause that starts a new gesture
      await wheel(480);
      await c.until(`document.querySelector('.signoff-reveal').getBoundingClientRect().height>40`, page + ': opens', 1400);
      assertSeen(await seen(c), page);
      await wheel(-60);
      await c.until(`document.querySelector('.signoff-reveal').getBoundingClientRect().height===0`, page + ': closes', 1400);
    }
  }, {dir: buildDir, viewport: DESKTOP, mobile: false, init: INIT + BUSY_SETUP});
});
