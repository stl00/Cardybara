// Point balances typed in by the user (stl00/Cardybara#775). Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {MANUAL_BALANCES_KEY,applyManualBalances,cleanManualBalances,copyManualBalances,emptyManualBalances,mergeManualBalances,readManualBalances,removeManualBalances,setManualBalance,standingManualBalances,uncopyManualBalances} from '../src/manualBalances.js';
import {readWalletDocument,writeWalletDocument,replaceWalletDocument,migrateWalletDocument,isNewerWalletDocument,WALLET_FORMAT_VERSION,DOCUMENT_STORAGE} from '../src/walletDocument.js';
import {mergeWalletDocuments,CHANGE_EVENTS} from '../src/walletSync.js';
import {rewardAccounts} from '../src/rewardAccounts.js';
import {programmeTotals} from '../src/pointsPooling.js';
import {runWalletTool} from '../src/walletAgent.js';
import {validWalletDocument} from '../gateway/src/walletSchema.js';
import {assertWalletBody} from './helpers/account-body.mjs';
import {checkAccountBody} from '../scripts/check-web.mjs';

const MR='programme.amex-membership-rewards-us',UR='programme.chase-ultimate-rewards';
const card=(id,bank,name)=>({id,bank,region:'US',currency:'USD',name,tail:'0000'});
const gold=card('ag','Amex US','American Express Gold Card'),plat=card('ap','Amex US','The Platinum Card'),csp=card('cp','Chase','Chase Sapphire Preferred'),cfu=card('cf','Chase','Freedom Unlimited');
const cards=[gold,plat,csp,cfu];
const T0=Date.parse('2030-01-01T10:00:00Z'),T1=Date.parse('2030-02-01T10:00:00Z'),T2=Date.parse('2030-03-01T10:00:00Z');
const memory=()=>{const m=new Map();return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)};};
const ledgers={readBenefitEvents:async()=>[],readCostEvents:async()=>[],importBenefitEvents:async()=>{},importCostEvents:async()=>{}};
const reading=(c,label,amount,at)=>({id:`observed-${c.bank}-${c.id}`,card:c.id,bank:c.bank,region:'US',label,amount,unit:'points',date:new Date(at).toISOString().slice(0,10),capturedAt:new Date(at).toISOString()});
const accounts=(storage,observations=[])=>rewardAccounts(applyManualBalances({cards,rewards:[],rewardObservations:observations},readManualBalances(storage)));
const total=(a,id)=>programmeTotals(a.current).totals.find(t=>t.programmeId===id);
const set=(storage,cardId,programmeId,amount,at=T1)=>setManualBalance(storage,{cardIds:[cardId],programmeId,amount},at);

test('a typed balance is the programme total; a newer bank reading replaces it, an older one does not, never added',()=>{
 const storage=memory();set(storage,'ag',MR,50000);set(storage,'cp',UR,7000);
 assert.equal(total(accounts(storage),MR).amount,50000);assert.equal(total(accounts(storage),MR).source,'manual');
 assert.equal(total(accounts(storage),UR).amount,7000);assert.equal(total(accounts(storage),UR).manualCount,1);
 const older=accounts(storage,[reading(gold,'Membership Rewards',100,T0),reading(csp,'Ultimate Rewards',200,T0)]);
 assert.equal(total(older,MR).amount,50000);assert.equal(total(older,UR).amount,7000);
 const newer=accounts(storage,[reading(gold,'Membership Rewards',100,T2),reading(csp,'Ultimate Rewards',200,T2),reading(cfu,'Ultimate Rewards',30,T0)]);
 assert.equal(total(newer,MR).amount,100);assert.equal(total(newer,MR).source,undefined);
 assert.equal(total(newer,UR).amount,230);assert.equal(total(newer,UR).manualCount,undefined);
 // The pool is one balance: a reading on another card of the pool also replaces an older entry, and a typed one
 // does not raise the "cards disagree" warning.
 assert.equal(total(accounts(storage,[reading(plat,'Membership Rewards',900,T2)]),MR).amount,900);
 assert.equal(total(accounts(storage,[reading(plat,'Membership Rewards',900,T0)]),MR).readingsDiffer,false);
});

