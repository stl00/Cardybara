// #1415: query_credits reads recorded uses (use-counted credits) and one-off marks, as the wallet does. Synthetic cards and marks only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {cards,creditMark,oneOffMark,creditUseIds} from '../evals/fixtures.mjs';
import {queryCredits} from '../src/creditQuery.js';
import {creditTasks,offCycleRows,offCycleStatus,taskMark,isLocked,ONE_OFF_PERIODS} from '../src/personalBenefits.js';
import {ruleRevisions as ruleRevisionsFor} from '../src/knowledge.js';
import {usesUsed} from '../src/creditFacts.js';
import {renderCreditAnswer} from '../src/creditAnswer.js';
const {ATMOS,ATMOS_LOUNGE,BOUNDLESS,BOUNDLESS_AIR}=creditUseIds;
// The Atmos lounge pass is 2 per calendar quarter, and the Boundless airline credit exists, from this day on.
const DAY='2026-12-24',QUARTER=['2026-10-01','2026-12-31'];
const HYATT='chase-us-world-of-hyatt-credit-card',DOORDASH='rule.'+HYATT+'.doordash-promo';
const cardOf=productId=>cards.find(c=>c.productId===productId);
const run=(productId,events=[],extra={})=>queryCredits({},{cards:[{...cardOf(productId),feeDate:{month:3,day:15}}],events,day:DAY,...extra});
const rowsOf=(r,part)=>Object.entries(r.groups).flatMap(([group,items])=>items.filter(i=>i.title.includes(part)).map(i=>({group,...i})));
const lounge=(events)=>{const rows=rowsOf(run(ATMOS,events),'Lounge');assert.equal(rows.length,1);return rows[0];};
const uses=(status,n)=>creditMark(ATMOS,ATMOS_LOUNGE,...QUARTER,status,n==null?{}:{uses:n});

test('a use-counted credit reports the uses recorded and left this cycle',()=>{
 const one=lounge([uses('partial',1)]);
 assert.deepEqual([one.group,one.status,one.uses,one.usesRecorded,one.usesLeft],['markedUnused','partial',2,1,1]);
 assert.deepEqual([one.cycle.start,one.cycle.end],QUARTER);
 const unused=lounge([uses('unused')]);
 assert.deepEqual([unused.group,unused.usesRecorded,unused.usesLeft],['markedUnused',0,2]);
});
test('a use-counted credit with no mark is unknown, never 0 used or all left',()=>{
 const none=lounge([]);
 assert.deepEqual([none.group,none.status,none.usesRecorded,none.usesLeft],['unknownStatus','unknown',null,null]);
 // A partial mark that records no count has no number to report either.
 const noCount=lounge([uses('partial')]);
 assert.deepEqual([noCount.usesRecorded,noCount.usesLeft],[null,null]);
 // A mark made before the terms changed needs confirming and gives no count.
 const old=ruleRevisionsFor(ATMOS_LOUNGE)[0].revisionId;
 const changed=lounge([{...uses('partial',1),revisionId:old}]);
 assert.deepEqual([changed.group,changed.reason,changed.usesRecorded,changed.usesLeft],['unknownStatus','marked-before-terms-changed',null,null]);
 assert.match(run(ATMOS,[]).usesMeaning,/never say 0 used/);
});
test('all uses recorded lands in the used group with none left',()=>{
 const all=lounge([uses('partial',2)]);
 // The wallet stores "all used" as status used; a partial count equal to the total is still partial there, so both read as given.
 assert.deepEqual([all.usesRecorded,all.usesLeft],[2,0]);
 const done=lounge([uses('used')]);
 assert.deepEqual([done.group,done.status,done.usesRecorded,done.usesLeft],['markedUsed','used',2,0]);
});
test('a one-off credit marked used or skipped is in the used group, unmarked stays unknown',()=>{
 const none=rowsOf(run(BOUNDLESS),'航空')[0];
 assert.deepEqual([none.group,none.status,none.cycle,none.reason],['cycleUnknown','unknown',null,'promotion-dates-unverified']);
 for(const status of ['used','skipped']){
  const row=rowsOf(run(BOUNDLESS,[oneOffMark(BOUNDLESS,BOUNDLESS_AIR,status)]),'航空');
  assert.equal(row.length,1);assert.deepEqual([row[0].group,row[0].status,row[0].cycle],['markedUsed',status,null]);
 }
 assert.match(run(BOUNDLESS,[oneOffMark(BOUNDLESS,BOUNDLESS_AIR,'used')]).oneOffMeaning,/do not offer it as available/);
});
test('a one-off mark made before the terms changed still needs confirming',()=>{
 const old=ruleRevisionsFor(DOORDASH)[0].revisionId;
 const all=run(HYATT,[{...oneOffMark(HYATT,DOORDASH,'used'),revisionId:old}]);
 const item=Object.values(all.groups).flat().find(i=>i.reason==='marked-before-terms-changed');
 assert.ok(item,'the old mark is reported with the existing reason');
 assert.deepEqual([item.status,item.markedBeforeTermsChanged.status],['unknown','used']);
 assert.ok(!all.groups.markedUsed.some(i=>i.reason==='marked-before-terms-changed'));
});
test('a spend-unlocked one-off credit is locked until the user marks it unlocked or used',()=>{
 const locked=rowsOf(run(BOUNDLESS),'航空')[0];
 assert.equal(locked.lockedUntilSpend,true);
 assert.match(run(BOUNDLESS).lockedMeaning,/Do not present it as available/);
 const unlocked=rowsOf(run(BOUNDLESS,[oneOffMark(BOUNDLESS,BOUNDLESS_AIR,'unknown',{unlocked:true})]),'航空')[0];
 assert.deepEqual([unlocked.group,unlocked.status,unlocked.lockedUntilSpend],['cycleUnknown','unknown',undefined]);
 const used=rowsOf(run(BOUNDLESS,[oneOffMark(BOUNDLESS,BOUNDLESS_AIR,'used')]),'航空')[0];
 assert.equal(used.lockedUntilSpend,undefined);
 // A one-off credit with no spend threshold is never locked.
 const plain=Object.values(run(HYATT).groups).flat().find(i=>i.cycle===null&&i.periodType==='activation-based');
 assert.ok(plain);assert.equal(plain.lockedUntilSpend,undefined);
});
test('per-stay and per-trip credits are left alone',()=>{
 for(const card of cards){
  const r=queryCredits({},{cards:[{...card,feeDate:{month:3,day:15}}],events:[],day:DAY});
  for(const item of r.groups.noFixedCycle)assert.equal(item.status,'unknown');
  for(const item of Object.values(r.groups).flat())if(['per-stay','per-trip'].includes(item.periodType))assert.ok(!['used','skipped'].includes(item.status)&&!('usesRecorded' in item),item.title);
 }
});
test('the fallback answer says uses recorded and locked, never a count that is not recorded',()=>{
 const text=renderCreditAnswer(run(ATMOS,[uses('partial',1)]),'How many lounge passes are left?');
 assert.match(text,/1 of 2 uses recorded/);
 assert.match(renderCreditAnswer(run(ATMOS,[]),'How many lounge passes are left?'),/2 uses per cycle, none recorded/);
 assert.match(renderCreditAnswer(run(BOUNDLESS,[]),'Is the airline credit available?'),/locked until the spend threshold is met/);
});

