// #791: the installed web app's icon badge counts the cards whose bill still needs paying. Synthetic cards only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DEFAULT_SETTINGS,billBadgeCount,buildSchedule} from '../src/reminders.js';
import {paymentItem,withPaymentMark} from '../src/paymentStates.js';
import {applyBadge,badgeAvailable,pageBadgeEnv,scheduleBadgeCount} from '../src/appBadge.js';
import {handlePush} from '../web/push-worker.js';
import {PUSH_GENERIC_KEY,REMINDER_SCHEDULE_KEY} from '../src/pushMirror.js';
import {reminderDay} from '../extension-next/reminder-core.js';

const asOf='2026-11-04',read='2026-11-03T15:00:00Z';
const card=(id,fields={})=>({id,bank:'Chase',name:'Synthetic '+id,currency:'USD',updated:'2026-11-03',fieldDates:Object.fromEntries(Object.keys(fields).map(k=>[k,read])),...fields});
const on={...DEFAULT_SETTINGS,enabled:true,billDays:3};
const count=(cards,marks=[],settings=on)=>billBadgeCount(cards,marks,settings,asOf);

// --- the count ---
test('a bill due inside the reminder window counts; one outside it does not',()=>{
 assert.equal(count([card('soon',{due:'2026-11-06'})]),1);
 assert.equal(count([card('far',{due:'2026-11-20'})]),0);
 assert.equal(count([card('far',{due:'2026-11-10'})],[],{...on,billDays:7}),1,'the window follows the bill lead time');
});
test('an overdue bill counts',()=>{
 assert.equal(count([card('late',{due:'2026-11-01'})]),1);
});
test('a bill marked paid does not count',()=>{
 const due=card('paid',{due:'2026-11-05'}),marks=withPaymentMark([],paymentItem(due,[],asOf).key);
 assert.equal(count([due],marks),0);
 assert.equal(count([due,card('other',{due:'2026-11-05'})],marks),1);
});
test('a no-payment reading does not count',()=>{
 assert.equal(count([card('none',{paymentStatus:'No payment due'})]),0);
});
test('autopay on does not count',()=>{
 assert.equal(count([card('auto',{due:'2026-11-05',autopay:'on'})]),0);
 assert.equal(count([card('manual',{due:'2026-11-05',autopay:'off'})]),1);
});
test('a card with no due date does not count',()=>{
 assert.equal(count([card('nodate',{statement:40})]),0);
 assert.equal(count([card('blank')]),0);
});
test('several cards count once each; reminders or bill reminders off count nothing',()=>{
 const cards=[card('a',{due:'2026-11-05'}),card('b',{due:'2026-11-01'}),card('c',{due:'2026-11-30'})];
 assert.equal(count(cards),2);
 assert.equal(count(cards,[],{...on,enabled:false}),0);
 assert.equal(count(cards,[],{...on,bills:false}),0);
 assert.equal(count([]),0);
});

// --- the page's call into the Badging API ---
const stubNavigator=({reject=false}={})=>{
 const calls=[];
 return {calls,navigator:{
  setAppBadge:async n=>{calls.push(['set',n]);if(reject)throw Error('NotAllowedError');},
  clearAppBadge:async()=>{calls.push(['clear']);if(reject)throw Error('NotAllowedError');},
 }};
};
const env=(nav,extra={})=>({navigator:nav,permission:'granted',standalone:true,...extra});

test('the badge is set to the count and cleared at 0',async()=>{
 const s=stubNavigator();
 assert.equal(await applyBadge(3,env(s.navigator)),true);
 assert.equal(await applyBadge(0,env(s.navigator)),true);
 assert.deepEqual(s.calls,[['set',3],['clear']]);
});
test('nothing is called without the API, outside an installed app, or without notification permission',async()=>{
 const s=stubNavigator();
 for(const e of [env({}),env(undefined),env({setAppBadge:s.navigator.setAppBadge}),env(s.navigator,{standalone:false}),env(s.navigator,{permission:'default'}),env(s.navigator,{permission:'denied'})]){
  assert.equal(badgeAvailable(e),false);
  assert.equal(await applyBadge(2,e),false);
 }
 assert.deepEqual(s.calls,[]);
 assert.equal(await applyBadge(2,undefined),false);
});
test('an API rejection is swallowed',async()=>{
 const s=stubNavigator({reject:true});
 assert.equal(await applyBadge(1,env(s.navigator)),true);
 assert.equal(await applyBadge(0,env(s.navigator)),true);
 assert.deepEqual(s.calls,[['set',1],['clear']]);
 const throwing={setAppBadge:()=>{throw Error('sync')},clearAppBadge:()=>{throw Error('sync')}};
 assert.equal(await applyBadge(1,env(throwing)),true);
});
test('the page reads install state and permission when called, and never asks for permission',()=>{
 let asked=false;
 const win={navigator:{},matchMedia:q=>({matches:q==='(display-mode: standalone)'}),Notification:{permission:'granted',requestPermission:()=>{asked=true;}}};
 assert.deepEqual(pageBadgeEnv(win),{navigator:win.navigator,permission:'granted',standalone:true});
 assert.equal(pageBadgeEnv({navigator:{standalone:true}}).standalone,true,'iOS Home Screen flag');
 assert.deepEqual(pageBadgeEnv({navigator:{},matchMedia:()=>{throw Error('old')}}),{navigator:{},permission:'default',standalone:false});
 assert.equal(asked,false);
});
test('the web platform owns the badge; the runner updates it on load, after a sync and after a payment mark',()=>{
 const web=readFileSync(new URL('../src/platform/web.js',import.meta.url),'utf8');
 assert.match(web,/badge:count=>applyBadge\(count,pageBadgeEnv\(\)\)/);
 assert.match(web,/export const dev=\{[\s\S]*notifications:\{worker:false\}/,'the dev build has no badge');
 const runner=readFileSync(new URL('../src/ReminderSettings.jsx',import.meta.url),'utf8');
 assert.match(runner,/badge\(billBadgeCount\(latestCards\.current,loadPaymentMarks\(\),readSettings\(localStorage\),day\)\)/);
 // check() runs at mount, when the cards change (a sync applied) and on PAYMENT_MARKS_CHANGE.
 assert.match(runner,/\['focus',CHANGE,PAYMENT_MARKS_CHANGE\]/);
 assert.match(runner,/\},\[day,events,ready,language,signature\]\)/);
 for(const src of [web,runner])assert.doesNotMatch(src,/requestPermission\([^)]*\)[^;]*badge/i);
});

