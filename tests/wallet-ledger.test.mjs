import test from 'node:test';
import assert from 'node:assert/strict';
import {walletLedgerSummary} from '../src/walletLedger.js';
import {creditLedger} from '../src/creditLedger.js';
import {queryCreditLedger} from '../src/creditQuery.js';
import {benefitProfiles} from '../src/benefitRules.js';
// #568: synthetic wallet read on 2026-11-20. Two USD cards (Platinum fee date Mar 15, Reserve fee date Aug 1), one card
// that books in HKD (the Platinum product relabelled HKD with its own fee date: no published HKD card has a dated cycle
// credit with an amount to compute against) and a Platinum with no fee date. Expected numbers are hand-computed from the
// per-cycle limits, the same ones tests/credit-ledger.test.mjs works out in full.
const asOf='2026-11-20';
const plat={id:'plat',name:'The Platinum Card',bank:'Amex US',region:'US',currency:'USD',feeDate:{month:3,day:15}};
const csr={id:'csr',name:'Sapphire Reserve',bank:'Chase',region:'US',currency:'USD',feeDate:{month:8,day:1}};
const hkd={...plat,id:'hkd',currency:'HKD',feeDate:{month:6,day:1}};
const bare={...plat,id:'bare',feeDate:undefined};
const rule=(card,id)=>{const p=benefitProfiles.find(p=>p.benefits.some(b=>b.knowledgeRuleId.endsWith('.'+id)&&b.knowledgeRuleId.includes(card.name==='Sapphire Reserve'?'chase-us-sapphire-reserve.':'amex-us-us-the-platinum-card.')));return p.benefits.find(b=>b.knowledgeRuleId.endsWith('.'+id));};
let n=0;
const mark=(card,id,start,end,status)=>{const b=rule(card,id);return {id:'e'+(++n),key:JSON.stringify([card.id,b.knowledgeRuleId,start,end]),status,revisionId:b.revisionId,at:'2026-11-10T00:00:00.000Z'};};
const events=[
 mark(plat,'uber-cash','2026-04-01','2026-04-30','used'),mark(plat,'uber-cash','2026-05-01','2026-05-31','used'),mark(plat,'uber-cash','2026-06-01','2026-06-30','used'),
 mark(plat,'resy','2026-04-01','2026-06-30','used'),mark(plat,'airline-fee','2026-01-01','2026-12-31','used'),
 mark(csr,'travel','2026-08-01','2027-07-31','used'),mark(csr,'lyft','2026-09-01','2026-09-30','used'),mark(csr,'lyft','2026-10-01','2026-10-31','used'),
 // the HKD card has one mark of its own: Uber Cash June 2026, inside its card year starting 2026-06-01
 mark(hkd,'uber-cash','2026-06-01','2026-06-30','used')
];
const cards=[plat,csr,hkd,bare];
const rowOf=(s,id)=>s.rows.find(r=>r.cardId===id);
const totalOf=(s,c)=>s.totals.find(t=>t.currency===c);

