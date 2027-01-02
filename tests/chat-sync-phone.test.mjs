// #1227 in real headless Chrome at 375 px on the built dist/web, with its shipped headers and the gateway's own code on SQLite:
// device A turns chat sync on and asks; device B, a fresh profile, signs in, unlocks with the recovery code, sees the chat and
// asks about "that card", and the model gets the earlier turn. The server's rows hold none of the words. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdirSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {WEB_DIR, PHONE, withPhone} from './helpers/mobile-chrome.mjs';
import {startScriptedGateway} from './helpers/scripted-gateway.mjs';
import {sqliteD1} from './helpers/sqlite-d1.mjs';
import {memoryMail} from '../gateway/src/local.mjs';
import {ROUTES} from '../gateway/src/gateway.js';
import {headersFor} from '../scripts/web-chrome.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {GUIDE_KEY} from '../src/webFirstLaunch.js';

const required = process.env.npm_lifecycle_event === 'test:web';
const skip = (!required && !existsSync(WEB_DIR) && 'dist/web is not built (npm run build:web); npm run test:web runs this')
  || await findChrome().then(() => false, () => 'no Chrome on this machine');
const shots = process.env.CARDYBARA_SHOTS;
const EMAIL = 'synthetic.chat@example.test', PASSWORD = 'synthetic-pass-0001';
const FIRST = 'Which card for the Zanzibar Synthetic Bistro?', ANSWER = 'Synthetic first answer: use the card you added.';
const FOLLOW = 'Is that card good abroad?', FOLLOW_ANSWER = 'Synthetic second answer, about the card from before.';

