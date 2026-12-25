// #704: the friction pass of #680, end to end on a 375x812 phone in real headless Chrome (the built web wallet, loopback
// only, synthetic data). Adding a card needs no name (a card outside the catalogue saves as "<bank> card"; the last digits
// stay required), the first-launch guide's primary action opens the right next screen with and without Plaid, Skip closes
// it, and the chat's inline "Turn on" turns the assistant on where it is asked about. The gateway is an in-page fetch stub
// and the one navigation to it (Plaid Link) is answered by the browser's request interception, so nothing leaves the
// machine and no model is called. The merge question is covered in tests/card-merge-page.test.mjs (it needs the dev
// server's bank collection) and the reminder switch in tests/mobile-settings.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {PHONE, withPhone, openManualAdd} from './helpers/mobile-chrome.mjs';
import {prepareWebTestBuild} from './helpers/web-test-build.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {GUIDE_KEY} from '../src/webFirstLaunch.js';
import {GATEWAY_ORIGIN, KEY_STORE} from '../extension-next/model-client.js';

let buildDir;
const chrome = await findChrome().then(() => { buildDir = prepareWebTestBuild(); return withPhone(async () => true, {dir: buildDir}); }, () => false).then(ok => ok || false, err => {
  if (process.env.GITHUB_ACTIONS) throw err;
  console.warn('Chrome found but cannot start here, phone tests skipped: ' + err.message);
  return false;
});
const skip = !chrome && 'no working Chrome on this machine';

const REGISTRY = `JSON.parse(localStorage.getItem('cardybara-wallet-cards-v1')||'[]')`;
const LINK_URL = GATEWAY_ORIGIN + '/v2/plaid/link#s=synthetic-session';

// Runs before the page. Every gateway request is answered here from `plaid` and recorded in window.__calls; anything not
// listed is a 404. `guide` false marks the first-launch guide as seen.
const init = ({guide = false, signedIn = false, plaid = 'ok', extra = ''} = {}) => `(()=>{const real=window.fetch.bind(window);
const J=(s,b)=>new Response(JSON.stringify(b),{status:s,headers:{'Content-Type':'application/json'}});
window.__calls=[];
window.fetch=async(url,o={})=>{url=String(url);if(!url.startsWith(${JSON.stringify(GATEWAY_ORIGIN)}))return real(url,o);
 const path=url.slice(${GATEWAY_ORIGIN.length}).split('?')[0],method=o.method||'GET';window.__calls.push(method+' '+path);
 if(path.startsWith('/v2/plaid/')&&${JSON.stringify(plaid)}==='unavailable')return J(503,{error:{code:'plaid_unavailable'}});
 if(path==='/v2/plaid/cards')return J(200,{items:[],cards:[]});
 if(path==='/v2/plaid/link'&&method==='POST')return J(200,{url:${JSON.stringify(LINK_URL)},mode:'create'});
 return J(404,{error:{code:'not_found'}});};
if(location.origin!==${JSON.stringify(GATEWAY_ORIGIN)}&&!sessionStorage.getItem('seeded')){sessionStorage.setItem('seeded','1');
 localStorage.setItem('cardybara-language','en-US');${guide ? '' : `localStorage.setItem(${JSON.stringify(GUIDE_KEY)},'1');`}
 ${signedIn ? `localStorage.setItem('cardybara-account-session-v1',JSON.stringify({token:'cbs_'+'A'.repeat(43),expiresAt:Math.floor(Date.now()/1000)+86400,email:'synthetic.user@example.test'}));localStorage.setItem('cardybara-sync-v1',JSON.stringify({on:false}));` : ''}}
${extra}})();`;
const run = (options, fn, more = {}) => withPhone(fn, {dir: buildDir, init: init(options), ...more});
const noScroll = async (c, what) => { const a = await c.audit(); assert.ok(a.scrollWidth <= PHONE.width, `${what}: horizontal scroll (${a.scrollWidth}px)`); };

test('add from the catalogue without typing a name: it saves under the product name', {timeout: 90000, skip}, async () => {
  await run({}, async c => {
    await c.goto('/');
    await c.until(`document.querySelector('.empty-wallet-manual')`, 'the empty wallet');
    await openManualAdd(c, '.empty-wallet-manual');
    await c.until(`document.querySelector('.product-tile')`, 'the card catalogue');
    await c.tap('.product-tile');
    await c.until(`document.querySelector('.add-card-tail')`, 'the add-card form');
    const product = await c.evaluate(`document.querySelector('.add-card-name').placeholder`);
    assert.ok(product, 'the name field shows the product name it will use');
    assert.equal(await c.evaluate(`document.querySelector('.add-card-name').value`), '', 'the name is left empty');
    await c.type('.add-card-tail', '1111');
    await c.tap('.add-card-modal .ant-btn-primary');
    await c.until(`!document.querySelector('.add-card-modal')`, 'the saved card');
    const saved = await c.evaluate(REGISTRY);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].name, product, 'saved under the product name');
    assert.equal(saved[0].tail, '1111');
    await c.tap('.mobile-tabbar [data-nav-key="wallet"]');
    await c.until(`document.querySelector('.card-title')`, 'the card list');
    assert.ok((await c.evaluate(`document.querySelector('.card-title').innerText`)).includes(product), 'the wallet shows the product name');
    await noScroll(c, 'catalogue card saved');
    assert.deepEqual(c.errors, []);
  });
});

