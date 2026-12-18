// Card offers in the synced wallet (stl00/Cardybara#1121): per bank and card, the later complete read replaces the list,
// a partial read never deletes, nothing from the bank page travels, and an older build reads the new version without
// writing. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {OFFER_READINGS_KEY,MAX_OFFERS_PER_CARD,MAX_OFFER_ROWS,cleanOfferReadings,mergeOfferReadings,readOfferReadings,storeCollectorOffers,removeOfferReadings,emptyOfferReadings} from '../src/offerReadings.js';
import {readWalletDocument,writeWalletDocument,replaceWalletDocument,migrateWalletDocument,isNewerWalletDocument,WALLET_FORMAT_VERSION,DOCUMENT_STORAGE,DEVICE_ONLY} from '../src/walletDocument.js';
import {mergeWalletDocuments} from '../src/walletSync.js';
import {validWalletDocument,WALLET_SECTIONS} from '../gateway/src/walletSchema.js';
import {assertWalletBody} from './helpers/account-body.mjs';
import {checkAccountBody} from '../scripts/check-web.mjs';
import {validateRead} from '../extension-next/protocol.js';

const T1='2030-12-01T10:00:00Z',T2='2030-12-02T10:00:00Z',T3='2030-12-03T10:00:00Z';
const memory=()=>{const m=new Map();return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)};};
const ledgers={readBenefitEvents:async()=>[],readCostEvents:async()=>[],importBenefitEvents:async()=>{},importCostEvents:async()=>{}};
const offer=(merchant,extra={})=>({merchant,valueText:'5% back',endDate:'2031-01-31',status:'available',...extra});
const read=(complete,readAt,...offers)=>({bank:'Amex US',card:'amex-1',readAt,complete,offers});
const merchants=(storage,card='amex-1')=>readOfferReadings(storage).cards.find(e=>e.card===card)?.offers.map(o=>o.merchant);

test('a complete read replaces the card list; a partial read adds and never deletes',()=>{
 const s=memory();
 storeCollectorOffers(s,read(true,T1,offer('Shop A'),offer('Shop B',{status:'added'})));
 assert.deepEqual(merchants(s),['Shop A','Shop B']);
 storeCollectorOffers(s,read(false,T2,offer('Shop C')));
 assert.deepEqual(merchants(s),['Shop A','Shop B','Shop C'],'a partial read only adds');
 storeCollectorOffers(s,read(false,T3,offer('Shop A',{valueText:'8% back'})));
 assert.equal(readOfferReadings(s).cards[0].offers.find(o=>o.merchant==='Shop A'&&o.valueText==='8% back').readAt,T3);
 storeCollectorOffers(s,read(true,T3,offer('Shop D')));
 assert.deepEqual(merchants(s),['Shop D'],'the next complete read replaces everything it read before');
 storeCollectorOffers(s,read(true,'2030-12-04T10:00:00Z'));
 assert.deepEqual(merchants(s),[],'a complete read that finds none is an answer, and empties the list');
 storeCollectorOffers(s,read(false,'2030-12-05T10:00:00Z'));
 assert.deepEqual(merchants(s),[],'a partial read with nothing in it changes nothing');
});

test('the later complete read wins in a merge, whichever device took it; rows from a later partial read survive',()=>{
 const A=memory(),B=memory();
 storeCollectorOffers(A,read(true,T1,offer('Old')));
 storeCollectorOffers(B,read(true,T2,offer('New')));
 storeCollectorOffers(A,read(false,T3,offer('Partial')));
 const ab=mergeOfferReadings(readOfferReadings(A),readOfferReadings(B)),ba=mergeOfferReadings(readOfferReadings(B),readOfferReadings(A));
 assert.deepEqual(ab,ba,'order does not matter');
 assert.deepEqual(ab.cards[0].offers.map(o=>o.merchant),['New','Partial'],'Old went with the earlier complete read');
 assert.deepEqual(mergeOfferReadings(ab,ab),ab,'idempotent');
 // A removed card's offers go; a folded card's follow it.
 assert.deepEqual(mergeOfferReadings(ab,emptyOfferReadings(),id=>id==='amex-1'?null:id).cards,[]);
 assert.equal(mergeOfferReadings(ab,emptyOfferReadings(),()=>'amex-2').cards[0].card,'amex-2');
});