test('Platinum and Reserve card-year numbers match the hand-computed ledger totals',()=>{
 const s=walletLedgerSummary([plat,csr],events,asOf);
 // Platinum 2026-03-15..2027-03-14: available 2494.40 (Uber Cash December bonus, #1245); used Uber Apr-Jun 3x15=45 + Resy 100 = 145 (the airline credit's cycle in this card year is the 2027 one, so the 2026 mark is not counted).
 const p=rowOf(s,'plat');
 assert.deepEqual(p.period,{start:'2026-03-15',end:'2027-03-14'});
 assert.equal(p.available,2494.4);assert.equal(p.used,145);
 // Reserve 2026-08-01..2027-07-31: available 2030, used travel 300 + Lyft 20 = 320, not captured 115.
 const r=rowOf(s,'csr');
 assert.equal(r.available,2030);assert.equal(r.used,320);assert.equal(r.notCaptured,115);
});
test('USD total is the sum of the two USD cards, in cents',()=>{
 const s=walletLedgerSummary([plat,csr],events,asOf),p=rowOf(s,'plat'),r=rowOf(s,'csr');
 const usd=totalOf(s,'USD');
 assert.equal(usd.cards,2);
 assert.equal(usd.available,Math.round((2494.4+2030)*100)/100);assert.equal(usd.available,4524.4);
 assert.equal(usd.used,465);assert.equal(usd.used,p.used+r.used);
 assert.equal(usd.notCaptured,Math.round((p.notCaptured+r.notCaptured)*100)/100);
});
test('the HKD card is never added into USD: its own total, and the USD total is unchanged by it',()=>{
 const withHkd=walletLedgerSummary(cards,events,asOf),without=walletLedgerSummary(cards.filter(c=>c!==hkd),events,asOf);
 assert.deepEqual(withHkd.totals.map(t=>t.currency).sort(),['HKD','USD']);
 assert.deepEqual(totalOf(withHkd,'USD'),totalOf(without,'USD'));
 const h=totalOf(withHkd,'HKD'),row=rowOf(withHkd,'hkd');
 assert.equal(h.cards,1);assert.equal(h.available,row.available);assert.equal(h.used,row.used);assert.ok(h.available>0);
 assert.equal(row.currency,'HKD');assert.equal(row.used,15,'the one Uber Cash month it marked');
});
test('#833: the undated Platinum is counted on the calendar year, keeps the fee-date flag and joins the USD total',()=>{
 const s=walletLedgerSummary(cards,events,asOf),b=rowOf(s,'bare'),cal=creditLedger([bare],events,asOf,{basis:'calendar-year'})[0];
 assert.equal(b.needsFeeDate,true);assert.equal(b.basis,'calendar-year');
 assert.deepEqual(b.period,{start:'2026-01-01',end:'2026-12-31'});
 assert.equal(b.available,cal.available);assert.equal(b.used,cal.used);assert.equal(b.notCaptured,cal.notCaptured);
 assert.ok(b.available>0);assert.equal(b.used,0,'no marks of its own');
 assert.equal(totalOf(s,'USD').cards,3);
 assert.equal(totalOf(s,'USD').available,Math.round((4524.4+b.available)*100)/100);
 assert.equal(rowOf(s,'plat').basis,'card-year');assert.equal(rowOf(s,'plat').needsFeeDate,false);
});
// #833: a made-up Sapphire Preferred with no fee date holds one monthly credit (DoorDash promo, $10 a month) and one
// card-year credit (the anniversary hotel credit). Read on 2026-11-20 with March and April marked used, the calendar
// year 2026 gives 12 x 10 = 120 available, 2 x 10 = 20 used, Jan, Feb and May-Oct ended unmarked: 8 x 10 = 80 not captured.
const csp={id:'csp',name:'Sapphire Preferred',bank:'Chase',region:'US',currency:'USD'};
const dd=benefitProfiles.flatMap(p=>p.benefits).find(b=>b.knowledgeRuleId==='rule.chase-us-chase-sapphire-preferred-credit-card.doordash-promo');
const ddMark=(start,end)=>({id:'e'+(++n),key:JSON.stringify(['csp',dd.knowledgeRuleId,start,end]),status:'used',revisionId:dd.revisionId,at:'2026-11-10T00:00:00.000Z'});
const cspEvents=[ddMark('2026-03-01','2026-03-31'),ddMark('2026-04-01','2026-04-30')];
test('#833: an undated card with a monthly and a card-year credit counts only the monthly one, on the calendar year',()=>{
 const s=walletLedgerSummary([csp],cspEvents,asOf),r=rowOf(s,'csp');
 assert.equal(r.basis,'calendar-year');assert.equal(r.needsFeeDate,true);
 assert.deepEqual(r.period,{start:'2026-01-01',end:'2026-12-31'});
 assert.equal(r.available,120);assert.equal(r.used,20);assert.equal(r.notCaptured,80);
 assert.equal(r.cardYearCreditsLeftOut,1,'the anniversary hotel credit is left out');
 assert.deepEqual(s.totals,[{currency:'USD',available:120,used:20,notCaptured:80,offCycleUsed:0,cards:1}]);
});
test('#833: a wallet where no card has a fee date still shows a non-empty total',()=>{
 const s=walletLedgerSummary([csp,bare],[...events,...cspEvents],asOf);
 assert.ok(s.rows.every(r=>r.needsFeeDate&&r.basis==='calendar-year'));
 const usd=totalOf(s,'USD');
 assert.equal(usd.cards,2);assert.ok(usd.available>120);
 assert.equal(usd.available,Math.round((rowOf(s,'csp').available+rowOf(s,'bare').available)*100)/100);
});
test('#833: an undated card with no calendar-cycle credit keeps null figures (never zeros) and joins no total',()=>{
 const s=walletLedgerSummary([{...csp,id:'csp-none'}],[],'2030-06-01'),r=rowOf(s,'csp-none');
 assert.equal(r.needsFeeDate,true);assert.equal(r.available,null);assert.equal(r.period,null);
 assert.deepEqual(s.totals,[]);
});
test('#833: an undated HKD card is still never added into USD',()=>{
 const s=walletLedgerSummary([plat,csr,{...hkd,id:'hkd-bare',feeDate:undefined}],events,asOf);
 assert.deepEqual(totalOf(s,'USD'),totalOf(walletLedgerSummary([plat,csr],events,asOf),'USD'));
 assert.equal(totalOf(s,'HKD').cards,1);assert.equal(rowOf(s,'hkd-bare').basis,'calendar-year');
});
test('one creditLedger call per card year: rows equal the engine output, nothing is mutated',()=>{
 const before=JSON.stringify(events),engine=creditLedger([plat,csr],events,asOf,{basis:'card-year'}),s=walletLedgerSummary([plat,csr],events,asOf);
 assert.equal(JSON.stringify(events),before);
 for(const l of engine){const r=rowOf(s,l.cardId);assert.equal(r.available,l.available);assert.equal(r.used,l.used);assert.equal(r.notCaptured,l.notCaptured);}
 assert.deepEqual(walletLedgerSummary([],[],asOf),{rows:[],totals:[]});
});
// #950: four-year and one-off credits marked used in the period get their own offCycleUsed, apart from used and available.
// Synthetic wallet read on 2026-11-20, all USD cards plus one HKD card:
//  - Sapphire Reserve (fee date Aug 1, card year 2026-08-01..2027-07-31): Global Entry (four-year, 120) used 2026-09-10 -> 120;
//  - World of Hyatt (fee date Aug 1): DoorDash promo (one-off, 10) marked used 2026-09-05 -> 10;
//  - Sapphire Preferred with no fee date (calendar year 2026): Trusted Traveler (four-year, 120) used 2026-03-02 -> 120;
//  - the HKD Platinum: no off-cycle mark -> 0.
// USD total 120 + 10 + 120 = 250; HKD total 0. (A card without a fee date and without a calendar-cycle credit has no figures,
// since #986 a used four-year or one-off credit gives such a card figures too.)
const allRules=benefitProfiles.flatMap(p=>p.benefits);
const geR=allRules.find(b=>b.knowledgeRuleId==='rule.chase-us-sapphire-reserve.global-entry');
const promoR=allRules.find(b=>b.knowledgeRuleId==='rule.chase-us-world-of-hyatt-credit-card.doordash-promo');
const ttR=allRules.find(b=>b.knowledgeRuleId==='rule.chase-us-chase-sapphire-preferred-credit-card.trusted-traveler');
const hy={id:'hy',name:'World of Hyatt Credit Card',bank:'Chase',region:'US',currency:'USD',feeDate:{month:8,day:1}};
const gMark=(usedOn,id='csr',r=geR)=>({id:'g'+(++n),key:JSON.stringify([id,r.knowledgeRuleId,'four-year']),status:'used',usedOn,at:'2026-11-10T00:00:00.000Z',revisionId:r.revisionId});
const pMark=(at)=>({id:'p'+(++n),key:JSON.stringify(['hy',promoR.knowledgeRuleId,'one-off']),status:'used',at,revisionId:promoR.revisionId});
const offEvents=[...events,gMark('2026-09-10'),pMark('2026-09-05T10:00:00.000Z'),gMark('2026-03-02','csp',ttR)];
const offCards=[csr,hy,csp,hkd];
test('#950: offCycleUsed per row and per currency, hand-computed; used and available are unchanged',()=>{
 const s=walletLedgerSummary(offCards,offEvents,asOf),base=walletLedgerSummary(offCards,events,asOf);
 assert.equal(rowOf(s,'csr').offCycleUsed,120,'Global Entry, four-year, used inside the card year');
 assert.equal(rowOf(s,'hy').offCycleUsed,10,'one-off promo marked inside the card year');
 assert.equal(rowOf(s,'csp').offCycleUsed,120,'four-year credit used inside the calendar year of a card without a fee date');
 assert.equal(rowOf(s,'hkd').offCycleUsed,0);
 assert.equal(totalOf(s,'USD').offCycleUsed,250);
 assert.equal(totalOf(s,'HKD').offCycleUsed,0,'no USD amount in the HKD total');
 for(const r of s.rows){const b=rowOf(base,r.cardId);assert.equal(r.used,b.used);assert.equal(r.available,b.available);assert.equal(r.notCaptured,b.notCaptured);}
 for(const t of s.totals){const b=totalOf(base,t.currency);assert.equal(t.used,b.used);assert.equal(t.available,b.available);assert.equal(t.notCaptured,b.notCaptured);}
 assert.equal(rowOf(base,'csr').offCycleUsed,0,'no mark, zero');
});
test('#950: a four-year credit used outside the window is not counted',()=>{
 const s=walletLedgerSummary([csr],[...events,gMark('2026-05-01')],asOf);
 assert.equal(rowOf(s,'csr').offCycleUsed,0);assert.equal(totalOf(s,'USD').offCycleUsed,0);
 // 2026-08-01 is the first day of the card year, 2026-07-31 the last day of the previous one
 assert.equal(rowOf(walletLedgerSummary([csr],[gMark('2026-08-01')],asOf),'csr').offCycleUsed,120);
 assert.equal(rowOf(walletLedgerSummary([csr],[gMark('2026-07-31')],asOf),'csr').offCycleUsed,0);
});
test('#950: the assistant walletTotals carry the same offCycleUsed as the wallet summary',()=>{
 // the assistant's card-year answer leaves out a card with no fee date, so compare over the dated cards
 const dated=offCards.filter(c=>c.feeDate);
 const q=queryCreditLedger({basis:'card-year'},{cards:dated,events:offEvents,day:asOf}),wallet=walletLedgerSummary(dated,offEvents,asOf);
 assert.equal(q.walletTotals.length,wallet.totals.length);assert.equal(totalOf(wallet,'USD').offCycleUsed,130);
 for(const t of wallet.totals)assert.equal(q.walletTotals.find(x=>x.currency===t.currency).offCycleUsed,t.offCycleUsed,t.currency);
});

