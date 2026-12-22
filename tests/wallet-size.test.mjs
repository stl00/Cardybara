// How big a long-used wallet gets against the server's limits (stl00/Cardybara#1063, #1145). The wallet is synthetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import {heavyWalletDocument,HEAVY} from './heavy-wallet.mjs';
import {MAX_OFFER_ROWS,cleanOfferReadings} from '../src/offerReadings.js';
import {MAX_LOGGED,emptyChangeLog} from '../src/changeLog.js';
import {WALLET_FORMAT_VERSION,migrateWalletDocument} from '../src/walletDocument.js';
import {compactWalletWire} from '../src/walletWire.js';
import {validWalletDocument,MAX_NODES} from '../gateway/src/walletSchema.js';
import {WALLET_MAX_BYTES_DEFAULT} from '../gateway/src/accounts.js';

// The bar of #1145 and #1163: at most half the byte cap, from the shorter form of walletWire.js. Lower it, never raise it,
// with a new measurement in docs/GATEWAY.md.
const MAX_SHARE_OF_BYTES=0.5,MAX_SHARE_OF_NODES=0.6;

const bytes=value=>Buffer.byteLength(JSON.stringify(value));
// Counted as validWalletDocument counts: the document, and every value inside it.
const nodes=value=>1+(value&&typeof value==='object'?Object.values(value).reduce((n,v)=>n+nodes(v),0):0);

test('the heavy wallet is the same bytes on every run',async()=>{
 assert.equal(JSON.stringify(await heavyWalletDocument()),JSON.stringify(await heavyWalletDocument()));
});

test('the heavy wallet keeps every row and fits the server schema',async()=>{
 const d=await heavyWalletDocument(),months=HEAVY.cards*HEAVY.months;
 // The stores drop a row they cannot read without saying so, which would make the measured size too small.
 assert.equal(d.walletCards.cards.length,HEAVY.cards);
 assert.equal(d.walletCards.removed.length,HEAVY.removedCards);
 assert.equal(d.cardEdits.edits.length,HEAVY.cards);
 assert.equal(d.cardProducts.choices.length,HEAVY.cards);
 assert.equal(d.paymentMarks.marks.length,months);
 assert.equal(d.personalBenefits.events.length,months);
 assert.equal(d.costLedger.events.length,HEAVY.cards*(HEAVY.feeYears+1));
 assert.equal(Object.values(d.bankReadings.banks).flatMap(b=>b.patches).length,HEAVY.cards);
 assert.equal(d.rewardReadings.rows.length,200);
 assert.equal(d.manualBalances.rows.length,HEAVY.manualBalanceRows);
 assert.equal(d.plaidLinks.links.length,18);
 assert.equal(d.favorites.length,HEAVY.cards);
 assert.equal(d.offerReadings.cards.reduce((n,c)=>n+c.offers.length,0),MAX_OFFER_ROWS);
 assert.equal(d.changeLog.sets.reduce((n,s)=>n+s.changes.length,0),MAX_LOGGED);
 // Sync sends the short form, checked next; in full, the marks alone are near the value limit, so the log is checked apart.
 assert.equal(validWalletDocument({...d,changeLog:emptyChangeLog()}),true);
 assert.equal(validWalletDocument({changeLog:d.changeLog}),true);
 assert.equal(validWalletDocument(compactWalletWire(migrateWalletDocument(d))),true);
});

test('the heavy wallet as sync sends it fits the byte cap and the value limit with room to spare',async t=>{
 const full=migrateWalletDocument(await heavyWalletDocument()),document=compactWalletWire(full);
 // The request body walletSync sends; the server's cap counts the `document` part of it.
 const size=bytes({baseRevision:1,formatVersion:WALLET_FORMAT_VERSION,document});
 const percent=n=>`${Math.round(n/WALLET_MAX_BYTES_DEFAULT*100)}%`;
 for(const [section,value] of Object.entries(document))t.diagnostic(`${section}: ${bytes(value)} bytes (${percent(bytes(value))} of the cap), ${nodes(value)} values`);
 t.diagnostic(`request body: ${size} bytes (${percent(size)} of the ${WALLET_MAX_BYTES_DEFAULT} byte cap), ${nodes(document)} of ${MAX_NODES} schema nodes`);
 assert.ok(size<=WALLET_MAX_BYTES_DEFAULT*MAX_SHARE_OF_BYTES,`${size} bytes is more than ${MAX_SHARE_OF_BYTES*100}% of the cap`);
 assert.ok(nodes(document)<=MAX_NODES*MAX_SHARE_OF_NODES,`${nodes(document)} values is more than ${MAX_SHARE_OF_NODES*100}% of the limit`);
 // Nothing is dropped to get there: the server copy reads back as the full document, every mark included.
 assert.deepEqual(migrateWalletDocument(JSON.parse(JSON.stringify(document))),full);
});

test('offers at their widest text still fit the byte cap and the schema, and none is dropped',async()=>{
 const d=await heavyWalletDocument();
 const wide=n=>({merchant:'M'.repeat(80-String(n).length)+n,valueText:'V'.repeat(60),endDate:'2027-01-31',status:'added',readAt:'2026-12-01T12:00:00.000+00:00',source:'S'.repeat(60)});
 const cards=d.offerReadings.cards.map((c,i)=>({...c,bank:'B'.repeat(30),offers:c.offers.map((_,n)=>wide(i*100+n))}));
 const document=compactWalletWire(migrateWalletDocument({...d,offerReadings:cleanOfferReadings({schema:1,cards})}));
 assert.equal(document.offerReadings.cards.reduce((n,c)=>n+c.offers.length,0),MAX_OFFER_ROWS);
 const size=bytes({baseRevision:1,formatVersion:WALLET_FORMAT_VERSION,document});
 assert.ok(size<WALLET_MAX_BYTES_DEFAULT&&nodes(document)<MAX_NODES);
 assert.equal(validWalletDocument(document),true);
});
