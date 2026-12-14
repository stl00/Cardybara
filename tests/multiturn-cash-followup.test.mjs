// #780: cash fare and nightly rate follow-ups keep the rest of the trip. Offline only: scripted model, synthetic amounts.
import test from 'node:test';
import assert from 'node:assert/strict';
import {dialogues} from '../evals/multiturn/dialogues.mjs';
import {checkLabels,replay} from '../evals/multiturn/harness.mjs';
import {argumentsMatch,interleaved} from '../evals/multiturn/live.mjs';
import {summaryMarkdown} from '../evals/multiturn/summary.mjs';

const group=dialogues.filter(d=>d.kind==='cash-followup');
const byId=id=>group.find(d=>d.id===id);
const CASH={plan_flight:['cashFare','cashFareCurrency'],plan_stay:['cashRatePerNight','cashRateCurrency']};
const lastCall=d=>d.turns.at(-1).calls.find(([name])=>name===d.expect.tool);

test('cash-followup: at least six dialogues over flights and stays, in every language',()=>{
 assert.ok(group.length>=6,String(group.length));
 for(const lang of ['zh-Hans','zh-Hant','en'])assert.ok(group.some(d=>d.lang===lang),lang);
 for(const tool of ['plan_flight','plan_stay'])assert.ok(group.filter(d=>d.expect.tool===tool).length>=2,tool);
 assert.ok(dialogues.length<=90,'the golden set stays within its size bound (raised from 80 for #873; the weekly live run is capped in USD, not by count)');
});

test('cash-followup: each expect keeps every earlier detail and sets the new amount with its currency',()=>{
 for(const d of group){
  const [name,before]=lastCall(d)||[],[amount,currency]=CASH[d.expect.tool],after=d.expect.args;
  assert.equal(name,d.expect.tool,d.id+': the earlier turn used the same tool');
  // Earlier details (airline, route, dates, milesNeeded / programme, nights, pointsPerNight) are kept as they were.
  for(const [k,v] of Object.entries(before))if(![amount,currency,'taxesAndFees'].includes(k))assert.deepEqual(after[k],v,`${d.id}: ${k} kept`);
  assert.equal(typeof after[amount],'number',d.id+': amount as a number');
  assert.match(after[currency],/^[A-Z]{3}$/,d.id+': currency code set');
  assert.ok(after[amount]!==before[amount]||after[currency]!==before[currency]||after.taxesAndFees!==before.taxesAndFees,d.id+': the follow-up changes something');
 }
 // The cases the issue names.
 assert.equal(lastCall(byId('cash-fare-added-hans'))[1].cashFare,undefined,'a fare added after an award-only plan');
 assert.equal(byId('cash-taxes-stay-en').expect.args.taxesAndFees,120,'stated taxes added in the follow-up');
 const currencyChanges=group.filter(d=>{const [amount,currency]=CASH[d.expect.tool],before=lastCall(d)[1];return before[amount]!==undefined&&before[currency]!==d.expect.args[currency];});
 assert.ok(currencyChanges.length>=1,'a follow-up that changes the currency');
 for(const d of currencyChanges)assert.equal(d.expect.args[CASH[d.expect.tool][1]],'USD',d.id);
});

test('cash-followup: labels are consistent with the tools and the scripted turns stay grounded',async()=>{
 for(const d of group){
  assert.deepEqual(checkLabels(d),[],d.id);
  const {fixtureIssues,sent}=await replay(d);
  assert.deepEqual(fixtureIssues,[],d.id);
  assert.equal(sent.messages.at(-1).content,d.question,d.id);
 }
});

test('cash-followup: the live scorer fails a call that drops the currency, an earlier detail, or keeps the old amount',()=>{
 for(const d of group){
  const [amount,currency]=CASH[d.expect.tool],good={name:d.expect.tool,args:d.expect.args};
  assert.equal(argumentsMatch(d.expect,good),true,d.id);
  const without=key=>{const args={...d.expect.args};delete args[key];return {name:d.expect.tool,args};};
  assert.equal(argumentsMatch(d.expect,without(currency)),false,d.id+': currency dropped');
  assert.equal(argumentsMatch(d.expect,without(amount)),false,d.id+': comparison left to prose');
  const old=lastCall(d)[1];
  if(old[amount]!==undefined&&(old[amount]!==d.expect.args[amount]||old[currency]!==d.expect.args[currency]))assert.equal(argumentsMatch(d.expect,{name:d.expect.tool,args:{...d.expect.args,[amount]:old[amount],[currency]:old[currency]}}),false,d.id+': the old amount');
  const kept=d.expect.tool==='plan_flight'?'milesNeeded':'pointsPerNight';
  if(d.expect.args[kept]!==undefined)assert.equal(argumentsMatch(d.expect,without(kept)),false,d.id+': '+kept+' dropped');
  if(d.expect.tool==='plan_stay')assert.equal(argumentsMatch(d.expect,{name:'plan_stay',args:{...d.expect.args,nights:d.expect.args.nights+1}}),false,d.id+': nights changed');
 }
 const taxes=byId('cash-taxes-stay-en').expect;
 assert.equal(argumentsMatch(taxes,{name:'plan_stay',args:{...taxes.args,taxesAndFees:undefined}}),false,'the stated taxes are dropped');
 assert.equal(argumentsMatch(byId('cash-fare-change-en').expect,{name:'plan_flight',args:{...byId('cash-fare-change-en').expect.args,when:undefined}}),false,'the dates are dropped');
});

test('cash-followup: the live run reaches the kind early and the summary reports it like the others',()=>{
 const kinds=[...new Set(dialogues.map(d=>d.kind))];
 assert.ok(interleaved(dialogues).slice(0,kinds.length).some(d=>d.kind==='cash-followup'));
 const stat={n:6,passed:5,rate:5/6,referentApplicable:0,referentResolved:0};
 const md=summaryMarkdown({mode:'live-dry-run',summary:{...stat,byKind:{'stay-followup':stat,'cash-followup':stat},byLanguage:{en:stat}},cases:[]});
 assert.match(md,/\| cash-followup \| 6 \| 5 \| 83\.3% \| n\/a \|/);
});
