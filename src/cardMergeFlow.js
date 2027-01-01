import {planCardMerges,applyCardMerge,undoCardMerge,undoAvailable} from './cardMerge.js';
import {carryCardStores,returnCardStores} from './cardMergeStores.js';
import {WALLET_CARDS_KEY} from './walletRegistry.js';
import {CARD_EDITS_KEY,readCardEdits} from './cardEdits.js';
import {CARD_PRODUCT_KEY,readCardProductChoices} from './cardProductChoice.js';
import {copyManualBalances,uncopyManualBalances} from './manualBalances.js';
import {moveLoggedChanges} from './changeLog.js';
import {writeStored,writeStoredAll} from './walletStorage.js';
import {MERGE_STATE_KEY,isPair,readDeclined,writeDeclined} from './cardMergePairs.js';
export {MERGE_DECLINED_KEY,MERGE_STATE_KEY,readDeclined,mergeDeclinedPairs} from './cardMergePairs.js';
// The wallet-side flow of the card merge engine (stl00/Cardybara#457): reads the stores, plans, applies the merges
// that are unambiguous, saves everything the engine changed, and keeps the undo record and the pairs the user declined.
// `io` is {readCostEvents, readBenefitEvents, rewriteCostEvents, rewriteBenefitEvents}, so tests can pass fakes.
const MAX_UNDOS=20;
const read=(storage,key)=>{try{return JSON.parse(storage.getItem(key))}catch{return null}};
export function readMergeState(storage){
 const s=read(storage,MERGE_STATE_KEY);
 const cycle=Number.isInteger(s?.cycle)&&s.cycle>=0?s.cycle:0;
 const undos=Array.isArray(s?.undos)?s.undos.filter(u=>u&&isPair(u)&&Number.isInteger(u.cycle)&&u.manual&&Array.isArray(u.moved)).slice(-MAX_UNDOS):[];
 return {cycle,endedRun:typeof s?.endedRun==='string'?s.endedRun:null,undos};
}
const writeMergeState=(storage,s)=>writeStored(MERGE_STATE_KEY,s,storage);
// Read again at the moment of writing: the merge saves take a while, and a cycle may end or a notice be shown meanwhile.
// Two runs can overlap (a second connector message, another tab) and apply one merge twice: its first record is kept.
const addUndos=(storage,added)=>{const s=readMergeState(storage),has=u=>s.undos.some(o=>o.manualId===u.manualId&&o.bankId===u.bankId);writeMergeState(storage,{...s,undos:[...s.undos,...added.filter(u=>!has(u))].slice(-MAX_UNDOS)});};
/** One undo record, as the wallet page tells them apart. */
export const undoKey=u=>JSON.stringify([u.manualId,u.bankId,u.cycle]);
/** Merges the user has not been told about yet. A record stored without `announced` (before #1637) counts as told. */
export const unannounced=undos=>undos.filter(u=>u.announced===false);
/**
 * The notice for these merges is about to show: a reload, page change or sync does not show it again. Their undo stays.
 * Returns the ones nobody has told yet, as stored now (another tab may have).
 */
export function markAnnounced(storage,merges){
 const keys=new Set(merges.map(undoKey)),s=readMergeState(storage),told=unannounced(s.undos).filter(u=>keys.has(undoKey(u)));
 if(told.length)writeMergeState(storage,{...s,undos:s.undos.map(u=>keys.has(undoKey(u))?{...u,announced:true}:u)});
 return told;
}
/** The collector run `runId` has ended: that is one sync cycle. An undo is dropped once the cycle after its own has ended. */
export function endSyncCycle(storage,runId){
 const s=readMergeState(storage);
 if(!runId||s.endedRun===runId)return s;
 const cycle=s.cycle+1,next={cycle,endedRun:runId,undos:s.undos.filter(u=>undoAvailable(u,cycle))};
 return writeMergeState(storage,next)?next:s;
}
async function load(storage,io){
 const registry=read(storage,WALLET_CARDS_KEY);
 return {registry:Array.isArray(registry)?registry:[],edits:readCardEdits(storage),choices:readCardProductChoices(storage),costEvents:await io.readCostEvents(),benefitEvents:await io.readBenefitEvents()};
}
// The ledgers go first: they can refuse (an overlapping fee year), and then nothing else has changed.
async function save(storage,io,state,moved,before){
 const ids=new Set(moved),rewrite=async s=>{await io.rewriteCostEvents(s.costEvents.filter(e=>ids.has(e.id)));await io.rewriteBenefitEvents(s.benefitEvents.filter(e=>ids.has(e.id)));};
 await rewrite(state);
 if(writeStoredAll([[WALLET_CARDS_KEY,state.registry],[CARD_EDITS_KEY,state.edits],[CARD_PRODUCT_KEY,state.choices]],storage))return true;
 // The device refused the wallet's own stores: the moved records go back to the card they were on.
 try{await rewrite(before);}catch{}
 return false;
}
/** The question for one bank card the engine could not decide alone, with the cards a user can pick from. */
const question=(state,{bankId,manualIds,differs})=>{
 const bank=state.registry.find(c=>c.id===bankId),manual=manualIds.map(id=>state.registry.find(c=>c.id===id)).filter(Boolean);
 return bank&&manual.length?{bank,manual,...(differs?{differs}:{})}:null;
};
const questions=(state,ambiguous)=>ambiguous.map(a=>question(state,a)).filter(Boolean);
/**
 * Plans and applies. Returns the merged pairs (with their undo records), the cards that went away, and the
 * questions still open. A merge the ledgers refuse is skipped and left as two cards.
 */