// The wallet row and the assistant row agree for every use-counted rule and every in-scope one-off rule in the catalogue.
test('wallet and assistant agree on status for every use-counted and one-off rule',()=>{
 let counted=0,oneOff=0;
 for(const base of cards){
  const card={...base,feeDate:{month:3,day:15}};
  const items=events=>Object.values(queryCredits({},{cards:[card],events,day:DAY}).groups).flat();
  for(const task of creditTasks([card],DAY).filter(t=>t.uses)){
   const variants=[[],[uses2(card,task,'partial',1)],[uses2(card,task,'used')],[uses2(card,task,'unused')],[uses2(card,task,'skipped')]];
   for(const events of variants){
    const row=items(events).filter(i=>i.title===task.title&&i.cycle&&i.cycle.end===task.period.end);
    assert.equal(row.length,1,`${card.productId} ${task.ruleId}`);
    const wallet=taskMark(task,events,DAY),shown=wallet.changed?null:wallet.mark;
    assert.equal(row[0].status,wallet.status,task.ruleId);
    if(['used','partial','unused'].includes(wallet.status)&&(wallet.status!=='partial'||Number.isInteger(shown?.uses)))assert.equal(row[0].usesRecorded,usesUsed(task,wallet.status,shown),task.ruleId);
    else assert.equal(row[0].usesRecorded,null,task.ruleId);
    counted++;
   }
  }
  for(const row of offCycleRows([card],DAY).filter(r=>r.state==='one-off'&&ONE_OFF_PERIODS.has(r.period)&&!['per-stay','per-trip'].includes(r.period))){
   for(const status of [null,'used','skipped']){
    const events=status?[{schema:1,id:status+row.key,key:row.key,status,at:'2026-10-20T00:00:00.000Z',revisionId:row.revisionId}]:[];
    const hit=items(events).filter(i=>i.title===row.title&&i.cycle===null);
    assert.equal(hit.length,1,`${card.productId} ${row.ruleId}`);
    const wallet=offCycleStatus(row,events).status;
    assert.equal(hit[0].status,wallet,row.ruleId);
    assert.equal(['used','skipped'].includes(wallet),hit[0]&&Object.entries(run2(card,events)).some(([g,l])=>g==='markedUsed'&&l.some(i=>i.title===row.title)),row.ruleId);
    assert.equal(!!hit[0].lockedUntilSpend,isLocked(row,events),row.ruleId);
    oneOff++;
   }
  }
 }
 assert.ok(counted>=10&&oneOff>=10,`covered ${counted} use-counted and ${oneOff} one-off cases`);
});
function uses2(card,task,status,n){return {schema:1,id:`${status}-${task.key}`,key:task.key,status,at:'2026-10-20T00:00:00.000Z',revisionId:task.revisionId,...(n==null?{}:{uses:n})};}
function run2(card,events){return queryCredits({},{cards:[card],events,day:DAY}).groups;}
