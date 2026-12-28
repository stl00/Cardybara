// #568: the wallet-wide credit summary on the Credits page at 375x812, in real headless Chrome (dist/web, loopback only,
// synthetic wallet: a made-up Platinum and Reserve with fee dates, one HKD-booked card and one card without a fee date, counted on the calendar year since #833).
// Nothing sticks out of the viewport. The totals are covered in tests/wallet-ledger.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {PHONE, withPhone} from './helpers/mobile-chrome.mjs';
import {prepareWebTestBuild} from './helpers/web-test-build.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {GUIDE_KEY} from '../src/webFirstLaunch.js';
import {benefitProfiles} from '../src/benefitRules.js';
import {walletDay} from '../src/personalBenefits.js';

let buildDir;
const chrome = await findChrome().then(() => { buildDir = prepareWebTestBuild(); return withPhone(async () => true, {dir: buildDir}); }, () => false).then(ok => ok || false, err => {
  if (process.env.GITHUB_ACTIONS) throw err;
  console.warn('Chrome found but cannot start here, phone tests skipped: ' + err.message);
  return false;
});
const skip = !chrome && 'no working Chrome on this machine';
// The ledger sits behind the Ledger button on Credits and opens in a sheet.
const openLedger = async c => {
  await c.until(`document.querySelector('.wallet-ledger-open')`, 'the Ledger button');
  await c.tap('.wallet-ledger-open');
  await c.until(`document.querySelector('.wallet-ledger-drawer .wallet-ledger')`, 'the wallet credit summary');
};

const card = (id, bank, name, tail) => ({id, bank, name, tail, identitySource: 'manual'});
const CARDS = [
  card('synthetic-plat', 'Amex US', 'The Platinum Card', '1111'),
  card('synthetic-csr', 'Chase', 'Sapphire Reserve', '2222'),
  card('synthetic-hkd', 'Amex HK', 'The Platinum Card', '3333'),
  card('synthetic-bare', 'Amex US', 'The Platinum Card', '4444')
];
// Fee dates are a card edit, applied on top of the card; the last card gets none.
const EDITS = [['synthetic-plat', {month: 3, day: 15}], ['synthetic-csr', {month: 8, day: 1}], ['synthetic-hkd', {month: 6, day: 1}]].map(([cardId, feeDate]) => ({cardId, feeDate}));
const WALLET = `localStorage.setItem('cardybara-wallet-cards-v1',${JSON.stringify(JSON.stringify(CARDS))});localStorage.setItem('cardybara-card-edits-v1',${JSON.stringify(JSON.stringify(EDITS))});`;
const init = lang => `localStorage.setItem('cardybara-language',${JSON.stringify(lang)});localStorage.setItem(${JSON.stringify(GUIDE_KEY)},'1');${WALLET}`;
// #950: a four-year credit (Global Entry on the synthetic Reserve) marked used today adds the separate four-year / one-off line.
const GE = benefitProfiles.flatMap(p => p.benefits).find(b => b.knowledgeRuleId === 'rule.chase-us-sapphire-reserve.global-entry');
const OFF_LINE = {'zh-CN': '四年期 / 一次性已用', 'zh-TW': '四年期 / 一次性已用', 'en-US': 'Four-year / one-off used'};
// usedOn is today on the wallet's calendar (America/Chicago), not the runner's: the app refuses a later date, which a UTC
// runner would send for the first hours of each day, and an earlier one can fall before the card year starts.
const seedFourYear = (cardId, rule) => `(async()=>{const db=await new Promise((res,rej)=>{const r=indexedDB.open('cardybara-personal',1);r.onupgradeneeded=()=>{r.result.createObjectStore('benefit-events',{keyPath:'id',autoIncrement:true}).createIndex('eventId','event.id',{unique:true})};r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});const now=new Date();const event={schema:1,id:crypto.randomUUID(),key:JSON.stringify([${JSON.stringify(cardId)},${JSON.stringify(rule.knowledgeRuleId)},'four-year']),status:'used',revisionId:${JSON.stringify(rule.revisionId)},at:now.toISOString(),usedOn:${JSON.stringify(walletDay())}};await new Promise((res,rej)=>{const tx=db.transaction('benefit-events','readwrite');tx.objectStore('benefit-events').add({event});tx.oncomplete=res;tx.onerror=()=>rej(tx.error)});db.close();window.dispatchEvent(new Event('cardybara-personal-change'));return true})()`;
const HINT = {'zh-CN': '填年费日', 'zh-TW': '填年費日', 'en-US': 'fee date'};
const summary = c => c.evaluate(`document.querySelector('.wallet-ledger')?.innerText||''`);

