// #1644, #1645: on a 375x812 phone in real headless Chrome, a card comparison shows before the answer is written, stays when
// the text fails, and is there after a reload. The built dist/web against a scripted loopback gateway; synthetic cards.
// RESULT_SHOTS=<dir> keeps screenshots. Runs only in `npm run test:web` (SEPARATE in scripts/run-tests.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {WEB_DIR, withPhone} from './helpers/mobile-chrome.mjs';
import {startScriptedGateway} from './helpers/scripted-gateway.mjs';
import {headersFor} from '../scripts/web-chrome.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {GUIDE_KEY} from '../src/webFirstLaunch.js';

const required = process.env.npm_lifecycle_event === 'test:web';
const skip = (!required && !existsSync(WEB_DIR) && 'dist/web is not built (npm run build:web); npm run test:web runs this')
  || await findChrome().then(() => false, () => 'no Chrome on this machine');
const card = (id, bank, name, tail) => ({id, bank, region: 'US', name, tail, currency: 'USD', identitySource: 'manual'});
const CARDS = [card('gold', 'Amex US', 'American Express Gold Card', '1111'), card('csr', 'Chase', 'Chase Sapphire Reserve', '5555'), card('cfu', 'Chase', 'Chase Freedom Unlimited', '6666')];
const COMPARE = {content: '', tool_calls: [{id: 'call-1', type: 'function', function: {name: 'choose_card', arguments: JSON.stringify({category: 'dining', amount: 100, currency: 'USD'})}}]};
const WORDS = {
  'zh-CN': {question: '在餐厅吃饭大概 $100，用哪张卡？', answer: '用 **Amex Gold**。它在餐厅拿得最多。', step: '比较了 3 张卡：餐厅 · US$100.00', how: '怎么算的', kept: '上面的比较是在本机算的'},
  'en-US': {question: 'About $100 at a restaurant: which card?', answer: 'Use **Amex Gold**. It earns the most at restaurants.', step: 'Compared 3 cards: Restaurants · US$100.00', how: 'How this was worked out', kept: 'worked out on this device'},
};
const CHOICE = '.chat-choice', DRAWER = '.ant-drawer-open .ant-drawer-section';
const box = s => `(r=>[r.left,r.right,r.top,r.height].map(Math.round))(document.querySelector(${JSON.stringify(s)}).getBoundingClientRect())`;

