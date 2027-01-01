// #1518: the phone layout rules of docs/UI.md that a browser can judge. Real headless Chrome at 375x812 (dist/web, loopback
// only), the synthetic wallets of scripts/density-check.mjs, three languages.
import test from 'node:test';
import assert from 'node:assert/strict';
import {PHONE, withPhone} from './helpers/mobile-chrome.mjs';
import {prepareWebTestBuild} from './helpers/web-test-build.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {BUSY_SETUP, INIT} from '../scripts/density-check.mjs';

let buildDir;
const chrome = await findChrome().then(() => { buildDir = prepareWebTestBuild(); return withPhone(async () => true, {dir: buildDir}); }, () => false).then(ok => ok || false, err => {
  if (process.env.GITHUB_ACTIONS) throw err;
  console.warn('Chrome found but cannot start here, phone tests skipped: ' + err.message);
  return false;
});
const skip = !chrome && 'no working Chrome on this machine';
const PAGES = ['overview', 'wallet', 'credits', 'rewards', 'offers', 'guide', 'catalog', 'connections'];
const BRAND = {'zh-CN': '卡疲扒拉', 'zh-TW': '卡疲扒拉', 'en-US': 'Cardybara'};

for (const lang of ['zh-CN', 'zh-TW', 'en-US']) {
  const init = INIT + `localStorage.setItem('cardybara-language',${JSON.stringify(lang)});` + BUSY_SETUP;

  test(`${lang} phone: brand in the header, page name once, heading and action on one row`, {timeout: 120000, skip}, async () => {
    await withPhone(async c => {
      for (const page of PAGES) {
        await c.goto('/#' + page);
        await c.until(`document.querySelector('.app-content.page-${page} .page-heading h2')`, page);
        await c.until(`document.querySelector('.app-header .header-brand img')?.complete && document.querySelector('.app-header .header-brand img').naturalWidth > 0`, page + ': the header logo loads');
        const a = await c.evaluate(`(()=>{const box=e=>{const r=e.getBoundingClientRect();return {t:r.top,b:r.bottom,h:r.height}};
          const heading=document.querySelector('.page-heading'),h2=heading.querySelector('h2');
          return {brand:document.querySelector('.app-header .header-brand')?.innerText.trim(),logo:!!document.querySelector('.app-header .header-brand img')?.naturalWidth,
            name:h2.firstChild.textContent.trim(),header:document.querySelector('.app-header').innerText,heading:box(heading),
            empty:[...heading.children].filter(e=>!e.innerText.trim()).length,sw:document.documentElement.scrollWidth}})()`);
        assert.equal(a.brand, BRAND[lang], page);
        assert.ok(a.logo, page + ': the logo loads');
        assert.ok(!a.header.includes(a.name), `${page}: the header repeats "${a.name}"`);
        assert.ok(a.heading.h <= 52, `${page}: the heading takes ${a.heading.h}px, more than one row`);
        assert.equal(a.empty, 0, page + ': an empty container in the heading');
        assert.ok(a.sw <= PHONE.width, page + ': horizontal scroll');
      }
      await c.tap('.header-brand');
      await c.until(`location.hash==='#overview'`, 'the brand opens Overview');
    }, {dir: buildDir, init});
  });

  test(`${lang} phone: an empty wallet leaves no empty container in the heading`, {timeout: 90000, skip}, async () => {
    await withPhone(async c => {
      for (const page of ['overview', 'wallet', 'connections']) {
        await c.goto('/#' + page);
        await c.until(`document.querySelector('.app-content.page-${page} .page-heading h2')`, page);
        assert.equal(await c.evaluate(`document.querySelector('.page-heading').children.length`), 1, page);
      }
    }, {dir: buildDir, init: init + `localStorage.removeItem('cardybara-wallet-cards-v1');localStorage.removeItem('cardybara-card-edits-v1');localStorage.removeItem('cardybara-bank-live-v1');localStorage.removeItem('cardybara-plaid-cards-v1');`});
  });

  test(`${lang} phone: Credits filters keep to their rows, and Filter opens the rest`, {timeout: 90000, skip}, async () => {
    await withPhone(async c => {
      await c.goto('/#credits');
      await c.until(`document.querySelector('.credit-cycles .ant-tag')`, 'the cycle chips');
      const rows = `new Set([...document.querySelectorAll('.credit-filters>*')].map(e=>Math.round(e.getBoundingClientRect().top))).size`;
      assert.equal(await c.evaluate(rows), 3, 'search and Filter, status and month, chips');
      assert.equal(await c.evaluate(`new Set([...document.querySelectorAll('.credit-cycles .ant-tag')].map(e=>Math.round(e.getBoundingClientRect().top))).size`), 1, 'chips on one row');
      const before = await c.evaluate(`document.querySelectorAll('.credit-filters .ant-select').length`);
      await c.tap('.credit-filters>.ant-btn');
      await c.until(`document.querySelector('.credit-categories')&&document.querySelectorAll('.credit-filters .ant-select').length===${before + 1}`, 'the form and category filters');
      assert.ok(await c.evaluate(`document.querySelector('.credit-month').getBoundingClientRect().width>=140`), 'the month stays readable');
      assert.equal(await c.evaluate(`new Set([...document.querySelectorAll('.credit-categories .ant-tag')].map(e=>Math.round(e.getBoundingClientRect().top))).size`), 1, 'categories on one row');
    }, {dir: buildDir, init});
  });

  test(`${lang} phone: the assistant has one header row, round buttons and an example on each row`, {timeout: 90000, skip}, async () => {
    await withPhone(async c => {
      await c.goto('/#advisor');
      await c.until(`document.querySelectorAll('.chat-prompts button').length===3`, 'three examples');
      const a = await c.evaluate(`(()=>{const r=e=>e.getBoundingClientRect();const p=[...document.querySelectorAll('.chat-prompts button')].map(r);
        return {round:[...document.querySelectorAll('.chat-sender-actions .ant-btn')].map(e=>[r(e).width,r(e).height]),heights:p.map(x=>x.height),gaps:p.slice(1).map((x,i)=>x.top-p[i].bottom),appHeader:getComputedStyle(document.querySelector('.app-header')).display,
          brand:document.querySelector('.chat-header').innerText,head:r(document.querySelector('.chat-header')).height,composer:r(document.querySelector('.chat-compose .ant-sender')).height,sw:document.documentElement.scrollWidth}})()`);
      assert.ok(a.round.length > 0);
      for (const [w, h] of a.round) assert.ok(Math.abs(w - h) < 1 && w >= 44, `${w}x${h}`);
      assert.ok(a.heights.every(h => h >= 44), a.heights.join());
      assert.ok(a.gaps.every(g => g >= 0), a.gaps.join());
      assert.equal(a.appHeader, 'none', 'the chat header is the only header row');
      assert.ok(a.brand.includes(BRAND[lang]) && a.head <= 56, `${a.brand} ${a.head}px`);
      assert.ok(a.composer <= 60, `an empty composer is one line (${a.composer}px)`);
      assert.ok(a.sw <= PHONE.width, 'no horizontal scroll');
      // A small phone on its side: the greeting stays between the header and the examples.
      await c.page('Emulation.setDeviceMetricsOverride', {width: 667, height: 375, deviceScaleFactor: 2, mobile: true});
      await c.pause(300);
      const l = await c.evaluate(`(()=>{const r=e=>document.querySelector(e).getBoundingClientRect();return {head:r('.chat-header').bottom,top:r('.chat-thread').top,bottom:r('.chat-thread').bottom,area:r('.chat-composer-area').top,clip:getComputedStyle(document.querySelector('.chat-thread')).overflowY}})()`);
      assert.ok(l.top >= l.head - 1 && l.bottom <= l.area + 1 && l.clip === 'auto', JSON.stringify(l));
      // A bigger phone on its side gets the desktop layout: everything can be scrolled into view.
      await c.page('Emulation.setDeviceMetricsOverride', {width: 844, height: 390, deviceScaleFactor: 2, mobile: true});
      await c.pause(300);
      const w = await c.evaluate(`(()=>{const q=e=>document.querySelector(e),r=e=>q(e).getBoundingClientRect(),b=q('.chat-body'),box=b.getBoundingClientRect();b.scrollTop=0;const top=r('.chat-welcome').top;
        b.scrollTop=b.scrollHeight;return {box:[box.top,box.bottom],top,last:[...document.querySelectorAll('.chat-prompts button')].at(-1).getBoundingClientRect().bottom}})()`);
      assert.ok(w.top >= w.box[0] - 1 && w.last <= w.box[1] + 1 && w.box[1] <= 391, JSON.stringify(w));
    }, {dir: buildDir, init});
  });
}

