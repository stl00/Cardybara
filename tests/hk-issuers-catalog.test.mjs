// #1357: five Hong Kong issuers added by hand only, never read from the bank. Synthetic wallet data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {cardProducts,matchCardProduct} from '../src/productCatalog.js';
import {PICKER_BANKS,pickerEntries,groupEntries} from '../src/productPicker.js';
import {productDisplayName} from '../src/cardName.js';
import {manualOnly,bankProfile,MANUAL_BANKS} from '../src/manualBanks.js';
import {issuerOf,plaidBank} from '../src/plaidCards.js';
import {newWalletCard,mergeWalletCards,visibleConnections,defaultRefreshBanks} from '../src/walletRegistry.js';
import {migrateWalletDocument,isNewerWalletDocument,WALLET_FORMAT_VERSION} from '../src/walletDocument.js';

const BANKS=['BOC HK','CNCBI','Hang Seng','Mox','Citi HK'];
// Product id, then a Chinese and an English name a cardholder would type.
const CARDS=[
 ['boc-hk-hk-boc-cheers-visa-infinite-card','BOC HK','中銀Cheers Visa Infinite卡','BOC Cheers Visa Infinite'],
 ['boc-hk-hk-boc-cheers-visa-signature-card','BOC HK','中银Cheers Visa Signature卡','BOC Cheers Visa Signature'],
 ['cncbi-hk-cncbi-motion-credit-card','CNCBI','信銀國際Motion信用卡','CNCBI Motion Credit Card'],
 ['cncbi-hk-cncbi-motion-credit-card-virtual','CNCBI','信银国际Motion虚拟信用卡','CNCBI Motion Credit Card (virtual)'],
 ['mox-hk-mox-credit','Mox','Mox Credit 信用卡','Mox Credit'],
 ['hang-seng-hk-enjoy-card','Hang Seng','恒生enJoy卡','yuu'],
 ['citi-hk-hk-citi-premiermiles-card','Citi HK','花旗PremierMiles信用卡','Citi PremierMiles Card'],
];

test('each new issuer is a manual-only Hong Kong bank in HKD with exactly its first cards',()=>{
 assert.deepEqual(cardProducts.filter(p=>BANKS.includes(p.bank)).map(p=>p.id),CARDS.map(c=>c[0]));
 for(const bank of BANKS){
  assert.ok(manualOnly(bank)&&PICKER_BANKS.includes(bank),bank);
  assert.deepEqual([MANUAL_BANKS[bank].region,MANUAL_BANKS[bank].currency],['HK','HKD'],bank);
 }
});

test('each card is found by its Chinese and English name and matches',()=>{
 const entries=pickerEntries(cardProducts);
 for(const [id,bank,...names] of CARDS){
  for(const name of names){
   assert.ok(groupEntries(entries,{query:name}).flatMap(g=>g.items).some(e=>e.id===id),`picker ${name}`);
   const m=matchCardProduct({bank,region:'HK',name});
   assert.deepEqual([m.status,m.product?.id],['matched',id],name);
  }
  const product=cardProducts.find(p=>p.id===id);
  for(const name of [product.name,...product.aliases,productDisplayName(id,'zh-TW'),productDisplayName(id,'zh-CN')])assert.equal(matchCardProduct({bank,region:'HK',name}).product?.id,id,name);
 }
});

test('Citi HK and Citi US never share a product',()=>{
 for(const [bank,region,other] of [['Citi US','US','Citi HK'],['Citi HK','HK','Citi US']]){
  for(const p of cardProducts.filter(x=>x.bank===other))for(const name of [p.name,...p.aliases]){
   const m=matchCardProduct({bank,region,name,productId:p.id});
   assert.ok(!m.candidates.some(id=>cardProducts.find(x=>x.id===id).bank!==bank),`${bank}: ${name}`);
  }
 }
 assert.equal(issuerOf('Citibank Online'),'Citi US');
 for(const name of ['Citi HK','Citibank Hong Kong','Citibank (Hong Kong) Limited','香港花旗']){assert.equal(issuerOf(name),null,name);assert.notEqual(plaidBank({institution:name}),'Citi US',name);}
});

test('a card added by hand is HKD in Hong Kong with no bank connection or refresh',()=>{
 const cards=CARDS.map(([id,bank,,name],i)=>newWalletCard({bank,name,tail:String(1000+i),currency:'USD'},`hk${i}`));
 for(const c of cards)assert.deepEqual([c.region,c.currency,c.genericBank],['HK','HKD',undefined],c.bank);
 const wallet=mergeWalletCards({cards:[],connections:[]},cards);
 assert.equal(wallet.cards.length,cards.length);
 assert.ok(wallet.connections.every(c=>!BANKS.includes(c.bank)));
 assert.ok(visibleConnections({connections:BANKS.map(bank=>({bank})),cards},null).length===0);
 assert.deepEqual(defaultRefreshBanks(cards,null),[]);
 for(const bank of BANKS)assert.equal(bankProfile(bank).region,'HK');
});

test('an older build does not write over a wallet holding these banks',()=>{
 assert.ok(WALLET_FORMAT_VERSION>=13);
 const card=newWalletCard({bank:'Mox',name:'Mox Credit',tail:'1234'},'m1');
 const doc=migrateWalletDocument({formatVersion:11,walletCards:{cards:[card],removed:[]}});
 assert.equal(doc.formatVersion,WALLET_FORMAT_VERSION);assert.deepEqual(doc.walletCards.cards,[card]);
 assert.equal(isNewerWalletDocument({formatVersion:WALLET_FORMAT_VERSION+1}),true);
});