for (const lang of ['zh-CN', 'zh-TW', 'en-US']) {
  test(`${lang} 375 px: the wallet credit summary lists each card, totals per currency and does not overflow`, {timeout: 90000, skip}, async () => {
    await withPhone(async c => {
      await c.goto('/#credits');
      await openLedger(c);
      const text = await summary(c);
      assert.equal((await c.evaluate(`document.querySelectorAll('.wallet-ledger-row').length`)), 4, `${lang}: one row per card`);
      assert.ok(text.includes('US$') && text.includes('HK$'), `${lang}: both currencies appear`);
      assert.equal((await c.evaluate(`document.querySelectorAll('.wallet-ledger-totals > div').length`)), 2, `${lang}: one total per currency`);
      assert.ok(!text.toLowerCase().includes(HINT[lang].toLowerCase()), `${lang}: no always-on fee-date caveat (#1033)`);
      assert.equal((await c.evaluate(`document.querySelectorAll('.wallet-ledger-row .info-tip').length`)), 1, `${lang}: only the undated card has the ⓘ`);
      await c.tap('.wallet-ledger-row .info-tip');
      // The row's own popover: the pointer left on the Ledger button can also hover the drawer title's tooltip open.
      await c.until(`document.querySelector('.ant-popover .info-tip-content')?.innerText.toLowerCase().includes(${JSON.stringify(HINT[lang].toLowerCase())})`, 'the fee-date hint behind the ⓘ');
      await c.settle();
      assert.deepEqual((await c.audit()).overflow, [], `${lang}: the open ⓘ stays in the viewport`);
      await c.tap('.wallet-ledger-row .info-tip');
      const bare = await c.evaluate(`document.querySelectorAll('.wallet-ledger-row')[3]?.innerText||''`);
      assert.ok(bare.includes('US$'), `${lang}: the undated card has calendar-year figures (#833)`);
      assert.ok(!text.includes(OFF_LINE[lang]), `${lang}: no four-year line without a mark`);
      await c.evaluate(seedFourYear('synthetic-csr', GE));
      await c.until(`document.querySelector('.wallet-ledger')?.innerText.includes(${JSON.stringify(OFF_LINE[lang])})`, 'the four-year / one-off line');
      assert.equal((await c.evaluate(`document.querySelectorAll('.wallet-ledger-offcycle').length`)), 1, `${lang}: one row has the line`);
      assert.ok((await c.evaluate(`document.querySelector('.wallet-ledger-totals')?.innerText||''`)).includes(OFF_LINE[lang]), `${lang}: the USD total has the line`);
      const a = await c.audit();
      assert.ok(a.scrollWidth <= PHONE.width, `${lang}: no horizontal scroll`);
      assert.deepEqual(a.overflow, [], `${lang}: nothing outside the viewport`);
    }, {dir: buildDir, init: init(lang)});
  });
}

// #951: the current / previous switch. In the previous view the period is labelled and nothing sticks out at 375 px.
const PREV = {'zh-CN': '上一期', 'zh-TW': '上一期', 'en-US': 'Previous period'};
for (const lang of ['zh-CN', 'zh-TW', 'en-US']) {
  test(`${lang} 375 px: the wallet credit summary previous view labels its period and does not overflow`, {timeout: 90000, skip}, async () => {
    await withPhone(async c => {
      await c.goto('/#credits');
      await openLedger(c);
      assert.equal((await c.evaluate(`document.querySelectorAll('.wallet-ledger-period-range').length`)), 0, `${lang}: no period range in the current view`);
      await c.evaluate(`[...document.querySelectorAll('.wallet-ledger-period .ant-segmented-item')].find(e=>e.innerText.trim()===${JSON.stringify(PREV[lang])}).click()`);
      await c.until(`document.querySelector('.wallet-ledger-previous-note')`, 'the previous-period note');
      assert.ok((await c.evaluate(`document.querySelectorAll('.wallet-ledger-period-range').length`)) >= 3, `${lang}: each card with figures shows its period`);
      assert.equal((await c.evaluate(`document.querySelectorAll('.wallet-ledger-row').length`)), 4, `${lang}: still one row per card`);
      const a = await c.audit();
      assert.ok(a.scrollWidth <= PHONE.width, `${lang}: no horizontal scroll`);
      assert.deepEqual(a.overflow, [], `${lang}: nothing outside the viewport`);
    }, {dir: buildDir, init: init(lang)});
  });
}

// #986: a card with no fee date and only a four-year credit marked used shows that line alone, not a line of zeros.
const TT = benefitProfiles.flatMap(p => p.benefits).find(b => b.knowledgeRuleId === 'rule.capital-one-us-venture-rewards-credit-card.trusted-traveler');
// The summary needs two cards; the second is an unknown product, so it has no row.
const VENTURE_CARDS = [{...card('synthetic-venture', 'Capital One', 'Venture Rewards', '5555'), region: 'US'}, card('synthetic-other', 'Chase', 'Synthetic Unlisted Card', '6666')];
const ventureInit = lang => `localStorage.setItem('cardybara-language',${JSON.stringify(lang)});localStorage.setItem(${JSON.stringify(GUIDE_KEY)},'1');localStorage.setItem('cardybara-wallet-cards-v1',${JSON.stringify(JSON.stringify(VENTURE_CARDS))});`;
for (const lang of ['zh-CN', 'zh-TW', 'en-US']) {
  test(`${lang} 375 px: an undated card with only a used four-year credit shows that line alone`, {timeout: 90000, skip}, async () => {
    await withPhone(async c => {
      await c.goto('/#credits');
      await openLedger(c);
      await c.evaluate(seedFourYear('synthetic-venture', TT));
      await c.until(`document.querySelector('.wallet-ledger-offcycle')`, 'the four-year / one-off line');
      assert.equal((await c.evaluate(`document.querySelectorAll('.wallet-ledger-figures').length`)), 0, `${lang}: no line of zeros`);
      const total = () => c.evaluate(`document.querySelector('.wallet-ledger-totals')?.innerText||''`);
      assert.ok((await total()).includes(OFF_LINE[lang]) && (await total()).includes('US$ 120'), `${lang}: the USD total is the four-year line`);
      assert.ok(!(await summary(c)).includes('US$ 0'), `${lang}: no zero amounts`);
      await c.evaluate(`document.querySelector('.anticon-eye').closest('button').click()`);
      await c.until(`document.querySelector('.wallet-ledger')?.innerText.includes('••••')`, 'hidden amounts');
      assert.ok(!(await summary(c)).includes('US$'), `${lang}: hidden mode hides the amount`);
      const a = await c.audit();
      assert.ok(a.scrollWidth <= PHONE.width, `${lang}: no horizontal scroll`);
      assert.deepEqual(a.overflow, [], `${lang}: nothing outside the viewport`);
    }, {dir: buildDir, init: ventureInit(lang)});
  });
}
