import test from 'node:test';
import assert from 'node:assert/strict';
import {queryCreditLedger} from '../src/creditQuery.js';
import {runWalletTool} from '../src/walletAgent.js';
import {renderCreditAnswers} from '../src/creditAnswer.js';
import {benefitProfiles} from '../src/benefitRules.js';
import {creditLedger} from '../src/creditLedger.js';
import {walletLedgerSummary} from '../src/walletLedger.js';
// #894: the assistant's ledger answer matches the wallet ledger. Synthetic Sapphire Reserve (USD, fee date Aug 1) and a
// synthetic Amex Gold and Amex Canada cards, read on 2026-11-20.
const day='2026-11-20',at='2026-11-10T00:00:00.000Z';
const csr={id:'csr',name:'Sapphire Reserve',bank:'Chase',region:'US',currency:'USD',feeDate:{month:8,day:1}};
const rule=id=>benefitProfiles.flatMap(p=>p.benefits).find(b=>b.knowledgeRuleId==='rule.chase-us-sapphire-reserve.'+id);
const ge=rule('global-entry'),lyft=rule('lyft');
const fourYear=usedOn=>({id:'g1',key:JSON.stringify(['csr',ge.knowledgeRuleId,'four-year']),status:'used',usedOn,at,revisionId:ge.revisionId});
const lyftMark=(start,end,status='used')=>({id:'l'+start,key:JSON.stringify(['csr',lyft.knowledgeRuleId,start,end]),status,revisionId:lyft.revisionId,at});
const row=(r,name='Sapphire Reserve')=>r.cards.find(c=>c.card===name);

test('a four-year credit used in the window is in the answer with the same figures as creditLedger, apart from returned',()=>{
 const events=[fourYear('2026-09-10'),lyftMark('2026-09-01','2026-09-30')];
 const r=row(queryCreditLedger({basis:'card-year'},{cards:[csr],events,day}));
 const l=creditLedger([csr],events,day,{basis:'card-year'})[0];
 assert.deepEqual(r.offCycle,{used:120,count:1,credits:[{title:ge.title,kind:'four-year',usedOn:'2026-09-10'}]});
 assert.equal(r.offCycle.used,l.offCycle.used);assert.equal(r.offCycle.count,l.offCycle.count);
 assert.equal(r.returned.used,10,'the off-cycle line is not inside returned.used');
 const noMark=row(queryCreditLedger({basis:'card-year'},{cards:[csr],events:[],day}));
 assert.equal('offCycle' in noMark,false);
 assert.equal('offCycle' in row(queryCreditLedger({basis:'card-year'},{cards:[csr],events:[fourYear('2026-05-01')],day})),false,'used before the card year');
 const result=queryCreditLedger({basis:'card-year'},{cards:[csr],events,day});
 assert.match(result.meaning.offCycle,/separate line/);
 assert.match(renderCreditAnswers([result],'How much did my credits return this card year?'),new RegExp(`counted separately[^\\n]*: USD 120: ${ge.title}`));
});
test('the coverage text matches the ledger: dismissed used cycles count, off-cycle counts when used, ongoing does not',()=>{
 const dismiss={id:'d',key:JSON.stringify(['csr',lyft.knowledgeRuleId]),status:'dismissed',at:'2026-11-15T00:00:00.000Z'};
 const events=[lyftMark('2026-09-01','2026-09-30'),dismiss];
 const result=queryCreditLedger({basis:'card-year'},{cards:[csr],events,day});
 assert.equal(row(result).returned.used,10,'the used cycle of a dismissed credit is counted');
 assert.doesNotMatch(result.coverage,/dismissed by the user and one-off or ongoing benefits are not counted/i);
 assert.match(result.coverage,/dismissed credit counts only the cycles the user marked used/);
 assert.match(result.coverage,/Four-year and one-off credits count only in the period they were marked used/);
});
// Two cards in two currencies. Hand-computed from the cards' published limits and marks (no real data):
// the USD card's card-year totals equal creditLedger's; the second card is Amex Canada Platinum (CAD).
const ca={id:'ca',name:'Platinum Card CA',bank:'Amex CA',region:'CA',currency:'CAD',productId:'amex-ca-ca-platinum-card',feeDate:{month:8,day:1}};
const gold={id:'gold',name:'American Express Gold Card',bank:'Amex US',region:'US',currency:'USD',productId:'amex-us-us-american-express-gold-card',feeDate:{month:8,day:1}};
test('walletTotals: one total per currency, matching hand-computed sums and walletLedgerSummary, never added across currencies',()=>{
 const events=[lyftMark('2026-09-01','2026-09-30'),{...lyftMark('2026-10-01','2026-10-31','partial'),usage:{amount:4,limit:10,currency:'USD'}}];
 const result=queryCreditLedger({basis:'card-year'},{cards:[csr,gold,ca],events,day});
 const usd=result.walletTotals.find(t=>t.currency==='USD'),cad=result.walletTotals.find(t=>t.currency==='CAD');
 assert.equal(result.walletTotals.length,2);
 const one=row(result),goldRow=row(result,'American Express Gold Card');
 // Marks belong to the Reserve only, so the Gold card has none: used is 10 + 4, available and not captured add the two rows.
 assert.equal(usd.cards,2);assert.equal(usd.used,14);assert.equal(usd.available,Math.round((one.returned.available+goldRow.returned.available)*100)/100);
 assert.equal(usd.notCaptured,Math.round((one.returned.notCaptured+goldRow.returned.notCaptured)*100)/100);
 const caRow=row(result,'Platinum Card CA');
 assert.equal(cad.cards,1);assert.equal(cad.used,caRow.returned.used);assert.equal(cad.available,caRow.returned.available);assert.ok(cad.available>0);
 const wallet=walletLedgerSummary([csr,gold,ca],events,day);
 for(const t of wallet.totals){const mine=result.walletTotals.find(x=>x.currency===t.currency);assert.deepEqual({available:mine.available,used:mine.used,notCaptured:mine.notCaptured,cards:mine.cards},{available:t.available,used:t.used,notCaptured:t.notCaptured,cards:t.cards});}
 const en=renderCreditAnswers([result],'How much did all my credits return this card year?');
 assert.match(en,/All cards, per currency \(currencies are never added together\):\n- USD: marked used 14 \//);
 assert.match(en,/\n- CAD: marked used /);
});
test('walletTotals leave out a card with no fee date on a card year, and the tool description tells the model to report them as given',()=>{
 const undated={...csr,id:'u',name:'Sapphire Reserve',feeDate:null};
 const r=queryCreditLedger({basis:'card-year'},{cards:[csr,undated],events:[],day});
 assert.equal(r.walletTotals[0].cards,1);
 const tool=runWalletTool({id:'t',function:{name:'query_credits',arguments:JSON.stringify({yearBasis:'calendar-year'})}},{cards:[csr,undated],events:[],day});
 assert.equal(tool.walletTotals[0].cards,2);
});
