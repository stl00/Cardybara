import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {creditCalendar,currentCreditCalendar} from '../src/creditCalendar.js';
import {creditTasks} from '../src/personalBenefits.js';
// Synthetic wallet only (#1059): a past month on screen must not turn its ended cycles into calendar events.
const cards=JSON.parse(readFileSync(new URL('./fixtures/wallet-products.json',import.meta.url),'utf8')).cards;
const NOW=new Date('2026-12-09T15:00:00Z');
const uids=ics=>ics.replace(/\r\n /g,'').split(/\r\n/).filter(l=>l.startsWith('UID:')).sort();

test('creditCalendar writes no event for a cycle that ended before the wallet day',()=>{
 const past=creditTasks(cards,'2026-10-31');
 assert.ok(past.some(t=>t.period.end<'2026-12-09'),'fixture must contain an ended cycle');
 const ics=creditCalendar(past,[],3,{now:NOW,cards});
 for(const t of past.filter(t=>t.period.end<'2026-12-09'))assert.ok(!ics.replace(/\r\n /g,'').includes(encodeURIComponent(t.key)+'@cardybara'),t.key);
});

test('the menu export is the current wallet day cycles, same UIDs as exporting from the current month',()=>{
 const menu=uids(currentCreditCalendar(cards,[],3,{now:NOW}));
 const fromCurrentMonth=uids(creditCalendar(creditTasks(cards,'2026-12-09'),[],3,{now:NOW,cards}));
 assert.ok(menu.length>0);
 assert.deepEqual(menu,fromCurrentMonth);
 // Nothing in it comes from the past month's tasks that ended before today.
 const ended=creditTasks(cards,'2026-10-31').filter(t=>t.period.end<'2026-12-09').map(t=>'UID:'+encodeURIComponent(t.key)+'@cardybara');
 for(const u of ended)assert.ok(!menu.includes(u),u);
});
