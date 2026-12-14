// #1004: the first card year lists a fee-month credit whose window starts inside it, and the code-written answer names the
// right year when the card was not open yet. Synthetic cards; figures worked out by hand from the published limits.
import test from 'node:test';
import assert from 'node:assert/strict';
import {creditLedger} from '../src/creditLedger.js';
import {queryCreditLedger} from '../src/creditQuery.js';
import {renderLedgerAnswer} from '../src/creditAnswer.js';
import {SYSTEM} from '../src/chatProtocol.js';
import {runWalletTool} from '../src/walletAgent.js';
import {liveCases} from '../evals/fixtures.mjs';
import {caseWallet,runLiveCase} from '../evals/live-case.mjs';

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

// #1041: the hosted model follows the system prompt, so it must word a not-open row by that row's basis too.
test('the system prompt and the tool result word a not-open year by its basis',()=>{
 const rule=SYSTEM.slice(SYSTEM.indexOf('If a card has beforeCard'),SYSTEM.indexOf('Quote only used, notCaptured'));
 assert.match(rule,/for card-year, say its previous card year began before the card was opened;/);
 assert.match(rule,/for calendar-year, say that calendar year ended before the card was opened, and do not call it a card year\./);
 assert.match(rule,/no totals and no zeros/);
 assert.doesNotMatch(SYSTEM,/If a card has beforeCard, say its previous card year/);
 const nextStep=basis=>queryCreditLedger({basis,yearPeriod:'previous'},{cards:[journey({month:1,day:5,year:2027})],events:[],day:'2027-01-10'}).cards[0].nextStep;
 assert.match(nextStep('calendar-year'),/^The requested calendar year ended before this card was opened/);
 assert.doesNotMatch(nextStep('calendar-year'),/card year/);
 assert.match(nextStep('card-year'),/^The previous card year began before this card was opened/);
});

// The live case is only defined here: this checks its wording checks against synthetic answers, with no model call.
test('the live calendar-year not-open case accepts the calendar wording and rejects the card-year one and zeros',async()=>{
 const c=liveCases.find(x=>x.id==='ledger-previous-calendar-year-before-card');
 const chat=async()=>({content:'',tool_calls:[{function:{name:'query_credits',arguments:JSON.stringify(c.expectedArgs)}}]});
 const checks=async answer=>(await runLiveCase(c,{chat,turn:async({request})=>{await request({});return {answer,trace:[],tools:[],memory:{},messages:[],context:{}};}})).checks;
 for(const good of ['那个日历年结束时这张卡还没开，所以没有可统计的返还。','2025 日历年在开卡之前，没有账本。','这张卡 2026 年之后才开，去年没有记录可算。'])assert.ok(Object.values(await checks(good)).every(Boolean),good);
 assert.equal((await checks('上一个卡年在这张卡开卡之前，没有可统计的返还。')).avoidsWrongTotals,false);
 assert.equal((await checks('那年还没开卡，返还 USD 0。')).avoidsWrongTotals,false);
 assert.equal((await checks('去年返还了 USD 314。')).coversNamedProgrammes,false);
 const row=runWalletTool({id:'x',function:{name:'query_credits',arguments:JSON.stringify({cardName:'Sapphire Reserve',...c.expectedArgs})}},caseWallet(c)).cards[0];
 assert.equal(row.beforeCard,true);assert.equal(row.basis,'calendar-year');assert.equal(row.returned,null);
});
