// How big a long-used wallet gets against the server's cap (stl00/Cardybara#1063). The wallet is synthetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import {heavyWalletDocument,HEAVY} from './heavy-wallet.mjs';
import {WALLET_FORMAT_VERSION} from '../src/walletDocument.js';
import {validWalletDocument,MAX_NODES} from '../gateway/src/walletSchema.js';
import {WALLET_MAX_BYTES_DEFAULT} from '../gateway/src/accounts.js';

// The heavy wallet is already over half the cap (over the whole cap, in fact), so the half-cap target cannot be
// asserted yet. Until the follow-up of #1063 brings it down, growth past the measured size plus 10% fails here.
// Raise this only with a new measurement in docs/GATEWAY.md.
const MEASURED_BYTES=667949;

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
});

test('the heavy wallet does not grow past its measured size',async t=>{
 const document=await heavyWalletDocument();
 // The request body walletSync sends; the server's cap counts the `document` part of it.
 const size=bytes({baseRevision:1,formatVersion:WALLET_FORMAT_VERSION,document});
 const percent=n=>`${Math.round(n/WALLET_MAX_BYTES_DEFAULT*100)}%`;
 for(const [section,value] of Object.entries(document))t.diagnostic(`${section}: ${bytes(value)} bytes (${percent(bytes(value))} of the cap)`);
 t.diagnostic(`request body: ${size} bytes (${percent(size)} of the ${WALLET_MAX_BYTES_DEFAULT} byte cap), ${nodes(document)} of ${MAX_NODES} schema nodes`);
 assert.ok(size<=Math.floor(MEASURED_BYTES*1.1),`${size} bytes is more than ${MEASURED_BYTES} plus 10%`);
});
