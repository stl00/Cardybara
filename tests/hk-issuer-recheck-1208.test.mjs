// #1208: HK card list re-checked against the public Amex HK, HSBC HK and SC HK "all cards" pages on 2027-01-01.
import test from 'node:test';
import assert from 'node:assert/strict';
import {cardProducts,matchCardProduct} from '../src/productCatalog.js';

const ISSUER_LISTS={
 'Amex HK':['The Platinum Card','American Express Explorer Credit Card','American Express Platinum Credit Card','Blue Cash Credit Card from American Express','American Express Essential Credit Card','American Express Gold Credit Card','American Express Credit Card','American Express Peninsula Platinum Card','American Express Peninsula Gold Card','American Express Gold Card','American Express Card','American Express Corporate Card','American Express Gold Corporate Card','American Express Gold Business Card','American Express Business Card'],
 'HSBC HK':['Premier Credit Card','HSBC EveryMile Card','Red Credit Card','HSBC Visa Signature Card','easy Credit Card','Pulse Dual Currency Diamond','Visa Gold Card for Students','Visa Gold Card','UnionPay Dual Currency Card'],
 'SC HK':['Cathay Mastercard','Simply Cash Visa Card','Standard Chartered Smart Credit Card','A. Point Card'],
};

test('every card on the issuer pages matches exactly one catalogue product',()=>{
 for(const [bank,names] of Object.entries(ISSUER_LISTS))for(const name of names){
  const m=matchCardProduct({bank,region:'HK',name});
  assert.equal(m.status,'matched',`${bank}: ${name}`);
  assert.equal(m.product.checkedAt,'2027-01-01',`${bank}: ${name}`);
 }
});

test('the catalogue holds no listed-issuer HK card missing from the issuer pages, except two corporate cards',()=>{
 const extra=cardProducts.filter(p=>p.region==='HK'&&ISSUER_LISTS[p.bank]&&!p.checkedAt.startsWith('2027')).map(p=>p.id).sort();
 assert.deepEqual(extra,['amex-hk-hk-american-express-classic-corporate-card','amex-hk-hk-american-express-elite-corporate-card']);
});
