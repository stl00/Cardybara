// The records of a merged card outside the merge engine's own state (stl00/Cardybara#1614): payment marks, the favourite,
// the Plaid link and the readings stored under the manual card's id. They follow it to the bank-read card, as a wallet
// sync does (walletSync.js), and go back when the merge is undone. Each store is best effort: the merge itself is saved.
import {remapKey} from './cardMerge.js';
import {PAYMENT_MARKS_KEY,readPaymentMarks} from './paymentStates.js';
import {readPlaidLinks,savePlaidLinks} from './plaidCards.js';
import {emptyReadings,mergeBankReadings,readBankReadings,storeBankReadings} from './bankReadings.js';
import {emptyRewardReadings,mergeRewardReadings,readRewardReadings,storeRewardReadings} from './rewardReadings.js';
import {emptyOfferReadings,mergeOfferReadings,readOfferReadings,storeOfferReadings} from './offerReadings.js';
import {emptyManualBalances,mergeManualBalances,readManualBalances,storeManualBalances} from './manualBalances.js';
import {LIVE_KEY} from './live.js';
import {writeStored} from './walletStorage.js';
const FAVORITES='cardybara-favorites';
// Typed balances are copied by the flow itself (copyManualBalances), so an undo can tell the copy from a newer entry.
const READINGS={
 bank:{read:readBankReadings,store:storeBankReadings,merge:mergeBankReadings,empty:emptyReadings},
 reward:{read:readRewardReadings,store:storeRewardReadings,merge:mergeRewardReadings,empty:emptyRewardReadings},
 offer:{read:readOfferReadings,store:storeOfferReadings,merge:mergeOfferReadings,empty:emptyOfferReadings},
 typed:{read:readManualBalances,store:storeManualBalances,merge:mergeManualBalances,empty:emptyManualBalances,copied:true},
};
const stableEmpty=(section,empty)=>JSON.stringify(section)===JSON.stringify(empty);
const attempt=f=>{try{return f();}catch{return undefined;}};
const favorites=storage=>{const v=attempt(()=>JSON.parse(storage.getItem(FAVORITES)));return Array.isArray(v)?v:[];};
/** Moves marks named by `keys` (all of the card's when absent) from one card id to another; the later mark of a bill wins. */
function moveMarks(storage,from,to,keys=null){
 const out=new Map(),moved=[];
 for(const m of readPaymentMarks(storage)){
  const key=!keys||keys.includes(m.key)?remapKey(m.key,from,to):m.key,had=out.get(key);
  if(key!==m.key)moved.push(key);
  if(!had||Date.parse(had.at)<Date.parse(m.at))out.set(key,{...m,key});
 }
 return moved.length&&writeStored(PAYMENT_MARKS_KEY,[...out.values()],storage)?moved:[];
}
/** Moves them, and returns what an undo needs: {marks, links, favorite, readings}. Readings are copied, and
 * the undo keeps the manual card's own: a sync in between drops what is stored under a card the wallet no longer holds. */
export function carryCardStores(storage,from,to){
 const carried={marks:attempt(()=>moveMarks(storage,from,to))||[],links:[],favorite:null,readings:{}};
 const links=readPlaidLinks(storage),own=links.filter(l=>l.cardId===from);
 // A wallet card takes one Plaid card: a link the bank-read card already has stays.
 if(own.length&&!links.some(l=>l.cardId===to)){savePlaidLinks(storage,links.map(l=>l.cardId===from?{...l,cardId:to}:l));carried.links=own.map(l=>l.key);}
 const favs=favorites(storage);
 if(favs.includes(from)&&writeStored(FAVORITES,[...new Set(favs.map(id=>id===from?to:id))],storage))carried.favorite=favs.includes(to)?'both':'moved';
 for(const [name,{read,store,merge,empty,copied}] of Object.entries(READINGS))attempt(()=>{
  const now=read(storage),of=id=>merge(now,empty(),x=>x===from?id:null);
  if(stableEmpty(of(from),empty()))return;
  const bank=merge(now,empty(),x=>x===to?to:null);
  carried.readings[name]={own:of(from),bank,joined:merge(bank,of(to),x=>x)};
  if(!copied)store(storage,merge(now,of(to),x=>x));
 });
 return carried;
}
/** Removes from a card's live readings each field the merge brought and nothing has replaced since. */
function takeBackFields(storage,id,before,joined){
 const patchOf=s=>Object.values(s.banks).flatMap(b=>b.patches).find(p=>p.id===id),old=patchOf(before),had=patchOf(joined),live=JSON.parse(storage.getItem(LIVE_KEY));
 for(const entry of Object.values(live)){
  const patch=entry.patches?.find(p=>p.id===id);if(!patch||!had)continue;
  for(const [k,v] of Object.entries(had.fields)){
   const at=p=>Date.parse(p?.fieldCapturedAt?.[k]||p?.capturedAt);
   if(patch.fields?.[k]!==v||at(patch)!==at(had)||(old?.fields[k]===v&&at(old)===at(had)))continue;
   for(const part of ['fields','fieldCapturedAt','fieldSources']){if(!patch[part])continue;if(old?.[part]?.[k]!==undefined)patch[part][k]=old[part][k];else delete patch[part][k];}
  }
  if(old)patch.capturedAt=old.capturedAt>patch.capturedAt?patch.capturedAt:Object.values(patch.fieldCapturedAt||{}).sort().at(-1)??patch.capturedAt;
  if(!Object.keys(patch.fields||{}).length)entry.patches=entry.patches.filter(p=>p!==patch);
 }
 storage.setItem(LIVE_KEY,JSON.stringify(live));
}
export function returnCardStores(storage,from,to,carried){
 if(!carried)return;
 for(const [name,{read,store,merge,empty}] of Object.entries(READINGS))if(carried.readings?.[name])attempt(()=>{
  const {own,bank,joined}=carried.readings[name];
  store(storage,merge(read(storage),own,id=>id));
  if(name==='bank')takeBackFields(storage,to,bank,joined);
  // Unchanged since the merge: the bank card gets back what it had. A later reading of its own stays.
  else if(name!=='typed'&&JSON.stringify(merge(read(storage),empty(),id=>id===to?to:null))===JSON.stringify(joined))store(storage,merge(merge(read(storage),empty(),id=>id===to?null:id),bank,id=>id),{replace:true});
 });
 if(carried.marks?.length)attempt(()=>moveMarks(storage,to,from,carried.marks));
 if(carried.links?.length)savePlaidLinks(storage,readPlaidLinks(storage).map(l=>l.cardId===to&&carried.links.includes(l.key)?{...l,cardId:from}:l));
 if(carried.favorite){const favs=favorites(storage).filter(id=>carried.favorite==='both'||id!==to);writeStored(FAVORITES,[...new Set([...favs,from])],storage);}
}