// --- the push worker ---
const memArea=init=>{const m={...init};return {get:async ks=>Object.fromEntries(ks.filter(k=>k in m).map(k=>[k,m[k]])),set:async o=>void Object.assign(m,o),remove:async k=>void delete m[k]};};
const phrases={bill:'Bill reminder',credit:'Benefit reminder',billSummary:'{0} bills due',creditSummary:'{0} benefits ending',overdue:'{0} days past due',dueToday:'Due today',dueTomorrow:'Due tomorrow',endsToday:'Ends today',endsTomorrow:'Ends tomorrow',later:'{0} days left',stale:'Reading is old'};
const plan=cards=>buildSchedule({cards,marks:[],events:[],settings:{...on,billDays:7,feeDays:7},sent:[],asOf,phrases});
const recorder=()=>{const shown=[],badges=[];return {shown,badges,show:async(title,body,tag)=>{shown.push(tag);},badge:async n=>{badges.push(n);}};};

test('a push sets the badge to the number of cards in the bill reminders it shows',async()=>{
 const p=plan([card('a',{due:'2026-11-05'}),card('b',{due:'2026-11-06'}),card('c',{feeDate:{month:11,day:9}})]);
 const at=Math.min(...p.entries.map(e=>e.fireAt)),r=recorder();
 await handlePush({area:memArea({[REMINDER_SCHEDULE_KEY]:p}),show:r.show,badge:r.badge,now:at});
 assert.deepEqual(r.shown.filter(t=>t.startsWith('bill:')).length,2);
 assert.deepEqual(r.badges,[2],'two bill cards; the fee reminder is not a bill to pay');
 assert.equal(scheduleBadgeCount(p,reminderDay(at),at),2);
 // Two days on, card a is overdue and b is due today: still two cards, each counted once.
 const later=at+2*86400000;
 assert.equal(scheduleBadgeCount(p,reminderDay(later),later),2);
});
test('a summary push counts its cards too',async()=>{
 const p=plan(['a','b','c','d','e'].map(id=>card(id,{due:'2026-11-05'})));
 const at=Math.min(...p.entries.map(e=>e.fireAt)),r=recorder();
 await handlePush({area:memArea({[REMINDER_SCHEDULE_KEY]:p}),show:r.show,badge:r.badge,now:at});
 assert.equal(r.shown.length,1,'one summary');
 assert.deepEqual(r.badges,[5]);
});
test('a push showing only the generic line, or no bill, leaves the badge alone',async()=>{
 const r=recorder();
 await handlePush({area:memArea({[PUSH_GENERIC_KEY]:{title:'Cardybara',body:'Open the wallet.'}}),show:r.show,badge:r.badge,now:Date.parse('2026-11-04T15:00:00Z')});
 assert.deepEqual(r.shown,['cardybara-push']);
 assert.deepEqual(r.badges,[]);
 const fee=plan([card('c',{feeDate:{month:11,day:9}})]),r2=recorder(),at=fee.entries[0].fireAt;
 await handlePush({area:memArea({[REMINDER_SCHEDULE_KEY]:fee}),show:r2.show,badge:r2.badge,now:at});
 assert.equal(r2.shown.length,1);
 assert.deepEqual(r2.badges,[]);
});
test('a failing badge does not stop the push, and no badge function is fine',async()=>{
 const p=plan([card('a',{due:'2026-11-05'})]),at=p.entries[0].fireAt,shown=[];
 const items=await handlePush({area:memArea({[REMINDER_SCHEDULE_KEY]:p}),show:async(t,b,tag)=>shown.push(tag),badge:async()=>{throw Error('NotAllowedError')},now:at});
 assert.equal(items.length,1);
 assert.equal((await handlePush({area:memArea({[REMINDER_SCHEDULE_KEY]:p}),show:async()=>{},now:at})).length,1);
});
test('the worker adds no request and no new data to the push',()=>{
 const src=readFileSync(new URL('../web/push-worker.js',import.meta.url),'utf8')+readFileSync(new URL('../src/appBadge.js',import.meta.url),'utf8');
 assert.doesNotMatch(src,/fetch\(|XMLHttpRequest|event\.data/);
 assert.doesNotMatch(readFileSync(new URL('../src/appBadge.js',import.meta.url),'utf8'),/^import /m,'the worker bundle pulls in nothing new');
});
