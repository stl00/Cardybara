import test from 'node:test';
import assert from 'node:assert/strict';
import {cardProducts,matchCardProduct,cardPresentation} from '../src/productCatalog.js';
import {productDisplayName} from '../src/cardName.js';
import {PICKER_BANKS,groupEntries,pickerEntries} from '../src/productPicker.js';
import {ACTIVE_BANKS,ADDABLE_BANKS,PROVIDERS,CONNECTABLE_BANKS} from '../extension-next/providers.js';
import {newWalletCard,mergeWalletCards,defaultRefreshBanks,visibleConnections} from '../src/walletRegistry.js';
import {regionBanks} from '../src/cardEdits.js';

const caProducts=cardProducts.filter(p=>p.bank==='Amex CA');
const entries=pickerEntries(cardProducts.filter(p=>PICKER_BANKS.includes(p.bank)),p=>productDisplayName(p.id,'zh-CN')||p.name);
const ids=q=>groupEntries(entries,{query:q}).flatMap(g=>g.items.map(e=>e.id));
const PLATINUM='amex-ca-ca-platinum-card';

test('Amex CA is addable by hand but stays archived for bank reading',()=>{
 assert.equal(caProducts.length,5);
 assert.ok(ADDABLE_BANKS.includes('Amex CA'));
 assert.ok(PROVIDERS['Amex CA'].archived);
 assert.ok(!ACTIVE_BANKS.includes('Amex CA'));
 assert.ok(!CONNECTABLE_BANKS.includes('Amex CA'));
 assert.ok(ADDABLE_BANKS.every(b=>Object.hasOwn(PROVIDERS,b)));
 assert.ok(ACTIVE_BANKS.every(b=>ADDABLE_BANKS.includes(b)));
 assert.ok(regionBanks('Amex US').includes('Amex CA'));
});

test('all five cards are found by name and by region, the Platinum Card also by its Chinese aliases',()=>{
 for(const p of caProducts){assert.ok(ids(p.name).includes(p.id),p.name);}
 for(const q of ['加拿大','Canada'])for(const p of caProducts)assert.ok(ids(q).includes(p.id),`${q} ${p.id}`);
 for(const q of ['Canadian Platinum','加拿大白金卡','加拿大白金'])assert.equal(ids(q)[0],PLATINUM,q);
});

test('US, HK and Canadian Platinum never match each other',()=>{
 const other=cardProducts.filter(p=>/platinum/i.test(p.name)&&p.bank!=='Amex CA'&&['Amex US','Amex HK'].includes(p.bank));
 assert.ok(other.length);
 for(const q of ['Canadian Platinum','加拿大白金卡','加拿大白金']){const found=ids(q);for(const p of other)assert.ok(!found.includes(p.id),`${q} finds ${p.id}`);}
 const ca={bank:'Amex CA',region:'CA',productId:PLATINUM,name:'Platinum Card'};
 assert.equal(matchCardProduct(ca).product.id,PLATINUM);
 for(const bank of ['Amex US','Amex HK'])assert.notEqual(matchCardProduct({bank,region:bank.slice(-2),name:'Platinum Card',productId:PLATINUM}).product?.id,PLATINUM,bank);
 assert.ok(!ids('Platinum').includes(PLATINUM)===false);
});

test('an added Platinum Card is matched, shows its art and CAD, and survives save, reload and sync',()=>{
 const card=newWalletCard({bank:'Amex CA',productId:PLATINUM,name:'Platinum Card',tail:'0000'},'ca-plat');
 assert.equal(card.currency,'CAD');assert.equal(card.region,'CA');
 const reloaded=JSON.parse(JSON.stringify(card));
 const wallet=mergeWalletCards({cards:[],connections:[]},[reloaded]);
 const held=wallet.cards.find(c=>c.id==='ca-plat');
 assert.equal(held.bank,'Amex CA');assert.equal(held.currency,'CAD');
 const {match,art}=cardPresentation(held);
 assert.equal(match.status,'matched');assert.equal(match.product.id,PLATINUM);assert.ok(art?.file);
 // No bank read: not in a refresh-all, and no connection prompt for a seed without the bank.
 assert.deepEqual(defaultRefreshBanks([held]),[]);
});

test('adding one starts no read: the empty-wallet seed and refresh-all leave the bank out',()=>{
 assert.ok(!visibleConnections({connections:[{bank:'Amex CA'}],cards:[]}).some(c=>c.bank==='Amex CA'));
});