test('phone: tabs and chips are 44 px to touch, smaller to look at, with centred text', {timeout: 90000, skip}, async () => {
  const shapes = selector => `[...document.querySelectorAll(${JSON.stringify(selector)})].filter(e=>e.getBoundingClientRect().width).map(e=>{const box=e.getBoundingClientRect(),s=getComputedStyle(e),range=document.createRange();range.selectNodeContents(e.querySelector('.ant-segmented-item-label')||e);
    const text=[...range.getClientRects()].filter(r=>r.width&&r.height),top=Math.min(...text.map(r=>r.top)),bottom=Math.max(...text.map(r=>r.bottom));
    return {text:e.innerText,width:box.width,height:box.height,painted:box.height-parseFloat(s.borderTopWidth)-parseFloat(s.borderBottomWidth),clip:s.backgroundClip,off:Math.abs((top+bottom)/2-(box.top+box.bottom)/2)}})`;
  const check = (found, what) => {
    assert.ok(found.length > 1, what + ' are on the page');
    for (const e of found) {
      assert.ok(e.height >= 44 && e.width >= 44, `${what} "${e.text}": ${e.width}x${e.height} to touch`);
      assert.ok(e.clip === 'padding-box' && e.painted <= 36, `${what} "${e.text}": drawn ${e.painted}px high`);
      assert.ok(e.off <= 1.5, `${what} "${e.text}": text is ${e.off}px off centre`);
    }
  };
  await withPhone(async c => {
    await c.goto('/#overview');
    await c.until(`document.querySelector('.payment-rest .ant-collapse-header')`, 'the other cards');
    await c.tap('.payment-rest .ant-collapse-header');
    await c.until(`document.querySelector('.payment-filter .ant-segmented-item')`, 'the bill filter');
    await c.pause(400);
    check(await c.evaluate(shapes('.payment-filter .ant-segmented-item')), 'tabs');
    assert.equal(await c.evaluate(`getComputedStyle(document.querySelector('.payment-row .more-menu-trigger')).borderTopColor`), 'rgba(0, 0, 0, 0)', 'the row menu has no box');
    await c.goto('/#credits');
    await c.until(`document.querySelector('.credit-cycles .ant-tag-checkable')`, 'the cycle chips');
    check(await c.evaluate(shapes('.credit-cycles .ant-tag-checkable')), 'chips');
  }, {dir: buildDir, init: INIT + BUSY_SETUP});
});
