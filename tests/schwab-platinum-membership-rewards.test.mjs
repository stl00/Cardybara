// The Platinum Card Exclusively for Charles Schwab is a US Membership Rewards card (#776): the card's public American
// Express terms list Membership Rewards transfers and an Invest with Rewards deposit into an eligible Schwab account.
// Synthetic wallets only; no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import {cardProducts} from '../src/productCatalog.js';
import {cardProgramme,pointsReach} from '../src/pointsPooling.js';
import {transferOptions} from '../src/transferRoutes.js';
import {redemptionOptions} from '../src/redemptionOptions.js';
import {runWalletTool} from '../src/walletAgent.js';

const MR='programme.amex-membership-rewards-us',SCHWAB='amex-us-us-schwab-platinum-card',GOLD='amex-us-us-american-express-gold-card';
const DEPOSIT='mr-schwab-deposit-schwab-platinum';
const card=(id,name)=>({id,bank:'Amex US',region:'US',name,currency:'USD'});
const schwab=card('s','Platinum Card from American Express Exclusively for Charles Schwab'),gold=card('g','American Express Gold Card');
const deposit=(heldProductIds,points=null)=>redemptionOptions(MR,{points,heldProductIds}).find(o=>o.id===DEPOSIT);

test('the catalogue links the Schwab Platinum card to US Membership Rewards, with an issuer page and check date',()=>{
 const p=cardProducts.find(x=>x.id===SCHWAB);
 assert.equal(p.transferProgrammeId,MR);
 assert.match(p.transferSource.url,/^https:\/\/www\.americanexpress\.com\//);
 assert.equal(p.transferSource.checkedAt,'2026-12-03');
});
test('a wallet holding only the Schwab Platinum card reaches US MR transfer partners',()=>{
 const m=cardProgramme(schwab);assert.equal(m.rule.programmeId,MR);assert.equal(m.transfers,true);assert.equal(m.productId,SCHWAB);
 const [reach]=pointsReach([schwab]);assert.equal(reach.ownTransfer,true);assert.deepEqual(reach.reachProductIds,[SCHWAB]);
 const r=transferOptions([schwab]);
 assert.equal(r.programmes.length,1);assert.equal(r.cardsWithoutTransferRecord.length,0);
 const partners=r.programmes[0].partners.map(p=>p.partner);
 for(const name of ['Delta SkyMiles','Hilton Honors'])assert.ok(partners.some(p=>p.includes(name)),name);
});
test('with a Gold card, both cards share one Membership Rewards pool',()=>{
 const reach=pointsReach([schwab,gold]);
 assert.equal(reach.length,2);
 assert.equal(reach[0].rule,reach[1].rule,'one pooling rule');
 for(const r of reach)assert.deepEqual([...r.reachProductIds].sort(),[GOLD,SCHWAB].sort(),r.card.id);
 assert.equal(transferOptions([schwab,gold]).programmes.length,1);
});
test('the Schwab deposit is usable only when the Schwab Platinum card is held, at the stated rate',()=>{
 const none=deposit([GOLD],20000);
 assert.equal(none.eligibility,'needs-card-not-held');assert.equal(none.value.status,'needs-card');
 const held=deposit([SCHWAB],20000);
 assert.equal(held.eligibility,'held-card');assert.equal(held.kind,'deposit');assert.equal(held.centsPerPoint,1.1);
 assert.deepEqual(held.value,{status:'computed',points:20000,leftoverPoints:0,cents:22000,dollars:220});
 assert.equal(deposit([SCHWAB]).value.status,'rate-only');
 const big=deposit([SCHWAB],1500000);assert.equal(big.value.status,'above-annual-cap');assert.equal(big.value.cents,undefined);
 assert.match(held.sources[0].url,/^https:\/\/www\.americanexpress\.com\//);
 assert.match(held.text,/10,000 points for a \$110 deposit/);
});
test('points_accounts gives a Schwab Platinum holder the deposit value, and a Gold-only holder none',()=>{
 const pa=cards=>runWalletTool({id:'t1',type:'function',function:{name:'points_accounts',arguments:JSON.stringify({programme:'Membership Rewards',points:10000})}},{cards,events:[],day:'2026-12-03'});
 const opt=cards=>pa(cards).programmes[0].redemptions.options.find(o=>o.id===DEPOSIT);
 assert.equal(opt([schwab]).value.dollars,110);
 assert.equal(opt([gold]).value.status,'needs-card');
});