for (const [language, words] of Object.entries(WORDS)) test(`${language}: the comparison comes before the text, survives a failure and a reload, and opens the card`, {skip, timeout: 180000}, async () => {
  const csp = headersFor(await readFile(join(WEB_DIR, '_headers'), 'utf8'))['Content-Security-Policy'];
  const host = new URL(/(?:^|;)\s*connect-src\s+([^;]*)/.exec(csp)[1].trim().split(/\s+/).find(s => s !== "'self'")).hostname;
  let write; const held = new Promise(r => { write = r; });
  // First turn: the comparison, then the model fails. Second turn (Retry): the comparison, then text once `write` is called.
  const gateway = await startScriptedGateway({host, dir: WEB_DIR, script: [() => COMPARE, () => { throw Error('scripted failure'); }, () => COMPARE, async () => { await held; return {content: words.answer}; }]});
  const shot = async (c, name) => {
    if (!process.env.RESULT_SHOTS) return;
    for (const scheme of ['light', 'dark']) {
      await c.page('Emulation.setEmulatedMedia', {features: [{name: 'prefers-color-scheme', value: scheme}]});
      await c.pause(400);
      await c.shot(join(process.env.RESULT_SHOTS, `${language}-${name}-${scheme}.png`));
    }
    await c.page('Emulation.setEmulatedMedia', {features: [{name: 'prefers-color-scheme', value: 'light'}]});
  };
  const text = s => `(document.querySelector(${JSON.stringify(s)})?.innerText||'')`;
  try {
    await withPhone(async c => {
      gateway.allow(gateway.pageOrigin);
      await c.goto('/#advisor');
      await c.until(`document.querySelector('.chat-compose textarea') && !document.querySelector('.chat-compose textarea').disabled`, 'the chat composer');
      await c.type('.chat-compose textarea', words.question);
      await c.page('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r'});

      // The text failed: the question, the comparison and Retry stay, and the composer is free for another question.
      await c.until(`document.querySelector('.chat-partial .ant-alert')`, 'the notice under the comparison', 20000);
      assert.match(await c.evaluate(text('.chat-partial')), new RegExp(words.kept));
      assert.match(await c.evaluate(text(CHOICE)), /American Express Gold Card/);
      assert.ok((await c.evaluate(text('.chat-bubble-user'))).includes(words.question));
      assert.equal(await c.evaluate(`document.querySelector('.chat-compose textarea').value`), '');
      await shot(c, 'failed');

      // Retry: the comparison is there, with its step ticked, before any text.
      await c.tap('.chat-partial .ant-alert .ant-btn');
      await c.until(`document.querySelector('.chat-step-done') && document.querySelector('${CHOICE}')`, 'the ticked comparison', 20000);
      assert.deepEqual(await c.evaluate(`[...document.querySelectorAll('.chat-step-done')].map(e=>e.innerText)`), [words.step]);
      assert.equal(await c.evaluate(`document.querySelectorAll('.chat-step-now').length`), 1);
      assert.equal(await c.evaluate(`document.querySelectorAll('.chat-draft').length`), 0, 'no text yet');
      assert.match(await c.evaluate(text(CHOICE)), /≈ US\$6\.00/);
      await shot(c, 'writing');
      const before = await c.evaluate(`document.querySelector('${CHOICE}').offsetHeight`);
      write();
      await c.until(`document.querySelector('.chat-bubble-assistant .chat-markdown') && !document.querySelector('.chat-steps')`, 'the finished answer', 20000);
      assert.equal(await c.evaluate(`document.querySelectorAll('${CHOICE}').length`), 1);
      assert.equal(await c.evaluate(`document.querySelector('${CHOICE}').offsetHeight`), before, 'the comparison keeps its shape');
      assert.ok(await c.evaluate(`!!(document.querySelector('${CHOICE}').compareDocumentPosition(document.querySelector('.chat-bubble-assistant .chat-markdown'))&4)`), 'the text comes after it');
      const [left, right] = await c.evaluate(box(CHOICE));
      assert.ok(left >= 0 && right <= 375, `inside the phone: ${left}-${right}`);
      assert.equal(await c.evaluate(`document.documentElement.scrollWidth`), 375);
      for (const s of ['.choice-hero', '.chat-choice .ant-collapse-header', 'button.pc-other-name']) assert.ok((await c.evaluate(box(s)))[3] >= 44, s + ' is a 44 px target');
      await shot(c, 'answer');

      await c.tap('.chat-choice .ant-collapse-header');
      await c.until(`document.querySelector('.chat-choice .pc-why-list')`, 'how it was worked out');
      const how = await c.evaluate(text(CHOICE));
      assert.ok(how.includes(words.how)); assert.match(how, /400/); assert.match(how, /1\.5/);
      await shot(c, 'how');

      // Saved on this device: the comparison is there after a reload, and its card opens over the chat.
      await c.page('Page.reload');
      await c.until(`document.querySelector('${CHOICE}')`, 'the comparison after a reload', 20000);
      await c.tap('.choice-hero');
      await c.until(`document.querySelector('${DRAWER}')`, 'the card detail');
      assert.match(await c.evaluate(text(DRAWER)), /American Express Gold Card/);
      assert.deepEqual(c.errors.filter(e => !/500|502|503/.test(JSON.stringify(e))), []);
    }, {
      language, origin: gateway.pageOrigin, args: gateway.chromeArgs(),
      init: `localStorage.setItem('cardybara-language',${JSON.stringify(language)});localStorage.setItem(${JSON.stringify(GUIDE_KEY)},'1');if(!localStorage.getItem('cardybara-wallet-cards-v1'))localStorage.setItem('cardybara-wallet-cards-v1',${JSON.stringify(JSON.stringify(CARDS))});`,
    });
  } finally { write(); await gateway.close(); }
});
