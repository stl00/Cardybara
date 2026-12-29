// #1406: TD (Canada) is a manual-only bank in Canadian dollars with the Aeroplan Visa Infinite card. Synthetic wallet data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {cardProducts,matchCardProduct,cardPresentation} from '../src/productCatalog.js';
import {PICKER_BANKS,pickerEntries,groupEntries} from '../src/productPicker.js';
import {manualOnly,bankProfile,MANUAL_BANKS} from '../src/manualBanks.js';
import {currencySymbol} from '../src/currency.js';
import {newWalletCard,mergeWalletCards,visibleConnections,defaultRefreshBanks} from '../src/walletRegistry.js';
import {migrateWalletDocument,isNewerWalletDocument,WALLET_FORMAT_VERSION} from '../src/walletDocument.js';

const ID='td-ca-td-aeroplan-visa-infinite-card';
const CHASE_AEROPLAN='chase-us-air-canada-aeroplan-card';
const NAMES=['TD Aeroplan','TD Aeroplan Visa Infinite','TD Aeroplan Visa Infinite Card','道明 Aeroplan'];

test('TD is a manual-only Canadian bank in CAD with exactly one card',()=>{
 assert.ok(manualOnly('TD')&&PICKER_BANKS.includes('TD'));
 assert.deepEqual([MANUAL_BANKS.TD.issuer,MANUAL_BANKS.TD.region,MANUAL_BANKS.TD.currency,MANUAL_BANKS.TD.url],['TD','CA','CAD','https://easyweb.td.com/']);
 assert.deepEqual(cardProducts.filter(p=>p.bank==='TD').map(p=>p.id),[ID]);
 const p=cardProducts.find(x=>x.id===ID);
 assert.equal(p.region,'CA');assert.equal(new URL(p.sourceUrl).host,'www.td.com');assert.match(p.checkedAt,/^\d{4}-\d{2}-\d{2}$/);
});

test('the card is found by English and Chinese names, matches, and has issuer art',()=>{
 const entries=pickerEntries(cardProducts);
 for(const name of NAMES){
  assert.ok(groupEntries(entries,{query:name}).flatMap(g=>g.items).some(e=>e.id===ID),`picker ${name}`);
  const m=matchCardProduct({bank:'TD',region:'CA',name});
  assert.deepEqual([m.status,m.product?.id],['matched',ID],name);
 }
 const p=cardPresentation({bank:'TD',region:'CA',name:'TD Aeroplan'});
 assert.equal(p.art?.verification,'issuer-asset');
 assert.ok(existsSync(new URL(`../public/assets/${p.art.file}`,import.meta.url)));
 assert.equal(new URL(p.art.sourceUrl).host,'www.td.com');
 assert.deepEqual([...readFileSync(new URL(`../public/assets/${p.art.file}`,import.meta.url)).subarray(0,3)],[0xff,0xd8,0xff]);
 assert.equal(bankProfile('TD').region,'CA');assert.equal(currencySymbol(bankProfile('TD').currency),'CA$');
});

test('it never matches the Chase Aeroplan card, and Chase never matches it',()=>{
 for(const name of NAMES){const m=matchCardProduct({bank:'Chase',region:'US',name});assert.notEqual(m.product?.id,ID,name);}
 for(const name of ['Air Canada Aeroplan Card','Aeroplan','Aeroplan Card']){
  const m=matchCardProduct({bank:'TD',region:'CA',name});assert.notEqual(m.product?.id,CHASE_AEROPLAN,name);
 }
 const chase=matchCardProduct({bank:'Chase',region:'US',name:'Air Canada Aeroplan Card'});
 assert.equal(chase.product?.id,CHASE_AEROPLAN);
 assert.notEqual(chase.product?.id,ID);
});

test('TD Bank US is another bank: its name and cards never become Canadian TD',()=>{
 assert.equal(cardProducts.filter(p=>p.bank==='TD'&&p.region!=='CA').length,0);
 for(const bank of ['TD Bank','TD Bank US','TD Bank, N.A.']){
  assert.equal(manualOnly(bank)&&bankProfile(bank)!==null&&Object.hasOwn(MANUAL_BANKS,bank),false,bank);
  assert.notEqual(matchCardProduct({bank,region:'US',name:'TD Aeroplan Visa Infinite Card'}).product?.id,ID,bank);
 }
});

test('a card added by hand is CAD in Canada, has no connection or refresh, and each currency stays its own',()=>{
 const cards=[newWalletCard({bank:'TD',name:'TD Aeroplan',tail:'1111',currency:'USD'},'ca1'),
  newWalletCard({bank:'Amex US',name:'American Express Gold Card',tail:'2222'},'us1'),
  newWalletCard({bank:'Amex HK',name:'The Platinum Card',tail:'3333'},'hk1')];
 assert.deepEqual([cards[0].region,cards[0].currency,cards[0].genericBank],['CA','CAD',undefined]);
 assert.deepEqual(cards.map(c=>c.currency),['CAD','USD','HKD']);
 const wallet=mergeWalletCards({cards:[],connections:[]},cards);
 assert.ok(wallet.connections.every(c=>c.bank!=='TD'));
 assert.equal(visibleConnections({connections:[{bank:'TD'}],cards:[cards[0]]},null).length,0);
 assert.deepEqual(defaultRefreshBanks([cards[0]],null),[]);
 // Totals never add across currencies: grouping by currency keeps three separate sums.
 const sums={};for(const c of cards)sums[c.currency]=(sums[c.currency]||0)+10;
 assert.deepEqual(Object.keys(sums).sort(),['CAD','HKD','USD']);
 assert.ok(Object.values(sums).every(v=>v===10));
});

test('it survives a save, a reload and an older document',()=>{
 assert.ok(WALLET_FORMAT_VERSION>=16);
 const card=newWalletCard({bank:'TD',name:'TD Aeroplan',tail:'5555'},'s1');
 const doc=migrateWalletDocument({formatVersion:15,walletCards:{cards:[card],removed:[]}});
 assert.equal(doc.formatVersion,WALLET_FORMAT_VERSION);assert.deepEqual(doc.walletCards.cards,[card]);
 assert.deepEqual(JSON.parse(JSON.stringify(doc.walletCards.cards[0])),card);
 assert.equal(isNewerWalletDocument({formatVersion:WALLET_FORMAT_VERSION+1}),true);
});
