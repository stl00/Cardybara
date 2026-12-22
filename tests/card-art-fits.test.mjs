// Cropped card art must stay inside its frame, in real headless Chrome (dist/web, loopback only, synthetic cards).
// The crop's size used to be pixels written by JS, so a stylesheet that made the frame smaller left the art sticking out.
import test from 'node:test';
import assert from 'node:assert/strict';
import {PHONE, withPhone} from './helpers/mobile-chrome.mjs';
import {prepareWebTestBuild} from './helpers/web-test-build.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {GUIDE_KEY} from '../src/webFirstLaunch.js';

let buildDir;
const chrome = await findChrome().then(() => { buildDir = prepareWebTestBuild(); return withPhone(async () => true, {dir: buildDir}); }, () => false).then(ok => ok || false, err => {
  if (process.env.GITHUB_ACTIONS) throw err;
  console.warn('Chrome found but cannot start here, card art tests skipped: ' + err.message);
  return false;
});
const skip = !chrome && 'no working Chrome on this machine';

// One landscape crop, one portrait crop, one plain image.
const card = (id, bank, name, tail, productId) => ({id, bank, name, tail, ...(productId && {productId}), currency: bank.endsWith('HK') ? 'HKD' : 'USD', identitySource: 'manual'});
const CARDS = [
  card('synthetic-a', 'HSBC HK', 'HSBC EveryMile Credit Card', '1111', 'hsbc-hk-hk-hsbc-everymile-card'),
  card('synthetic-b', 'HSBC HK', 'HSBC Premier Mastercard', '2222', 'hsbc-hk-hk-premier-credit-card'),
  card('synthetic-c', 'Chase', 'Sapphire Reserve', '3333'),
];
const SHAPE = {1111: 'landscape', 2222: 'portrait', 3333: 'image'};
const set = (key, value) => `localStorage.setItem(${JSON.stringify(key)},${JSON.stringify(value)});`;
const INIT = set('cardybara-language', 'en-US') + set(GUIDE_KEY, '1') + set('cardybara-wallet-cards-v1', JSON.stringify(CARDS));

// The art under `root`: its kind, its size, and how far it sticks out of its frame on the worst side (negative: inside).
const art = (c, root) => c.evaluate(`(()=>{const f=(${root}).querySelector('.card-art'),crop=f.querySelector('.art-crop'),a=crop||f.querySelector('img');if(!a)return null;
  const o=f.getBoundingClientRect(),r=a.getBoundingClientRect();
  return {shape:!crop?'image':r.width>r.height?'landscape':'portrait',ratio:r.width/r.height,height:r.height,out:Math.max(o.top-r.top,r.bottom-o.bottom,o.left-r.left,r.right-o.right)};})()`);
const TILE = tail => `[...document.querySelectorAll('.wallet-card')].find(e=>e.innerText.includes('${tail}'))`;
const DRAWER = `document.querySelector('.ant-drawer-open')`;

for (const [name, viewport, mobile] of [['phone', PHONE, true], ['desktop', {width: 1280, height: 900}, false]]) {
  test(`card art stays inside its frame on the tile and in the drawer (${name})`, {timeout: 90000, skip}, async () => {
    await withPhone(async c => {
      await c.goto('/#wallet');
      await c.until(`document.querySelectorAll('.wallet-card').length===3`, 'three tiles');
      for (const {tail} of CARDS) {
        const tile = await art(c, TILE(tail));
        assert.equal(tile?.shape, SHAPE[tail], `tile ${tail}`);
        assert.ok(tile.out <= 0.5, `tile ${tail} sticks out by ${tile.out}px`);
        await c.tap('.wallet-card .ant-card-body', tail);
        await c.until(`${DRAWER}?.innerText.includes('${tail}')`, 'the card drawer');
        await c.settle();
        const drawer = await art(c, DRAWER);
        assert.equal(drawer?.shape, SHAPE[tail], `drawer ${tail}`);
        assert.ok(drawer.out <= 0.5, `drawer ${tail} sticks out by ${drawer.out}px`);
        if (SHAPE[tail] !== 'image') {
          assert.ok(Math.abs(drawer.ratio - tile.ratio) < 0.02, 'the crop keeps its shape');
          // The stylesheet alone sizes a crop: a smaller --art-height gives smaller art, with no JS involved.
          await c.evaluate(`${DRAWER}.querySelector('.card-art').style.setProperty('--art-height','40px')`);
          const small = await art(c, DRAWER);
          assert.ok(Math.abs(small.height - 40) < 0.5 && Math.abs(small.ratio - tile.ratio) < 0.02, JSON.stringify(small));
        }
        await c.tap('.ant-drawer-open .ant-drawer-close');
        await c.until(`!${DRAWER}`, 'the drawer closed');
      }
      assert.deepEqual(c.errors, []);
    }, {dir: buildDir, init: INIT, viewport, mobile});
  });
}
