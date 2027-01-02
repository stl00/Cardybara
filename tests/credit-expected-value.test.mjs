// stl00/Cardybara#1248: face vs personal value per card. Synthetic cards and values only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {benefitProfiles} from '../src/benefitRules.js';
import {cardProducts} from '../src/productCatalog.js';
import {newWalletCard} from '../src/walletRegistry.js';
import {yearlyFace,creditYearView,setExpectedValue,expectedKey,loadExpectedValues,saveExpectedValues,EXPECTED_VALUE_KEY} from '../src/creditExpectedValue.js';
const DAY='2026-12-20';
const card=productId=>({...newWalletCard({bank:cardProducts.find(x=>x.id===productId).bank,name:'Synthetic card',tail:'0000'},'manual-1'),productId,currency:'USD'});
test('yearly face uses the schedule, so the December Uber Cash bonus counts',()=>{
 assert.equal(yearlyFace({monthlyAmounts:[...Array(11).fill(15),35]}),200);
 assert.equal(yearlyFace({amount:50,period:'calendar-quarter'}),200);
 assert.equal(yearlyFace({amount:50,period:'calendar-quarter',quantity:2}),400);
 assert.equal(yearlyFace({amount:50,period:null}),null);
 assert.equal(yearlyFace({amount:50,period:'account-anniversary'}),null);
});
test('the Platinum card year view sums face and personal value; unvalued is never zero',()=>{
 const platinum=benefitProfiles.find(p=>p.productId.includes('amex')&&p.benefits.some(b=>b.knowledgeRuleId==='rule.amex-us-us-the-platinum-card.uber-cash'));
 assert.ok(platinum);
 const c=card(platinum.productId),blank=creditYearView(c,{},DAY);
 const uber=blank.rows.find(r=>r.ruleId==='rule.amex-us-us-the-platinum-card.uber-cash');
 assert.equal(uber.face,200);assert.equal(uber.personal,null);
 assert.equal(blank.personal,null);assert.equal(blank.valued,0);assert.equal(blank.unvalued,blank.rows.length);
 assert.equal(blank.face,Math.round(blank.rows.reduce((a,r)=>a+r.face,0)*100)/100);
 let map=setExpectedValue({},c.id,uber.ruleId,120);
 const one=creditYearView(c,map,DAY);
 assert.equal(one.personal,120);assert.equal(one.valued,1);assert.equal(one.unvalued,blank.rows.length-1);assert.equal(one.face,blank.face);
 // an explicit 0 is a value ("worth nothing to me"); a value above face is capped at face
 assert.equal(creditYearView(c,setExpectedValue({},c.id,uber.ruleId,0),DAY).personal,0);
 assert.equal(creditYearView(c,setExpectedValue({},c.id,uber.ruleId,999),DAY).personal,200);
 // clearing the field returns to unvalued
 map=setExpectedValue(map,c.id,uber.ruleId,null);
 assert.deepEqual(map,{});assert.equal(creditYearView(c,map,DAY).personal,null);
});
test('values are kept per card and survive a reload; bad storage reads as empty',()=>{
 const store=new Map(),storage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)};
 const map=setExpectedValue(setExpectedValue({},'a','r',10),'b','r',20);
 assert.ok(saveExpectedValues(map,storage));
 assert.deepEqual(loadExpectedValues(storage),{[expectedKey('a','r')]:10,[expectedKey('b','r')]:20});
 store.set(EXPECTED_VALUE_KEY,'not json');assert.deepEqual(loadExpectedValues(storage),{});
 store.set(EXPECTED_VALUE_KEY,JSON.stringify({x:-1,y:'z',z:5}));assert.deepEqual(loadExpectedValues(storage),{z:5});
});
test('a credit that depends on a pick says so on the row (three languages)',async()=>{
 const {factText}=await import('../src/creditFacts.js'),{translations}=await import('../src/i18n/index.js');
 const row={requiresChoice:{what:'airline',frequency:'unknown'}};
 assert.equal(factText(row,s=>s,{cycle:null}),'取决于你选定的航空公司');
 for(const lang of ['en-US','zh-TW'])for(const k of ['取决于你选定的航空公司','取决于你选定的商户','取决于你选定的类别','取决于你的选择'])assert.ok(translations[lang][k],lang+k);
});
