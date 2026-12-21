// #985: the calendar-year ledger of a card whose fee date carries the year it was opened leaves out the cycles that ended
// before the opening day. Synthetic card; every total is worked out by hand from the published per-cycle limits.
import test from 'node:test';
import assert from 'node:assert/strict';
import {creditLedger} from '../src/creditLedger.js';
import {queryCreditLedger} from '../src/creditQuery.js';
import {benefitProfiles} from '../src/benefitRules.js';
import {translations} from '../src/i18n/index.js';

const asOf='2026-12-06';
const card=feeDate=>({id:'plat',name:'The Platinum Card',bank:'Amex US',region:'US',currency:'USD',feeDate});
const opened=card({month:6,day:15,year:2026});
const ledger=(c,day=asOf,options={},events=[])=>creditLedger([c],events,day,{basis:'calendar-year',...options})[0];
const pick=l=>({available:l.available,used:l.used,unused:l.unused,skipped:l.skipped,notCaptured:l.notCaptured,open:l.open});
const find=(l,id)=>l.credits.find(c=>c.ruleId.endsWith('.'+id));
const adds=l=>assert.equal(Math.round((l.used+l.unused+l.skipped+l.notCaptured+l.open)*100)/100,l.available);
const mark=(id,start,end)=>{const b=benefitProfiles.flatMap(p=>p.benefits).find(b=>b.knowledgeRuleId.endsWith('amex-us-us-the-platinum-card.'+id));return {id:id+start,key:JSON.stringify(['plat',b.knowledgeRuleId,start,end]),status:'used',revisionId:b.revisionId,at:'2026-11-10T00:00:00.000Z'};};

test('calendar year of the opening: cycles that ended before the opening day are left out, June stays',()=>{
 // Cycles ending on or after 2026-06-15: Uber Cash Jun-Nov 6x15 + Dec 35 (bonus, #1245)=125; digital 7x25=175; Walmart+ 7x12.95=90.65;
 // Resy Q2-Q4 3x100; lululemon Q2-Q4 3x75=225; hotel H1+H2 2x300; Uber One 120, airline 200, CLEAR 219 -> 2054.65.
 // Not captured (ended, no mark): Uber Jun-Nov 90, digital Jun-Nov 150, Walmart+ 6x12.95=77.70, Resy Q2+Q3 200,
 // lululemon Q2+Q3 150, hotel H1 300 -> 967.70. Open: 2054.65-967.70 = 1086.95.
 const l=ledger(opened);
 assert.deepEqual(l.period,{start:'2026-01-01',end:'2026-12-31'});
 assert.equal(l.beforeCard,false);
 assert.deepEqual(pick(l),{available:2054.65,used:0,unused:0,skipped:0,notCaptured:967.7,open:1086.95});
 assert.equal(find(l,'uber-cash').cycles,7,'June to December');
 assert.equal(find(l,'resy').cycles,3);
 adds(l);
});

test('a mark in the cycle that contains the opening day counts; the identity still holds',()=>{
 const l=ledger(opened,asOf,{},[mark('uber-cash','2026-06-01','2026-06-30'),mark('resy','2026-04-01','2026-06-30')]);
 assert.deepEqual(pick(l),{available:2054.65,used:115,unused:0,skipped:0,notCaptured:852.7,open:1086.95});
 adds(l);
});

test('the previous calendar year read after the opening year leaves out the same cycles',()=>{
 const l=ledger(opened,'2027-01-10',{previous:true});
 assert.deepEqual(pick(l),{available:2054.65,used:0,unused:0,skipped:0,notCaptured:2054.65,open:0});
 adds(l);
});

test('a card-year credit that starts on the opening day stays on the calendar year, with its mark',()=>{
 const reserve={id:'csr',name:'Sapphire Reserve',bank:'Chase',region:'US',currency:'USD',feeDate:{month:6,day:15,year:2026}};
 const b=benefitProfiles.flatMap(p=>p.benefits).find(b=>b.knowledgeRuleId.endsWith('chase-us-sapphire-reserve.travel'));
 const used={id:'t',key:JSON.stringify(['csr',b.knowledgeRuleId,'2026-06-15','2027-06-14']),status:'used',revisionId:b.revisionId,at:'2026-11-10T00:00:00.000Z'};
 const l=ledger(reserve,asOf,{},[used]);
 assert.equal(find(l,'travel').cycles,1);assert.equal(find(l,'travel').used,300);
 adds(l);
});

test('a fee-month credit counts from the month after the opening on the calendar year',()=>{
 const journey={id:'wf',name:'Autograph Journey Visa Card',bank:'Wells Fargo',region:'US',currency:'USD',feeDate:{month:6,day:15,year:2026}};
 const l=ledger(journey);
 assert.equal(find(l,'airline-credit').cycles,1);assert.equal(find(l,'airline-credit').available,50);
 adds(l);
});

test('a calendar year that ended before the card was opened has no figures',()=>{
 const l=ledger(card({month:1,day:5,year:2027}),'2027-01-10',{previous:true});
 assert.equal(l.beforeCard,true);assert.equal(l.period,null);assert.equal(l.needsFeeDate,false);
 assert.deepEqual(pick(l),{available:0,used:0,unused:0,skipped:0,notCaptured:0,open:0});
 assert.deepEqual(l.credits,[]);assert.equal(l.offCycle.count,0);
 // The current year, when the opening day entered is in a later year.
 assert.equal(ledger(card({month:1,day:5,year:2027})).beforeCard,true);
});

test('a fee date without a year counts the whole calendar year, as before',()=>{
 // Whole year: the seven-month figures above plus Uber Jan-May 75, digital 125, Walmart+ 64.75, Resy Q1 100, lululemon Q1 75.
 const l=ledger(card({month:6,day:15}));
 assert.deepEqual(pick(l),{available:2494.4,used:0,unused:0,skipped:0,notCaptured:1407.45,open:1086.95});
 assert.equal(find(l,'uber-cash').cycles,12);assert.equal(l.beforeCard,false);
});

test('the assistant ledger returns the same figures as the per-card ledger',()=>{
 const query=(c,day,yearPeriod)=>queryCreditLedger({basis:'calendar-year',yearPeriod},{cards:[c],events:[],day});
 const now=query(opened,asOf,'current');
 assert.deepEqual(now.cards[0].returned,pick(ledger(opened)));
 assert.equal(now.walletTotals[0].available,2054.65);
 const before=query(card({month:1,day:5,year:2027}),'2027-01-10','previous');
 const row=before.cards[0];
 assert.equal(row.beforeCard,true);assert.equal(row.returned,null);assert.equal(row.period,null);
 assert.doesNotMatch(row.nextStep+before.meaning.beforeCard,/card year/);
 assert.deepEqual(before.walletTotals,[]);
});

test('the calendar-year not-open message exists in zh-TW and en',()=>{
 for(const lang of ['en-US','zh-TW'])assert.ok(translations[lang]['这张卡在那一年还没开，没有账本。'],lang);
});
