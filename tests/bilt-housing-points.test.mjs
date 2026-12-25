// #1386: Bilt housing points, hand-worked for $3,000 of housing, from the terms recorded in #1385. Synthetic amounts only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {queryKnowledge} from '../src/knowledge.js';
import {biltHousingPoints,flexibleAvailability,HOUSING_NOTES} from '../src/biltHousing.js';
import {runWalletTool,agentTools,validateToolCall} from '../src/walletAgent.js';
import {answerGrounding} from '../src/answerGrounding.js';
import {cards} from '../evals/fixtures.mjs';

const ID='bilt-us-bilt-palladium-card',DAY='2026-12-25';
const terms=queryKnowledge({productId:ID,asOf:DAY}).rules.find(r=>r.id===`rule.${ID}.housing-points`).terms.housing;
const calc=(housingPayments,everydaySpend,extra={})=>biltHousingPoints(terms,{housingPayments,everydaySpend,today:DAY,...extra});
const call=args=>({id:'c1',type:'function',function:{name:'bilt_housing_points',arguments:JSON.stringify(args)}});
const run=(args,ctx={})=>runWalletTool(call(args),{cards:cards.filter(c=>c.productId===ID),events:[],day:DAY,...ctx});

test('the table in #1386: $3,000 of housing against five amounts of everyday spend',()=>{
 const rows=[[700,250,1500,933,0.01],[750,1500,2250,1000,0],[1500,2250,3000,2000,0],[2250,3000,3750,3000,0]];
 for(const [spend,hOnly,next,flex,left] of rows){
  const r=calc([3000],spend);
  assert.equal(r.status,'computed',spend);assert.equal(r.housingOnly.points,hOnly,'housing-only '+spend);
  assert.equal(r.housingOnly.nextTier.points,next,'next tier '+spend);
  assert.equal(r.flexible.pointsUnlocked,flex,'flexible '+spend);assert.equal(r.flexible.biltCashLeftOver,left,'left '+spend);
 }
 const a=calc([3000],700);
 assert.equal(a.housingOnly.nextTier.extraSpend,50);assert.equal(a.housingOnly.nextTier.multiplier,0.5);assert.equal(a.housingOnly.nextTier.extraPoints,1250);
 assert.equal(a.flexible.biltCashEarned,28);assert.equal(a.better,'flexible');
 const top=calc([3000],3000);
 assert.equal(top.housingOnly.points,3750);assert.equal(top.housingOnly.nextTier,null);
 assert.equal(top.flexible.pointsUnlocked,3000);assert.equal(top.flexible.biltCashEarned,120);assert.equal(top.flexible.biltCashUsed,90);assert.equal(top.flexible.biltCashLeftOver,30);
 assert.equal(top.better,'housing-only');assert.equal(top.pointsDifference,750);
 assert.equal(calc([3000],2250).better,'same');
});

test('one cent below each tier boundary stays in the tier below; the boundary itself moves up',()=>{
 for(const [boundary,below,at] of [[750,250,1500],[1500,1500,2250],[2250,2250,3000],[3000,3000,3750]]){
  assert.equal(calc([3000],boundary-0.01).housingOnly.points,below,'$'+boundary+' less a cent');
  assert.equal(calc([3000],boundary).housingOnly.points,at,'$'+boundary);
  assert.equal(calc([3000],boundary-0.01).housingOnly.nextTier.extraSpend,0.01);
 }
 // an odd payment: the boundary is found in whole cents, not by a rounded ratio
 assert.equal(calc([1234.56],308.63).housingOnly.nextTier.extraSpend,0.01);assert.equal(calc([1234.56],308.64).housingOnly.tier.multiplier,0.5);
});

test('zero everyday spend gets the floor and earns no Bilt Cash',()=>{
 const r=calc([3000],0);
 assert.equal(r.status,'computed');assert.equal(r.housingOnly.points,250);assert.equal(r.housingOnly.basis,'floor-per-cycle');
 assert.equal(r.housingOnly.nextTier.extraSpend,750);
 assert.equal(r.flexible.pointsUnlocked,0);assert.equal(r.flexible.biltCashEarned,0);assert.equal(r.better,'housing-only');
});

test('two housing payments in one cycle count as one total for the ratio and the limit',()=>{
 const two=calc([1800,1200],1500),one=calc([3000],1500);
 assert.equal(two.housingPaymentCount,2);assert.equal(two.housingPaymentsTotal,3000);
 assert.deepEqual({...two,housingPaymentCount:1},one);
 // the Flexible limit follows the total paid, not one payment
 assert.equal(calc([1500,1500],3000).flexible.pointsUnlocked,3000);assert.equal(calc([1500],3000).flexible.pointsUnlocked,1500);
});