test('a card outside the catalogue saves as "<bank> card" with no name typed; the last digits stay required', {timeout: 90000, skip}, async () => {
  await run({}, async c => {
    await c.goto('/');
    await c.until(`document.querySelector('.empty-wallet-manual')`, 'the empty wallet');
    await openManualAdd(c, '.empty-wallet-manual');
    await c.until(`document.querySelector('.product-picker-other')`, 'the "not listed" way out');
    await c.tap('.product-picker-other');
    await c.until(`document.querySelector('.add-card-modal .add-card-bank')`, 'the unlisted-card form');
    assert.equal(await c.evaluate(`!!document.querySelector('.add-card-modal .add-card-unlisted')`), true);
    await c.tap('.add-card-modal .add-card-bank');
    await c.until(`document.querySelector('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option')`, 'the bank list');
    await c.tap('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option');
    await c.until(`!document.querySelector('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option')`, 'the bank list to close');
    assert.equal(await c.evaluate(`document.querySelector('.add-card-name').value`), '', 'the name is left empty');
    // Without the last digits the form does not save.
    await c.tap('.add-card-modal .ant-btn-primary');
    await c.until(`document.querySelector('.add-card-modal .ant-form-item-explain-error')`, 'the digits are asked for');
    assert.equal((await c.evaluate(REGISTRY)).length, 0, 'nothing saved without digits');
    await c.type('.add-card-tail', '2222');
    await c.tap('.add-card-modal .ant-btn-primary');
    await c.until(`!document.querySelector('.add-card-modal')`, 'the saved card');
    const saved = await c.evaluate(REGISTRY);
    assert.equal(saved.length, 1);
    assert.match(saved[0].name, /^\S.* card$/, 'saved as "<bank> card"');
    assert.equal(saved[0].tail, '2222');
    await c.tap('.mobile-tabbar [data-nav-key="wallet"]');
    await c.until(`document.querySelector('.card-title')`, 'the card list');
    assert.ok((await c.evaluate(`document.querySelector('.card-title').innerText`)).includes(saved[0].name), 'the wallet shows the default name');
    await noScroll(c, 'unlisted card saved');
    assert.deepEqual(c.errors, []);
  });
});

const GUIDE = `document.querySelector('.web-guide .ant-modal-container')`;
const PRIMARY = `document.querySelector('.web-guide .guide-next')`;

test('first-launch guide, signed out with Plaid: "Connect a card" closes the guide and opens sign-in', {timeout: 90000, skip}, async () => {
  await run({guide: true}, async c => {
    await c.goto('/');
    await c.until(GUIDE, 'the guide');
    assert.equal(await c.evaluate(`${PRIMARY}.innerText.trim()`), 'Connect a card');
    await c.tap('.web-guide .guide-next');
    await c.until(`!${GUIDE}`, 'the guide to close');
    await c.until(`document.querySelector('.account-drawer input[type=email]')`, 'the sign-in sheet');
    assert.equal(await c.evaluate(`localStorage.getItem(${JSON.stringify(GUIDE_KEY)})`), '1', 'the guide counts as seen');
    assert.ok(!(await c.evaluate('window.__calls')).some(x => x.includes('/v2/plaid/')), 'Plaid is not asked before signing in');
    await noScroll(c, 'sign-in sheet');
  });
});

test('first-launch guide, signed in with Plaid: "Connect a card" goes to the gateway\'s Plaid Link page', {timeout: 90000, skip}, async () => {
  let ctl;
  const html = Buffer.from('<!doctype html><title>Synthetic Link</title><p>Synthetic Plaid Link</p>').toString('base64');
  // The page leaves for the gateway's Link page in this window (src/platform/web.js); the browser answers that one navigation.
  const onEvent = msg => {
    if (msg.method !== 'Fetch.requestPaused' || !ctl) return;
    ctl.page('Fetch.fulfillRequest', {requestId: msg.params.requestId, responseCode: 200, responseHeaders: [{name: 'Content-Type', value: 'text/html'}], body: html}).catch(() => {});
  };
  await run({guide: true, signedIn: true}, async c => {
    ctl = c;
    await c.page('Fetch.enable', {patterns: [{urlPattern: GATEWAY_ORIGIN + '/*', requestStage: 'Request'}]});
    await c.goto('/');
    await c.until(GUIDE, 'the guide');
    await c.pause(800);
    assert.equal(await c.evaluate(`${PRIMARY}.innerText.trim()`), 'Connect a card');
    await c.tap('.web-guide .guide-next');
    await c.until(`location.href===${JSON.stringify(LINK_URL + '&l=en-US')}`, 'the Plaid Link page', 15000);
    assert.ok((await c.text()).includes('Synthetic Plaid Link'));
  }, {onEvent});
});

