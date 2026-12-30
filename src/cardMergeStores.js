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
  carried.readings[name]=of(from);
  if(!copied)store(storage,merge(now,of(to),x=>x));
 });
 return carried;
}
export function returnCardStores(storage,from,to,carried){
 if(!carried)return;
 for(const [name,{read,store,merge}] of Object.entries(READINGS))if(carried.readings?.[name])attempt(()=>store(storage,merge(read(storage),carried.readings[name],id=>id)));
 if(carried.marks?.length)attempt(()=>moveMarks(storage,to,from,carried.marks));
 if(carried.links?.length)savePlaidLinks(storage,readPlaidLinks(storage).map(l=>l.cardId===to&&carried.links.includes(l.key)?{...l,cardId:from}:l));
 if(carried.favorite){const favs=favorites(storage).filter(id=>carried.favorite==='both'||id!==to);writeStored(FAVORITES,[...new Set([...favs,from])],storage);}
}
