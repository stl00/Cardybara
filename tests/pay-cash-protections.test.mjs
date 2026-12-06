// #932: with a stated cash fare or nightly rate, payCash also says which booking protections the card to pay with lists
// and which another held card lists only when it is the card paid with. Facts after the ranking: the choice and the
// cash comparison are the same as without them. Synthetic wallets cut from the fixture; no network, no live model.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runWalletTool} from '../src/walletAgent.js';
import {chooseCard} from '../src/cardDecision.js';
import {SYSTEM} from '../src/chatProtocol.js';
import {withSyntheticTripCancellation} from '../evals/fixtures.mjs';

const all=JSON.parse(readFileSync(new URL('./fixtures/wallet-products.json',import.meta.url))).cards;
const wallet=(...names)=>names.map(n=>all.find(c=>c.name===n));
const run=(name,args,cards)=>runWalletTool({id:'c1',type:'function',function:{name,arguments:JSON.stringify(args)}},{cards,events:[],day:'2026-11-16',language:'en'});
const FARE={airline:'Delta',milesNeeded:25500,cashFare:300,cashFareCurrency:'USD'};
const STAY={programme:'Marriott',nights:3,pointsPerNight:30000,cashRatePerNight:460,cashRateCurrency:'USD',when:'Dec 20-23'};

// The choice is choose_card's own, whatever protections add.
function sameChoice(plan,cards,category,args){
 const plain=chooseCard({category,...args},{cards,events:[],day:'2026-11-16'});
 assert.deepEqual(plan.payCash.choice,plain.choice);
}

test('(a) the chosen card lists trip delay itself: it is named under chosen and nothing else is needed',()=>{
 const cards=wallet('American Express Gold Card','Blue Cash Everyday');
 const r=run('plan_flight',FARE,cards),p=r.payCash.protections;
 sameChoice(r,cards,'flight',{amount:300,currency:'USD'});
 assert.equal(r.payCash.choice.card,'American Express Gold Card');
 assert.equal(p.scored,false);
 assert.equal(p.chosen.status,'found');assert.ok(p.chosen.types.includes('trip-delay'));
 assert.equal(p.otherCards,undefined);
 assert.deepEqual(p.notFound,['Blue Cash Everyday (US)']);
 assert.ok(r.cashComparison&&r.cashComparison.rows.length);
});

test('(b) the chosen card lists none and another held card lists trip cancellation that needs paying with it (synthetic record)',()=>{
 const cards=wallet('Morgan Stanley Platinum Card','American Express Explorer Credit Card');
 const alone=run('plan_flight',FARE,wallet('Morgan Stanley Platinum Card'));
 const r=withSyntheticTripCancellation(()=>run('plan_flight',FARE,cards)),p=r.payCash.protections;
 sameChoice(r,cards,'flight',{amount:300,currency:'USD'});
 assert.equal(r.payCash.choice.card,'Morgan Stanley Platinum Card');
 assert.equal(p.chosen.status,'not_found');assert.deepEqual(p.chosen.types,[]);
 assert.deepEqual(p.otherCards,[{name:'American Express Explorer Credit Card',region:'HK',needsThisCard:['trip-cancellation']}]);
 assert.match(p.note,/Never call the chosen card covered/);
 // Names and types only: no source or title repeated, so the plan stays small.
 assert.ok(!/https?:/.test(JSON.stringify(p)));
 // Choice and cash comparison are the same whichever cards are held.
 assert.deepEqual(r.payCash.choice,alone.payCash.choice);
 assert.deepEqual(r.cashComparison,alone.cashComparison);
 assert.deepEqual(alone.payCash.protections.otherCards,undefined);
 // The synthetic record is gone afterwards: the shipped record is back.
 assert.deepEqual(run('plan_flight',FARE,cards).payCash.protections.otherCards[0].needsThisCard,['travel-insurance']);
});

test('(c) no held card has a record: not_found for each, never "no coverage"',()=>{
 const cards=wallet('Morgan Stanley Platinum Card','Blue Cash Everyday');
 const r=run('plan_flight',FARE,cards),p=r.payCash.protections;
 sameChoice(r,cards,'flight',{amount:300,currency:'USD'});
 assert.equal(p.chosen.status,'not_found');assert.deepEqual(p.chosen.types,[]);
 assert.equal(p.otherCards,undefined);
 assert.deepEqual(p.notFound,['Blue Cash Everyday (US)']);
 assert.ok(!/no coverage|uncovered/i.test(JSON.stringify(p).replace(/never that it has no coverage/,'')));
});

test('plan_stay and plan_trip carry the same join for the hotel and each leg',()=>{
 const cards=wallet('Morgan Stanley Platinum Card','American Express Explorer Credit Card');
 const s=run('plan_stay',STAY,cards);
 sameChoice(s,cards,'hotel',{amount:1380,currency:'USD',nights:3});
 assert.equal(s.payCash.protections.chosen.name,s.payCash.choice.card);
 assert.deepEqual(s.payCash.protections.chosen.types,['travel-insurance']);
 assert.deepEqual(s.payCash.protections.notFound,['Morgan Stanley Platinum Card (US)']);
 const t=run('plan_trip',{airline:'Delta',programme:'Marriott',nights:3,...FARE,milesNeeded:25500,pointsPerNight:30000,cashRatePerNight:460,cashRateCurrency:'USD',when:'Dec 20-23'},cards);
 assert.ok(t.flight.payCash.protections&&t.stay.payCash.protections);
 assert.equal(t.stay.payCash.protections.chosen.name,t.stay.payCash.choice.card);
});

test('a wallet of many cards keeps the lists short',()=>{
 const r=run('plan_flight',FARE,all),p=r.payCash.protections;
 assert.ok(p.notFound.length<=5);assert.ok(p.notFoundOmitted>0);
 assert.ok(JSON.stringify(p).length<2500);
});

test('without a stated fare there is no payCash and so no join',()=>{
 assert.equal(run('plan_flight',{airline:'Delta',milesNeeded:25500},wallet('Morgan Stanley Platinum Card')).payCash,undefined);
});

test('the prompt tells the answer to name the trade-off, the guide to benefits and not-insurance-advice',()=>{
 assert.match(SYSTEM,/payCash\.protections/);assert.match(SYSTEM,/guide to benefits controls/);
});