test('clearing returns to unknown, and only US MR and UR whole numbers are kept',()=>{
 const storage=memory();set(storage,'ag',MR,50000);set(storage,'ag',MR,null);
 assert.equal(total(accounts(storage),MR),undefined,'unknown, not zero');
 for(const amount of [-1,1.5,'5',1e10,undefined])assert.throws(()=>set(storage,'cp',UR,amount),/invalid_manual_balance/);
 assert.throws(()=>set(storage,'cp','programme.amex-membership-rewards-hk',5),/invalid_manual_balance/);
 assert.deepEqual(cleanManualBalances({schema:2,rows:[]}),emptyManualBalances());
});

test('backup export and import and sync round-trip typed balances; a clear is not undone by an older copy',async()=>{
 const A=memory(),B=memory();set(A,'ag',MR,50000);
 const doc=JSON.parse(JSON.stringify(await readWalletDocument({storage:A,...ledgers})));
 assert.equal(doc.manualBalances.rows[0].amount,50000);
 assert.ok(DOCUMENT_STORAGE[MANUAL_BALANCES_KEY].startsWith('manualBalances'));assert.ok(CHANGE_EVENTS.includes('cardybara-manual-balances-change'));
 assert.equal(validWalletDocument(doc),true,'the deployed gateway schema takes the section');assertWalletBody({document:doc});
 await writeWalletDocument(doc,{storage:B,...ledgers});assert.deepEqual(readManualBalances(B),readManualBalances(A));
 set(B,'ag',MR,null,T2);
 const local=await readWalletDocument({storage:B,...ledgers});
 const merged=mergeWalletDocuments({base:doc,local,remote:doc,localNewer:false});
 assert.equal(merged.manualBalances.rows[0].amount,null);
 await replaceWalletDocument(merged,{storage:A,...ledgers});assert.equal(readManualBalances(A).rows[0].amount,null);
 await writeWalletDocument(doc,{storage:A,...ledgers});assert.equal(readManualBalances(A).rows[0].amount,null,'an older backup does not bring it back');
 // A removed card's entry goes with it.
 const gone=mergeWalletDocuments({base:null,local:{...doc,walletCards:{cards:[],removed:[{id:'ag',bank:'Amex US',tail:'0000'}]}},remote:doc,localNewer:true});
 assert.deepEqual(gone.manualBalances,emptyManualBalances());
 removeManualBalances(B,'ag');assert.deepEqual(readManualBalances(B),emptyManualBalances());
});

test('the sync boundary allows only card, programme, amount and entry time in a typed balance row (#1036)',async()=>{
 const storage=memory();set(storage,'ag',MR,50000);set(storage,'cp',UR,7000);set(storage,'cp',UR,null,T2);
 const doc=await readWalletDocument({storage,...ledgers});
 assert.deepEqual(doc.manualBalances.rows.map(r=>r.amount),[50000,null]);
 assert.deepEqual(checkAccountBody(JSON.stringify({document:doc})),[]);
 const row=doc.manualBalances.rows[0];
 const check=section=>checkAccountBody({document:{...doc,manualBalances:section}});
 for(const [bad,key] of [[{note:'synthetic'},'key note'],[{amount:'5'},'amount'],[{amount:-1},'amount'],[{amount:1.5},'amount'],
   [{programmeId:'programme.amex-membership-rewards-hk'},'programmeId'],[{at:'yesterday'},'at'],[{card:'free text from a page'},'card']]){
  const problems=check({schema:1,rows:[{...row,...bad}]});
  assert.equal(problems.length,1,key);assert.match(problems[0],new RegExp(`typed balance ${key}`));
 }
 for(const section of [{schema:2,rows:[]},{schema:1,rows:[],label:'synthetic'},{schema:1},null])assert.equal(check(section).length,1);
});

