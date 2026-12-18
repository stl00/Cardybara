// #1188: HSBC US, two cards from HSBC's public pages, added by hand or through Plaid and never read from the bank.
// Synthetic wallet data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {cardProducts,matchCardProduct,cardPresentation} from '../src/productCatalog.js';
import {queryKnowledge} from '../src/knowledge.js';
import {PICKER_BANKS,bankTerms} from '../src/productPicker.js';
import {manualOnly,rematchCard} from '../src/manualBanks.js';
import {issuerOf,plaidCardsToAdd} from '../src/plaidCards.js';
import {newWalletCard,WALLET_CARDS_KEY,WALLET_REMOVED_KEY} from '../src/walletRegistry.js';
import {migrateWalletDocument,WALLET_FORMAT_VERSION} from '../src/walletDocument.js';
import {migrateLegacyWalletStorage} from '../src/legacyStorage.js';
import {profileForCard} from '../src/benefitRules.js';
import {transferOptions,transferRoutes} from '../src/transferRoutes.js';

const PREMIER='hsbc-us-premier-world-mastercard',ELITE='hsbc-us-elite-world-elite-mastercard';
const us=name=>matchCardProduct({bank:'HSBC US',region:'US',name}),hk=name=>matchCardProduct({bank:'HSBC HK',region:'HK',name});
const rules=id=>queryKnowledge({productId:id,asOf:'2026-12-17'}).rules,find=(id,key)=>rules(id).find(r=>r.id===`rule.${id}.${key}`);

test('HSBC US is a manual US bank with its own two cards, apart from HSBC HK',()=>{
 assert.deepEqual(cardProducts.filter(p=>p.bank==='HSBC US').map(p=>p.id),[PREMIER,ELITE]);
 assert.ok(manualOnly('HSBC US'));assert.ok(PICKER_BANKS.includes('HSBC US'));assert.ok(PICKER_BANKS.indexOf('HSBC US')<PICKER_BANKS.indexOf('HSBC HK'));
 assert.ok(bankTerms('HSBC US').includes('汇丰'));
 for(const p of cardProducts.filter(p=>p.bank==='HSBC US'))for(const n of [p.name,...p.aliases])assert.equal(us(n).product?.id,p.id,n);
 for(const [n,id] of [['HSBC Premier World Mastercard® credit card',PREMIER],['HSBC Bank USA Elite World Elite Mastercard',ELITE]])assert.equal(us(n).product?.id,id,n);
 assert.match(hk('HSBC Premier Mastercard').product?.id||'',/^hsbc-hk-/,'the Hong Kong Premier card keeps its own product');
 for(const n of ['HSBC Red Credit Card','HSBC EveryMile Credit Card','HSBC Cash Rewards Mastercard','Mastercard'])assert.notEqual(us(n).status,'matched',n);
});

test('fees, rates and credits are the published ones',()=>{
 assert.deepEqual([PREMIER,ELITE].map(id=>find(id,'fee-primary').terms.amount),[95,495]);
 assert.deepEqual([PREMIER,ELITE].map(id=>find(id,'fee-additional').terms.amount),[0,0]);
 assert.deepEqual([PREMIER,ELITE].map(id=>find(id,'foreign-transaction-fee').terms.rate),[0,0]);
 const rates=id=>rules(id).filter(r=>r.kind==='earning-rate').map(r=>[r.terms.spendCategory,r.terms.multiplier]);
 assert.deepEqual(rates(PREMIER),[['加油站和超市',3],['旅行消费',2],['其他消费',1]]);
 assert.deepEqual(rates(ELITE),[['机票、酒店和租车',5],['餐饮',2],['其他旅行',2],['其他消费',1]]);
 assert.deepEqual([PREMIER,ELITE].map(id=>find(id,'global-entry').terms.amount),[85,120]);
 const travel=find(ELITE,'travel-credit').terms;assert.deepEqual([travel.amount,travel.quantity,travel.spendThreshold,travel.annualMaximum,travel.spendScope],[100,4,2000,400,'category']);
 assert.equal(find(PREMIER,'priority-pass'),undefined);assert.equal(find(PREMIER,'extended-warranty'),undefined,'its guide has no terms for it');
 assert.match(find(PREMIER,'baggage-delay').original.summary,/\$250/,'the guide, not the comparison sheet');
});

test('the shown rules quote the reviewed batch',()=>{
 const batch=JSON.parse(readFileSync(new URL('../docs/knowledge/card-batches/batch-24.json',import.meta.url),'utf8'));
 for(const c of batch.cards)for(const [key,quote] of [['fee-primary',c.fee.quote],...c.earning.map((r,i)=>[`earning-${i}`,r.quote]),...c.credits.map(r=>[r.key,r.quote])])assert.equal(find(c.id,key)?.content.sourceText,quote,`${c.id}.${key}`);
});

