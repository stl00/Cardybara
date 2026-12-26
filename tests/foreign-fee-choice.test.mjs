// #661: a purchase in another currency is compared net of each card's recorded foreign transaction fee.
import test from 'node:test';
import assert from 'node:assert/strict';
import {chooseCard} from '../src/cardDecision.js';
import {quickChoice,choicesByCurrency,OTHER_CURRENCY} from '../src/purchaseChoice.js';
import {renderChoiceAnswer} from '../src/decisionAnswer.js';
import {cardProducts} from '../src/productCatalog.js';

// Synthetic wallet of public products. The fee rules were checked on 2026-11-26, so the wallet day is not earlier.
const DAY='2026-11-26';
const card=id=>{const p=cardProducts.find(p=>p.id===id);assert.ok(p,id);return {id:'t-'+id,productId:id,name:p.name,bank:p.bank,region:p.region,currency:'USD'};};
const WITH_FEE=card('chase-us-ink-business-cash-credit-card'),NO_FEE=card('chase-us-chase-freedom-flex-credit-card'),UNRECORDED=card('citi-us-citi-double-cash-card');
const pick=(args,cards)=>chooseCard(args,{cards,day:DAY});
const row=(r,c)=>r.rows.find(x=>x.card===c.name);
const eur={category:'other',amount:100,currency:'EUR'};

test('with equal earn rates the card without a foreign transaction fee wins, and the other row shows its fee',()=>{
 for(const cards of [[WITH_FEE,NO_FEE],[NO_FEE,WITH_FEE]]){
  const r=pick(eur,cards);
  assert.equal(row(r,WITH_FEE).earn.rate,row(r,NO_FEE).earn.rate);
  assert.equal(r.choice.card,NO_FEE.name);assert.equal(r.rows[0].card,NO_FEE.name);
  assert.equal(r.choice.foreignFee.rate,0);
  const fee=row(r,WITH_FEE);
  assert.equal(fee.foreignFee.status,'recorded');assert.equal(fee.foreignFee.rate,3);assert.equal(fee.foreignFee.applies,'yes');
  assert.equal(fee.netPercentAfterForeignFee,fee.earn.rate-3);
  assert.ok(!r.rows.some(x=>x.reasons.includes('foreign-fee-unknown')));
  assert.ok(!r.couldChange.some(c=>c.kind==='foreign-fee-unknown'));
  assert.match(r.foreignFeeNote,/unknown and not zero/);
 }
});
test('a card with no fee rule stays unknown and is not treated as zero',()=>{
 const r=pick(eur,[UNRECORDED,NO_FEE]);
 const unknown=row(r,UNRECORDED);
 assert.deepEqual(unknown.foreignFee,{status:'unknown'});assert.equal(unknown.netPercentAfterForeignFee,undefined);
 assert.ok(unknown.reasons.includes('foreign-fee-unknown'));
 // It earns more before fees, yet is not ranked as if its fee were zero; the answer says it could change the choice.
 assert.ok(unknown.earn.rate>row(r,NO_FEE).earn.rate);
 assert.equal(r.choice.card,NO_FEE.name);
 assert.ok(r.couldChange.some(c=>c.kind==='foreign-fee-unknown'&&c.card===UNRECORDED.name));
 // Against a card known to cost more than it returns, the unknown one comes first and is said to be unknown.
 const costly=pick(eur,[WITH_FEE,UNRECORDED]);
 assert.equal(costly.choice.card,UNRECORDED.name);assert.ok(costly.choice.reasons.includes('foreign-fee-unknown'));
});
test('a purchase in the billing currency is untouched, and abroad in it a fee is not assumed charged',()=>{
 const home=pick({...eur,currency:'USD'},[WITH_FEE,NO_FEE]);
 assert.ok(home.rows.every(x=>x.foreignFee===undefined));assert.equal(home.foreignFeeNote,undefined);
 const abroad=pick({...eur,currency:'USD',country:'FR'},[WITH_FEE,NO_FEE]);
 assert.equal(abroad.choice.card,NO_FEE.name);
 assert.equal(row(abroad,WITH_FEE).foreignFee.applies,'unconfirmed');assert.equal(row(abroad,WITH_FEE).netPercentAfterForeignFee,undefined);
 assert.ok(row(abroad,WITH_FEE).reasons.includes('foreign-fee-may-apply'));
 const noCurrency=pick({category:'other',country:'FR'},[WITH_FEE,NO_FEE]);
 assert.equal(row(noCurrency,WITH_FEE).foreignFee.applies,'yes');assert.ok(row(noCurrency,WITH_FEE).reasons.includes('foreign-currency-assumed'));
});
test('before the fee was checked it is unknown',()=>{
 const r=chooseCard(eur,{cards:[WITH_FEE,NO_FEE],day:'2026-11-05'});
 assert.ok(r.rows.every(x=>x.foreignFee.status==='unknown'));
});
test('the wallet entry and the code-written answer state the fee',()=>{
 const wallet=quickChoice(eur,{cards:[WITH_FEE,NO_FEE],day:DAY});
 assert.equal(wallet.card,NO_FEE.name);assert.equal(wallet.foreignFee.rate,0);
 assert.equal(wallet.others[0].foreignFee.rate,3);assert.equal(wallet.others[0].percent,wallet.others[0].rate-3);
 const only=pick(eur,[WITH_FEE]);
 assert.match(renderChoiceAnswer(only,'Which card?'),/charges a 3% foreign transaction fee\. After the fee that is about -2% of spend\./);
 assert.match(renderChoiceAnswer(only,'刷哪张卡？'),/外币手续费为 3%。扣除后约为消费的 -2%。/);
 assert.match(renderChoiceAnswer(pick(eur,[NO_FEE]),'Which card?'),/no foreign transaction fee/);
});