export async function runCardMerges({storage,io}){
 let state=await load(storage,io);
 const plan=planCardMerges({manual:state.registry,bank:state.registry.filter(c=>c.identitySource==='bank-page'),choices:state.choices,declined:readDeclined(storage)});
 const ms=readMergeState(storage),applied=[];
 for(const {manualId,bankId} of plan.merges){
  const bank=state.registry.find(c=>c.id===bankId);if(!bank)continue;
  try{const r=applyCardMerge(state,manualId,bank,ms.cycle+1);if(!await save(storage,io,r.state,r.undo.moved,state))continue;copyManualBalances(storage,manualId,bankId);r.undo.logged=moveLoggedChanges(storage,manualId,bankId);r.undo.carried=carryCardStores(storage,manualId,bankId);state=r.state;applied.push({...r.undo,announced:false});}catch{}
 }
 if(applied.length)addUndos(storage,applied);
 return {applied,open:questions(state,plan.ambiguous)};
}
/** The user's answer to one question: merge `manualId` into the bank card, or (null) say none of the candidates is it. */
export async function answerMerge({storage,io,bankId,manualId,candidates}){
 if(!manualId){writeDeclined(storage,[...readDeclined(storage),...candidates.map(id=>({manualId:id,bankId}))]);return null;}
 const state=await load(storage,io),bank=state.registry.find(c=>c.id===bankId);
 if(!bank)return null;
 const ms=readMergeState(storage),r=applyCardMerge(state,manualId,bank,ms.cycle+1);
 if(!await save(storage,io,r.state,r.undo.moved,state))throw Error('not_saved');
 copyManualBalances(storage,manualId,bankId);
 r.undo.logged=moveLoggedChanges(storage,manualId,bankId);
 r.undo.carried=carryCardStores(storage,manualId,bankId);
 // The others were not it: they stay as they are and are not offered for this card again.
 writeDeclined(storage,[...readDeclined(storage),...candidates.filter(id=>id!==manualId).map(id=>({manualId:id,bankId}))]);
 const undo={...r.undo,announced:false};
 addUndos(storage,[undo]);
 return undo;
}
/** Undo one merge while it can still be undone: the manual card comes back with everything moved, and the pair is not offered again. */
export async function undoMerge({storage,io,bankId,manualId}){
 const ms=readMergeState(storage),undo=ms.undos.find(u=>u.bankId===bankId&&u.manualId===manualId);
 if(!undo)throw Error('merge_undo_expired');
 const state=await load(storage,io),r=undoCardMerge(state,undo,ms.cycle);
 if(!await save(storage,io,r.state,undo.moved,state))throw Error('not_saved');
 returnCardStores(storage,manualId,bankId,undo.carried);
 uncopyManualBalances(storage,manualId,bankId);
 if(Array.isArray(undo.logged))moveLoggedChanges(storage,bankId,manualId,undo.logged);
 writeDeclined(storage,[...readDeclined(storage),r.declined]);
 const now=readMergeState(storage);
 writeMergeState(storage,{...now,undos:now.undos.filter(u=>!(u.bankId===bankId&&u.manualId===manualId))});
 return undo.manual;
}