test('page content, unknown keys and malformed rows are dropped on the way in and on the way out',()=>{
 const dirty={...offer('Shop A'),readAt:T1,source:'account-offers',evidence:'SYNTHETIC PAGE TEXT',page:'https://example.test/',html:'<b>'};
 const bad=[{merchant:''},{merchant:'<b>x</b>'},{merchant:'x'.repeat(81)},{merchant:'Card 1234 5678 9012'},{valueText:''},{valueText:'y'.repeat(61)},{endDate:'Jan 31'},{endDate:'2031-02-30'},{status:'enrolled'},{readAt:'yesterday'},{source:'https://example.test/'}]
  .map(x=>({...offer('Shop B'),readAt:T1,source:'account-offers',...x}));
 const {evidence,page,html,...want}=dirty;
 const out=cleanOfferReadings({schema:1,cards:[{bank:'Amex US',card:'amex-1',readAt:T1,offers:[dirty,...bad,null,'x'],extra:1},{bank:'<x>',card:'c',readAt:T1,offers:[]},{bank:'Chase',card:'../x',readAt:T1,offers:[]}]});
 assert.deepEqual(out,{schema:1,cards:[{bank:'Amex US',card:'amex-1',readAt:T1,offers:[want]}]});
 assert.deepEqual(cleanOfferReadings({schema:2,cards:[]}),emptyOfferReadings());
 assert.deepEqual(cleanOfferReadings(null),emptyOfferReadings());
 const many=Array.from({length:MAX_OFFERS_PER_CARD+10},(_,i)=>({...want,merchant:'Shop '+String(i).padStart(3,'0')}));
 assert.equal(cleanOfferReadings({schema:1,cards:[{bank:'Amex US',card:'amex-1',readAt:T1,offers:many}]}).cards[0].offers.length,MAX_OFFERS_PER_CARD);
});

test('offers round-trip through the wallet document, the gateway schema and the account-boundary check',async()=>{
 const A=memory(),B=memory();
 storeCollectorOffers(A,read(true,T1,offer('Shop A'),offer('Shop B',{endDate:null,status:'added'})));
 const doc=await readWalletDocument({storage:A,...ledgers});
 assert.equal(doc.formatVersion,WALLET_FORMAT_VERSION);
 assert.equal(doc.offerReadings.cards[0].offers.length,2);
 assert.ok(!/SYNTHETIC PAGE|example\.test|evidence/.test(JSON.stringify(doc)));
 assert.equal(validWalletDocument(JSON.parse(JSON.stringify(doc))),true,'the gateway schema takes the section');
 assert.equal(WALLET_SECTIONS.offerReadings,'object','the gateway allow-list names it');
 assertWalletBody({document:doc});
 await writeWalletDocument(JSON.parse(JSON.stringify(doc)),{storage:B,...ledgers});
 assert.deepEqual(readOfferReadings(B),doc.offerReadings);
 const C=memory();storeCollectorOffers(C,read(true,T1,offer('Stale')));
 await replaceWalletDocument(JSON.parse(JSON.stringify(doc)),{storage:C,...ledgers});
 assert.deepEqual(readOfferReadings(C),doc.offerReadings,'sync replaces the device copy');
 assert.ok(DOCUMENT_STORAGE[OFFER_READINGS_KEY].startsWith('offerReadings'));
 assert.ok(!(OFFER_READINGS_KEY in DEVICE_ONLY));
 // The top-level `offers` snapshot array is a different thing and keeps its place.
 assert.equal(validWalletDocument({...doc,offers:[]}),true);
});

test('the account-boundary check refuses an offer row that carries more than the allow-list',async()=>{
 const A=memory();storeCollectorOffers(A,read(true,T1,offer('Shop A')));
 const doc=JSON.parse(JSON.stringify(await readWalletDocument({storage:A,...ledgers})));
 assert.deepEqual(checkAccountBody({document:doc}),[]);
 for(const mutate of [d=>{d.offerReadings.cards[0].offers[0].pageText='x';},d=>{d.offerReadings.cards[0].offers[0].merchant='<b>x</b>';},d=>{d.offerReadings.cards[0].url='https://example.test/';},d=>{d.offerReadings.extra=1;}]){
  const d=JSON.parse(JSON.stringify(doc));mutate(d);
  assert.ok(checkAccountBody({document:d}).length>0);
 }
});

