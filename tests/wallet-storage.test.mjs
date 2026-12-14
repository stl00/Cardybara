// #1064: a browser that refuses a write (full origin, blocked storage) must not lose a change silently. Every wallet
// writer answers false, leaves the stored value as it was and reports one event. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {build} from 'esbuild';

const root=new URL('..',import.meta.url).pathname;
const quota=()=>new DOMException('full','QuotaExceededError');
// `refuse(key)` decides which writes throw.
const store=(init={})=>{const m=new Map(Object.entries(init));const s={m,refuse:()=>false,getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>{if(s.refuse(k))throw quota();m.set(k,String(v));},removeItem:k=>m.delete(k)};return s;};
let events=[];
globalThis.window={dispatchEvent:e=>events.push(e.type),addEventListener(){},removeEventListener(){}};

let mod;
async function load(){
 if(mod)return mod;
 const {outputFiles:[bundle]}=await build({stdin:{contents:`export {saveCardEdits} from './src/CardEditor.jsx';
export {saveCardProductChoices} from './src/CardProductPicker.jsx';
export {savePaymentMarks} from './src/PaymentAssistant.jsx';
export {saveSettings} from './src/ReminderSettings.jsx';
export {savePointValues} from './src/PointValueSettings.jsx';
export {SAVE_FAILED_EVENT,writeStored,writeStoredAll} from './src/walletStorage.js';
export * from './src/manualBalances.js';
export * from './src/cardMergeFlow.js';`,resolveDir:root,loader:'jsx'},bundle:true,write:false,format:'cjs',platform:'node',jsx:'automatic',define:{'import.meta.env':'{}'},loader:{'.css':'empty','.png':'empty','.svg':'empty'},logLevel:'silent',external:['react','react-dom','react-dom/server']});
 const module={exports:{}};new Function('module','exports','require',bundle.text)(module,module.exports,createRequire(new URL('../package.json',import.meta.url)));
 return mod=module.exports;
}

test('each wallet writer answers false, keeps the stored value and reports the refused write',async()=>{
 const m=await load();
 const writers={
  'cardybara-card-edits-v1':()=>m.saveCardEdits([]),
  'card products':()=>m.saveCardProductChoices([]),
  'payment marks':()=>m.savePaymentMarks([]),
  'reminder settings':()=>m.saveSettings({enabled:false}),
  'point values':()=>m.savePointValues([]),
 };
 for(const [name,write] of Object.entries(writers)){
  const storage=globalThis.localStorage=store();
  assert.equal(write(),true,`${name}: saves`);
  const [[key]]=storage.m;storage.m.set(key,'"before"');storage.refuse=()=>true;events=[];
  assert.equal(write(),false,`${name}: refused`);
  assert.equal(storage.getItem(key),'"before"',`${name}: stored value unchanged`);
  assert.deepEqual(events,[m.SAVE_FAILED_EVENT],`${name}: one report, no change event`);
 }
 delete globalThis.localStorage;
});

test('manual balances answer false and stay unchanged when refused; import and sync still throw',async()=>{
 const m=await load(),storage=store(),entry={cardIds:['card-a'],programmeId:m.MANUAL_BALANCE_PROGRAMMES[0],amount:100};
 assert.equal(m.setManualBalance(storage,entry),true);
 const before=storage.getItem(m.MANUAL_BALANCES_KEY);storage.refuse=()=>true;
 assert.equal(m.setManualBalance(storage,{...entry,amount:200}),false);
 assert.equal(m.removeManualBalances(storage,'card-a'),false);
 assert.equal(m.copyManualBalances(storage,'card-a','card-b'),false);
 assert.equal(m.uncopyManualBalances(storage,'card-a','card-b'),false);
 assert.equal(storage.getItem(m.MANUAL_BALANCES_KEY),before);
 assert.throws(()=>m.storeManualBalances(storage,m.emptyManualBalances(),{replace:true}),{name:'QuotaExceededError'});
});

test('a change of several stores is saved whole or not at all, and blocked storage is a refusal too',async()=>{
 const m=await load(),storage=store({a:'1'});storage.refuse=k=>k==='c';
 assert.equal(m.writeStoredAll([['a',2],['b',3],['c',4]],storage),false);
 assert.deepEqual([...storage.m],[['a','1']]);
 Object.defineProperty(globalThis,'localStorage',{configurable:true,get(){throw new DOMException('blocked','SecurityError');}});
 assert.equal(m.writeStored('a',1),false);
 delete globalThis.localStorage;
});

test('a card merge the device cannot save throws, and the moved ledger records go back',async()=>{
 const m=await load();
 const manual={id:'manual-1',bank:'Chase',region:'US',tail:'1234',name:'Synthetic card'};
 const bank={id:'bank-1',bank:'Chase',region:'US',tail:'1234',name:'Synthetic card',identitySource:'bank-page'};
 const registry=JSON.stringify([manual,bank]),storage=store({'cardybara-wallet-cards-v1':registry});
 storage.refuse=()=>true;
 const costs=[{id:'cost-1',cardId:'manual-1',type:'fee',value:{}}],written=[];
 const io={readCostEvents:async()=>costs,readBenefitEvents:async()=>[],rewriteCostEvents:async rows=>written.push(rows.map(r=>r.cardId)),rewriteBenefitEvents:async()=>{}};
 await assert.rejects(m.answerMerge({storage,io,bankId:'bank-1',manualId:'manual-1',candidates:['manual-1']}),/not_saved/);
 assert.equal(storage.getItem('cardybara-wallet-cards-v1'),registry);
 assert.deepEqual(written.at(-1),['manual-1']);
});
