// #1638: a held card named in an assistant answer, on a 375x812 phone in real headless Chrome: its art shows in the text, a
// tap opens the card over the chat, and closing it leaves the conversation as it was. The built dist/web against a scripted
// loopback gateway; synthetic cards. MENTION_SHOTS=<dir> also keeps screenshots in two languages, light and dark.
// Runs only in CI's `npm run test:web` (SEPARATE in scripts/run-tests.mjs), like tests/web-chat.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {WEB_DIR, PHONE, withPhone} from './helpers/mobile-chrome.mjs';
import {startScriptedGateway, QUESTION} from './helpers/scripted-gateway.mjs';
import {headersFor} from '../scripts/web-chrome.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {GUIDE_KEY} from '../src/webFirstLaunch.js';

const required = process.env.npm_lifecycle_event === 'test:web';
const skip = (!required && !existsSync(WEB_DIR) && 'dist/web is not built (npm run build:web); npm run test:web runs this')
  || await findChrome().then(() => false, () => 'no Chrome on this machine');
const card = (id, bank, region, name, tail) => ({id, bank, region, name, tail, currency: region === 'HK' ? 'HKD' : 'USD', identitySource: 'manual'});
const CARDS = [card('gold', 'Amex US', 'US', 'American Express Gold Card', '1111'), card('plat-us', 'Amex US', 'US', 'The Platinum Card', '2222'),
  card('plat-hk', 'Amex HK', 'HK', 'The Platinum Card', '3333'), card('own', 'Chase', 'US', 'Synthetic Travel Card', '4444'), card('csr', 'Chase', 'US', 'Chase Sapphire Reserve', '5555')];
const END = 'End of the synthetic answer';
// No figures: the assistant refuses an answer whose numbers no tool returned.
const ANSWERS = {
  'en-US': `Use **Amex Gold** for dining: it earns the most at restaurants of your cards.\n\n- Flights: Amex Platinum, booked with the airline\n- Hotels: Chase Sapphire Reserve®, then transfer to World of Hyatt\n- Anything else: Synthetic Travel Card\n\n| Card | Dining |\n|---|---|\n| American Express Gold Card | Best |\n| Chase Sapphire Reserve | Good |\n\n${END}: Gold and Platinum are tiers.`,
  'zh-CN': `餐饮推荐用 **Amex Gold**：在餐厅比你其他的卡都高。\n\n- 机票：Amex Platinum，在航空公司官网订\n- 酒店：Chase Sapphire Reserve®，积分再转到 World of Hyatt\n- 其他消费：Synthetic Travel Card\n\n| 卡 | 餐饮 |\n|---|---|\n| American Express Gold Card | 最好 |\n| Chase Sapphire Reserve | 不错 |\n\n${END}：Gold 和 Platinum 只是等级。`,
};
// Counts names that vanish from a still-growing answer: a name linked too early, or art mounted again on every piece.
const FLICKER = `window.__mentions={draft:0,lost:0};new MutationObserver(list=>{const draft=document.querySelector('.chat-draft');if(!draft)return;
  window.__mentions.draft=Math.max(window.__mentions.draft,draft.querySelectorAll('.card-mention').length);
  for(const m of list)for(const n of m.removedNodes)if(n.nodeType===1&&draft.contains(m.target)&&(n.matches('.card-mention')||n.querySelector('.card-mention')))window.__mentions.lost++;
}).observe(document,{childList:true,subtree:true});`;
const DRAWER = '.ant-drawer-open .ant-drawer-section';

async function answered(language, run) {
  const csp = headersFor(await readFile(join(WEB_DIR, '_headers'), 'utf8'))['Content-Security-Policy'];
  const host = new URL(/(?:^|;)\s*connect-src\s+([^;]*)/.exec(csp)[1].trim().split(/\s+/).find(s => s !== "'self'")).hostname;
  const gateway = await startScriptedGateway({host, dir: WEB_DIR, script: [() => ({content: ANSWERS[language]})]});
  try {
    await withPhone(async c => {
      gateway.allow(gateway.pageOrigin);
      await c.goto('/#advisor');
      await c.until(`document.querySelector('.chat-compose textarea') && !document.querySelector('.chat-compose textarea').disabled`, 'the chat composer');
      await c.type('.chat-compose textarea', QUESTION);
      await c.page('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r'});
      await c.until(`document.body.innerText.includes(${JSON.stringify(END)}) && !document.querySelector('.chat-draft')`, 'the whole answer', 20000);
      await run(c);
      assert.deepEqual(c.errors, []);
    }, {
      language, origin: gateway.pageOrigin, args: gateway.chromeArgs(),
      init: FLICKER + `localStorage.setItem('cardybara-language',${JSON.stringify(language)});localStorage.setItem(${JSON.stringify(GUIDE_KEY)},'1');if(!localStorage.getItem('cardybara-wallet-cards-v1'))localStorage.setItem('cardybara-wallet-cards-v1',${JSON.stringify(JSON.stringify(CARDS))});`,
    });
  } finally { await gateway.close(); }
}
const shots = async (c, name) => {
  if (!process.env.MENTION_SHOTS) return;
  for (const scheme of ['light', 'dark']) {
    await c.page('Emulation.setEmulatedMedia', {features: [{name: 'prefers-color-scheme', value: scheme}]});
    await c.pause(400);
    await c.shot(join(process.env.MENTION_SHOTS, `${name}-${scheme}.png`));
  }
  await c.page('Emulation.setEmulatedMedia', {features: [{name: 'prefers-color-scheme', value: 'light'}]});
};

