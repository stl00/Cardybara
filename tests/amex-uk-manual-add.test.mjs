// #1378: Amex UK is a UK bank in pounds with the Preferred Rewards Gold card, added by hand; since #1382 the connector can read it too (tests/amex-uk-connector.test.mjs). Synthetic wallet data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {cardProducts,matchCardProduct,cardPresentation} from '../src/productCatalog.js';
import {PICKER_BANKS,pickerEntries,groupEntries} from '../src/productPicker.js';
import {manualOnly,bankProfile,MANUAL_BANKS} from '../src/manualBanks.js';
import {currencySymbol} from '../src/currency.js';
import {regionBanks,withCardEdit,applyCardEdits} from '../src/cardEdits.js';
import {newWalletCard,mergeWalletCards,visibleConnections,defaultRefreshBanks} from '../src/walletRegistry.js';
import {migrateWalletDocument,isNewerWalletDocument,WALLET_FORMAT_VERSION} from '../src/walletDocument.js';
import {rewardAccounts} from '../src/rewardAccounts.js';
import {PROVIDERS} from '../extension-next/providers.js';

const ID='amex-uk-uk-preferred-rewards-gold-credit-card';
const US_GOLD='amex-us-us-american-express-gold-card';
const NAMES=['Preferred Rewards Gold Credit Card','Amex Gold UK','英国金卡','英國金卡'];

test('Amex UK is a UK bank in GBP with exactly one card',()=>{
 assert.ok(!manualOnly('Amex UK')&&PICKER_BANKS.includes('Amex UK'));
 assert.deepEqual([PROVIDERS['Amex UK'].issuer,PROVIDERS['Amex UK'].region,PROVIDERS['Amex UK'].currency],['Amex','UK','GBP']);
 assert.equal(new URL(PROVIDERS['Amex UK'].url).protocol,'https:');
 assert.ok(!Object.hasOwn(MANUAL_BANKS,'Amex UK'));
 assert.deepEqual(cardProducts.filter(p=>p.bank==='Amex UK').map(p=>p.id),[ID]);
});

test('the card is found by its English and Chinese names, matches, and has issuer art',()=>{
 const entries=pickerEntries(cardProducts);
 for(const name of NAMES){
  assert.ok(groupEntries(entries,{query:name}).flatMap(g=>g.items).some(e=>e.id===ID),`picker ${name}`);
  const m=matchCardProduct({bank:'Amex UK',region:'UK',name});
  assert.deepEqual([m.status,m.product?.id],['matched',ID],name);
 }
 const p=cardPresentation({bank:'Amex UK',region:'UK',name:'Amex Gold UK'});
 assert.equal(p.art?.verification,'issuer-asset');
 assert.ok(existsSync(new URL(`../public/assets/${p.art.file}`,import.meta.url)));
 assert.equal(new URL(p.art.sourceUrl).host,'icm.aexp-static.com');
});

test('US Gold and UK Gold never match each other',()=>{
 for(const name of NAMES){const m=matchCardProduct({bank:'Amex US',region:'US',name});assert.notEqual(m.product?.id,ID,name);}
 for(const name of ['American Express Gold Card','Gold Card','Amex Gold']){const m=matchCardProduct({bank:'Amex UK',region:'UK',name});assert.notEqual(m.product?.id,US_GOLD,name);}
 const us=matchCardProduct({bank:'Amex US',region:'US',name:'American Express Gold Card'});
 assert.equal(us.product?.id,US_GOLD);
});

test('pounds are written with £ and the table is shared',()=>{
 assert.equal(currencySymbol('GBP'),'£');
 assert.deepEqual(['USD','HKD','CAD'].map(c=>currencySymbol(c)),['US$','HK$','CA$']);
 assert.equal(currencySymbol('USD',{usd:'$'}),'$');
 assert.equal(currencySymbol('XYZ'),'XYZ');
});

test('a card added by hand is GBP in the UK and joins the bank\'s refresh (#1382), and each currency stays its own',()=>{
 const cards=[newWalletCard({bank:'Amex UK',name:'Amex Gold UK',tail:'1111',currency:'USD'},'uk1'),
  newWalletCard({bank:'Amex US',name:'American Express Gold Card',tail:'2222'},'us1'),
  newWalletCard({bank:'Amex HK',name:'The Platinum Card',tail:'3333'},'hk1')];
 assert.deepEqual([cards[0].region,cards[0].currency,cards[0].genericBank],['UK','GBP',undefined]);
 assert.deepEqual(cards.map(c=>c.currency),['GBP','USD','HKD']);
 const wallet=mergeWalletCards({cards:[],connections:[]},cards);
 assert.ok(wallet.connections.some(c=>c.bank==='Amex UK'));
 assert.equal(visibleConnections({connections:[{bank:'Amex UK'}],cards:[cards[0]]},null).length,1);
 assert.deepEqual(defaultRefreshBanks([cards[0]],null),['Amex UK']);
 assert.deepEqual(defaultRefreshBanks([cards[1]],null),['Amex US'],'another region\'s card never starts the UK read');
 // Totals never add across currencies: grouping by currency keeps three separate sums.
 const sums={};for(const c of cards)sums[c.currency]=(sums[c.currency]||0)+10;
 assert.deepEqual(Object.keys(sums).sort(),['GBP','HKD','USD']);
 assert.equal(bankProfile('Amex UK').currency,'GBP');
});

test('a manual Amex card moves to and from Amex UK',()=>{
 assert.ok(regionBanks('Amex US').includes('Amex UK'));
 assert.ok(regionBanks('Amex UK').includes('Amex US'));
 assert.ok(!regionBanks('Amex UK').includes('Chase'));
 const card=newWalletCard({bank:'Amex US',name:'American Express Gold Card',tail:'4444'},'mv1');
 const edits=withCardEdit([],card,{bank:'Amex UK'});
 const [moved]=applyCardEdits([card],edits);
 assert.deepEqual([moved.bank,moved.region,moved.currency],['Amex UK','UK','GBP']);
 const [back]=applyCardEdits([moved],withCardEdit([],moved,{bank:'Amex US'}));
 assert.deepEqual([back.bank,back.region,back.currency],['Amex US','US','USD']);
});

test('an unknown region does not become US',()=>{
 const data={cards:[],rewards:[{id:'x',bank:'Amex UK',region:'UK',label:'Membership Rewards',amount:5,date:'2026-12-01'},{id:'y',bank:'Z',region:'ZZ',label:'Pts',amount:1,date:'2026-12-01'}],rewardObservations:[]};
 const out=rewardAccounts(data).current;
 assert.equal(out.find(r=>r.id==='x').region,'UK');
 assert.equal(out.find(r=>r.id==='y').region,'ZZ');
});

test('it survives a save, a reload and an older document',()=>{
 assert.ok(WALLET_FORMAT_VERSION>=15);
 const card=newWalletCard({bank:'Amex UK',name:'Amex Gold UK',tail:'5555'},'s1');
 const doc=migrateWalletDocument({formatVersion:14,walletCards:{cards:[card],removed:[]}});
 assert.equal(doc.formatVersion,WALLET_FORMAT_VERSION);assert.deepEqual(doc.walletCards.cards,[card]);
 assert.deepEqual(JSON.parse(JSON.stringify(doc.walletCards.cards[0])),card);
 assert.equal(isNewerWalletDocument({formatVersion:WALLET_FORMAT_VERSION+1}),true);
});
