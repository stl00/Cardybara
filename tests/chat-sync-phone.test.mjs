// #1227 in real headless Chrome at 375 px on the built dist/web, with its shipped headers and the gateway's own code on SQLite:
// device A signs in and asks; device B, a fresh profile, only signs in, sees the chat and asks about "that card", and the model
// gets the earlier turn. Deleting it on B deletes it in the account. Synthetic data only.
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
import {ACCOUNT_CHANGE_EVENT} from '../src/accountClient.js';
import {ACCOUNT_SESSION_KEY} from '../src/walletSync.js';
import {GUIDE_KEY} from '../src/webFirstLaunch.js';

const required = process.env.npm_lifecycle_event === 'test:web';
const skip = (!required && !existsSync(WEB_DIR) && 'dist/web is not built (npm run build:web); npm run test:web runs this')
  || await findChrome().then(() => false, () => 'no Chrome on this machine');
const shots = process.env.CARDYBARA_SHOTS;
const EMAIL = 'synthetic.chat@example.test', PASSWORD = 'synthetic-pass-0001';
const FIRST = 'Which card for the Zanzibar Synthetic Bistro?', ANSWER = 'Synthetic first answer: use the card you added.';
const FOLLOW = 'Is that card good abroad?', FOLLOW_ANSWER = 'Synthetic second answer, about the card from before.';

test('a chat started on one phone is there and continues on another after signing in', {timeout: 240000, skip}, async () => {
  const csp = headersFor(await readFile(join(WEB_DIR, '_headers'), 'utf8'))['Content-Security-Policy'];
  const host = new URL(/connect-src\s+([^;]*)/.exec(csp)[1].trim().split(/\s+/).find(s => s !== "'self'")).hostname;
  const HELD = 'A private synthetic question';
  let started, answer; const asked = new Promise(r => { started = r; }), released = new Promise(r => { answer = r; });
  const db = sqliteD1(), mail = memoryMail(), seen = [];
  const gateway = await startScriptedGateway({host, dir: WEB_DIR, bindings: {DB: db, EMAIL: mail}, vars: {ACCOUNT_EMAIL_FROM: 'Cardybara <no-reply@mail.cardybara.test>'},
    script: [() => ({content: ANSWER}), async () => { started(); await released; return {content: 'Held synthetic answer'}; }, body => { seen.push(body.messages); return {content: FOLLOW_ANSWER}; }]});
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
    return fn({c, check, ask});
  }, {origin: gateway.pageOrigin, args: gateway.chromeArgs(), init: `localStorage.setItem('cardybara-language','zh-CN');localStorage.setItem(${JSON.stringify(GUIDE_KEY)},'1');`});
  try {
    gateway.allow(gateway.pageOrigin);
    await call(ROUTES.signUp, {email: EMAIL, password: PASSWORD});
    await call(ROUTES.verify, {email: EMAIL, code: /\b(\d{6})\b/.exec(mail.sent.at(-1).text)[1]});

    await call(ROUTES.signUp, {email: 'other.chat@example.test', password: PASSWORD});
    const other = {email: 'other.chat@example.test', ...await call(ROUTES.verify, {email: 'other.chat@example.test', code: /\b(\d{6})\b/.exec(mail.sent.at(-1).text)[1]})};

    const rows = async (n, where) => { const end = Date.now() + 10000; while (db.rows('chat_items', where).length !== n && Date.now() < end) await new Promise(r => setTimeout(r, 100)); return db.rows('chat_items', where).length; };
    await phone(async ({c, ask}) => {
      await ask(FIRST, ANSWER);
      assert.equal(await rows(1), 1, 'one row for the one turn, with nothing to switch on');
      // Shared phone: signed out the chat is still on it; whoever signs in next does not see it, on the open page or coming back to it.
      const open = `document.querySelector('.chat-flow')?.innerText.includes(${JSON.stringify(FIRST)})||false`;
      const session = v => c.evaluate(`${v ? `localStorage.setItem('${ACCOUNT_SESSION_KEY}',${JSON.stringify(JSON.stringify(v))})` : `localStorage.removeItem('${ACCOUNT_SESSION_KEY}')`};window.dispatchEvent(new Event('${ACCOUNT_CHANGE_EVENT}'))`);
      const mine = JSON.parse(await c.evaluate(`localStorage.getItem('${ACCOUNT_SESSION_KEY}')`));
      for (const away of [false, true]) {
        await session(null); await c.goto('/?again=' + away + '#advisor');
        await c.until(open, 'the chat on this phone while signed out');
        if (away) { await c.evaluate(`location.hash='wallet'`); await c.until(`!document.querySelector('.chat-flow')`, 'another page'); }
        await session(other);
        if (away) await c.evaluate(`location.hash='advisor'`);
        await c.until(`document.querySelector('.chat-welcome')`, 'an empty chat for the other account');
        await c.settle(); assert.equal(await c.evaluate(open), false);
      }
      // Opened while signed out on the same page, then signed in again: still not shown.
      await session(null); await c.tap('.chat-history-open');
      await c.until(`document.querySelector('.chat-history-item button')`, 'the list while signed out');
      await c.evaluate(`document.querySelector('.chat-history-item button').click()`);
      await c.until(open, 'the chat opened while signed out');
      await session(other); await c.until(`document.querySelector('.chat-welcome')`, 'closed again');
      // A question still running when someone else signs in: its answer is neither shown nor kept for them.
      await c.type('.chat-compose textarea', HELD);
      await c.page('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r'});
      await asked; await session(null); await session(mine);
      await c.until(`!document.body.innerText.includes(${JSON.stringify(HELD)})`, 'the question is gone from the screen');
      answer(); await new Promise(r => setTimeout(r, 1500)); await c.settle();
      assert.equal(await c.evaluate(`document.body.innerText.includes('Held synthetic answer')`), false);
      assert.equal(await c.evaluate(`document.querySelector('.chat-compose textarea').value`), '');
      assert.equal(db.rows('chat_items').length, 1, 'and it was not sent to another account');
    });

    await phone(async ({c, check, ask}) => {
      await c.until(`document.querySelector('.chat-flow').innerText.includes(${JSON.stringify(FIRST)})`, 'the chat from the other phone');
      await ask(FOLLOW, FOLLOW_ANSWER);
      assert.equal(await rows(2), 2, 'only the new turn was added');
      await c.tap('.chat-history-open'); await check('1-list');
      assert.equal(await c.evaluate(`document.querySelectorAll('.chat-history-item').length`), 1, 'the same conversation, continued');
      await c.tap('.chat-history-item .chat-history-more');
      await c.until(`document.querySelector('.ant-dropdown-menu-item')`, 'the row menu');
      await c.tap('.ant-dropdown-menu-item');
      await c.until(`document.body.innerText.includes('会从你所有登录的设备上删除')`, 'the question says it is everywhere');
      await check('2-delete');
      await c.tap('.chat-delete-ok');
      assert.equal(await rows(0, 'deleted = 0'), 0, 'deleted in the account');
      // This gateway has no Plaid keys, which its route says with a 503.
      assert.deepEqual(c.errors.filter(e => !e.includes('/v2/plaid/')), []);
    });
    const sent = seen[0].filter(m => m.role !== 'system').map(m => m.content);
    assert.ok(sent.some(x => x?.includes(FIRST)) && sent.some(x => x?.includes(ANSWER)), 'the model got the turn from the other phone');
    assert.equal(gateway.providerCalls(), 3, 'no extra model call');
  } finally { await gateway.close(); }
});
