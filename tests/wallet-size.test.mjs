// How big a long-used wallet gets against the server's limits (stl00/Cardybara#1063, #1145). The wallet is synthetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import {heavyWalletDocument,HEAVY} from './heavy-wallet.mjs';
import {WALLET_FORMAT_VERSION,migrateWalletDocument} from '../src/walletDocument.js';
import {compactWalletWire} from '../src/walletWire.js';
import {validWalletDocument,MAX_NODES} from '../gateway/src/walletSchema.js';
import {WALLET_MAX_BYTES_DEFAULT} from '../gateway/src/accounts.js';

// #1145 asks for at most half the byte cap. The shorter benefit and bill marks (walletWire.js) bring the heavy wallet
// from 127% to 68% of the cap, so sync works again; the rest is the bounded sections (bank and point readings, typed
// balances, cost ledger) and is tracked in #1163. Until then the bar is 70% of the
// cap and 60% of the value limit; lower it, never raise it, with a new measurement in docs/GATEWAY.md.
const MAX_SHARE_OF_BYTES=0.7,MAX_SHARE_OF_NODES=0.6;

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
 assert.equal(validWalletDocument(d),true);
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
