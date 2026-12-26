// #1291: the status of each bank's last read travels with the synced readings as a small enum, so a read that stopped at
// the bank's sign-in page does not come back as "updated", and a phone can say that the computer needs a sign-in. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readingsFromLive,mergeBankReadings,storeBankReadings,readBankReadings,readStatusLines,READ_STATUSES} from '../src/bankReadings.js';
import {LIVE_KEY} from '../src/live.js';
import {migrateWalletDocument,isNewerWalletDocument,WALLET_FORMAT_VERSION} from '../src/walletDocument.js';
import {compactWalletWire,expandWalletWire} from '../src/walletWire.js';

const memory=()=>{const m=new Map();return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)};};
const T1='2026-12-01T10:00:00Z',T2='2026-12-10T10:00:00Z';
const entry=(status,attemptedAt=T2,at=T1)=>({status,attemptedAt,hasTab:true,tabId:9,receivedCount:1,patches:[{id:'card-a',capturedAt:at,fields:{balance:250.5},locale:'en-US'}]});

test('a failed read keeps its kind through readingsFromLive, merge and store',()=>{
 assert.deepEqual(READ_STATUSES,['updated','partial','needs_login','needs_confirmation','failed']);
 for(const status of READ_STATUSES){
  const out=readingsFromLive({Chase:entry(status)});
  assert.equal(out.banks.Chase.status,status,status);
  const merged=mergeBankReadings(out,out);
  assert.equal(merged.banks.Chase.status,status);
  const storage=memory();storeBankReadings(storage,merged);
  assert.equal(JSON.parse(storage.getItem(LIVE_KEY)).Chase.status,status);
  assert.equal(readBankReadings(storage).banks.Chase.status,status);
 }
});

test('every other job status, and an unknown one, syncs as failed; a read still under way is partial',()=>{
 for(const s of ['load_error','timeout','no_data','ambiguous','interrupted','cancelled','navigation_changed','tab_closed','cleared','disconnected','bogus',''])assert.equal(readingsFromLive({Chase:entry(s)}).banks.Chase.status,'failed',s);
 for(const s of ['queued','opening','navigating','capturing'])assert.equal(readingsFromLive({Chase:entry(s)}).banks.Chase.status,'partial',s);
});

test('the upload holds the status word and time, not the job status text',()=>{
 const out=readingsFromLive({Chase:{...entry('needs_login'),evidence:'page text',error:'boom',url:'https://bank.example/login'}});
 assert.deepEqual(Object.keys(out.banks.Chase).sort(),['attemptedAt','patches','status']);
 assert.ok(!JSON.stringify(out).match(/page text|boom|bank\.example/));
});

test('this desktop keeps its own failed read after a sync that brings an older successful copy',()=>{
 const local=readingsFromLive({Chase:entry('needs_login',T2,T1)});
 const remote=readingsFromLive({Chase:entry('updated','2026-12-05T10:00:00Z','2026-12-05T10:00:00Z')});
 const storage=memory();
 storage.setItem(LIVE_KEY,JSON.stringify({Chase:entry('needs_login',T2,T1)}));
 storeBankReadings(storage,mergeBankReadings(readBankReadings(storage),remote));
 const live=JSON.parse(storage.getItem(LIVE_KEY)).Chase;
 assert.equal(live.status,'needs_login','the device keeps its own detailed status');
 assert.equal(live.attemptedAt,T2);
 assert.equal(mergeBankReadings(remote,local).banks.Chase.status,'needs_login');
 assert.equal(mergeBankReadings(local,remote).banks.Chase.status,'needs_login');
});

test('a phone receiving it lists the earlier reading with its date and the failed attempt',()=>{
 const synced=mergeBankReadings(readingsFromLive({Chase:entry('needs_login',T2,T1)}),{schema:1,banks:{}});
 const storage=memory();storeBankReadings(storage,synced);
 const lines=readStatusLines(JSON.parse(storage.getItem(LIVE_KEY)));
 assert.deepEqual(lines,[{bank:'Chase',readAt:T1,status:'needs_login',attemptedAt:T2}]);
 assert.deepEqual(readStatusLines({}),[]);
});

test('wallet format 14: a version 13 document carries over and a newer copy is read without writing',()=>{
 assert.ok(WALLET_FORMAT_VERSION>=14);
 const bankReadings=readingsFromLive({Chase:entry('updated')});
 const doc=migrateWalletDocument({formatVersion:13,bankReadings});
 assert.equal(doc.formatVersion,WALLET_FORMAT_VERSION);assert.deepEqual(doc.bankReadings,bankReadings);
 assert.equal(isNewerWalletDocument({formatVersion:WALLET_FORMAT_VERSION+1}),true);
 assert.equal(isNewerWalletDocument({formatVersion:WALLET_FORMAT_VERSION}),false);
 const failed={...doc,bankReadings:readingsFromLive({Chase:entry('needs_login')})};
 assert.equal(expandWalletWire(compactWalletWire(failed)).bankReadings.banks.Chase.status,'needs_login','the shorter wire form keeps it');
});
