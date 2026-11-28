// #678: rename from the card drawer title, and a card type for an issuer without catalogue products, on a 375x812 phone
// in real headless Chrome (dist/web, loopback only). The gateway is an in-page stub with synthetic cards.
import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {PHONE, withPhone} from './helpers/mobile-chrome.mjs';
import {prepareWebTestBuild} from './helpers/web-test-build.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {GUIDE_KEY} from '../src/webFirstLaunch.js';

let buildDir;
const chrome = await findChrome().then(() => { buildDir = prepareWebTestBuild(); return withPhone(async () => true, {dir: buildDir}); }, () => false).then(ok => ok || false, err => {
  if (process.env.GITHUB_ACTIONS) throw err;
  console.warn('Chrome found but cannot start here, phone tests skipped: ' + err.message);
  return false;
});
const skip = !chrome && 'no working Chrome on this machine';

const PLAID = {items: [{itemId: 'item_1', institution: 'Synthetic Platypus Bank', status: 'ok', historicalComplete: true}],
  cards: [{itemId: 'item_1', accountId: 'acc_1', institution: 'Synthetic Platypus Bank', name: 'Synthetic Platypus Card', mask: '1111', subtype: 'credit card', currency: 'USD',
    balance: 10, statementBalance: 5, minimumPayment: 1, dueDate: '2026-12-26', aprs: [], readAt: Math.floor(Date.parse('2026-11-18T12:00:00Z') / 1000)}]};
const init = `(()=>{const real=window.fetch.bind(window);const J=(s,b)=>new Response(JSON.stringify(b),{status:s,headers:{'Content-Type':'application/json'}});
window.fetch=async(url,init={})=>{url=String(url);const i=url.indexOf('/v2/');if(i<0)return real(url,init);
 if(url.slice(i).split('?')[0]==='/v2/plaid/cards')return J(200,${JSON.stringify(PLAID)});
 return J(404,{error:{code:'not_found'}});};
if(!sessionStorage.getItem('seeded')){sessionStorage.setItem('seeded','1');
 localStorage.setItem('cardybara-language','en-US');localStorage.setItem(${JSON.stringify(GUIDE_KEY)},'1');
 localStorage.setItem('cardybara-account-session-v1',JSON.stringify({token:'cbs_'+'A'.repeat(43),expiresAt:Math.floor(Date.now()/1000)+86400,email:'synthetic.user@example.test'}));}})();`;

const DRAWER = '.ant-drawer-open .ant-drawer-section';
const PICKER = '.product-picker-modal';
const INPUT = `${DRAWER} .card-name-input`;
const visible = selector => `[...document.querySelectorAll(${JSON.stringify(selector)})].some(e=>e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden')`;
const stored = (c, key) => c.evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(key)})||'[]')`);
const storedName = async c => (await stored(c, 'cardybara-wallet-cards-v1'))[0].name;
const shot = (c, name) => process.env.CARDYBARA_SHOTS && c.pause(600).then(() => c.shot(join(process.env.CARDYBARA_SHOTS, name + '.png')));
const press = (c, key, extra = '') => c.evaluate(`document.querySelector('${INPUT}').dispatchEvent(new KeyboardEvent('keydown',{key:'${key}',bubbles:true,cancelable:true${extra}}))`);

async function openCard(c) {
  await c.goto('/#plaid-added');
  await c.until(`document.querySelector('${DRAWER} .card-name-edit')`, 'the new card drawer', 15000);
  await c.pause(600);
}

test('rename in the drawer title: one tap, Enter or blur saves, Esc and an empty field keep the name', {timeout: 90000, skip}, async () => {
  await withPhone(async c => {
    await openCard(c);
    await c.tap(`${DRAWER} .card-name-edit`);
    await c.until(`document.activeElement===document.querySelector('${INPUT}')`, 'the field focused');
    await shot(c, 'rename');
    await c.setValue(INPUT, 'Synthetic Travel');
    await press(c, 'Enter', ',isComposing:true');
    assert.equal(await storedName(c), 'Synthetic Platypus Card', 'Enter that confirms an input method does not save');
    await press(c, 'Enter');
    await c.until(`!document.querySelector('${INPUT}')`, 'saved on Enter');
    assert.equal(await storedName(c), 'Synthetic Travel');

    await c.tap(`${DRAWER} .card-name-edit`);
    await c.until(`document.querySelector('${INPUT}')`, 'the field');
    await c.setValue(INPUT, 'Synthetic Groceries');
    await c.evaluate(`document.querySelector('${INPUT}').blur()`);
    await c.until(`!document.querySelector('${INPUT}')`, 'saved on blur');
    assert.equal(await storedName(c), 'Synthetic Groceries');

    await c.tap(`${DRAWER} .card-name-edit`);
    await c.until(`document.querySelector('${INPUT}')`, 'the field');
    await c.setValue(INPUT, 'Discarded');
    await press(c, 'Escape');
    await c.until(`!document.querySelector('${INPUT}')`, 'cancelled');
    assert.equal(await c.evaluate(`!!document.querySelector('${DRAWER}')`), true, 'Esc leaves the drawer open');
    await c.tap(`${DRAWER} .card-name-edit`);
    await c.until(`document.querySelector('${INPUT}')`, 'the field');
    await c.setValue(INPUT, '   ');
    await c.evaluate(`document.querySelector('${INPUT}').blur()`);
    await c.until(`!document.querySelector('${INPUT}')`, 'closed');
    assert.equal(await storedName(c), 'Synthetic Groceries');
    assert.deepEqual(c.errors, []);
  }, {dir: buildDir, init});
});

test('an unknown issuer card offers "Other card from <issuer>": a non-empty US-wide picker with keep and search', {timeout: 90000, skip}, async () => {
  await withPhone(async c => {
    await openCard(c);
    const button = `${DRAWER} .card-product-choose`;
    assert.equal(await c.evaluate(`document.querySelector('${button}').innerText`), 'Other card from Synthetic Platypus Bank');
    await c.tap(button);
    await c.until(`document.querySelector('${PICKER} .product-tile')`, 'a non-empty picker');
    assert.ok(await c.evaluate(`new Set([...document.querySelectorAll('${PICKER} .product-picker-group')].map(g=>g.dataset.bank)).size>3`), 'several banks');
    await c.pause(600);
    await shot(c, 'generic-picker');
    assert.ok((await c.audit()).scrollWidth <= PHONE.width, 'no horizontal scroll');
    assert.equal(await c.evaluate(`document.querySelector('${PICKER} .product-picker-keep').innerText`), 'Keep the Plaid name');
    await c.tap(`${PICKER} .product-picker-keep`);
    await c.until(`!(${visible(PICKER)})`, 'closed');
    assert.deepEqual(await stored(c, 'cardybara-card-products-v1'), []);
    await c.tap(button);
    await c.until(`document.querySelector('${PICKER} .product-tile')`, 'the picker again');
    await c.pause(600);
    await c.tap(`${PICKER} .product-tile`);
    await c.until(`!(${visible(PICKER)})`, 'chosen');
    assert.equal((await stored(c, 'cardybara-card-products-v1')).length, 1);
    await c.until(`document.querySelector('${DRAWER} .card-product-picker').innerText.includes('Your choice')`, 'the chosen type shown');
    assert.deepEqual(c.errors, []);
  }, {dir: buildDir, init});
});