test('sync merges offers by card and a removed card takes its offers along',async()=>{
 const A=memory(),B=memory();
 storeCollectorOffers(A,read(true,T1,offer('Old')));
 storeCollectorOffers(B,read(true,T2,offer('New')));
 const local=await readWalletDocument({storage:A,...ledgers}),remote=await readWalletDocument({storage:B,...ledgers});
 const merged=mergeWalletDocuments({base:null,local,remote,localNewer:true});
 assert.deepEqual(merged.offerReadings.cards[0].offers.map(o=>o.merchant),['New']);
 assert.deepEqual(mergeWalletDocuments({base:merged,local:merged,remote,localNewer:true}).offerReadings,merged.offerReadings);
 const gone=mergeWalletDocuments({base:null,localNewer:true,local,remote:{...remote,walletCards:{cards:[],removed:[{id:'amex-1',bank:'Amex US',tail:'1111'}]}}});
 assert.deepEqual(gone.offerReadings.cards,[]);
});

test('removing a card removes its offers',()=>{
 const s=memory();
 storeCollectorOffers(s,read(true,T1,offer('Shop A')));
 storeCollectorOffers(s,{...read(true,T1,offer('Shop B')),bank:'Chase',card:'chase-1'});
 removeOfferReadings(s,'amex-1');
 assert.deepEqual(readOfferReadings(s).cards.map(e=>e.card),['chase-1']);
});

test('format 11: a version 10 document upgrades with an empty offers section; an older build reads a version 11 copy without writing',()=>{
 assert.ok(WALLET_FORMAT_VERSION>=11);
 const v10={formatVersion:10,favorites:['a'],bankReadings:{schema:1,banks:{}},offers:[],cards:[]};
 const doc=migrateWalletDocument(v10);
 assert.equal(doc.formatVersion,WALLET_FORMAT_VERSION);
 assert.deepEqual(doc.offerReadings,emptyOfferReadings());
 assert.deepEqual(doc.offers,[],'the older snapshot array is untouched');
 // A version 10 build compares a copy's version with its own (walletSync.js); this build does the same one step up.
 assert.equal(isNewerWalletDocument({formatVersion:WALLET_FORMAT_VERSION+1}),true);
});

test('the connector read accepts offer rows within the limits and refuses the rest',()=>{
 const job={bank:'Chase',cards:[{id:'chase-1',bank:'Chase',tail:'1234',currency:'USD'}],startedAt:1800000000000};
 const now=1800000001000;
 const good={status:'updated',patches:[],offers:[{id:'chase-1',complete:true,offers:[{merchant:'Shop A',valueText:'5% back',endDate:null,status:'available'}]}]};
 assert.deepEqual(validateRead(good,job,now).offers,good.offers);
 assert.deepEqual(validateRead({status:'no_data',patches:[]},job,now).offers,[]);
 const bad=[
  {...good,offers:[{id:'other',complete:true,offers:[]}]},
  {...good,offers:[{id:'chase-1',complete:'yes',offers:[]}]},
  {...good,offers:[{id:'chase-1',complete:true,offers:Array.from({length:61},()=>good.offers[0].offers[0])}]},
  {...good,offers:[{id:'chase-1',complete:true,offers:[{...good.offers[0].offers[0],evidence:'x'}]}]},
  {...good,offers:[{id:'chase-1',complete:true,offers:[{...good.offers[0].offers[0],merchant:'<b>'}]}]},
  {...good,offers:[{id:'chase-1',complete:true,offers:[{...good.offers[0].offers[0],status:'enrolled'}]}]},
  {...good,status:'needs_login'},
 ];
 for(const raw of bad)assert.throws(()=>validateRead(raw,job,now),/invalid_offers|contradictory_result/);
});

test('the wallet as a whole keeps at most MAX_OFFER_ROWS rows, the same ones on every device',()=>{
 const card=(id,n)=>({bank:'Amex US',card:id,readAt:T1,offers:Array.from({length:n},(_,i)=>({...offer('Shop '+String(i).padStart(3,'0')),readAt:T1,source:'account-offers'}))});
 const doc={schema:1,cards:[card('c-3',MAX_OFFERS_PER_CARD),card('c-1',MAX_OFFERS_PER_CARD),card('c-2',MAX_OFFERS_PER_CARD)]};
 const out=cleanOfferReadings(doc),total=out.cards.reduce((n,c)=>n+c.offers.length,0);
 assert.equal(total,MAX_OFFER_ROWS);
 assert.deepEqual(out,cleanOfferReadings(cleanOfferReadings(doc)),'idempotent');
 assert.deepEqual(out,cleanOfferReadings({schema:1,cards:[...doc.cards].reverse()}),'order does not matter');
});