// #986: a Venture Rewards card with no fee date has no calendar-cycle credit, only the four-year Trusted Traveler credit (120).
// Read on 2026-12-06 with it used on 2026-03-02 it has figures: nothing periodic, 120 off-cycle.
const venture={id:'venture',name:'Venture Rewards',bank:'Capital One',region:'US',currency:'USD'};
const ventureTT=benefitProfiles.flatMap(p=>p.benefits).find(b=>b.knowledgeRuleId==='rule.capital-one-us-venture-rewards-credit-card.trusted-traveler');
const ventureMark=usedOn=>gMark(usedOn,'venture',ventureTT);
const day986='2026-12-06';
test('#986: an undated card with only a used four-year credit gets figures and joins its currency total, as the assistant does',()=>{
 const ev=[ventureMark('2026-03-02')],s=walletLedgerSummary([venture],ev,day986),r=rowOf(s,'venture');
 assert.deepEqual(r.period,{start:'2026-01-01',end:'2026-12-31'});
 assert.deepEqual([r.available,r.used,r.notCaptured,r.offCycleUsed],[0,0,0,120]);
 assert.equal(r.needsFeeDate,true);assert.equal(r.cardYearCreditsLeftOut,0);
 assert.deepEqual(s.totals,[{currency:'USD',available:0,used:0,notCaptured:0,offCycleUsed:120,cards:1}]);
 assert.deepEqual(queryCreditLedger({basis:'calendar-year'},{cards:[venture],events:ev,day:day986}).walletTotals,s.totals);
});
test('#986: a dated card adds its own figures to the same total',()=>{
 const ev=[...events,ventureMark('2026-03-02')],s=walletLedgerSummary([venture,csr],ev,day986);
 // Reserve 2026-08-01..2027-07-31: available 2030, used travel 300 + Lyft 20 = 320; not captured is read from the card alone.
 const own=rowOf(walletLedgerSummary([csr],ev,day986),'csr');
 assert.equal(own.available,2030);assert.equal(own.used,320);
 assert.deepEqual(s.totals,[{currency:'USD',available:2030,used:320,notCaptured:own.notCaptured,offCycleUsed:120,cards:2}]);
});
test('#986: no calendar-cycle credit and no used off-cycle credit in the year still means null figures and no total',()=>{
 for(const ev of [[],[ventureMark('2025-03-02')]]){
  const s=walletLedgerSummary([venture],ev,day986),r=rowOf(s,'venture');
  assert.deepEqual([r.period,r.available,r.used,r.notCaptured,r.offCycleUsed],[null,null,null,null,null]);
  assert.deepEqual(s.totals,[]);
 }
});
test('#986: the previous view counts a four-year credit used in the previous calendar year',()=>{
 const s=walletLedgerSummary([venture],[ventureMark('2025-03-02')],day986,{previous:true}),r=rowOf(s,'venture');
 assert.deepEqual(r.period,{start:'2025-01-01',end:'2025-12-31'});
 assert.equal(r.offCycleUsed,120);assert.equal(r.beforeCard,false);
 assert.deepEqual(s.totals,[{currency:'USD',available:0,used:0,notCaptured:0,offCycleUsed:120,cards:1}]);
 assert.deepEqual(walletLedgerSummary([venture],[ventureMark('2026-03-02')],day986,{previous:true}).totals,[]);
});
