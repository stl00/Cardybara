import test from 'node:test';
import assert from 'node:assert/strict';
import {creditLedger,revisionCycles} from '../src/creditLedger.js';
import {benefitProfiles,profileForCard} from '../src/benefitRules.js';
import {ruleRevisions} from '../src/knowledge.js';
// #892: a rule's later-dated revision must not hide the rule's earlier cycles. Synthetic card and marks only.
const PRODUCT='amex-us-us-morgan-stanley-platinum-card';
const card={id:'ms',name:'Morgan Stanley Platinum Card',bank:'Amex US',region:'US',currency:'USD',feeDate:{month:3,day:15},productId:PRODUCT};
const ID=`rule.${PRODUCT}.lodging`;
const lodging=benefitProfiles.find(p=>p.productId===PRODUCT).benefits.find(b=>b.knowledgeRuleId===ID);
const AFTER='2027-01-02';
const mark=(start,end)=>({id:'m1',key:JSON.stringify([card.id,ID,start,end]),status:'used',revisionId:lodging.revisionId,at:'2026-12-01T00:00:00.000Z'});
const events=[mark('2026-07-01','2026-12-31')];
const credit=rows=>rows[0].credits.find(c=>c.ruleId===ID);

test('the profile read after the 2027 revision starts carries only that revision',()=>{
 assert.equal(profileForCard(card,{asOf:AFTER}).benefits.find(b=>b.knowledgeRuleId===ID).validFrom,'2027-01-01');
});
test('previous calendar year read after the 2027 revision keeps both 2026 lodging cycles and the used mark',()=>{
 const c=credit(creditLedger([card],events,AFTER,{basis:'calendar-year',previous:true,knowledgeAsOf:AFTER}));
 assert.equal(c.cycles,2);assert.equal(c.available,600);assert.equal(c.used,300);
 // Same ledger at the shipped knowledge day, as a control.
 const base=credit(creditLedger([card],events,'2026-12-05',{basis:'calendar-year'}));
 assert.equal(base.cycles,2);assert.equal(base.used,300);
});
test('card year 2026-03-15..2027-03-14 read after the revision keeps the 2026 H2 cycle and adds 2027 H1',()=>{
 const l=creditLedger([card],events,AFTER,{basis:'card-year',knowledgeAsOf:AFTER});
 assert.deepEqual(l[0].period,{start:'2026-03-15',end:'2027-03-14'});
 // Cycles starting in the window: 2026-07-01 (used 300) and 2027-01-01 (under revision 3, 300, open).
 const c=credit(l);
 assert.equal(c.cycles,2);assert.equal(c.available,600);assert.equal(c.used,300);assert.equal(c.open,300);
});
// Synthetic revision records: only the fields the ledger reads.
const rec=(revision,from,through,terms)=>({revision,revisionId:'syn@'+revision,status:'published',evidence:{checkedAt:'2026-01-01'},validity:{effectiveFrom:from,effectiveThrough:through,enrollBy:null},terms});
const syn={knowledgeRuleId:'syn.credit',title:'x',category:'credit',period:'calendar-quarter',amount:50,currency:'USD'};
const W2026={start:'2026-01-01',end:'2026-12-31'};
test('a cycle before a revision that changed the terms is counted at the revision in force for it',()=>{
 // Rev 1: quarterly 50 (to 2026-06-30). Rev 2 from 2026-07-01: monthly 20. Hand count: Q1 + Q2 at 50 = 100; Jul-Dec 6 x 20 = 120.
 const recs=[rec(1,null,'2026-06-30',{period:'calendar-quarter',amount:50}),rec(2,'2026-07-01',null,{period:'calendar-month',amount:20})];
 const cs=revisionCycles({...syn,period:'calendar-month',amount:20,revisionId:'syn@2'},W2026,null,'2026-12-31',recs);
 assert.equal(cs.length,8);
 const per=c=>c.rule.amount;
 assert.deepEqual(cs.map(per),[50,50,20,20,20,20,20,20]);
 assert.deepEqual(cs.slice(0,2).map(c=>c.period.start),['2026-01-01','2026-04-01']);
 assert.equal(cs.reduce((n,c)=>n+per(c),0),220);
 assert.deepEqual(cs.map(c=>c.rule.revisionId),['syn@1','syn@1',...Array(6).fill('syn@2')]);
});
test('a rule whose only revision starts later has no cycles before its start',()=>{
 const recs=[rec(1,'2026-07-01',null,{period:'calendar-quarter',amount:50})];
 const cs=revisionCycles(syn,W2026,null,'2026-12-31',recs);
 assert.deepEqual(cs.map(c=>c.period.start),['2026-07-01','2026-10-01']);
 assert.equal(revisionCycles(syn,{start:'2025-01-01',end:'2025-12-31'},null,'2026-12-31',recs).length,0);
 assert.equal(revisionCycles({knowledgeRuleId:'none'},W2026,null,'2026-12-31',[]),null);
});