test('a chat started on one phone is unlocked, shown and continued on another', {timeout: 240000, skip}, async () => {
  const csp = headersFor(await readFile(join(WEB_DIR, '_headers'), 'utf8'))['Content-Security-Policy'];
  const host = new URL(/connect-src\s+([^;]*)/.exec(csp)[1].trim().split(/\s+/).find(s => s !== "'self'")).hostname;
  const db = sqliteD1(), mail = memoryMail(), seen = [];
  const gateway = await startScriptedGateway({host, dir: WEB_DIR, bindings: {DB: db, EMAIL: mail}, vars: {ACCOUNT_EMAIL_FROM: 'Cardybara <no-reply@mail.cardybara.test>'},
    script: [() => ({content: ANSWER}), body => { seen.push(body.messages); return {content: FOLLOW_ANSWER}; }]});
  const call = async (path, body) => (await gateway.handle(new Request(`https://${host}${path}`, {method: 'POST', headers: {Origin: gateway.pageOrigin, 'Content-Type': 'application/json'}, body: JSON.stringify(body)}))).json();
  const phone = fn => withPhone(async c => {
    const check = async step => {
      await c.settle(); const a = await c.audit();
      if (shots) { mkdirSync(shots, {recursive: true}); await c.shot(join(shots, `chat-sync-${step}.png`)); }
      assert.ok(a.scrollWidth <= PHONE.width, `${step}: horizontal scroll (${a.scrollWidth}px)`);
      assert.deepEqual(a.overflow, [], `${step}: elements outside the viewport`);
      // The composer behind the dialog: its field is one line, in a taller box that takes the tap.
      assert.deepEqual(a.small.filter(x => !x.startsWith('textarea')), [], `${step}: controls under 44 px`);
      for (const m of a.modals) assert.ok(m.l >= 0 && m.r <= PHONE.width && m.t >= 0 && m.b <= PHONE.height + 1, `${step}: ${m.cls} is outside the screen`);
    };
    const A = '.account-settings';
    await c.goto('/#account');
    await c.until(`document.querySelector('${A} input[type=email]')`, 'the sign-in form');
    await c.type(`${A} input[type=email]`, EMAIL);
    await c.type(`${A} input[autocomplete=current-password]`, PASSWORD);
    await c.tap(`${A} .account-email-submit`);
    await c.until(`document.querySelector('${A} .account-email')`, 'signed in');
    await c.evaluate(`location.hash='advisor'`);
    await c.until(`document.querySelector('.chat-compose textarea') && !document.querySelector('.chat-compose textarea').disabled`, 'the chat composer');
    const ask = async (question, answer) => {
      await c.type('.chat-compose textarea', question);
      await c.page('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r'});
      await c.until(`document.body.innerText.includes(${JSON.stringify(answer)})`, 'the answer', 20000);
    };
    const openSync = async () => {
      await c.tap('.chat-history-open'); await c.tap('.chat-side-sync');
      await c.until(`document.querySelector('.chat-sync')&&!document.querySelector('.chat-history .ant-drawer-content-wrapper:not([style*="display: none"])')`, 'the sync dialog');
    };
    return fn({c, check, ask, openSync});
  }, {origin: gateway.pageOrigin, args: gateway.chromeArgs(), init: `localStorage.setItem('cardybara-language','zh-CN');localStorage.setItem(${JSON.stringify(GUIDE_KEY)},'1');`});
  try {
    gateway.allow(gateway.pageOrigin);
    await call(ROUTES.signUp, {email: EMAIL, password: PASSWORD});
    await call(ROUTES.verify, {email: EMAIL, code: /\b(\d{6})\b/.exec(mail.sent.at(-1).text)[1]});

    const code = await phone(async ({c, check, ask, openSync}) => {
      await ask(FIRST, ANSWER);
      await c.pause(500);
      assert.equal(db.rows('chat_items').length, 0, 'off by default: nothing is uploaded');
      await openSync(); await check('1-off');
      await c.tap('.chat-sync-begin');
      await c.until(`document.querySelector('.chat-sync-code')`, 'the recovery code');
      await check('2-code');
      const shown = await c.evaluate(`document.querySelector('.chat-sync-code').innerText.trim()`);
      assert.ok(await c.evaluate(`document.querySelector('.chat-sync-confirm').disabled`), 'not before the code is saved');
      assert.equal(db.rows('chat_keys').length, 0, 'nothing is sent before the code is saved');
      await c.tap('.chat-sync-saved'); await c.tap('.chat-sync-confirm');
      await c.until(`document.querySelector('.chat-sync-off')`, 'sync on');
      await c.until(`document.querySelector('.chat-sync-line').innerText.includes('已同步')`, 'the first sync');
      await check('3-on');
      return shown;
    });
    assert.equal(db.rows('chat_items').length, 1, 'one row for the one turn');
    for (const words of ['Zanzibar', 'Synthetic first answer', code]) assert.ok(!db.dump().includes(words), words);

    await phone(async ({c, check, ask, openSync}) => {
      assert.ok(!(await c.text()).includes(ANSWER));
      await openSync(); await c.tap('.chat-sync-begin');
      await c.until(`document.querySelector('.chat-sync-input')`, 'the unlock step');
      await check('4-unlock');
      await c.type('.chat-sync-input', 'AAAA-BBBB-CCCC-DDDD-EEEE-FFFF'); await c.tap('.chat-sync-unlock');
      await c.until(`document.querySelector('.chat-sync .ant-alert-error')`, 'a wrong code is refused');
      await c.type('.chat-sync-input', code.toLowerCase()); await c.tap('.chat-sync-unlock');
      await c.until(`document.querySelector('.chat-sync-off')`, 'unlocked');
      await c.tap('.chat-sync .ant-modal-close');
      await c.until(`document.querySelector('.chat-flow').innerText.includes(${JSON.stringify(FIRST)})`, 'the chat from the other phone');
      await ask(FOLLOW, FOLLOW_ANSWER);
      await c.tap('.chat-history-open'); await check('5-list');
      assert.equal(await c.evaluate(`document.querySelectorAll('.chat-history-item').length`), 1, 'the same conversation, continued');
      const end = Date.now() + 10000; while (db.rows('chat_items').length < 2 && Date.now() < end) await c.pause(100);
      // This gateway has no Plaid keys, which its route says with a 503.
      assert.deepEqual(c.errors.filter(e => !e.includes('/v2/plaid/')), []);
    });
    const sent = seen[0].filter(m => m.role !== 'system').map(m => m.content);
    assert.ok(sent.some(x => x?.includes(FIRST)) && sent.some(x => x?.includes(ANSWER)), 'the model got the turn from the other phone');
    assert.equal(gateway.providerCalls(), 2, 'no extra model call');
    assert.equal(db.rows('chat_items').length, 2, 'only the new turn was added');
  } finally { await gateway.close(); }
});