// Owner 2026-12-25: no currency to choose; cards billed in another currency compete net of their own fee.
const LATER='2026-12-25',priced=(id,currency)=>({...card(id),currency});
const HK=priced('hsbc-hk-hk-red-credit-card','HKD'),HK_BASE=priced('mox-hk-mox-credit','HKD');
test('a card billed in another currency competes net of its fee, in money and in rate',()=>{
 for(const amount of [undefined,1000]){
  const r=chooseCard({category:'online-retail',currency:'USD',...(amount?{amount}:{})},{cards:[NO_FEE,HK],day:LATER,marketDefaults:true});
  const hk=row(r,HK);assert.ok(hk,'compared, not set aside');assert.deepEqual(r.otherCurrencyCards,[]);
  assert.equal(hk.foreignFee.applies,'yes');assert.ok(hk.foreignFee.rate>0);
  const net=hk.netPercentAfterForeignFee;assert.ok(net<(hk.earn.isCash?hk.earn.rate:hk.percentAtPointValue??Infinity));
  if(amount)assert.equal(hk.valueAfterForeignFee,Math.round(net*amount)/100);
  const home=row(r,NO_FEE).earn.rate,homeWins=r.choice.card===NO_FEE.name;assert.equal(homeWins,home>=net,`home ${home} against net ${net}`);
 }
});
test('a US card with no foreign fee can win a purchase in HKD; one with a 3% fee cannot',()=>{
 const run=us=>chooseCard({category:'other',currency:'HKD',amount:1000},{cards:[us,HK_BASE],day:LATER});
 assert.ok(row(run(NO_FEE),NO_FEE));assert.equal(row(run(NO_FEE),NO_FEE).foreignFee.rate,0);
 const costly=run(WITH_FEE);assert.notEqual(costly.choice.card,WITH_FEE.name);assert.ok(row(costly,WITH_FEE).valueAfterForeignFee<0);
});
test('beside home cards, a foreign card with an unrecorded fee is still not compared',()=>{
 const r=chooseCard({category:'other',currency:'HKD'},{cards:[UNRECORDED,HK_BASE],day:LATER});
 assert.equal(row(r,UNRECORDED),undefined);assert.deepEqual(r.otherCurrencyCards.map(c=>c.card),[UNRECORDED.name]);
});
test('the wallet entry says which card to use in any other currency, avoiding the 3% fee',()=>{
 const w=choicesByCurrency({category:'other',amount:100},{cards:[WITH_FEE,NO_FEE],day:LATER});
 assert.equal(w.currency,'USD');assert.deepEqual(w.elsewhere.map(e=>e.currency),[OTHER_CURRENCY]);
 assert.equal(w.elsewhere[0].choice.card,NO_FEE.name);assert.equal(w.elsewhere[0].choice.foreignFee.rate,0);
});
test('a category limited to the US does not count when paid in another currency with no country given',()=>{
 const gold=card('amex-us-us-american-express-gold-card'),rate=currency=>chooseCard({category:'supermarket',currency},{cards:[gold],day:LATER}).rows[0]?.earn.rate;
 assert.equal(rate('USD'),4);assert.notEqual(rate('HKD'),4);
});
test('a foreign card\'s spend cap is counted: past it only the after-cap rate, so a large amount goes elsewhere',()=>{
 const run=(amount,cards=[NO_FEE,HK],currency='USD')=>chooseCard({category:'online-retail',currency,amount},{cards,day:LATER});
 assert.equal(run(100).choice.card,HK.name);assert.equal(run(100).choice.value,2.05);
 for(const amount of [3000,10000]){
  const r=run(amount),hk=row(r,HK);assert.equal(r.choice.card,NO_FEE.name,String(amount));
  assert.ok(hk.valueAfterForeignFee<0);assert.ok(hk.earn.capExceeded);assert.ok(hk.reasons.includes('cap-exceeded'));
  assert.equal(hk.netPercentAfterForeignFee,Math.round(hk.valueAfterForeignFee/amount*10000)/100);
  assert.equal(quickChoice({category:'online-retail',currency:'USD',amount},{cards:[NO_FEE,HK],day:LATER}).others[0].percent,hk.netPercentAfterForeignFee);
 }
 // The percent is not worked back from cents.
 for(const amount of [1,5,10,15])assert.equal(row(run(amount),HK).netPercentAfterForeignFee,2.05);
 // CAD has no fixed rate: far below the cap the full rate counts, far above it does not, and 0% is never made up.
 const ca=priced('amex-ca-ca-platinum-card','CAD'),gold=card('amex-us-us-american-express-gold-card');
 const cad=amount=>row(chooseCard({category:'dining',currency:'CAD',amount},{cards:[ca,gold],day:LATER}),gold);
 assert.equal(cad(100).valueAfterForeignFee,6);assert.equal(cad(100).earn.capExceeded,false);
 assert.ok(cad(1000000).netPercentAfterForeignFee<6);assert.ok(cad(1000000).earn.capExceeded);
});
test('with no currency given, each option says its fee and what is left after it',()=>{
 const r=chooseCard({category:'online-retail'},{cards:[NO_FEE,HK],day:LATER}),usd=r.choice.options.find(o=>o.currency==='USD');
 assert.equal(usd.card,HK.name);assert.equal(usd.foreignFee.rate,1.95);assert.equal(usd.netPercentAfterForeignFee,2.05);
 assert.match(r.foreignFeeNote,/unknown and not zero/);assert.match(renderChoiceAnswer(r,'刷哪张卡？'),/USD: Red Credit Card.*1\.95%.*2\.05%/);
});
