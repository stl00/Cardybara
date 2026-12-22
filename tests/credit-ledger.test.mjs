import test from 'node:test';
import assert from 'node:assert/strict';
import {creditLedger,cyclesInWindow,ledgerWindow} from '../src/creditLedger.js';
import {benefitProfiles} from '../src/benefitRules.js';
// Synthetic wallet: a Platinum (fee date Mar 15) and a Sapphire Reserve (fee date Aug 1), read on 2026-11-20.
// Every total below was worked out by hand from the published per-cycle limits; see the comments.
const asOf='2026-11-20';
const plat={id:'plat',name:'The Platinum Card',bank:'Amex US',region:'US',currency:'USD',feeDate:{month:3,day:15}};
const csr={id:'csr',name:'Sapphire Reserve',bank:'Chase',region:'US',currency:'USD',feeDate:{month:8,day:1}};
const rule=(card,id)=>{const p=benefitProfiles.find(p=>p.benefits.some(b=>b.knowledgeRuleId.endsWith('.'+id)&&b.knowledgeRuleId.includes(card.name==='Sapphire Reserve'?'chase-us-sapphire-reserve.':'amex-us-us-the-platinum-card.')));return p.benefits.find(b=>b.knowledgeRuleId.endsWith('.'+id));};
let n=0;
const mark=(card,id,start,end,status,usage)=>{const b=rule(card,id);return {id:'e'+(++n),key:JSON.stringify([card.id,b.knowledgeRuleId,start,end]),status,revisionId:b.revisionId,at:'2026-11-10T00:00:00.000Z',...(usage?{usage:{amount:usage,limit:b.amount}}:{})};};
const month=(m,last)=>[`2026-${m}-01`,`2026-${m}-${last}`];
const events=[
 // Platinum Uber Cash 15/month: Apr-Jun used, Jul 10 of 15 used, Aug skipped, Sep marked unused, Oct unmarked
 ...[['04',30],['05',31],['06',30]].map(([m,l])=>mark(plat,'uber-cash',...month(m,l),'used')),
 mark(plat,'uber-cash',...month('07',31),'partial',10),mark(plat,'uber-cash',...month('08',31),'skipped'),mark(plat,'uber-cash',...month('09',30),'unused'),
 mark(plat,'resy','2026-04-01','2026-06-30','used'),
 mark(plat,'airline-fee','2026-01-01','2026-12-31','used'),
 // Reserve: card-year travel credit, two Lyft months, the first-half dining credit
 mark(csr,'travel','2026-08-01','2027-07-31','used'),
 mark(csr,'lyft',...month('09',30),'used'),mark(csr,'lyft',...month('10',31),'used'),
 mark(csr,'dining','2026-01-01','2026-06-30','used')
];
const by=(rows,id)=>rows.find(r=>r.cardId===id);
const pick=l=>({available:l.available,used:l.used,unused:l.unused,skipped:l.skipped,notCaptured:l.notCaptured,open:l.open});

