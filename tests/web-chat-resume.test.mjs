// #1582: where the assistant opens. Real headless Chrome at 375 px on the built dist/web against the scripted loopback
// gateway, with a controlled clock (Date.now plus a skew kept in localStorage, so it survives a reload). Synthetic data only.
// Runs only in CI's `npm run test:web` (SEPARATE in scripts/run-tests.mjs), like the other Chrome checks.
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {WEB_DIR, withPhone, openManualAdd} from './helpers/mobile-chrome.mjs';
import {startScriptedGateway, ANSWER_MARK, QUESTION} from './helpers/scripted-gateway.mjs';
import {headersFor} from '../scripts/web-chrome.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {GUIDE_KEY} from '../src/webFirstLaunch.js';
import {RESUME_WINDOW_MS} from '../src/chatResume.js';

const required = process.env.npm_lifecycle_event === 'test:web';
const MIN = RESUME_WINDOW_MS / 30;
const SECOND_QUESTION = 'Which card should I use for groceries?';
const SCREENS = [['375 px phone', {width: 375, height: 812}, true], ['1280 px desktop', {width: 1280, height: 800}, false]];
const RESUME = 'cardybara-chat-resume';
// The web wallet has no extension storage, so its assistant cannot be switched off there; this stand-in for the extension's
// chrome.storage.local answers only the assistant's setting, and `localStorage['test-assistant-off']` flips it.
const OFF_SHIM = `window.chrome=Object.assign(window.chrome||{},{storage:{local:{get:async k=>k==='cardybara-model-key'?{[k]:{provider:'cardybara',enabled:localStorage.getItem('test-assistant-off')!=='1'}}:{},set:async()=>{},remove:async()=>{}}}});`;
const skip = (!required && !existsSync(WEB_DIR) && 'dist/web is not built (npm run build:web); npm run test:web runs this')
  || await findChrome().then(() => false, () => 'no Chrome on this machine');

async function shippedGateway() {
  const csp = headersFor(await readFile(join(WEB_DIR, '_headers'), 'utf8'))['Content-Security-Policy'];
  return new URL(/(?:^|;)\s*connect-src\s+([^;]*)/.exec(csp)[1].trim().split(/\s+/).filter(s => s !== "'self'")[0]);
}

