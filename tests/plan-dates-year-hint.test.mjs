// Live eval 2026-12-15: once plan_flight, plan_stay and plan_trip fit one message (#1107, #1171), deepseek-flash wrote the
// dates as "12月20日到25日（年份…2026 年）". The dates check rightly wants the year inside the date, the repair only said
// "State the assumed dates", and all three plan cases fell back to the code summary. The check is unchanged; the prompt and
// the repair now say how to write the date.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runWalletTool} from '../src/walletAgent.js';
import {answerGrounding} from '../src/answerGrounding.js';
import {runAgentTurn,datesHint} from '../src/agentSession.js';
import {SYSTEM} from '../src/chatProtocol.js';
const cards=JSON.parse(readFileSync(new URL('./fixtures/wallet-products.json',import.meta.url))).cards;
const ctx={cards,events:[],day:'2026-11-10'};
const call=args=>({id:'c1',type:'function',function:{name:'plan_stay',arguments:JSON.stringify(args)}});
const stayArgs={programme:'Hyatt',nights:5,when:'12月20日到25日'};
const yearApart='日期按 12 月 20 日到 25 日理解，年份是假设的（2026 年）。房态和每晚积分价没有核实。';

test('the year said apart from the month and day still fails the dates check',()=>{
 const r=runWalletTool(call(stayArgs),ctx);
 assert.equal(r.dates.start,'2026-12-20');
 const codes=answerGrounding(yearApart,[r,r.credits,r.transfers]).issues.map(i=>i.code);
 assert.ok(codes.includes('plan_dates_not_stated'));
});

test('the repair names the start date to write, with its year inside it',()=>{
 assert.match(datesHint([{code:'plan_dates_not_stated',value:'2026-12-20'}]),/2026-12-20/);
 assert.equal(datesHint([{code:'unsupported_number',value:'5'}]),'');
 assert.match(SYSTEM,/plan_flight, plan_stay or plan_trip answer states its dates, write the year inside each date/);
});

test('a plan answer with the year apart is repaired with the date hint',async()=>{
 const requests=[];const steps=[[call(stayArgs)],yearApart,yearApart];let n=0;
 const request=async p=>{requests.push(structuredClone(p));const step=steps[Math.min(n++,steps.length-1)];
  return {message:typeof step==='string'?{role:'assistant',content:step}:{role:'assistant',content:'',tool_calls:step}};};
 await runAgentTurn({history:[],question:'12月20日到25日住凯悦 5 晚',context:ctx,request});
 const correction=requests.at(-1).messages.at(-1);
 assert.equal(correction.role,'user');
 assert.match(correction.content,/plan_dates_not_stated/);
 assert.match(correction.content,/as 2026-12-20/);
});
