import test from 'node:test';
import assert from 'node:assert/strict';
import {walletLedgerSummary} from '../src/walletLedger.js';
import {creditLedger} from '../src/creditLedger.js';
import {benefitProfiles} from '../src/benefitRules.js';
// #951: previous-period wallet summary. Synthetic wallet read on 2027-01-10: two USD cards with different made-up fee dates
// (Platinum Mar 15, Reserve Aug 1), one USD card without a fee date, one HKD-booked card (fee date Jun 1), and a Platinum
// opened during the current card year (fee date Dec 1 2026, first card year starts 2026-12-01). Marks are made up.
const asOf='2027-01-10';
const plat={id:'plat',name:'The Platinum Card',bank:'Amex US',region:'US',currency:'USD',feeDate:{month:3,day:15}};
const csr={id:'csr',name:'Sapphire Reserve',bank:'Chase',region:'US',currency:'USD',feeDate:{month:8,day:1}};
const hkd={...plat,id:'hkd',currency:'HKD',feeDate:{month:6,day:1}};
const bare={...plat,id:'bare',feeDate:undefined};
const fresh={...plat,id:'fresh',feeDate:{month:12,day:1,year:2026}};
const rule=(card,id)=>{const p=benefitProfiles.find(p=>p.benefits.some(b=>b.knowledgeRuleId.endsWith('.'+id)&&b.knowledgeRuleId.includes(card.name==='Sapphire Reserve'?'chase-us-sapphire-reserve.':'amex-us-us-the-platinum-card.')));return p.benefits.find(b=>b.knowledgeRuleId.endsWith('.'+id));};
let n=0;
const mark=(card,id,start,end)=>{const b=rule(card,id);return {id:'e'+(++n),key:JSON.stringify([card.id,b.knowledgeRuleId,start,end]),status:'used',revisionId:b.revisionId,at:'2027-01-05T00:00:00.000Z'};};
const events=[
 // Platinum previous card year 2025-03-15..2026-03-14: Uber Cash Apr + May 2025 (2 x 15) and Resy Q2 2025 (100) = 130
 mark(plat,'uber-cash','2025-04-01','2025-04-30'),mark(plat,'uber-cash','2025-05-01','2025-05-31'),mark(plat,'resy','2025-04-01','2025-06-30'),
 // a mark in the current card year must not leak into the previous view
 mark(plat,'uber-cash','2026-04-01','2026-04-30'),
 // Reserve previous card year 2025-08-01..2026-07-31: Lyft Sep + Oct 2025 (2 x 10) = 20
 mark(csr,'lyft','2025-09-01','2025-09-30'),mark(csr,'lyft','2025-10-01','2025-10-31'),
 // HKD card previous card year 2025-06-01..2026-05-31: Uber Cash June 2025 = 15
 mark(hkd,'uber-cash','2025-06-01','2025-06-30')
];
const cards=[plat,csr,hkd,bare,fresh];
const rowOf=(s,id)=>s.rows.find(r=>r.cardId===id);
const totalOf=(s,c)=>s.totals.find(t=>t.currency===c);
const cents=x=>Math.round(x*100)/100;
const prev=walletLedgerSummary(cards,events,asOf,{previous:true});

test('previous view: each dated card uses its previous card year, hand-checked used amounts',()=>{
 assert.deepEqual(rowOf(prev,'plat').period,{start:'2025-03-15',end:'2026-03-14'});
 assert.equal(rowOf(prev,'plat').used,130);
 assert.deepEqual(rowOf(prev,'csr').period,{start:'2025-08-01',end:'2026-07-31'});
 assert.equal(rowOf(prev,'csr').used,20);
 assert.deepEqual(rowOf(prev,'hkd').period,{start:'2025-06-01',end:'2026-05-31'});
 assert.equal(rowOf(prev,'hkd').used,15);
 for(const id of ['plat','csr','hkd']){const r=rowOf(prev,id),l=creditLedger(cards.filter(c=>c.id===id),events,asOf,{basis:'card-year',previous:true})[0];
  assert.equal(r.basis,'card-year');assert.equal(r.needsFeeDate,false);assert.equal(r.beforeCard,false);
  assert.equal(r.available,l.available);assert.equal(r.notCaptured,l.notCaptured);
  assert.equal(l.open,0,'a previous period has nothing open');
  assert.equal(cents(r.available-r.used-r.notCaptured),0,'every ended cycle is used or not captured');}
});
test('previous view: the card without a fee date uses the previous calendar year and keeps the fee-date flag',()=>{
 const b=rowOf(prev,'bare'),l=creditLedger([bare],events,asOf,{basis:'calendar-year',previous:true})[0];
 assert.equal(b.basis,'calendar-year');assert.equal(b.needsFeeDate,true);
 assert.deepEqual(b.period,{start:'2026-01-01',end:'2026-12-31'});
 assert.equal(b.available,l.available);assert.ok(b.available>0);assert.equal(b.used,0);
});
test('previous view: a card opened in the current card year has the before-card flag, null figures and joins no total',()=>{
 const f=rowOf(prev,'fresh');
 assert.equal(f.beforeCard,true);assert.equal(f.period,null);
 for(const k of ['available','used','notCaptured','offCycleUsed'])assert.equal(f[k],null);
 assert.equal(totalOf(prev,'USD').cards,3,'plat, csr and bare');
 const without=walletLedgerSummary(cards.filter(c=>c!==fresh),events,asOf,{previous:true});
 assert.deepEqual(prev.totals,without.totals);
});
test('previous view: per-currency totals are sums of the rows and currencies stay apart',()=>{
 const usd=totalOf(prev,'USD'),rows=['plat','csr','bare'].map(id=>rowOf(prev,id));
 assert.equal(usd.used,150,'130 + 20 + 0');
 assert.equal(usd.available,cents(rows.reduce((a,r)=>a+r.available,0)));
 assert.equal(usd.notCaptured,cents(rows.reduce((a,r)=>a+r.notCaptured,0)));
 const h=totalOf(prev,'HKD'),hr=rowOf(prev,'hkd');
 assert.equal(h.cards,1);assert.equal(h.used,15);assert.equal(h.available,hr.available);
 assert.deepEqual(prev.totals.map(t=>t.currency).sort(),['HKD','USD']);
});
test('the default call is unchanged by the option: omitted and previous:false equal, no beforeCard key',()=>{
 const d=walletLedgerSummary(cards,events,asOf);
 assert.deepEqual(walletLedgerSummary(cards,events,asOf,{previous:false}),d);
 assert.deepEqual(walletLedgerSummary(cards,events,asOf,{}),d);
 assert.ok(d.rows.every(r=>!('beforeCard' in r)));
 assert.deepEqual(rowOf(d,'plat').period,{start:'2026-03-15',end:'2027-03-14'});
 assert.deepEqual(rowOf(d,'bare').period,{start:'2027-01-01',end:'2027-12-31'});
});