for (const [label, viewport, mobile] of SCREENS) test(`the assistant opens the current chat within 30 minutes, otherwise a new one (${label})`, {timeout: 240000, skip}, async () => {
  const gatewayUrl = await shippedGateway();
  // One request a day: the first question is answered, the next is refused.
  const gateway = await startScriptedGateway({host: gatewayUrl.hostname, dir: WEB_DIR, dailyRequests: 1});
  try {
    await withPhone(async c => {
      gateway.allow(gateway.pageOrigin);
      const skew = async minutes => c.evaluate(`localStorage.setItem('test-skew-ms',String(${minutes * MIN}))`);
      const text = () => c.evaluate(`document.body.innerText`);
      const composer = `document.querySelector('.chat-compose textarea')`;
      const openAdvisor = async () => { await c.evaluate(`location.hash='advisor'`); await c.until(`${composer} && !${composer}.disabled`, 'the chat composer'); await c.pause(400); };
      const leave = async () => { await c.evaluate(`location.hash='wallet'`); await c.until(`document.querySelector('.card-title')`, 'the card list'); };
      const isEmptyChat = () => c.evaluate(`!!document.querySelector('.wallet-chat.is-empty')`);
      const inBox = () => c.evaluate(`${composer}.value`);
      const send = async q => { await c.type('.chat-compose textarea', q); await c.page('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r'}); };
      const openHistory = async () => { if (await c.evaluate(`!document.querySelector('.chat-side-new')`)) await c.tap('.chat-history-open'); await c.until(`document.querySelector('.chat-side-new')`, 'the history'); };
      const newChat = async () => { await openHistory(); await c.tap('.chat-side-new'); await c.pause(400); };

      await c.page('Network.enable');
      await c.goto('/');
      await c.until(`document.querySelector('.empty-wallet-manual')`, 'the empty wallet');
      await openManualAdd(c, '.empty-wallet-manual');
      await c.until(`document.querySelector('.product-tile')`, 'the card catalogue');
      await c.tap('.product-tile');
      await c.until(`document.querySelector('.add-card-tail')`, 'the add-card form');
      await c.type('.add-card-tail', '1234');
      await c.tap('.add-card-modal .ant-btn-primary');
      await c.until(`!document.querySelector('.add-card-modal') && document.querySelector('.payment-assistant')`, 'the saved card');
      await leave();

      // A first, answered chat.
      await openAdvisor();
      await send(QUESTION);
      await c.until(`document.body.innerText.includes(${JSON.stringify(ANSWER_MARK)})`, 'the answer', 20000);
      await c.pause(500);

      // A new chat, nothing asked, tab switch: the empty chat stays, the old one does not come back.
      await newChat();
      assert.ok(await isEmptyChat(), 'a new chat is empty');
      await skew(5); await leave(); await openAdvisor();
      assert.ok(await isEmptyChat(), 'back after 5 minutes: still the empty new chat');
      assert.ok(!(await text()).includes(ANSWER_MARK), 'the old answer did not come back');

      // The first question of the new chat is refused: it stays in its own chat, with its text and a retry.
      await skew(6);
      await send(SECOND_QUESTION);
      await c.until(`document.querySelector('.chat-compose .ant-alert')`, 'the refusal', 20000);
      await c.pause(400);
      await leave(); await openAdvisor();
      assert.equal(await inBox(), SECOND_QUESTION, 'the refused question is back in the box');
      assert.ok(await c.evaluate(`!!document.querySelector('.chat-compose .ant-alert button')`), 'with a retry button');
      assert.ok(!(await text()).includes(ANSWER_MARK), 'the old chat did not come back');

      // 29 minutes after the last activity: still here. 31: a new chat.
      await skew(6 + 29); await leave(); await openAdvisor();
      assert.equal(await inBox(), SECOND_QUESTION, 'back at 29 minutes: the same chat');
      await skew(6 + 31); await leave(); await openAdvisor();
      assert.equal(await inBox(), '', 'back at 31 minutes: a new chat with nothing in the box');
      assert.ok(await isEmptyChat() && !(await text()).includes(ANSWER_MARK), 'a clean page');

      // History still holds the first chat; opening it counts as activity. Reload within and after 30 minutes.
      await skew(0);
      await openHistory(); await c.until(`document.querySelector('.chat-side-row:not(.chat-side-new)')`, 'the history');
      await c.tap('.chat-side-row:not(.chat-side-new)');
      await c.until(`document.body.innerText.includes(${JSON.stringify(ANSWER_MARK)})`, 'the opened chat');
      await skew(29); await c.evaluate(`location.reload()`); await c.pause(800);
      await c.until(`${composer} && !${composer}.disabled`, 'the composer after reload');
      await c.until(`document.body.innerText.includes(${JSON.stringify(ANSWER_MARK)})`, 'the same chat after a reload at 29 minutes');
      await skew(31); await c.evaluate(`location.reload()`); await c.pause(800);
      await c.until(`${composer} && !${composer}.disabled`, 'the composer after reload');
      await c.pause(600);
      assert.ok(await isEmptyChat(), 'a reload after 31 minutes opens a new chat');
      await openHistory();
      await c.until(`document.querySelector('.chat-side-row:not(.chat-side-new)')`, 'the old chat stays in History');
    }, {
      viewport, mobile,
      origin: gateway.pageOrigin,
      args: gateway.chromeArgs(),
      init: `localStorage.setItem('cardybara-language','zh-CN');localStorage.setItem(${JSON.stringify(GUIDE_KEY)},'1');{const n=Date.now.bind(Date);Date.now=()=>n()+Number(localStorage.getItem('test-skew-ms')||0)}`,
    });
  } finally { await gateway.close(); }
});

