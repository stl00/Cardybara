// Point balances in the synced wallet (stl00/Cardybara#1001): one row per card and programme, nothing from the bank
// page, the later reading wins, and the other device shows it. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {REWARD_READINGS_KEY,cleanRewardReadings,mergeRewardReadings,readRewardReadings,storeCollectorRewards,removeRewardReadings,applyRewardReadings,emptyRewardReadings} from '../src/rewardReadings.js';
import {readWalletDocument,writeWalletDocument,replaceWalletDocument,migrateWalletDocument,isNewerWalletDocument,WALLET_FORMAT_VERSION,DOCUMENT_STORAGE,DEVICE_ONLY} from '../src/walletDocument.js';
import {mergeWalletDocuments} from '../src/walletSync.js';
import {rewardAccounts} from '../src/rewardAccounts.js';
import {validWalletDocument} from '../gateway/src/walletSchema.js';
import {assertWalletBody} from './helpers/account-body.mjs';
import {checkAccountBody} from '../scripts/check-web.mjs';

const AT='2030-12-01T10:00:00Z',LATER='2030-12-02T10:00:00Z';
const MR='Membership Rewards',UR='Ultimate Rewards';
const row=(card,amount,extra={})=>({card,bank:card.startsWith('amex')?'Amex US':'Chase',label:card.startsWith('amex')?MR:UR,amount,unit:'points',capturedAt:AT,method:'rules',...extra});
const section=(...rows)=>({schema:1,rows});
const memory=()=>{const m=new Map();return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)};};
const ledgers={readBenefitEvents:async()=>[],readCostEvents:async()=>[],importBenefitEvents:async()=>{},importCostEvents:async()=>{}};
const cards=[{id:'amex-1',bank:'Amex US',region:'US'},{id:'chase-1',bank:'Chase',region:'US'}];
const record=(cardId,value,extra={})=>({kind:'reward',cardId,bank:cardId.startsWith('amex')?'Amex US':'Chase',region:'US',key:cardId.startsWith('amex')?MR:UR,value,currency:'points',capturedAt:AT,method:'rules',evidence:'SYNTHETIC PAGE TEXT',page:'https://example.test/rewards',...extra});

test('collector records become rows without evidence or page, and round-trip through the wallet document',async()=>{
 const A=memory(),B=memory();
 storeCollectorRewards(A,[record('amex-1',1200),record('chase-1',3400,{method:'ai'}),record('gone-1',5),{kind:'offer',cardId:'amex-1',bank:'Amex US'}],cards);
 const doc=await readWalletDocument({storage:A,...ledgers});
 assert.deepEqual(doc.rewardReadings,section(row('amex-1',1200),row('chase-1',3400,{method:'ai'})));
 assert.ok(!/SYNTHETIC PAGE|example\.test|evidence|collector/.test(JSON.stringify(doc)));
 assert.equal(validWalletDocument(JSON.parse(JSON.stringify(doc))),true,'the deployed gateway schema takes the section');
 assertWalletBody({document:doc});
 await writeWalletDocument(JSON.parse(JSON.stringify(doc)),{storage:B,...ledgers});
 assert.deepEqual(readRewardReadings(B),doc.rewardReadings);
 assert.ok(DOCUMENT_STORAGE[REWARD_READINGS_KEY].startsWith('rewardReadings'));
 assert.ok(!(REWARD_READINGS_KEY in DEVICE_ONLY));
});

test('evidence, unknown keys and malformed values are dropped on the way in and on the way out',async()=>{
 const dirty=row('amex-1',10,{evidence:'SYNTHETIC PAGE TEXT',page:'https://example.test/',collector:true,method:'guess'});
 const bad=[{label:''},{label:'<b>Points</b>'},{label:'x'.repeat(61)},{label:'Card 123456789'},{amount:-1},{amount:Infinity},{amount:'10'},{unit:'<i>'},{capturedAt:'Dec 1'},{capturedAt:null},{card:'../x'},{bank:''}].map(x=>row('chase-1',1,x));
 const {method,...want}=row('amex-1',10);
 assert.deepEqual(cleanRewardReadings(section(dirty,...bad,null,'x')),section(want));
 for(const s of [null,[],{schema:2,rows:[row('amex-1',1)]},{schema:1,rows:{}}])assert.deepEqual(cleanRewardReadings(s),emptyRewardReadings());
 // In: a document written by someone else.
 const B=memory();
 await replaceWalletDocument({formatVersion:WALLET_FORMAT_VERSION,rewardReadings:section(dirty,...bad)},{storage:B,...ledgers});
 assert.ok(!/SYNTHETIC|evidence|page|collector/.test(B.getItem(REWARD_READINGS_KEY)));
 // Out: a store someone tampered with.
 B.setItem(REWARD_READINGS_KEY,JSON.stringify(section(dirty,...bad)));
 assert.deepEqual((await readWalletDocument({storage:B,...ledgers})).rewardReadings,section(want));
 assert.ok(checkAccountBody({rewardReadings:section({...row('amex-1',1),evidence:'x'})}).length);
 assert.ok(checkAccountBody({rewardReadings:section({...row('amex-1',1),tabId:3})}).length);
});

