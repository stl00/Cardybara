// #1004: the first card year lists a fee-month credit whose window starts inside it, and the code-written answer names the
// right year when the card was not open yet. Synthetic cards; figures worked out by hand from the published limits.
import test from 'node:test';
import assert from 'node:assert/strict';
import {creditLedger} from '../src/creditLedger.js';
import {queryCreditLedger} from '../src/creditQuery.js';
import {renderLedgerAnswer} from '../src/creditAnswer.js';

const journey=feeDate=>({id:'wf',name:'Autograph Journey Visa Card',bank:'Wells Fargo',region:'US',currency:'USD',feeDate});
const airline=(feeDate,day,options={})=>creditLedger([journey(feeDate)],[],day,{basis:'card-year',...options})[0].credits.find(c=>c.ruleId.endsWith('.airline-credit'));
const figures=c=>c&&{cycles:c.cycles,available:c.available,notCaptured:c.notCaptured,open:c.open};

test('the first card year lists the fee-month credit that starts the month after the opening',()=>{
 // Card year 2026-06-15 to 2027-06-14 holds one fee-month window, 2026-07-01 to 2027-06-30, at 50.
 const feeDate={month:6,day:15,year:2026};
 assert.deepEqual(figures(airline(feeDate,'2026-12-06')),{cycles:1,available:50,notCaptured:0,open:50});
 // Read in the second card year as the previous one: the same single window, ended by 2027-07-01.
 assert.deepEqual(figures(airline(feeDate,'2027-07-01',{previous:true})),{cycles:1,available:50,notCaptured:50,open:0});
 // A December fee: the first window is the next calendar year.
 assert.deepEqual(figures(airline({month:12,day:15,year:2026},'2026-12-20')),{cycles:1,available:50,notCaptured:0,open:50});
});

test('later card years and a fee date without a year are unchanged',()=>{
 assert.deepEqual(figures(airline({month:6,day:15,year:2026},'2027-12-06')),{cycles:1,available:50,notCaptured:0,open:50});
 assert.deepEqual(figures(airline({month:6,day:15},'2026-12-06')),{cycles:1,available:50,notCaptured:0,open:50});
});

test('the not-open line names the year of the requested basis in all three languages',()=>{
 const card=journey({month:1,day:5,year:2027});
 const answer=(basis,question)=>renderLedgerAnswer(queryCreditLedger({basis,yearPeriod:'previous'},{cards:[card],events:[],day:'2027-01-10'}),question);
 for(const [question,calendar,cardYear] of [
  ['去年这张卡的福利返还了多少？',/那个日历年结束时这张卡还没开/,/上一个卡年在这张卡开卡之前/],
  ['去年這張卡的福利返還了多少？',/那個日曆年結束時這張卡還沒開/,/上一個卡年在這張卡開卡之前/],
  ['How much did this card return last year?',/that calendar year ended before this card was opened/,/the previous card year began before this card was opened/]]){
  assert.match(answer('calendar-year',question),calendar);
  assert.doesNotMatch(answer('calendar-year',question),cardYear);
  assert.match(answer('card-year',question),cardYear);
 }
});