test('conditions that decide whether a benefit applies are in the text',()=>{
 const both=r=>[r.content.summary,r.original.summary];
 for(const s of both(find(ELITE,'travel-medical')))assert.match(s,/100 (英里|miles)/);
 for(const id of [PREMIER,ELITE]){
  const [zh,en]=both(find(id,'cell-phone'));assert.match(zh,/次月.*遗失.*不赔/);assert.match(en,/first day of the next month.*Lost phones and unexplained disappearance are not covered/);
  assert.ok(profileForCard(cardProducts.find(p=>p.id===id)).knowledgeGaps.some(g=>g.includes('支票账户')),id);
 }
});

test('the twelve named partners carry no rate, so no miles are worked out',()=>{
 const routes=transferRoutes('programme.hsbc-rewards-us');assert.equal(routes.length,12);
 for(const r of routes){assert.equal(r.terms.ratio,null,r.partner);assert.deepEqual([...r.productIds].sort(),[ELITE,PREMIER].sort());}
 const result=transferOptions([{id:'a',bank:'HSBC US',region:'US',name:'HSBC Elite Credit Card'}],{points:10000});
 assert.equal(result.programmes[0].programme,'HSBC Rewards');
 for(const p of result.programmes[0].partners)assert.deepEqual(p.conversion,{status:'ratio-unknown'},p.partner);
});

const generic=(extra={})=>({id:'g1',bank:'HSBC Bank USA',name:'HSBC Premier Credit Card',tail:'4321',region:'US',currency:'USD',identitySource:'manual',genericBank:true,...extra});
const moved={id:'g1',bank:'HSBC US',name:'HSBC Premier Credit Card',tail:'4321',region:'US',currency:'USD',identitySource:'manual'};
test('a Plaid HSBC account becomes an HSBC US card; other countries\' HSBC names do not',()=>{
 for(const n of ['HSBC','HSBC Bank USA','HSBC US','HSBC Bank USA, N.A.','HSBC Bank U.S.A.','HSBC United States','HSBC - Cards','HSBC Credit Cards'])assert.equal(issuerOf(n),'HSBC US',n);
 for(const n of ['HSBC UK','HSBC HK','HSBC Hong Kong','HSBC Canada','HSBC France','HSBC UAE','HSBC 香港','First HSBC Union']){assert.equal(issuerOf(n),null,n);assert.equal(rematchCard(generic({bank:n})).bank,n);}
 const [add]=plaidCardsToAdd({plaidCards:[{itemId:'i',accountId:'a',persistentAccountId:'p',institution:'HSBC Bank USA',name:'Synthetic Card',officialName:'HSBC Elite Credit Card',mask:'4321',currency:'USD'}]});
 const card=newWalletCard(add.spec,'n1');assert.deepEqual([card.bank,card.region,card.genericBank],['HSBC US','US',undefined]);
 assert.equal(matchCardProduct(card).product?.id,ELITE);
});

test('a version 9 document moves its generic HSBC US cards, removals and snapshot rows, and no HSBC HK row',()=>{
 const gone={id:'g3',bank:'HSBC Bank USA',tail:'9999'},hkRow={id:'h',bank:'HSBC HK',name:'HSBC Red Credit Card',tail:'1111',region:'HK',currency:'HKD'},hkGone={id:'h2',bank:'HSBC HK',tail:'2222'};
 const old={formatVersion:9,cards:[generic(),hkRow],walletCards:{cards:[generic()],removed:[gone,hkGone]}},doc=migrateWalletDocument(old);
 assert.equal(doc.formatVersion,WALLET_FORMAT_VERSION);assert.ok(WALLET_FORMAT_VERSION>=10);
 assert.deepEqual(doc.cards,[moved,hkRow]);assert.deepEqual(doc.walletCards.cards,[moved]);
 assert.deepEqual(doc.walletCards.removed,[{...gone,bank:'HSBC US'},hkGone]);
 assert.equal(old.walletCards.cards[0].genericBank,true,'the input is not changed');
});

test('this device\'s own stores move on load, once',()=>{
 const m=new Map([[WALLET_CARDS_KEY,JSON.stringify([generic()])],[WALLET_REMOVED_KEY,JSON.stringify([{id:'g3',bank:'HSBC Bank USA',tail:'9999'},{id:'h2',bank:'HSBC HK',tail:'2222'}])]]);let writes=0;
 const storage={getItem:k=>m.get(k)??null,setItem:(k,v)=>{writes++;m.set(k,String(v));}};
 migrateLegacyWalletStorage(storage);
 assert.deepEqual(JSON.parse(m.get(WALLET_CARDS_KEY)),[moved]);assert.deepEqual(JSON.parse(m.get(WALLET_REMOVED_KEY)).map(r=>r.bank),['HSBC US','HSBC HK']);
 const before=writes;migrateLegacyWalletStorage(storage);assert.equal(writes,before);
});
test('both HSBC US cards show their own issuer card art',()=>{
 for(const [name,id] of [['HSBC Premier World Mastercard',PREMIER],['HSBC Elite World Elite Mastercard',ELITE]]){
  const p=cardPresentation({bank:'HSBC US',region:'US',name});
  assert.equal(p.match.product?.id,id,name);assert.equal(p.art?.verification,'issuer-asset',name);assert.match(p.art.sourceUrl,/^https:\/\/www\.us\.hsbc\.com\//,name);
 }
});
