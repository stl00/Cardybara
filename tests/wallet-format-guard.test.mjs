// Format-version guard (stl00/Cardybara#1322). #1297 added card-edit fields without raising WALLET_FORMAT_VERSION, so a
// build from before it would have dropped them on merge and reopened a closed card everywhere. This pins what the synced
// document carries together with the version: change one without the other and the test says what to do.
// Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {WALLET_FORMAT_VERSION,migrateWalletDocument,isNewerWalletDocument} from '../src/walletDocument.js';
import {CARD_EDIT_FIELDS,mergeCardEdits} from '../src/cardEdits.js';

// When you change one of these on purpose: raise WALLET_FORMAT_VERSION in src/walletDocument.js, add the migration
// (a no-op is fine) and a comment line naming the issue, then update this pin in the same commit.
const PINNED={
 version:14,
 cardEditFields:['name','tail','bank','feeDate','hidden','bill','closed','openedOn','bonusOn'],
 sections:['bankReadings','cardEdits','cardMerges','cardProducts','changeLog','costLedger','favorites','manualBalances','offerReadings','paymentMarks','personalBenefits','plaidLinks','pointValues','reminderSettings','rewardReadings','walletCards'],
};
const FIX='Synced wallet fields changed without a format bump. Raise WALLET_FORMAT_VERSION in src/walletDocument.js (older builds must read the copy without writing and ask for a reload), add a migration and a comment line naming the issue, then update PINNED in tests/wallet-format-guard.test.mjs.';

test('card edit fields and the format version change together',()=>{
 assert.deepEqual([...CARD_EDIT_FIELDS],PINNED.cardEditFields,FIX);
 assert.equal(WALLET_FORMAT_VERSION,PINNED.version,FIX);
});

test('the document sections and the format version change together',()=>{
 const sections=Object.keys(migrateWalletDocument({})).filter(k=>k!=='formatVersion').sort();
 assert.deepEqual(sections,PINNED.sections,FIX);
});

test('closed-card edit fields survive a migration from every older version unchanged',()=>{
 const edits={schema:1,edits:{'c-1':{closed:{value:true,at:'2026-11-04T00:00:00.000Z'},openedOn:{value:'2024-01-15',at:'2026-11-04T00:00:00.000Z'},bonusOn:{value:'2024-04-15',at:'2026-11-04T00:00:00.000Z'}}}};
 for(const v of [11,12,13]){
  const out=migrateWalletDocument({formatVersion:v,cardEdits:edits});
  assert.equal(out.formatVersion,WALLET_FORMAT_VERSION);
  assert.deepEqual(out.cardEdits,edits);
 }
});

test('a copy one version newer than this build is read without writing',()=>{
 assert.equal(isNewerWalletDocument({formatVersion:WALLET_FORMAT_VERSION+1}),true);
 assert.equal(isNewerWalletDocument({formatVersion:WALLET_FORMAT_VERSION}),false);
 assert.throws(()=>migrateWalletDocument({formatVersion:WALLET_FORMAT_VERSION+1}),/wallet_format_newer/);
});