test('format 7: a version 6 document upgrades with an empty manualBalances section',()=>{
 assert.ok(WALLET_FORMAT_VERSION>=7);
 const v6={formatVersion:6,favorites:['a'],rewardReadings:{schema:1,rows:[]}};
 const doc=migrateWalletDocument(v6);
 assert.equal(doc.formatVersion,WALLET_FORMAT_VERSION);assert.deepEqual(doc.manualBalances,emptyManualBalances());assert.deepEqual(doc.favorites,['a']);
 assert.equal(isNewerWalletDocument({formatVersion:WALLET_FORMAT_VERSION+1}),true);
 assert.deepEqual(mergeManualBalances(undefined,undefined),emptyManualBalances());
});

test('a card merge moves the entry and its undo does not leave it counted twice',()=>{
 const storage=memory();set(storage,'cf',UR,4000);
 copyManualBalances(storage,'cf','cp');
 assert.equal(readManualBalances(storage).rows.find(r=>r.card==='cp').amount,4000);
 uncopyManualBalances(storage,'cf','cp',T2);
 assert.deepEqual(readManualBalances(storage).rows.map(r=>[r.card,r.amount]),[['cf',4000],['cp',null]]);
});

const run=(name,balances,args={})=>runWalletTool({id:'c1',type:'function',function:{name,arguments:JSON.stringify(args)}},{cards,events:[],day:'2030-03-02',balances});
test('points_accounts and convert_points give a standing typed balance with source manual and its date, never a bank reading',()=>{
 const storage=memory();set(storage,'ag',MR,50000);set(storage,'cp',UR,7000);
 const standing=standingManualBalances(accounts(storage,[reading(cfu,'Ultimate Rewards',123456,T2)]));
 const rows=run('points_accounts',standing).enteredBalances;
 assert.deepEqual(rows,[{programme:'Membership Rewards',region:'US',scope:'shared pool',points:50000,source:'manual',enteredOn:'2030-02-01'},{programme:'Ultimate Rewards',region:'US',cardName:csp.name,points:7000,source:'manual',enteredOn:'2030-02-01'}]);
 assert.deepEqual(run('convert_points',standing).enteredBalances,rows);
 assert.ok(!JSON.stringify(run('points_accounts',standing)).includes('123456'));
 assert.deepEqual(standingManualBalances(accounts(storage,[reading(gold,'Membership Rewards',1,T2),reading(csp,'Ultimate Rewards',2,T2)])),[],'a replaced entry is not reported');
 for(const name of ['points_accounts','convert_points'])assert.equal(run(name,undefined).enteredBalances,undefined,'without balances the result is unchanged');
});

test('the rewards page labels a typed balance, starts the trial from it and masks it in hidden mode',async()=>{
 const {build}=await import('esbuild'),root=new URL('..',import.meta.url).pathname;
 const {outputFiles:[bundle]}=await build({stdin:{contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import RewardsView from './src/RewardsView.jsx';import {activateLanguage} from './src/i18n-core.js';export const render=(props,language)=>{activateLanguage(language);return renderToStaticMarkup(React.createElement(RewardsView,props));};`,resolveDir:root,loader:'jsx'},bundle:true,write:false,format:'cjs',platform:'node',jsx:'automatic',loader:{'.css':'empty','.png':'empty','.svg':'empty'},logLevel:'silent',external:['react','react-dom','react-dom/server']});
 const module={exports:{}};new Function('module','exports','require',bundle.text)(module,module.exports,createRequire(new URL('../package.json',import.meta.url)));
 const storage=memory();set(storage,'ag',MR,43210);
 const render=(hidden,language='zh-CN')=>module.exports.render({accounts:accounts(storage),cards,hidden,count:n=>hidden?'••••':Number(n).toLocaleString('en-US')},language);
 const html=render(false);
 assert.ok(html.includes('你手动输入 · ')&&!html.includes('采集于'));
 assert.ok(html.includes('积分池 · 43,210'),'the transfer trial starts from it');
 assert.ok(html.includes('placeholder="43,210"'));assert.ok(html.includes('手动输入余额'));
 assert.ok(render(false,'en-US').includes('Entered by you · '));
 assert.ok(!/43,210|43210/.test(render(true)));
});