test('per card and programme the later reading wins, and two cards keep their own balances',()=>{
 const a=section(row('amex-1',100),row('chase-1',900,{capturedAt:LATER}));
 const b=section(row('amex-1',200,{capturedAt:LATER,label:'Membership Rewards® Points'}),row('chase-1',800));
 for(const m of [mergeRewardReadings(a,b),mergeRewardReadings(b,a)])assert.deepEqual(m.rows.map(r=>[r.card,r.amount]),[['amex-1',200],['chase-1',900]]);
});

test('three-way sync keeps a reading from either side; a removed card drops its readings and a folded card\'s follow it',()=>{
 const card=(id,bank,tail,identitySource='manual')=>({id,bank,tail,name:'Synthetic '+id,region:'US',currency:'USD',identitySource});
 const doc=(over)=>migrateWalletDocument({formatVersion:WALLET_FORMAT_VERSION,...over});
 const base=doc({rewardReadings:section(row('amex-1',1),row('chase-1',2))});
 const local=doc({rewardReadings:section(row('amex-1',11,{capturedAt:LATER}),row('chase-1',2))});
 const remote=doc({rewardReadings:section(row('amex-1',1),row('chase-1',22,{capturedAt:LATER}))});
 const merged=mergeWalletDocuments({base,local,remote,localNewer:false});
 assert.deepEqual(merged.rewardReadings.rows.map(r=>r.amount),[11,22]);
 const removed=mergeWalletDocuments({base,local,remote:doc({walletCards:{cards:[],removed:[{id:'chase-1',bank:'Chase',tail:'1111'}]},rewardReadings:remote.rewardReadings}),localNewer:true});
 assert.deepEqual(removed.rewardReadings.rows.map(r=>r.card),['amex-1']);
 const folded=mergeWalletDocuments({base:null,localNewer:true,
  local:doc({walletCards:{cards:[card('chase-1','Chase','1111')],removed:[]}}),
  remote:doc({walletCards:{cards:[card('chase-9','Chase','1111','bank-page')],removed:[]},rewardReadings:section(row('chase-9',7))})});
 assert.deepEqual(folded.rewardReadings.rows.map(r=>[r.card,r.amount]),[['chase-1',7]]);
});

test('clearing a bank in the collector drops what it read here, not what another device read; removing a card drops its rows',async()=>{
 const storage=memory();
 storeCollectorRewards(storage,[record('chase-1',50)],cards);
 await replaceWalletDocument({formatVersion:WALLET_FORMAT_VERSION,rewardReadings:section(row('amex-1',7),row('chase-1',50))},{storage,...ledgers});
 storeCollectorRewards(storage,[],cards);
 assert.deepEqual(readRewardReadings(storage).rows.map(r=>r.card),['amex-1']);
 removeRewardReadings(storage,'amex-1');
 assert.deepEqual(readRewardReadings(storage),emptyRewardReadings());
});

test('the other device shows each balance on its own card with the read date, pooling left unconfirmed',()=>{
 const data=applyRewardReadings({cards,rewards:[]},section(row('amex-1',1200),row('chase-1',3400),row('chase-2',9)));
 assert.deepEqual(data.rewardObservations.map(r=>[r.card,r.amount,r.poolStatus,r.capturedAt]),[['amex-1',1200,'unconfirmed',AT],['chase-1',3400,'unconfirmed',AT]]);
 assert.ok(data.rewardObservations.every(r=>r.date));
 assert.deepEqual(rewardAccounts(data).current.map(r=>r.amount),[1200,3400]);
 const newer={cards,rewardObservations:[{...data.rewardObservations[0],amount:5,capturedAt:LATER}]};
 assert.equal(applyRewardReadings(newer,section(row('amex-1',1200))).rewardObservations[0].amount,5);
});

test('format 6: a version 5 document upgrades with an empty rewardReadings section (#1001)',()=>{
 assert.ok(WALLET_FORMAT_VERSION>=6);
 const v5={formatVersion:5,favorites:['a'],bankReadings:{schema:1,banks:{}},plaidLinks:{schema:1,links:[{key:'p:a',cardId:'amex-1'}]}};
 const doc=migrateWalletDocument(v5);
 assert.equal(doc.formatVersion,WALLET_FORMAT_VERSION);
 assert.deepEqual(doc.rewardReadings,emptyRewardReadings());
 for(const k of ['favorites','bankReadings','plaidLinks'])assert.deepEqual(doc[k],v5[k],k);
 assert.equal(isNewerWalletDocument({formatVersion:WALLET_FORMAT_VERSION+1}),true);
});