test('a missing payment or spend asks; nothing is guessed, and zero is not assumed',()=>{
 for(const [payments,spend,missing] of [[undefined,undefined,['housingPayment','everydaySpend']],[[3000],undefined,['everydaySpend']],[undefined,700,['housingPayment']],[[],700,['housingPayment']],[[0],700,['housingPayment']]]){
  const r=biltHousingPoints(terms,{housingPayments:payments,everydaySpend:spend});
  assert.equal(r.status,'needs-input');assert.deepEqual(r.missing,missing);assert.equal(r.housingOnly,undefined);assert.equal(r.flexible,undefined);
 }
 assert.equal(run({}).status,'needs-input');assert.equal(run({everydaySpend:700}).status,'needs-input');
});

test('the notes say spend posts within the cycle, the payment goes through Bilt in good standing, and no value for leftover Bilt Cash',()=>{
 const r=calc([3000],3000),text=r.notes.join(' ');
 assert.match(text,/within the same billing cycle/);assert.match(text,/through Bilt and the account is in good standing/);
 assert.match(text,/no dollar or point value/);assert.match(text,/do not suggest spending more/i);
 assert.deepEqual(r.notes.filter(n=>n===HOUSING_NOTES.leftover).length,1);
 assert.equal(JSON.stringify(r).includes('"value"'),false,'leftover Bilt Cash is never valued');
});

test('Flexible is not offered for an account opened on or after 2027-01-01, or past its 2027 anniversary with no Legacy Election',()=>{
 const t=(o,today=DAY)=>flexibleAvailability(terms,{today,...o});
 assert.equal(t({accountOpenedOn:'2027-01-01'}).status,'unavailable');assert.equal(t({accountOpenedOn:'2027-03-15'}).status,'unavailable');
 assert.equal(t({accountOpenedOn:'2026-12-31'}).status,'available');
 assert.equal(t({accountOpenedOn:'2025-06-10'},'2026-12-25').status,'available');
 assert.equal(t({accountOpenedOn:'2025-06-10',legacyElection:false},'2027-09-01').status,'unavailable');
 assert.equal(t({accountOpenedOn:'2025-06-10',legacyElection:true},'2027-09-01').status,'available');
 assert.equal(t({accountOpenedOn:'2025-06-10'},'2027-09-01').status,'unknown');
 assert.equal(t({accountOpenedOn:'2025-06-10',legacyElection:false},'2027-06-20').status,'unknown','within the margin of an estimated anniversary');
 assert.equal(t({}).status,'unknown');assert.equal(t({accountOpenedOn:'not a date'}).status,'unknown');
 const gone=calc([3000],700,{accountOpenedOn:'2027-02-01'});
 assert.equal(gone.flexible.availability.status,'unavailable');assert.equal(gone.better,null);assert.equal(gone.flexible.pointsUnlocked,undefined);assert.equal(gone.housingOnly.points,250);
 const unknown=calc([3000],700);
 assert.equal(unknown.flexible.availability.status,'unknown');assert.ok(unknown.notes.includes(HOUSING_NOTES.flexibleUnknown));
 assert.ok(!calc([3000],700,{accountOpenedOn:'2025-06-10'}).notes.includes(HOUSING_NOTES.flexibleUnknown));
});

test('the tool: registered, validated, reads the held Bilt card, falls back to the public rule, and passes the opening date to code',()=>{
 assert.ok(agentTools.some(t=>t.function.name==='bilt_housing_points'));
 const r=run({housingPayments:[3000],everydaySpend:1500});
 assert.equal(r.tool,'bilt_housing_points');assert.equal(r.rule,`rule.${ID}.housing-points`);assert.ok(r.card);assert.equal(r.housingOnly.points,2250);
 assert.equal(run({housingPayments:[3000],everydaySpend:1500},{cards:[]}).card,null);
 assert.equal(run({housingPayments:[3000],everydaySpend:700,accountOpenedOn:'2027-02-01'}).flexible.availability.status,'unavailable');
 for(const bad of [{housingPayments:3000},{housingPayments:[]},{housingPayments:[-5]},{housingPayments:['3000']},{housingPayments:[1,2,3,4,5,6,7]},{everydaySpend:-1},{everydaySpend:'700'},{option:'both'},{accountOpenedOn:'next year'},{legacyElection:'yes'},{spend:5}])
  assert.throws(()=>validateToolCall(call(bad)),/invalid_arguments/,JSON.stringify(bad));
 assert.deepEqual(validateToolCall(call({housingPayments:[1800,1200],everydaySpend:0,option:'flexible',legacyElection:false})).args.housingPayments,[1800,1200]);
});

test('grounding accepts the tool\'s numbers and rejects a figure the tool did not return',()=>{
 const r=run({housingPayments:[3000],everydaySpend:700}),evidence=[r];
 const ok='Housing-only gives 250 points now. $50 more of everyday spend reaches 0.5X, 1,500 points. Flexible gives 933 points.';
 assert.deepEqual(answerGrounding(ok,evidence).issues,[]);
 for(const bad of ['Housing-only gives 2,600 points.','Flexible gives 940 points.','You are $75 short of the next tier.'])
  assert.ok(answerGrounding(bad,evidence).issues.some(i=>i.code==='unsupported_number'),bad);
});
