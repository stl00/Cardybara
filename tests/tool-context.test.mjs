// The tools give one answer on the page and on the synced document (stl00/Cardybara#1396). The page side goes through this
// device's storage and the functions src/main.jsx uses; the other side through the document as sync uploads it. Synthetic only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readWalletDocument,writeWalletDocument,IMPORT_KEY,WALLET_FORMAT_VERSION} from '../src/walletDocument.js';
import {compactWalletWire} from '../src/walletWire.js';
import {validWalletDocument} from '../gateway/src/walletSchema.js';
import {walletToolContext,walletAsShown} from '../src/toolContext.js';
import {runWalletTool} from '../src/walletAgent.js';
import {agentTools} from '../src/walletAgent.js';
import {WALLET_CARDS_KEY,WALLET_REMOVED_KEY,mergeWalletCards,newWalletCard,withoutRemoved} from '../src/walletRegistry.js';
import {readCardEdits} from '../src/cardEdits.js';
import {readCardProductChoices} from '../src/cardProductChoice.js';
import {readPointValueOverrides} from '../src/pointValues.js';
import {applyLive,LIVE_KEY} from '../src/live.js';
import {applyRewardReadings,readRewardReadings} from '../src/rewardReadings.js';
import {applyManualBalances,readManualBalances,standingManualBalances} from '../src/manualBalances.js';
import {rewardAccounts} from '../src/rewardAccounts.js';
import {heldCards,closedCards,heldWallet} from '../src/heldCards.js';
import {namedForTools} from '../src/walletSummary.js';
import {creditMark,decisionIds} from '../evals/fixtures.mjs';
import {evalToolCalls,extraArgs,extraToolCalls} from './helpers/eval-tool-calls.mjs';

const LANGUAGES=['en-US','zh-CN'];
const snapshot=cards=>({cards,rewards:[],transactions:[],offers:[],benefits:[],connections:[]});
/** A device holding this document: its storage and its benefit marks. */
async function device(doc){
 const m=new Map(),storage={getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v))},events=[],costs=[];
 await writeWalletDocument({formatVersion:WALLET_FORMAT_VERSION,...doc},{storage,importBenefitEvents:async b=>{events.push(...b.events);},importCostEvents:async()=>{}});
 return {storage,events,costs};
}
const get=(storage,key,fallback)=>JSON.parse(storage.getItem(key)??'null')??fallback;
/** The page's context, composed as src/main.jsx and src/cloudChat.js do from storage. */
function pageContext({storage,events},{day,language}){
 const base=mergeWalletCards(withoutRemoved(get(storage,IMPORT_KEY,snapshot([])),get(storage,WALLET_REMOVED_KEY,[])),get(storage,WALLET_CARDS_KEY,[]));
 const read=applyManualBalances(applyRewardReadings(applyLive(base,get(storage,LIVE_KEY,{})),readRewardReadings(storage)),readManualBalances(storage));
 const displayed=walletAsShown(read,{edits:readCardEdits(storage),choices:readCardProductChoices(storage),language});
 return {cards:namedForTools(heldCards(displayed.cards)),closed:namedForTools(closedCards(displayed.cards)),events,day,language,
  pointValues:readPointValueOverrides(storage),balances:standingManualBalances(rewardAccounts(heldWallet(displayed)))};
}
/** The document as it leaves the device for the server, and comes back as text. */
async function syncedDocument({storage,events,costs}){
 const wire=compactWalletWire(await readWalletDocument({storage,readBenefitEvents:async()=>events,readCostEvents:async()=>costs}));
 return JSON.parse(JSON.stringify(wire));
}
const run=(tool,args,context)=>runWalletTool({id:'c1',type:'function',function:{name:tool,arguments:JSON.stringify(args)}},context);

test('every tool gives the same result from page storage and from the synced document, for the offline eval wallets',async()=>{
 const seen=new Set(),devices=new Map();
 for(const c of [...evalToolCalls,...extraToolCalls]){
  const {cards,events,day,marketDefaults}=c.wallet,key=JSON.stringify([cards,events]);
  if(!devices.has(key)){
   // The fee date is the user's edit, as it is stored; the rest of an eval card is a bank row.
   const edits=cards.filter(x=>x.feeDate).map(x=>({cardId:x.id,feeDate:x.feeDate})),d=await device({...snapshot(cards.map(({feeDate,...x})=>x)),cardEdits:{schema:1,edits},personalBenefits:{schema:1,events}});
   devices.set(key,{d,doc:await syncedDocument(d)});
  }
  const {d,doc}=devices.get(key);
  // The language changes text only, and the mixed wallet below runs every tool in both.
  {
   const language='en-US',extra=marketDefaults===undefined?{}:{marketDefaults};
   const page=run(c.tool,c.args,{...pageContext(d,{day,language}),...extra}),synced=run(c.tool,c.args,{...walletToolContext(doc,{day,language}),...extra});
   assert.deepEqual(synced,page,`${c.id} ${language}`);
   // And both are what the eval itself grades.
   assert.deepEqual(synced,run(c.tool,c.args,{cards,events,day,language,...extra}),`${c.id} ${language}: the eval's own wallet`);
  }
  seen.add(c.tool);
 }
 assert.deepEqual([...seen].sort(),agentTools.map(t=>t.function.name).sort(),'every tool is compared');
});