test('first-launch guide without Plaid: "Add card" closes the guide and opens the catalogue, which saves a card', {timeout: 90000, skip}, async () => {
  await run({guide: true, signedIn: true, plaid: 'unavailable'}, async c => {
    await c.goto('/');
    await c.until(GUIDE, 'the guide');
    await c.until(`${PRIMARY}.innerText.trim()==='Add card'`, 'the primary action without Plaid', 15000);
    await c.tap('.web-guide .guide-next');
    await c.until(`!${GUIDE}`, 'the guide to close');
    await c.until(`document.querySelector('.product-tile')`, 'the card catalogue');
    await noScroll(c, 'catalogue from the guide');
    await c.tap('.product-tile');
    await c.until(`document.querySelector('.add-card-tail')`, 'the add-card form');
    await c.type('.add-card-tail', '3333');
    await c.tap('.add-card-modal .ant-btn-primary');
    await c.until(`!document.querySelector('.add-card-modal')&&${REGISTRY}.length===1`, 'the saved card');
    assert.equal(await c.evaluate(`localStorage.getItem(${JSON.stringify(GUIDE_KEY)})`), '1');
    assert.ok(!(await c.evaluate('window.__calls')).includes('POST /v2/plaid/link'), 'no Plaid Link was started');
  });
});

test('first-launch guide: Skip closes it, opens nothing else and is remembered', {timeout: 90000, skip}, async () => {
  await run({guide: true}, async c => {
    await c.goto('/');
    await c.until(GUIDE, 'the guide');
    await c.tap('.web-guide .guide-skip');
    await c.until(`!${GUIDE}`, 'the guide to close');
    await c.pause(400);
    assert.equal(await c.evaluate(`!!document.querySelector('.account-drawer .ant-drawer-content,.product-picker-modal .ant-modal-container')`), false, 'nothing else opened');
    assert.equal(await c.evaluate(`localStorage.getItem(${JSON.stringify(GUIDE_KEY)})`), '1');
    await c.goto('/');
    await c.until(`document.querySelector('.empty-wallet-manual')`, 'the wallet after a reload');
    await c.pause(500);
    assert.equal(await c.evaluate(`!!${GUIDE}`), false, 'not shown again');
  });
});

// The web build has no extension storage, so the assistant is always on there. "AI off" is set up the way the extension
// stores it: a page-side `chrome.storage.local` holding the hosted service, switched off. No key is involved.
const AI_OFF = `window.__modelSets=[];const mem={${JSON.stringify(KEY_STORE)}:{provider:'cardybara',enabled:false}};
window.chrome=window.chrome||{};window.chrome.storage={local:{get:async k=>({[k]:mem[k]}),set:async o=>{window.__modelSets.push(JSON.parse(JSON.stringify(o)));Object.assign(mem,o)},remove:async k=>{delete mem[k]}}};`;
const BOX = `document.querySelector('.chat-compose textarea')`;

test('chat with AI off: the inline "Turn on" turns it on without visiting Settings, and asks no model', {timeout: 90000, skip}, async () => {
  await run({extra: AI_OFF}, async c => {
    await c.goto('/#advisor');
    await c.until(`document.querySelector('.chat-turn-on')`, 'the AI-off notice with Turn on');
    assert.equal(await c.evaluate(`${BOX}.disabled`), true, 'the composer waits for AI');
    assert.equal(await c.evaluate(`document.querySelector('.chat-turn-on').innerText.trim()`), 'Turn on');
    await noScroll(c, 'AI-off notice');
    await c.tap('.chat-turn-on');
    await c.until(`!document.querySelector('.chat-turn-on')&&${BOX}&&!${BOX}.disabled`, 'the composer, on');
    assert.equal(await c.evaluate('location.hash'), '#advisor', 'still on the chat, not Settings');
    assert.deepEqual(await c.evaluate('window.__modelSets'), [{[KEY_STORE]: {provider: 'cardybara', enabled: true}}], 'the hosted service switched on, nothing else stored');
    assert.ok(!(await c.evaluate('window.__calls')).some(x => x.startsWith('POST ')), 'no model or gateway request');
    assert.equal(await c.evaluate(`document.querySelectorAll('.chat-bubble').length`), 0, 'nothing was sent');
  });
});

test('control: the web chat starts with AI on, so it shows no Turn on', {timeout: 90000, skip}, async () => {
  await run({}, async c => {
    await c.goto('/#advisor');
    await c.until(`${BOX}&&!${BOX}.disabled`, 'the composer, on');
    await c.pause(300);
    assert.equal(await c.evaluate(`!!document.querySelector('.chat-turn-on')`), false);
  });
});