test('card year: Platinum 2026-03-15..2027-03-14 matches the hand-computed totals',()=>{
 // Credits: Uber Cash 11x15+35 (December bonus, #1245)=200, Uber One 120, airline 200 (the 2027 cycle), CLEAR 219 (2027), Resy 4x100, digital 12x25=300,
 // lululemon 4x75=300, Walmart+ 12x12.95=155.40, hotel 2x300 (calendar halves, #340) -> 2494.40. Used: 45+10+100. Unused: 5 (rest of July) + 15 (Sep). Skipped 15.
 // Not captured (ended, no mark): Uber Oct 15, Resy Q3 100, digital Apr-Oct 175, lululemon 2 quarters 150, Walmart 7x12.95=90.65 -> 530.65.
 const l=by(creditLedger([plat,csr],events,asOf,{basis:'card-year'}),'plat');
 assert.deepEqual(l.period,{start:'2026-03-15',end:'2027-03-14'});
 assert.deepEqual(pick(l),{available:2494.4,used:155,unused:20,skipped:15,notCaptured:530.65,open:1773.75});
 assert.equal(l.credits.find(c=>c.ruleId.endsWith('.uber-cash')).cycles,12,'a monthly credit counts all 12 cycles');
 assert.equal(l.credits.find(c=>c.ruleId.endsWith('.resy')).cycles,4);
 assert.equal(l.annualFee,895);assert.deepEqual(l.netOfFee,{used:-740,available:1599.4});
});
test('calendar year: the same Platinum over 2026 matches the hand-computed totals',()=>{
 // Same marks over Jan-Dec 2026. Uber Cash adds Jan-Mar 45 not captured; airline 2026 cycle is the used 200.
 // Used 45+10+100+200=355. Not captured: Uber 15+45, Resy Q1+Q3 200, digital Jan-Oct 250, lululemon Q1-Q3 225, Walmart 10x12.95=129.50, hotel H1 300 (ended, no mark) -> 1164.50; hotel H2 300 stays open.
 const l=by(creditLedger([plat,csr],events,asOf,{basis:'calendar-year'}),'plat');
 assert.deepEqual(l.period,{start:'2026-01-01',end:'2026-12-31'});
 assert.deepEqual(pick(l),{available:2494.4,used:355,unused:20,skipped:15,notCaptured:1164.5,open:939.9});
});
test('Sapphire Reserve totals for both bases, including a credit that starts mid-year',()=>{
 // Card year 2026-08-01..2027-07-31: travel 300 used; Lyft 12x10 (Sep, Oct used); DoorDash 10 monthly 15 (from Oct 2026), retail 12x20;
 // dining 2x150 (2027 halves, open); StubHub 2x150; Edge 500 (2027); Peloton 12x10 -> 2030. Not captured: Lyft Aug 10, DoorDash Oct 15, retail 3x20, Peloton 3x10 = 115.
 const card=by(creditLedger([csr],events,asOf,{basis:'card-year'}),'csr');
 assert.deepEqual(pick(card),{available:2030,used:320,unused:0,skipped:0,notCaptured:115,open:1595});
 // Calendar 2026: travel 300, select hotels 250, Lyft 120, Edge 500, dining 2x150, DoorDash Oct-Dec 3x15, retail 240, StubHub 300, Peloton 120 -> 2175.
 // Used 300+20+150. Not captured: Lyft 8x10, DoorDash Oct 15, retail 10x20, Peloton 100, StubHub H1 150 -> 545.
 const cal=by(creditLedger([csr],events,asOf,{basis:'calendar-year'}),'csr');
 assert.deepEqual(pick(cal),{available:2175,used:470,unused:0,skipped:0,notCaptured:545,open:1160});
 assert.equal(cal.annualFee,795);assert.deepEqual(cal.netOfFee,{used:-325,available:1380});
});
test('every bucket adds up to what is available, for both bases and any marks',()=>{
 for(const basis of ['card-year','calendar-year'])for(const l of creditLedger([plat,csr],events,asOf,{basis})){
  assert.equal(Math.round((l.used+l.unused+l.skipped+l.notCaptured+l.open)*100),Math.round(l.available*100));
 }
});
test('with no marks nothing is used: ended cycles are not captured, never used',()=>{
 for(const basis of ['card-year','calendar-year'])for(const l of creditLedger([plat,csr],[],asOf,{basis})){assert.equal(l.used,0);assert.ok(l.notCaptured>0);assert.equal(l.unused+l.skipped,0);}
});
// An older revision of the same rule keeps counting (see credit-mark-revisions.test.mjs, #771); a revision the
// knowledge data does not have, or another rule's, does not.
test('a mark whose revision the knowledge data does not have does not count',()=>{
 const stale={...events[0],revisionId:JSON.parse(events[0].key)[1]+'@1999-01-01.0'};
 const l=by(creditLedger([plat],[stale],asOf,{basis:'card-year'}),'plat');assert.equal(l.used,0);
});
test('a partly used cycle with no amount written down is not captured, not used',()=>{
 const m=mark(plat,'uber-cash',...month('04',30),'partial');
 const l=by(creditLedger([plat],[m],asOf,{basis:'card-year'}),'plat');assert.equal(l.used,0);assert.equal(l.notCaptured,720.65,'nothing moves out of not captured');
});
test('without a fee date the card-year basis says so and the calendar basis leaves out card-year credits',()=>{
 const bare={...plat,feeDate:undefined},cc={...csr,feeDate:undefined};
 const [year]=creditLedger([cc],[],asOf,{basis:'card-year'});
 assert.equal(year.needsFeeDate,true);assert.equal(year.period,null);assert.equal(year.available,0);assert.equal(year.annualFee,795);
 const [cal]=creditLedger([cc],[],asOf,{basis:'calendar-year'});
 assert.equal(cal.needsFeeDate,true);assert.equal(cal.excluded.cardYearCredits,1);assert.equal(cal.available,1875,'2175 minus the 300 travel credit');
 assert.ok(creditLedger([bare],[],asOf,{basis:'calendar-year'})[0].available>0);
});
test('a dismissed credit leaves the ledger and restoring brings it back',()=>{
 const key=JSON.stringify(['csr','rule.chase-us-sapphire-reserve.edit']);
 const gone=by(creditLedger([csr],[{id:'d',key,status:'dismissed',at:'2026-11-01T00:00:00.000Z'}],asOf,{basis:'calendar-year'}),'csr');
 assert.equal(gone.available,1675);
 const back=by(creditLedger([csr],[{id:'d',key,status:'dismissed',at:'2026-11-01T00:00:00.000Z'},{id:'r',key,status:'restored',at:'2026-11-02T00:00:00.000Z'}],asOf,{basis:'calendar-year'}),'csr');
 assert.equal(back.available,2175);
});
test('cycle counts: 12, 4, 2 and 1 in any 12-month window, and the card year does not double a calendar-year credit',()=>{
 const w=ledgerWindow('card-year',{month:3,day:15},asOf),count=(period)=>cyclesInWindow({period},w,{month:3,day:15}).length;
 assert.deepEqual(['calendar-month','calendar-quarter','calendar-half-year','calendar-year','account-anniversary'].map(count),[12,4,2,1,1]);
});
test('it is pure: marks are not changed and an unknown card or empty wallet gives nothing',()=>{
 const before=JSON.stringify(events);creditLedger([plat,csr],events,asOf);assert.equal(JSON.stringify(events),before);
 assert.deepEqual(creditLedger([],[],asOf),[]);assert.deepEqual(creditLedger([{id:'x',name:'Unknown Card',bank:'Nowhere',region:'US'}],[],asOf),[]);
 assert.throws(()=>creditLedger([plat],[],asOf,{basis:'fiscal'}),/invalid_ledger_basis/);
});
// Off-cycle credits (four-year, one-off): counted only in the window where the user used them, on a separate line.
const geRule=profile=>profile.benefits.find(b=>b.knowledgeRuleId==='rule.chase-us-sapphire-reserve.global-entry');
const geProfile=benefitProfiles.find(p=>geRule(p)),ge=geRule(geProfile);
const hyatt={id:'hy',name:'World of Hyatt Credit Card',bank:'Chase',region:'US',currency:'USD',feeDate:{month:8,day:1}};
const hyProfile=benefitProfiles.find(p=>p.benefits.some(b=>b.knowledgeRuleId==='rule.chase-us-world-of-hyatt-credit-card.doordash-promo')),promo=hyProfile.benefits.find(b=>b.knowledgeRuleId.endsWith('.doordash-promo'));
const fourYear=(usedOn,status='used',id='g'+(++n))=>({id,key:JSON.stringify([csr.id,ge.knowledgeRuleId,'four-year']),status,at:'2026-11-10T00:00:00.000Z',...(usedOn?{usedOn}:{}),revisionId:ge.revisionId});
const oneOff=(at,status='used')=>({id:'o'+(++n),key:JSON.stringify([hyatt.id,promo.knowledgeRuleId,'one-off']),status,at,revisionId:promo.revisionId});
const off=(card,evs,day,basis)=>creditLedger([card],evs,day,{basis})[0].offCycle;
test('a four-year credit used inside the card year counts once there and not in the next card year',()=>{
 // Global Entry public limit 120, used 2026-09-10: inside card year 2026-08-01..2027-07-31 and calendar 2026.
 assert.deepEqual(off(csr,[fourYear('2026-09-10')],asOf,'card-year'),{available:120,used:120,count:1,credits:[{ruleId:ge.knowledgeRuleId,title:ge.title,kind:'four-year',usedOn:'2026-09-10'}]});
 assert.equal(off(csr,[fourYear('2026-09-10')],asOf,'calendar-year').used,120);
 assert.equal(off(csr,[fourYear('2026-09-10')],'2027-11-20','card-year').count,0,'next card year');
 assert.equal(off(csr,[fourYear('2026-09-10')],'2027-11-20','calendar-year').count,0,'next calendar year');
});
test('a four-year credit used outside the window, unmarked or marked not used does not count',()=>{
 assert.equal(off(csr,[fourYear('2026-05-01')],asOf,'card-year').count,0,'before the card year');
 assert.equal(off(csr,[fourYear('2026-05-01')],asOf,'calendar-year').used,120,'but inside the calendar year');
 assert.equal(off(csr,[],asOf,'card-year').available,0);
 assert.equal(off(csr,[fourYear(null,'unknown')],asOf,'card-year').count,0);
 assert.equal(off(csr,[fourYear('2026-09-10'),{...fourYear(null,'unknown','later'),at:'2026-11-12T00:00:00.000Z'}],asOf,'card-year').count,0,'the latest mark wins');
});
test('off-cycle credits stay out of the cycle totals',()=>{
 const base=creditLedger([csr],events,asOf,{basis:'card-year'})[0],withGe=creditLedger([csr],[...events,fourYear('2026-09-10')],asOf,{basis:'card-year'})[0];
 assert.deepEqual(pick(withGe),pick(base));assert.equal(withGe.offCycle.used,120);
});
test('a one-off credit marked used inside the window counts once; skipped or outside does not',()=>{
 assert.deepEqual(off(hyatt,[oneOff('2026-09-05T10:00:00.000Z')],asOf,'card-year').used,10);
 assert.equal(off(hyatt,[oneOff('2026-09-05T10:00:00.000Z')],asOf,'card-year').count,1);
 assert.equal(off(hyatt,[oneOff('2026-05-05T10:00:00.000Z')],asOf,'card-year').count,0);
 assert.equal(off(hyatt,[oneOff('2026-09-05T10:00:00.000Z','skipped')],asOf,'card-year').count,0);
 assert.equal(off(hyatt,[],asOf,'card-year').count,0);
});
// Previous period (#567): the card year or calendar year before the current one. Everything in it has ended.
const prev=(card,evs,day,basis)=>creditLedger([card],evs,day,{basis,previous:true})[0];
test('previous calendar year: window, nothing open, marks inside it count',()=>{
 const none=prev(plat,[],asOf,'calendar-year');
 assert.deepEqual(none.period,{start:'2025-01-01',end:'2025-12-31'});
 assert.equal(none.open,0);assert.equal(none.used,0);assert.equal(none.notCaptured,none.available,'no marks: all not captured, never used or missed');
 // Uber Cash Nov 2025 (15) and Dec 2025 (35 with the December bonus), marked used; a 2026 mark must not leak in.
 const marks=[mark(plat,'uber-cash','2025-11-01','2025-11-30','used'),mark(plat,'uber-cash','2025-12-01','2025-12-31','used'),mark(plat,'uber-cash',...month('04',30),'used')];
 const l=prev(plat,marks,asOf,'calendar-year');
 assert.equal(l.used,50);assert.equal(l.notCaptured,cents(none.available-50));assert.equal(l.open,0);
 assert.equal(l.available,none.available);
});
const cents=x=>Math.round(x*100)/100;
test('previous card year: Platinum 2025-03-15..2026-03-14, current year unchanged',()=>{
 const l=prev(plat,[],asOf,'card-year');
 assert.deepEqual(l.period,{start:'2025-03-15',end:'2026-03-14'});
 // The 2026 calendar-year credits (Uber One 120, airline 200, CLEAR 219) start on 2026-01-01, inside this card year, but their cycle ends
 // 2026-12-31: still open today, so they are 539 open, not 'not captured'. Every other cycle in the window has ended.
 assert.equal(l.open,539);assert.equal(l.notCaptured,cents(l.available-539));assert.equal(l.used,0);
 // Uber Cash Apr 2025 used, and the same month a year later (a different cycle) used: only the first is in the window.
 const m=[mark(plat,'uber-cash','2025-04-01','2025-04-30','used'),mark(plat,'uber-cash',...month('04',30),'used')];
 assert.equal(prev(plat,m,asOf,'card-year').used,15);
 assert.deepEqual(pick(by(creditLedger([plat],m,asOf,{basis:'card-year'}),'plat')).used,15+0,'current card year (Mar 2026-Mar 2027) holds the Apr 2026 mark only');
});
test('previous card year with no fee date asks for it; before the first fee date there is no ledger',()=>{
 const bare={...plat,feeDate:undefined};
 const a=prev(bare,[],asOf,'card-year');assert.equal(a.needsFeeDate,true);assert.equal(a.period,null);
 const young={...plat,feeDate:{month:3,day:15,year:2026}};
 const b=prev(young,[],asOf,'card-year');assert.equal(b.period,null);assert.equal(b.needsFeeDate,false);assert.equal(b.beforeCard,true);assert.equal(b.available,0);
 assert.equal(creditLedger([young],[],asOf,{basis:'card-year'})[0].beforeCard,false);
 assert.equal(ledgerWindow('card-year',{month:3,day:15},asOf,{previous:true}).start,'2025-03-15');
});
test('a four-year credit used in the previous window counts there and not in the current one',()=>{
 const ev=[fourYear('2025-09-10')];
 assert.equal(prev(csr,ev,asOf,'card-year').offCycle.used,120,'card year 2025-08-01..2026-07-31');
 assert.equal(off(csr,ev,asOf,'card-year').count,0);
 assert.equal(prev(csr,ev,asOf,'calendar-year').offCycle.used,120);
 assert.equal(off(csr,ev,asOf,'calendar-year').count,0);
});
test('the default is still the current period',()=>{
 const a=creditLedger([plat],events,asOf,{basis:'card-year'})[0],b=creditLedger([plat],events,asOf,{basis:'card-year',previous:false})[0];
 assert.deepEqual(a,b);assert.equal(a.previous,false);
});
// "Stop reminding" keeps what the user captured (#832): a dismissed credit still counts its used / partly used cycles,
// and only those. Synthetic Sapphire Reserve, calendar 2026, Lyft 10/month marked used Jan-Mar, then dismissed.
const lyftKey=JSON.stringify(['csr','rule.chase-us-sapphire-reserve.lyft']);
const dismissLyft={id:'dl',key:lyftKey,status:'dismissed',at:'2026-11-15T00:00:00.000Z'};
const lyftUsed=[['01',31],['02',28],['03',31]].map(([m,l])=>mark(csr,'lyft',...month(m,l),'used'));
const cal=evs=>by(creditLedger([csr],evs,asOf,{basis:'calendar-year'}),'csr');
const lyftOf=l=>l.credits.find(c=>c.ruleId==='rule.chase-us-sapphire-reserve.lyft');
test('a dismissed monthly credit keeps its used months and drops the rest',()=>{
 const kept=cal(lyftUsed),gone=cal([...lyftUsed,dismissLyft]),bare=cal([dismissLyft]);
 // Not dismissed: Lyft 12x10 = 120, used 30, not captured Apr-Oct 70, open Nov-Dec 20.
 assert.deepEqual(pick(lyftOf(kept)),{available:120,used:30,unused:0,skipped:0,notCaptured:70,open:20});
 assert.equal(kept.used,30);
 // Dismissed: used stays 30; the unmarked months leave available, not captured and open.
 assert.equal(gone.used,30);
 assert.deepEqual(pick(lyftOf(gone)),{available:30,used:30,unused:0,skipped:0,notCaptured:0,open:0});
 assert.equal(lyftOf(gone).cycles,3);assert.equal(lyftOf(gone).dismissed,true);
 assert.deepEqual(pick(gone),{...pick(bare),available:cents(bare.available+30),used:30},'only the used months come back');
 assert.equal(gone.notCaptured,cents(kept.notCaptured-70));assert.equal(gone.open,cents(kept.open-20));
 assert.equal(Math.round((gone.used+gone.unused+gone.skipped+gone.notCaptured+gone.open)*100),Math.round(gone.available*100),'invariant holds');
 // A partly used month with an amount keeps its rest as unused, exactly as before dismissal; skipped / unused months stay out.
 const more=[...lyftUsed,mark(csr,'lyft',...month('04',30),'partial',4),mark(csr,'lyft',...month('05',31),'skipped'),mark(csr,'lyft',...month('06',30),'unused'),mark(csr,'lyft',...month('07',31),'partial')];
 assert.deepEqual(pick(lyftOf(cal([...more,dismissLyft]))),{available:40,used:34,unused:6,skipped:0,notCaptured:0,open:0});
});
test('a dismissed credit with no used mark leaves the ledger exactly as before',()=>{
 const bare=cal([dismissLyft]);
 assert.equal(bare.available,2055,'2175 minus Lyft 120');assert.equal(lyftOf(bare),undefined);
 assert.deepEqual(cal([...lyftUsed.map(m=>({...m,status:'unused'})),dismissLyft]),bare);
});
test('restoring a dismissed credit is identical to never dismissing it',()=>{
 const restored=cal([...lyftUsed,dismissLyft,{id:'rl',key:lyftKey,status:'restored',at:'2026-11-16T00:00:00.000Z'}]);
 assert.deepEqual(restored,cal(lyftUsed));
});
test('a dismissed four-year credit used inside the window still appears in offCycle',()=>{
 const d={id:'dg',key:JSON.stringify([csr.id,ge.knowledgeRuleId]),status:'dismissed',at:'2026-11-15T00:00:00.000Z'};
 const l=creditLedger([csr],[fourYear('2026-09-10'),d],asOf,{basis:'card-year'})[0];
 assert.deepEqual(l.offCycle,{available:120,used:120,count:1,credits:[{ruleId:ge.knowledgeRuleId,title:ge.title,kind:'four-year',usedOn:'2026-09-10'}]});
 assert.equal(l.excluded.oneOffOrOngoing,creditLedger([csr],[d],asOf,{basis:'card-year'})[0].excluded.oneOffOrOngoing);
 assert.equal(creditLedger([csr],[fourYear('2026-05-01'),d],asOf,{basis:'card-year'})[0].offCycle.count,0,'used outside the window');
});