// A wallet with everything a tool can depend on: a bank-read, a manual, a renamed, a typed, a hidden, a closed and a removed card.
const DAY='2026-12-25',GOLD='amex-us-us-american-express-gold-card';
const goldMark=status=>({...creditMark(GOLD,decisionIds.GOLD_DINING,'2026-12-01','2026-12-31',status),key:JSON.stringify(['m-gold',decisionIds.GOLD_DINING,'2026-12-01','2026-12-31'])});
const mixed=()=>({
 ...snapshot([{id:'b-csr',name:'Sapphire Reserve® (...1234)',bank:'Chase',region:'US',currency:'USD',tail:'1234',identitySource:'bank-page'},{id:'b-gone',name:'Freedom Unlimited',bank:'Chase',region:'US',currency:'USD',tail:'9999'}]),
 walletCards:{cards:[newWalletCard({bank:'Amex US',name:'American Express Gold Card',tail:'10011'},'m-gold'),newWalletCard({bank:'Amex US',name:'The Platinum Card',tail:'10022'},'m-plat'),newWalletCard({bank:'Amex HK',name:'The Platinum Card',tail:'10033'},'m-hidden'),newWalletCard({bank:'Citi US',name:'CREDIT CARD',tail:'4444'},'m-typed')],removed:[]},
 cardEdits:{schema:1,edits:[{cardId:'m-gold',name:'Lunch 10011',feeDate:{month:3,day:9,year:2024}},{cardId:'m-hidden',hidden:true},{cardId:'m-plat',closed:{on:'2026-05-01'},openedOn:'2024-02-01'}]},
 cardProducts:{schema:1,choices:[{cardId:'m-gold',productId:GOLD},{cardId:'m-typed',productId:'citi-us-citi-strata-premier-card'}]},
 pointValues:{schema:1,values:[{id:'amex-mr-us',cents:1.9,at:'2026-11-02T00:00:00.000Z'}]},
 personalBenefits:{schema:1,events:[{...goldMark('unused'),id:'b-first',at:'2026-12-02T00:00:00.000Z'},{...goldMark('used'),id:'a-later',at:'2026-12-03T00:00:00.000Z'}]},
 manualBalances:{schema:1,rows:[{card:'m-gold',programmeId:'programme.amex-membership-rewards-us',amount:424242,at:'2026-12-20T00:00:00.000Z'},{card:'b-csr',programmeId:'programme.chase-ultimate-rewards',amount:535353,at:'2026-12-20T00:00:00.000Z'}]},
 rewardReadings:{schema:1,rows:[{card:'b-csr',bank:'Chase',label:'Ultimate Rewards',amount:646464,unit:'points',capturedAt:'2026-12-22T00:00:00.000Z',method:'rules'}]},
});
test('a mixed wallet: edits, card types, marks, point values, typed balances, hidden, closed and removed cards all follow the document',async()=>{
 const d=await device(mixed());
 // Removed on this device after the import, which would have brought it back.
 d.storage.setItem(WALLET_REMOVED_KEY,JSON.stringify([{id:'b-gone',bank:'Chase',tail:'9999'}]));
 const doc=await syncedDocument(d);
 assert.ok(validWalletDocument(doc),'the document is one the server stores');
 for(const language of LANGUAGES){
  const page=pageContext(d,{day:DAY,language}),synced=walletToolContext(doc,{day:DAY,language});
  for(const [tool,list] of Object.entries(extraArgs))for(const args of list)assert.deepEqual(run(tool,args,synced),run(tool,args,page),`${tool} ${JSON.stringify(args)} ${language}`);
  assert.deepEqual(run('list_cards',{},synced).map(c=>c.name),['Sapphire Reserve','American Express Gold Card',synced.cards.find(c=>c.id==='m-typed').name]);
  assert.deepEqual(run('closed_cards',{},synced).cards.map(c=>[c.name,c.openedOn,c.closedOn]),[['The Platinum Card','2024-02-01','2026-05-01']]);
  const dining=run('query_credits',{use:'dining',cardName:'Gold'},synced);
  assert.ok(dining.groups.markedUsed.some(x=>x.title==='每月餐饮抵扣'),'the later mark counts, whatever order the events are stored in');
  assert.equal(run('choose_card',{category:'dining',amount:100,currency:'USD',country:'US'},synced).choice.pointValue.cents,1.9);
  // The typed balance stands; the one a later bank reading replaced does not, and neither does the reading.
  const points=JSON.stringify(run('points_accounts',{},synced));
  assert.ok(points.includes('424242'));assert.ok(!points.includes('535353')&&!points.includes('646464'));
 }
});

test('the context refuses what it cannot read, and needs the user\'s day',()=>{
 assert.throws(()=>walletToolContext({formatVersion:WALLET_FORMAT_VERSION+1},{day:DAY}),/wallet_format_newer/);
 assert.throws(()=>walletToolContext({formatVersion:1}),/invalid_day/);
 const empty=walletToolContext({formatVersion:1},{day:DAY});
 assert.deepEqual([empty.cards,empty.closed,empty.events,empty.pointValues,empty.balances],[[],[],[],[],[]]);
});

test('the page builds its cards with the same function',()=>{
 const main=readFileSync(new URL('../src/main.jsx',import.meta.url),'utf8');
 assert.match(main,/displayed=walletAsShown\(recorded,\{edits:cardEdits,choices:productChoices,language\}\)/);
});
