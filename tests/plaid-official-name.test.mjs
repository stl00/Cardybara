// A Plaid card is named from whichever of its two Plaid names the catalogue recognises (#923). Synthetic rows only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {plaidAccountName,plaidWalletCard,applyPlaid} from '../src/plaidCards.js';
import {presentCard,productDisplayName} from '../src/cardName.js';
import {needsCardType} from '../src/plaidLanding.js';
import {newWalletCard} from '../src/walletRegistry.js';
import {matchCardProduct,cardProducts} from '../src/productCatalog.js';

const READ=Date.parse('2026-11-16T12:00:00Z')/1000;
const row=(institution,name,officialName,extra={})=>({itemId:'item_1',accountId:'acc_1',institution,name,officialName,mask:'0000',currency:'USD',balance:1,readAt:READ,...extra});
const SAPPHIRE='chase-us-chase-sapphire-preferred-credit-card',PLATINUM='amex-us-us-the-platinum-card';

test('Chase: generic name, matching official name -> official name, catalogue match, no card type question',()=>{
 const p=row('Chase','CREDIT CARD','Chase Sapphire Preferred');
 assert.equal(plaidAccountName(p),'Chase Sapphire Preferred');
 const spec=plaidWalletCard(p);assert.equal(spec.name,'Chase Sapphire Preferred');
 const card={...newWalletCard(spec,'c1')};
 assert.equal(needsCardType(card),false);
 const shown=presentCard(applyPlaid({cards:[card]},[p],{pairs:[['c1',p]]}).cards[0],'en-US');
 assert.equal(shown.productId,SAPPHIRE);
 assert.equal(shown.name,productDisplayName(SAPPHIRE,'en-US'));
});

test('Amex US: "Platinum Card" is unknown, the official name is the exact product',()=>{
 assert.notEqual(matchCardProduct({bank:'Amex US',region:'US',name:'Platinum Card'}).status,'matched');
 const p=row('American Express','Platinum Card','The Platinum Card®');
 assert.equal(plaidAccountName(p),'The Platinum Card®');
 const card=newWalletCard(plaidWalletCard(p),'c1');
 assert.equal(needsCardType(card),false);
 assert.equal(presentCard(applyPlaid({cards:[card]},[p],{pairs:[['c1',p]]}).cards[0],'en-US').productId,PLATINUM);
});

test('generic issuer: officialName first as before, but name wins when only it matches',()=>{
 const product=cardProducts.find(x=>x.bank==='Capital One'&&x.region==='US');
 assert.ok(product);
 assert.equal(plaidAccountName(row('Capital One',product.name,'CREDIT CARD')),product.name);
 assert.equal(plaidAccountName(row('Capital One','CREDIT CARD',product.name)),product.name);
 assert.equal(plaidAccountName(row('Synthetic Platypus Bank','Platypus Card','Synthetic Official')),'Synthetic Official','nothing matches: usual order');
});

test('both names match different products, neither matches, one name only: today\'s order',()=>{
 const chase=cardProducts.filter(x=>x.bank==='Chase'&&x.region==='US'&&matchCardProduct({bank:'Chase',region:'US',name:x.name}).status==='matched');
 const [a,b]=chase;
 assert.equal(plaidAccountName(row('Chase',a.name,b.name)),a.name,'Chase is name first');
 assert.equal(plaidAccountName(row('Chase','CREDIT CARD','Synthetic Mystery')),'CREDIT CARD');
 assert.equal(plaidAccountName(row('Chase','CREDIT CARD',undefined)),'CREDIT CARD');
 assert.equal(plaidAccountName(row('Chase',null,'Synthetic Mystery')),'Synthetic Mystery');
 assert.equal(plaidAccountName(row('Chase',null,null)),'');
});

test('a card added earlier under the generic name is shown under the catalogue name after a read; a typed name is kept',()=>{
 const p=row('Chase','CREDIT CARD','Chase Sapphire Preferred');
 const old=newWalletCard({bank:'Chase',tail:'0000',name:'CREDIT CARD'},'c1');
 const out=applyPlaid({cards:[old]},[p],{pairs:[['c1',p]]}).cards[0];
 assert.equal(out.plaid.accountName,'Chase Sapphire Preferred');
 assert.deepEqual(out.userSet??[],old.userSet??[],'userSet unchanged');
 assert.equal(presentCard(out,'en-US').productId,SAPPHIRE);
 const typed={...old,name:'My card',userSet:['name']};
 const kept=applyPlaid({cards:[typed]},[p],{pairs:[['c1',p]]}).cards[0];
 assert.equal(kept.name,'My card');
 assert.equal(presentCard(kept,'en-US').name,'My card');
 const typedSame={...old,userSet:['name']};
 assert.equal(applyPlaid({cards:[typedSame]},[p],{pairs:[['c1',p]]}).cards[0].name,'CREDIT CARD','a typed name equal to Plaid\'s is still theirs');
});

test('the choice is stable: the same row gives the same name every time',()=>{
 const p=row('Chase','CREDIT CARD','Chase Sapphire Preferred');
 assert.equal(plaidAccountName(p),plaidAccountName({...p}));
});