// Turning the assistant off, or deleting all history, forgets the resume record: the next open is a new chat.
for (const [label, viewport, mobile] of SCREENS) for (const how of ['delete all history', 'turn the assistant off']) {
  test(`${how} clears the chat resume record (${label})`, {timeout: 180000, skip}, async () => {
    const gatewayUrl = await shippedGateway();
    const gateway = await startScriptedGateway({host: gatewayUrl.hostname, dir: WEB_DIR, dailyRequests: 1});
    try {
      await withPhone(async c => {
        gateway.allow(gateway.pageOrigin);
        const composer = `document.querySelector('.chat-compose textarea')`;
        const openAdvisor = async () => { await c.evaluate(`location.hash='advisor'`); await c.until(`document.querySelector('.chat-body')`, 'the assistant'); await c.pause(500); };
        const leave = async () => { await c.evaluate(`location.hash='wallet'`); await c.until(`document.querySelector('.card-title')`, 'the card list'); };
        const resume = () => c.evaluate(`localStorage.getItem(${JSON.stringify(RESUME)})`);
        await c.goto('/');
        await c.until(`document.querySelector('.empty-wallet-manual')`, 'the empty wallet');
        await openManualAdd(c, '.empty-wallet-manual');
        await c.until(`document.querySelector('.product-tile')`, 'the card catalogue');
        await c.tap('.product-tile');
        await c.until(`document.querySelector('.add-card-tail')`, 'the add-card form');
        await c.type('.add-card-tail', '1234');
        await c.tap('.add-card-modal .ant-btn-primary');
        await c.until(`!document.querySelector('.add-card-modal') && document.querySelector('.payment-assistant')`, 'the saved card');
        await leave();
        await openAdvisor();
        await c.until(`${composer} && !${composer}.disabled`, 'the chat composer');
        await c.type('.chat-compose textarea', QUESTION);
        await c.page('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r'});
        await c.until(`document.body.innerText.includes(${JSON.stringify(ANSWER_MARK)})`, 'the answer', 20000);
        await c.pause(500);
        await leave(); await openAdvisor();
        assert.ok(await resume(), 'a resume record is kept while the chat is current');
        assert.ok((await c.evaluate(`document.body.innerText`)).includes(ANSWER_MARK), 'and the chat comes back');

        if (how === 'delete all history') {
          if (await c.evaluate(`!document.querySelector('.chat-history-menu')`)) await c.tap('.chat-history-open');
          await c.until(`document.querySelector('.chat-history-menu')`, 'the history menu');
          await c.tap('.chat-history-menu');
          await c.until(`document.querySelector('.chat-history-clear')`, 'the delete-all entry');
          await c.tap('.chat-history-clear');
          await c.until(`document.querySelector('.chat-delete-ok')`, 'the confirmation');
          await c.tap('.chat-delete-ok');
          await c.until(`!document.querySelector('.chat-delete-ok')`, 'the confirmation to close');
        } else {
          await c.evaluate(`localStorage.setItem('test-assistant-off','1')`);
          await leave(); await openAdvisor();
          await c.until(`document.querySelector('.chat-body .ant-alert')`, 'the assistant-off notice');
        }
        await c.pause(500);
        assert.equal(await resume(), null, `${how}: the resume record is gone`);
        await c.evaluate(`localStorage.removeItem('test-assistant-off')`);
        await leave(); await openAdvisor();
        await c.until(`${composer} && !${composer}.disabled`, 'the composer');
        assert.ok(await c.evaluate(`!!document.querySelector('.wallet-chat.is-empty')`), `${how}: the next open is a new chat`);
        assert.ok(!(await c.evaluate(`document.body.innerText`)).includes(ANSWER_MARK), `${how}: the old answer did not come back`);
      }, {
        viewport, mobile,
        origin: gateway.pageOrigin,
        args: gateway.chromeArgs(),
        init: `localStorage.setItem('cardybara-language','zh-CN');localStorage.setItem(${JSON.stringify(GUIDE_KEY)},'1');` + (how === 'turn the assistant off' ? OFF_SHIM : ''),
      });
    } finally { await gateway.close(); }
  });
}
