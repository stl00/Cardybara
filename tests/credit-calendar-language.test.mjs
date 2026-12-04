// #772: the credits page's .ics export writes events in the wallet's language and names the card and the cycle.
// Synthetic wallet only: fixture cards (one cloned with a made-up tail) and no one's real marks.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {creditTasks,offCycleRows} from '../src/personalBenefits.js';
import {creditCalendar,calendarCardNames} from '../src/creditCalendar.js';
import {ruleField,translate} from '../src/i18n-core.js';
import {cycleLabel} from '../src/creditCycle.js';

const fixture=JSON.parse(readFileSync(new URL('./fixtures/wallet-products.json',import.meta.url),'utf8')).cards;
const DAY='2026-10-28',now=new Date('2026-10-20T15:00:00Z');
const gold=fixture.find(c=>c.id==='gold');
// A second card of the same product whose name carries a made-up tail: the tail must never reach the calendar.
const cards=[gold,{...gold,id:'gold-two',name:gold.name+' -9876',tail:'9876'},fixture.find(c=>c.id==='reserve')];
const tasks=creditTasks(cards,DAY);
const unfold=s=>s.replace(/\r\n /g,'');
const events=ics=>unfold(ics).split('BEGIN:VEVENT').slice(1).map(block=>Object.fromEntries(block.split('\r\n').filter(l=>/^[A-Z;=-]+:/.test(l)&&!l.startsWith('END')).map(l=>[l.slice(0,l.indexOf(':')),l.slice(l.indexOf(':')+1)]).reverse()));
const plain=s=>s.replace(/\\n/g,'\n').replace(/\\([,;\\])/g,'$1');

for(const language of ['zh-CN','en-US']){
 test(`credit events are written in ${language} with the card name, cycle and end date`,()=>{
  const ics=creditCalendar(tasks,[],3,{now,cards,language}),list=events(ics);
  const task=tasks.find(t=>t.cardId==='reserve'&&cycleLabel(t.cycle))||tasks.find(t=>t.cardId==='reserve');
  const ev=list.find(e=>e.UID===encodeURIComponent(task.key)+'@cardybara');
  assert.ok(ev,'the task keeps today\'s UID');
  const title=ruleField(task.title,task,'title',language),summary=plain(ev.SUMMARY),description=plain(ev.DESCRIPTION);
  assert.ok(summary.includes(title),summary);
  assert.ok(summary.includes('Sapphire Reserve'),summary);
  const cycle=cycleLabel(task.cycle);
  if(cycle)assert.ok(description.includes(translate(cycle,[],language)),description);
  const end=new Intl.DateTimeFormat(language,{timeZone:'UTC',year:'numeric',month:'long',day:'numeric'}).format(new Date(task.period.end+'T00:00:00Z'));
  assert.ok(description.includes(end),description);
  assert.ok(description.includes(translate('公开上限不是剩余额度。',[],language)),'the caveat stays, translated');
  if(language==='zh-CN'){assert.ok(!/Check this credit|Public limit/.test(description),'no fixed English text');assert.match(end,/年.*月.*日/);}
  else{assert.match(description,/Check this credit before/);assert.ok(!/请在|公开上限/.test(description),'no fixed Chinese text');}
  // RFC 5545: every physical line is at most 75 octets.
  for(const line of ics.split('\r\n'))assert.ok(new TextEncoder().encode(line).length<=75,line);
  assert.ok(!unfold(ics).includes('9876'),'no card tail in the file');
 });
}

test('the same credit on two held cards gives two events with different SUMMARY lines',()=>{
 const names=calendarCardNames(cards);
 assert.notEqual(names.get('gold'),names.get('gold-two'));
 assert.ok(!names.get('gold-two').includes('9876'));
 for(const language of ['zh-CN','en-US','zh-TW']){
  const list=events(creditCalendar(tasks,[],3,{now,cards,language}));
  const shared=tasks.filter(t=>t.cardId==='gold');
  assert.ok(shared.length,'gold has credits');
  for(const one of shared){
   const two=tasks.find(t=>t.cardId==='gold-two'&&t.ruleId===one.ruleId);
   const a=list.find(e=>e.UID===encodeURIComponent(one.key)+'@cardybara'),b=list.find(e=>e.UID===encodeURIComponent(two.key)+'@cardybara');
   assert.ok(a&&b);assert.notEqual(a.SUMMARY,b.SUMMARY);
  }
 }
});

test('UIDs, alarm and start time are unchanged by the language',()=>{
 const uids=language=>events(creditCalendar(tasks,[],3,{now,cards,language})).map(e=>[e.UID,e.DTSTART]);
 assert.deepEqual(uids('zh-CN'),uids('en-US'));
 assert.deepEqual(uids('zh-CN').map(([u])=>u),tasks.map(t=>encodeURIComponent(t.key)+'@cardybara'));
 const ics=unfold(creditCalendar(tasks,[],3,{now,cards,language:'en-US'}));
 assert.equal(ics.split('TRIGGER:PT0M').length-1,tasks.length);
 // A partly used credit stays on the calendar, but the amount the user recorded never goes into the file.
 const task=tasks[0],partial=[{id:'p1',key:task.key,status:'partial',at:'2026-10-19T00:00:00.000Z',revisionId:task.revisionId,usage:{amount:7.77,value:null,limit:task.limit,currency:task.currency,title:'synthetic',date:'2026-10-19'}}];
 const marked=unfold(creditCalendar(tasks,partial,3,{now,cards,language:'en-US'}));
 assert.ok(marked.includes(encodeURIComponent(task.key)+'@cardybara'));assert.ok(!marked.includes('7.77'),'no personal amounts');
});

test('the four-year "can be used again" event names the card in the wallet language',()=>{
 const ca=[fixture.find(c=>c.id==='ca-platinum')],row=offCycleRows(ca,'2026-03-01').find(r=>r.state==='four-year');
 assert.ok(row,'synthetic card has a four-year credit');
 const used=[{id:'m1',key:row.key,status:'used',usedOn:'2022-03-10',revisionId:row.revisionId,at:'2026-03-01T00:00:00.000Z'}];
 for(const [language,phrase] of [['en-US','can be used again'],['zh-CN','可再次使用']]){
  const ics=unfold(creditCalendar([],used,3,{now:new Date('2026-03-01T15:00:00Z'),offCycle:offCycleRows(ca,'2026-03-01'),cards:ca,language}));
  const [ev]=events(ics);
  assert.equal(ev.UID,encodeURIComponent(row.key)+'-2026-03-10@cardybara');
  assert.ok(plain(ev.SUMMARY).includes(phrase));assert.ok(plain(ev.SUMMARY).includes(ca[0].name));
  assert.ok(plain(ev.SUMMARY).includes(ruleField(row.title,row,'title',language)));
 }
});
