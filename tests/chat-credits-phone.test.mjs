// #1646, #1647: on a 375x812 phone in real headless Chrome, a credit marked used under an answer is the same mark as on the
// Credits page, can be undone, and the next questions send themselves. The built dist/web against a scripted loopback gateway;
// synthetic cards. RESULT_SHOTS=<dir> keeps screenshots. Runs only in `npm run test:web` (SEPARATE in scripts/run-tests.mjs).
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
import {creditTasks} from '../src/personalBenefits.js';
import {walletDay} from '../src/personalBenefits.js';
import {ruleField} from '../src/i18n-core.js';

const required = process.env.npm_lifecycle_event === 'test:web';
const skip = (!required && !existsSync(WEB_DIR) && 'dist/web is not built (npm run build:web); npm run test:web runs this')
  || await findChrome().then(() => false, () => 'no Chrome on this machine');
const card = (id, bank, name, tail) => ({id, bank, region: 'US', name, tail, currency: 'USD', identitySource: 'manual'});
const CARDS = [card('gold', 'Amex US', 'American Express Gold Card', '1111')];
const LOOKUP = {content: '', tool_calls: [{id: 'call-1', type: 'function', function: {name: 'query_credits', arguments: '{}'}}]};
const WORDS = {
  'zh-CN': {question: '我的 credit 还有哪些没用？', use: '用过了', undo: '撤销', done: '已用完', say: list => `American Express Gold Card 有这些 credit，有没有用过还没有记录：\n\n${list.map(x => `- ${x}`).join('\n')}`},
  'en-US': {question: 'Which credits have I not used?', use: 'Markused', undo: 'Undo', done: 'Fully used', say: list => `Your American Express Gold Card has these credits. Whether they were used is not recorded:\n\n${list.map(x => `- ${x}`).join('\n')}`},
};
const LIST = '.chat-credits', ROWS = `[...document.querySelectorAll('${LIST} li')]`;

for (const [language, w] of Object.entries(WORDS)) test(`${language}: a credit marked under an answer is marked on the Credits page, and a next question asks itself`, {skip, timeout: 180000}, async () => {
  const csp = headersFor(await readFile(join(WEB_DIR, '_headers'), 'utf8'))['Content-Security-Policy'];
  const host = new URL(/(?:^|;)\s*connect-src\s+([^;]*)/.exec(csp)[1].trim().split(/\s+/).find(s => s !== "'self'")).hostname;
  const tasks = creditTasks(CARDS, walletDay()).filter(t => t.cardId === 'gold' && !t.uses && !t.spendUnlock), titles = tasks.map(t => ruleField(t.title, t, 'title', language).replace(/^\$[\d,]+ /, ''));
  assert.ok(tasks.length >= 2);
  const gateway = await startScriptedGateway({host, dir: WEB_DIR, script: [() => LOOKUP, () => ({content: w.say(titles)}), () => ({content: 'OK.'})]});
  const shot = async (c, name) => {
    if (!process.env.RESULT_SHOTS) return;
    for (const scheme of ['light', 'dark']) {
      await c.page('Emulation.setEmulatedMedia', {features: [{name: 'prefers-color-scheme', value: scheme}]});
      await c.pause(400);
      await c.shot(join(process.env.RESULT_SHOTS, `${language}-${name}-${scheme}.png`));
    }
    await c.page('Emulation.setEmulatedMedia', {features: [{name: 'prefers-color-scheme', value: 'light'}]});
  };
  try {
    await withPhone(async c => {
      gateway.allow(gateway.pageOrigin);
      await c.goto('/#advisor');
      await c.until(`document.querySelector('.chat-compose textarea') && !document.querySelector('.chat-compose textarea').disabled`, 'the chat composer');
      await c.type('.chat-compose textarea', w.question);
      await c.page('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r'});
      await c.until(`${ROWS}.length && document.querySelector('.chat-next')`, 'the credits and the next questions', 20000);
      const rows = await c.evaluate(`${ROWS}.map(e=>e.innerText)`);
      assert.equal(rows.length, titles.length);
      for (const title of titles) assert.ok(rows.some(r => r.includes(title)), title);
      assert.equal(await c.evaluate(`document.documentElement.scrollWidth`), 375);
      assert.ok(await c.evaluate(`[...document.querySelectorAll('${LIST} li .ant-btn')].every(b=>b.getBoundingClientRect().height>=44||getComputedStyle(b,'::after').content!=='none')`), '44 px targets');
      const next = await c.evaluate(`[...document.querySelectorAll('.chat-next .ant-prompts-item')].map(e=>e.innerText.trim())`);
      assert.ok(next.length >= 1 && next.length <= 3);
      await shot(c, 'credits');

      // One tap marks it; the row says so and offers Undo. The mark is there after a reload, and on the Credits page.
      const first = rows[0].split('\n')[0], button = `${LIST} li:first-child .ant-btn`, label = `document.querySelector('${button}').innerText.replace(/\\s/g,'')`;
      assert.equal(await c.evaluate(label), w.use);
      await c.tap(button);
      await c.until(`${label}===${JSON.stringify(w.undo)}`, 'Undo on the row');
      assert.match(await c.evaluate(`${ROWS}[0].innerText`), new RegExp(w.done));
      await shot(c, 'credits-used');
      await c.page('Page.reload');
      await c.until(`document.querySelector('${button}') && ${label}===${JSON.stringify(w.undo)}`, 'the mark after a reload', 20000);
      await c.goto('/#credits');
      await c.until(`document.querySelector('.credit-row')`, 'the Credits page', 20000);
      assert.equal(await c.evaluate(`[...document.querySelectorAll('.credit-row')].some(r=>r.innerText.includes(${JSON.stringify(first)})&&r.innerText.includes('Gold'))`), false, 'no longer to do on the Credits page');
      await c.goto('/#advisor');
      await c.until(`document.querySelector('${button}')`, 'the answer again', 20000);
      await c.tap(button);
      await c.until(`${label}===${JSON.stringify(w.use)}`, 'the mark undone');

      // A next question is sent as it reads, and the old set goes away.
      const ask = await c.evaluate(`document.querySelector('.chat-next .ant-prompts-item').innerText.trim()`);
      await c.tap('.chat-next .ant-prompts-item');
      await c.until(`document.querySelectorAll('.chat-bubble-assistant').length===2 && !document.querySelector('.chat-next')`, 'the second answer with no result', 20000);
      assert.ok((await c.evaluate(`[...document.querySelectorAll('.chat-bubble-user')].at(-1).innerText`)).includes(ask));
      assert.deepEqual(c.errors, []);
    }, {
      language, origin: gateway.pageOrigin, args: gateway.chromeArgs(),
      init: `localStorage.setItem('cardybara-language',${JSON.stringify(language)});localStorage.setItem(${JSON.stringify(GUIDE_KEY)},'1');if(!localStorage.getItem('cardybara-wallet-cards-v1'))localStorage.setItem('cardybara-wallet-cards-v1',${JSON.stringify(JSON.stringify(CARDS))});`,
    });
  } finally { await gateway.close(); }
});
