import test from 'node:test';
import assert from 'node:assert/strict';
import {creditCalendar} from '../src/creditCalendar.js';
import {EARLY_CREDIT_DAYS} from '../src/reminders.js';
// Synthetic tasks only (#1060): the export follows the wallet's reminder lead and the month-ahead alarm.
const task=(cycle,end)=>({key:`syn:${cycle}:${end}`,cardId:'c1',ruleId:'syn',title:'Synthetic credit',cycle,period:{start:'2026-01-01',end},condition:'Synthetic'});
const cards=[{id:'c1',bank:'Synthetic Bank',name:'Synthetic Card'}];
const events=ics=>ics.replace(/\r\n /g,'').split('BEGIN:VEVENT').slice(1).map(b=>({start:/DTSTART:(\S+)/.exec(b)[1],alarms:[...b.matchAll(/BEGIN:VALARM\r\n([\s\S]*?)END:VALARM/g)].map(m=>/TRIGGER:(\S+)/.exec(m[1])[1])}));
const run=(t,now,days)=>events(creditCalendar([t],[],days,{now:new Date(now),cards,language:'en-US'}))[0];

test('the main reminder follows the lead time',()=>{
 assert.equal(run(task('calendar-month','2026-12-31'),'2026-12-09T15:00:00Z',7).start,'20261224T090000');
 assert.equal(run(task('calendar-month','2026-12-31'),'2026-12-09T15:00:00Z',3).start,'20261228T090000');
});
test('a calendar-year credit exported 40 days early also alarms 30 days before the end',()=>{
 const e=run(task('calendar-year','2026-12-31'),'2026-11-21T15:00:00Z',3);
 assert.deepEqual(e.alarms,['PT0M','-P'+(EARLY_CREDIT_DAYS-3)+'D']);
 assert.equal(run(task('calendar-half-year','2026-12-31'),'2026-11-21T15:00:00Z',7).alarms[1],'-P23D');
});
test('no early alarm when that moment is already past, or for monthly and quarterly credits',()=>{
 assert.deepEqual(run(task('calendar-year','2026-12-31'),'2026-12-11T15:00:00Z',3).alarms,['PT0M']);
 assert.deepEqual(run(task('calendar-month','2026-12-31'),'2026-11-21T15:00:00Z',3).alarms,['PT0M']);
 assert.deepEqual(run(task('calendar-quarter','2026-12-31'),'2026-11-21T15:00:00Z',3).alarms,['PT0M']);
});
test('UIDs do not change and the file stays balanced',()=>{
 const ics=creditCalendar([task('calendar-year','2026-12-31')],[],7,{now:new Date('2026-11-21T15:00:00Z'),cards,language:'en-US'});
 assert.ok(ics.includes('UID:'+encodeURIComponent('syn:calendar-year:2026-12-31')+'@cardybara'));
 const n=k=>ics.split(k).length-1;
 assert.equal(n('BEGIN:VALARM'),n('END:VALARM'));assert.equal(n('BEGIN:VEVENT'),n('END:VEVENT'));
 for(const l of ics.split('\r\n'))assert.ok(new TextEncoder().encode(l).length<=75);
});
