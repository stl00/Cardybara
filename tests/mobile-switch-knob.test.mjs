// #1496: on a 375x812 phone every switch has its knob centred in the track, with an equal gap at the resting edge, and a 44 px tap
// target around it. Real headless Chrome (dist/web, loopback only), synthetic wallet.
import test from 'node:test';
import assert from 'node:assert/strict';
import {PHONE, withPhone} from './helpers/mobile-chrome.mjs';
import {prepareWebTestBuild} from './helpers/web-test-build.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {GUIDE_KEY} from '../src/webFirstLaunch.js';
import {PHONE_SWITCH, withPhoneSwitch} from '../src/switchTheme.js';

test('the phone theme sizes track and knob together; desktop keeps antd defaults', () => {
  const base = {algorithm: 'x', components: {Menu: {a: 1}}};
  const p = withPhoneSwitch(base, true).components;
  assert.equal(p.Switch, PHONE_SWITCH);
  assert.deepEqual(p.Menu, {a: 1});
  const s = PHONE_SWITCH;
  assert.equal(s.trackHeight - s.handleSize, 2 * s.trackPadding, 'default: equal gap all round');
  assert.equal(s.trackHeightSM - s.handleSizeSM, 2 * s.trackPadding, 'small: equal gap all round');
  assert.equal(withPhoneSwitch(base, false), base);
});

let buildDir;
const chrome = await findChrome().then(() => { buildDir = prepareWebTestBuild(); return withPhone(async () => true, {dir: buildDir}); }, () => false).then(ok => ok || false, err => {
  if (process.env.GITHUB_ACTIONS) throw err;
  console.warn('Chrome found but cannot start here, phone tests skipped: ' + err.message);
  return false;
});
const skip = !chrome && 'no working Chrome on this machine';
const set = (key, value) => `localStorage.setItem(${JSON.stringify(key)},${JSON.stringify(value)});`;
const CARDS = [{id: 'synthetic-a', bank: 'Chase', name: 'Sapphire Reserve', tail: '2222', currency: 'USD', identitySource: 'manual'}];
const INIT = `if(!sessionStorage.getItem('seeded')){sessionStorage.setItem('seeded','1');` + set('cardybara-language', 'en-US') + set(GUIDE_KEY, '1')
  + set('cardybara-wallet-cards-v1', JSON.stringify(CARDS)) + '}';
// Geometry of one switch: knob offset from the track's top and bottom, and from the resting edge (left when off, right when on).
const GEOMETRY = selector => `(()=>{const s=document.querySelector(${JSON.stringify(selector)});const h=s.querySelector('.ant-switch-handle'),a=s.getBoundingClientRect(),b=h.getBoundingClientRect();
  const on=s.classList.contains('ant-switch-checked');const row=s.closest('label,.ant-form-item-control-input')?.getBoundingClientRect();
  return {top:b.top-a.top,bottom:a.bottom-b.bottom,edge:on?a.right-b.right:b.left-a.left,tapW:Math.max(a.width,row?.width||0),tapH:Math.max(a.height,row?.height||0)}})()`;
const near = (x, y, msg) => assert.ok(Math.abs(x - y) <= 0.5, `${msg}: ${x} vs ${y}`);

// `force`: the reminder switch needs notification support to turn on in headless Chrome, so its on state is the same markup antd renders.
async function check(c, selector, label, force = false) {
  for (const on of [false, true]) {
    if (on && force) { await c.evaluate(`document.querySelector(${JSON.stringify(selector)}).classList.add('ant-switch-checked')`); await c.evaluate(`new Promise(r=>setTimeout(r,500))`); }
    else if (on) { await c.tap(selector); await c.until(`document.querySelector(${JSON.stringify(selector)}).classList.contains('ant-switch-checked')`, label + ' on'); await c.evaluate(`new Promise(r=>setTimeout(r,500))`); }
    const g = await c.evaluate(GEOMETRY(selector));
    near(g.top, g.bottom, `${label} ${on ? 'on' : 'off'}: knob vertically centred`);
    near(g.edge, g.top, `${label} ${on ? 'on' : 'off'}: equal gap at the resting edge`);
    assert.ok(g.tapW >= 44 && g.tapH >= 44, `${label}: tap target ${g.tapW}x${g.tapH}`);
  }
}

test('small switches in the wallet filter: knob centred on and off, 44 px tap target', {timeout: 90000, skip}, async () => {
  await withPhone(async c => {
    await c.goto('/#wallet');
    await c.tap('.wallet-filter-toggle');
    await c.until(`document.querySelector('.wallet-filter-panel .favorite-filter .ant-switch-small')`, 'the small switch');
    await check(c, '.wallet-filter-panel .favorite-filter .ant-switch', 'small');
  }, {dir: buildDir, init: INIT});
});

test('default switches on Settings: knob centred on and off, 44 px tap target', {timeout: 90000, skip}, async () => {
  await withPhone(async c => {
    await c.goto('/#settings');
    await c.until(`document.querySelector('#root .ant-switch:not(.ant-switch-small)')`, 'a default switch');
    assert.ok(PHONE.width === 375);
    await check(c, '#root .ant-switch:not(.ant-switch-small):not(.ant-switch-disabled)', 'default', true);
  }, {dir: buildDir, init: INIT});
});