for (const language of ['zh-CN', 'en-US']) test(`${language}: a card named in an answer opens over the chat, and closing it keeps the conversation`, {timeout: 150000, skip}, async () => {
  await answered(language, async c => {
    const mentions = await c.evaluate(`[...document.querySelectorAll('.chat-bubble-assistant .card-mention')].map(e=>e.innerText.replace(/\\u2060/g,'').trim())`);
    assert.deepEqual(mentions, ['Amex Gold', 'Amex Platinum', 'Chase Sapphire Reserve®', 'Synthetic Travel Card', 'American Express Gold Card', 'Chase Sapphire Reserve']);
    assert.equal(await c.evaluate(`document.querySelectorAll('.chat-bubble-user .card-mention').length`), 0, 'the question is left as typed');
    const streamed = await c.evaluate('window.__mentions');
    assert.ok(streamed.draft > 0, 'names are linked while the answer streams');
    assert.equal(streamed.lost, 0, 'no linked name disappears or is mounted again while the answer streams');
    await c.until(`[...document.querySelectorAll('.card-thumb img')].length===5 && [...document.querySelectorAll('.card-thumb img')].every(i=>i.complete&&i.naturalWidth)`, 'the card art');
    const fit = await c.evaluate(`[...document.querySelectorAll('.card-thumb')].map(e=>{const r=e.getBoundingClientRect();return [Math.round(r.width),Math.round(r.height)]})`);
    for (const [w, h] of fit) assert.ok(w >= 14 && w <= 30 && h <= 20, `art the height of a line of text: ${w}x${h}`);
    assert.ok((await c.audit()).scrollWidth <= PHONE.width, 'no horizontal scroll');
    await shots(c, language + '-answer');
    const before = await c.evaluate(`document.querySelector('.chat-flow').innerText`);

    await c.tap('.card-mention', 'Amex Gold');
    await c.until(`document.querySelector('${DRAWER} .card-identity-line')`, 'the card detail');
    await c.settle();
    assert.match(await c.evaluate(`document.querySelector('${DRAWER}').innerText`), /•••• 1111/);
    assert.equal(await c.evaluate('location.hash'), '#advisor', 'the page under it is still the assistant');
    await shots(c, language + '-detail');
    await c.tap('.ant-drawer-open .ant-drawer-close');
    await c.until(`!document.querySelector('.ant-drawer-open')`, 'the detail to close');
    assert.equal(await c.evaluate(`document.querySelector('.chat-flow').innerText`), before, 'the conversation is unchanged');
    assert.equal(await c.evaluate('location.hash'), '#advisor');

    // Two held cards go by this name: the user says which.
    await c.tap('.card-mention', 'Amex Platinum');
    await c.until(`document.querySelectorAll('.card-mention-menu .ant-dropdown-menu-item').length===2`, 'the menu of two cards');
    await c.pause(400);
    const items = await c.evaluate(`[...document.querySelectorAll('.card-mention-menu .ant-dropdown-menu-item')].map(e=>e.innerText)`);
    const market = {'zh-CN': ['美国', '香港'], 'en-US': ['United States', 'Hong Kong']}[language];
    assert.ok(items[0].includes(market[0]) && items[0].includes('2222') && items[1].includes(market[1]) && items[1].includes('3333'), items.join(' | '));
    assert.ok((await c.audit()).scrollWidth <= PHONE.width, 'the menu fits');
    await shots(c, language + '-menu');
    await c.tap('.card-mention-menu .ant-dropdown-menu-item', '3333');
    await c.until(`document.querySelector('${DRAWER} .card-identity-line')?.innerText.includes('3333')`, 'the Hong Kong card');
    await c.settle();
    await c.tap('.ant-drawer-open .ant-drawer-close');
    await c.until(`!document.querySelector('.ant-drawer-open') && document.activeElement?.matches('.card-mention')`, 'the focus back on the name');
    assert.equal(await c.evaluate('location.hash'), '#advisor');
  });
});
