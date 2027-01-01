// Wallet sync between devices (stl00/Cardybara#414, epic #410): one server copy of the wallet document (#411) per
// account, read and written through the gateway's `/v2/account/wallet` with a revision check (#412, #413).
// Offline-first: the wallet always works from this device's stores; sync pulls on start, on focus and when the browser
// comes back online, and pushes after local changes (debounced). While the page stays visible it also pulls every few
// minutes and retries a failed or offline sync with backoff (#976); a hidden page's timers make no request. The user
// can also ask for a sync from the account panel (#977). A push
// that finds a newer server revision (409) pulls, merges and pushes again. A push the server can never accept as it is
// (413 too_large, 422 invalid_document) ends automatic sync for the page; local edits stay (#1062). The document is sent
// in the shorter form of walletWire.js (#1145); everything here works on the full form.
//
// Merging is three-way against the document this device last synced (`base`), so an edit on either side is kept and
// a deletion on one side is honoured when the other side did not touch the same thing. Where both sides changed the
// same thing, the module's own rule decides:
//  - registry cards: by id, field by field; rows of one card become one row, the same one the page's card merge keeps
//    (settleRegistry), and the records of the other follow it; a card removed on either side stays removed;
//  - card edits (the overlay on bank cards) and card types: by card id, field by field, the newer side on a tie;
//  - payment marks and point values: by key, the later `at` (their backup rule);
//  - benefit and cost events: a union by id; a folded card's records move to the card that stayed (#1100);
//  - reminder settings: field by field, the newer side on a tie;
//  - bank readings (#416): per card and field, the later reading wins (src/bankReadings.js);
//  - card offers (#1121): per card the later complete read replaces the list, a partial read never deletes (src/offerReadings.js);
//  - point readings (#1001): per card and programme, the later reading wins (src/rewardReadings.js);
//  - typed point balances (#775): per card and programme, the later entry wins, a cleared one included;
//  - manual Plaid links (#803): by Plaid card key, the newer side on a tie, so an unlink on one device is honoured on
//    all; a link to a removed card goes with it and one to a folded card follows it;
//  - change log (#1393): a union by set and change, undone on either side is undone (src/changeLog.js);
//  - favourites: a set; bank snapshot rows: as one unit, the newer side on a tie.
// "Newer side" is this device's last local change time against the server copy's `updatedAt`.
//
// The default timers are wrapped: a browser's setTimeout throws "Illegal invocation" when called as a method of another object.
// Sync is off unless the user turned it on and is signed in. Off, nothing here touches the network or adds a listener.
import {WALLET_FORMAT_VERSION,migrateWalletDocument} from './walletDocument.js';
import {compactWalletWire,sortedLedgers} from './walletWire.js';
import {mergeBankReadings} from './bankReadings.js';
import {mergeRewardReadings} from './rewardReadings.js';
import {mergeOfferReadings} from './offerReadings.js';
import {mergeManualBalances} from './manualBalances.js';
import {mergeChangeLogs} from './changeLog.js';
// plaidCards.js reaches this module back through plaidClient.js, so only its hoisted functions are used here.
import {normalizePlaidLinks} from './plaidCards.js';
import {applyCardMerge,planCardMerges,remapKey,remapLedgers} from './cardMerge.js';
import {cardMatcher,isBankPage,productOf,sameDigits} from './sameCard.js';
import {checkFeeOverlap,latestCosts} from './costTracking.js';

export const SYNC_STATE_KEY='cardybara-sync-v1';
// The account panel's "Sync now" button (#977); heard only while sync is running for this page.
export const SYNC_NOW_EVENT='cardybara-sync-now';
export const ACCOUNT_SESSION_KEY='cardybara-account-session-v1';
export const PUSH_DEBOUNCE_MS=5000,CHECK_INTERVAL_MS=30000,MAX_ROUNDS=4;
// A visible page pulls this long after its last good sync, so it picks up another device's changes (#976).
export const PULL_INTERVAL_MS=5*60000;
// Waits before the next try after a sync that ended in error or offline; the last one repeats.
export const RETRY_DELAYS_MS=[30000,2*60000,10*60000];
// PUT refusals that sending again cannot fix: the engine status for each HTTP status (#1062).
const REFUSALS={413:'too_large',422:'invalid_document'};
// Events the wallet's modules dispatch after writing their store.
export const CHANGE_EVENTS=['cardybara-card-edits-change','cardybara-change-log-change','cardybara-card-products-change','cardybara-payment-marks-change','cardybara-point-values-change','cardybara-reminder-settings-change','cardybara-personal-change','cardybara-cost-change','cardybara-bank-live-change','cardybara-plaid-links-change','cardybara-manual-balances-change'];

const plain=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
/** JSON with object keys sorted, so two equal documents compare equal whatever order their keys were written in. */
export const stableJson=v=>JSON.stringify(v,(k,x)=>plain(x)?Object.fromEntries(Object.keys(x).sort().map(key=>[key,x[key]])):x);
const same=(a,b)=>stableJson(a)===stableJson(b);

// ---- state -------------------------------------------------------------------------------------------------------
/** `{on, revision, base, changedAt, syncedAt?}`: whether sync is on, the server revision and document last synced, the last local change, and when a sync last finished (#580). */
export function readSyncState(storage){
 try{const v=JSON.parse(storage.getItem(SYNC_STATE_KEY));if(plain(v))return {on:v.on===true,revision:Number.isInteger(v.revision)&&v.revision>0?v.revision:0,base:plain(v.base)?v.base:null,changedAt:Number.isFinite(v.changedAt)?v.changedAt:null,...(Number.isFinite(v.syncedAt)?{syncedAt:v.syncedAt}:{})};}catch{}
 return {on:false,revision:0,base:null,changedAt:null};
}
const writeSyncState=(storage,s)=>storage.setItem(SYNC_STATE_KEY,JSON.stringify(s));
/** Turns sync on or off for this device. Turning it off forgets the revision and the last synced copy. */
export function setSyncOn(storage,on){writeSyncState(storage,on?{...readSyncState(storage),on:true}:{on:false,revision:0,base:null,changedAt:null});if(!on)forgetEmptyAccount(storage);}

// ---- an account with no wallet from another device (stl00/Cardybara#1292) ------------------------------------------------
// Device-only (walletDocument.js DEVICE_ONLY), never uploaded: whether this device's last pull found no cards in the
// account (no stored wallet, or a stored one without cards). The empty-wallet welcome reads it to say so.
export const EMPTY_ACCOUNT_KEY='cardybara-sync-empty-v1';
export const readEmptyAccount=storage=>{try{return storage.getItem(EMPTY_ACCOUNT_KEY)==='1';}catch{return false}};
export function forgetEmptyAccount(storage){try{storage.removeItem(EMPTY_ACCOUNT_KEY);}catch{/* a marker only */}}
const noteEmptyAccount=(storage,empty)=>{try{if(empty)storage.setItem(EMPTY_ACCOUNT_KEY,'1');else storage.removeItem(EMPTY_ACCOUNT_KEY);}catch{/* a marker only */}};

// ---- which account this device last synced with (stl00/Cardybara#1179) -----------------------------------------------
// A device-local marker, never part of the wallet document: a hash of the account (never the email) that this device last
// synced with, kept through sign-out. It tells "a wallet that was never synced" (no marker) from "another account's
// wallet" (a marker that names someone else), so the first round of a different account is not a silent union.
export const SYNC_ACCOUNT_KEY='cardybara-sync-account-v1';
/** SHA-256 of the lower-cased email with a fixed prefix, 32 hex characters; null when there is no email or no SubtleCrypto. */
export async function hashAccount(email){
 const e=String(email||'').trim().toLowerCase();
 const subtle=globalThis.crypto?.subtle;
 if(!e||!subtle)return null;
 try{const d=await subtle.digest('SHA-256',new TextEncoder().encode('sync-account/'+e));return [...new Uint8Array(d)].map(b=>b.toString(16).padStart(2,'0')).join('').slice(0,32);}catch{return null}
}
/** `{last, separate}`: the account this device last synced with, and the account the user chose to keep apart from this wallet. */
export function readSyncAccount(storage){
 try{const v=JSON.parse(storage.getItem(SYNC_ACCOUNT_KEY));if(plain(v))return {last:typeof v.last==='string'?v.last:null,separate:typeof v.separate==='string'?v.separate:null};}catch{}
 return {last:null,separate:null};
}
export const writeSyncAccount=(storage,patch)=>storage.setItem(SYNC_ACCOUNT_KEY,JSON.stringify({...readSyncAccount(storage),...patch}));
export function sessionEmail(storage){try{const v=JSON.parse(storage.getItem(ACCOUNT_SESSION_KEY));return typeof v?.email==='string'?v.email:''}catch{return ''}}
/** Records the signed-in account as the one this device syncs with. */
export async function markSyncedAccount(storage){const h=await hashAccount(sessionEmail(storage));if(h)writeSyncAccount(storage,{last:h,separate:null});}
/** True when this device last synced with a different account than `email`. No marker, or the same account: false. */
export async function otherAccountSynced(storage,email){
 const {last}=readSyncAccount(storage);if(!last)return false;
 const h=await hashAccount(email);return !!h&&h!==last;
}
export function readSessionToken(storage){try{const v=JSON.parse(storage.getItem(ACCOUNT_SESSION_KEY));return typeof v?.token==='string'&&v.token?v.token:null;}catch{return null}}

// ---- merge -------------------------------------------------------------------------------------------------------
const CONFLICT=Symbol('conflict');
/** Three-way pick for one value; `undefined` is "absent". CONFLICT when both sides changed it differently. */
function pick3(base,local,remote){
 if(same(local,remote))return local;
 if(same(local,base))return remote;
 if(same(remote,base))return local;
 return CONFLICT;
}
/** Field-by-field three-way merge of two objects; a field both sides changed goes to the newer side. */
function mergeFields(base,local,remote,localNewer){
 const b=plain(base)?base:{},out={};
 for(const k of new Set([...Object.keys(local),...Object.keys(remote)])){
  let v=pick3(b[k],local[k],remote[k]);
  if(v===CONFLICT)v=localNewer?local[k]:remote[k];
  if(v!==undefined)out[k]=v;
 }
 return out;
}
/**
 * Three-way merge of two lists keyed by `keyOf`. `resolve(local, remote, base)` decides a key both sides changed;
 * a key one side deleted and the other changed is kept (an edit is never lost to a deletion).
 */
function mergeKeyed(base,local,remote,keyOf,resolve){
 const index=list=>new Map((Array.isArray(list)?list:[]).map(x=>[keyOf(x),x]));
 const b=index(base),l=index(local),r=index(remote),out=[];
 for(const k of new Set([...l.keys(),...r.keys()])){
  let v=pick3(b.get(k),l.get(k),r.get(k));
  if(v===CONFLICT)v=l.get(k)===undefined?r.get(k):r.get(k)===undefined?l.get(k):resolve(l.get(k),r.get(k),b.get(k));
  if(v!==undefined)out.push(v);
 }
 return out;
}
const later=(a,b)=>Date.parse(b.at)>Date.parse(a.at)?b:a;
const unionPairs=(local,remote)=>{const m=new Map();for(const p of [...(remote||[]),...(local||[])])m.set(p.manualId+'\n'+p.bankId,p);return [...m.values()];};
// One event per id. The copy that changed since the last sync wins (a merge, or its undo, moved it to another card). When
// both did, or there is no last sync, this device's copy wins, unless only the other one names a card the merged wallet
// holds: a fold moved it there, and this copy still names the dropped id.
const union=(base,local,remote,cardOf,held)=>{
 const m=new Map((remote||[]).map(e=>[e.id,e])),b=new Map((base||[]).map(e=>[e.id,e]));
 for(const e of local||[]){
  const o=m.get(e.id),was=b.get(e.id),l=held.has(cardOf(e)),r=!!o&&held.has(cardOf(o));
  if(!o||(l!==r?l:!was||!same(e,was)))m.set(e.id,e);
 }
 return [...m.values()];
};
const benefitCard=e=>{try{return JSON.parse(e.key)[0]}catch{return null}};
/**
 * Moves the cost and benefit records of folded cards to the card that stayed, keys included. Fee records that would
 * overlap a fee year the kept card already has stay where they are: the cost ledger refuses overlapping years, and a
 * refused write would stop every later sync.
 */
function moveRecords(costEvents,benefitEvents,ids,moveId){
 let cost=costEvents,benefit=benefitEvents;
 for(const from of [...ids].sort()){
  const to=moveId(from);
  benefit=remapLedgers({benefitEvents:benefit},from,to).benefitEvents;
  for(const key of [...new Set(cost.filter(e=>e.cardId===from).map(e=>e.key))].sort()){
   const moved=new Map(remapLedgers({costEvents:cost.filter(e=>e.key===key)},from,to).costEvents.map(e=>[e.id,e]));
   const next=cost.map(e=>moved.get(e.id)??e),latest=latestCosts(next).filter(e=>moved.has(e.id));
   try{for(const e of latest)checkFeeOverlap(next,e);cost=next;}catch{}
  }
 }
 return {cost,benefit};
}
const SECTIONS=new Set(['formatVersion','walletCards','cardEdits','cardProducts','paymentMarks','pointValues','reminderSettings','favorites','personalBenefits','costLedger','bankReadings','cardMerges','plaidLinks','rewardReadings','manualBalances','offerReadings','changeLog']);
const snapshotOf=doc=>Object.fromEntries(Object.entries(doc).filter(([k])=>!SECTIONS.has(k)));

/**
 * One registry card per bank and digits (sameCard.js), for the rows the card merge (cardMerge.js) does not settle: two
 * manual rows, two bank-page rows, or a manual and a bank-page row of equal digits whose products are not known to be the
 * same. There a manual row wins over a bank-read copy, otherwise the first (this device's) row stays. A pair the user
 * declined stays two cards. Returns the kept cards and a map from each dropped id to the id that replaced it.
 */
export function dedupeRegistry(cards,opts={}){
 const kept=[],moved=new Map(),match=cardMatcher(cards,opts);
 const sameProduct=(a,b)=>{const p=productOf(a,opts.choices);return !!p&&p===productOf(b,opts.choices);};
 const same=(a,b)=>match(a,b)&&(isBankPage(a)===isBankPage(b)||(a.tail===b.tail&&!sameProduct(a,b)));
 for(const c of cards){
  const i=kept.findIndex(o=>o.id===c.id||same(o,c));
  if(i<0){kept.push(c);continue;}
  const o=kept[i];
  if(o.id===c.id)continue;
  if(isBankPage(o)&&!isBankPage(c)){kept[i]=c;moved.set(o.id,c.id);}
  else moved.set(c.id,o.id);
 }
 return {cards:kept,moved};
}
/** The fields the last agreed bank entry held on `bankId` that the entry now lacks, or holds with another value or time. */
function goneFrom(before,now,bankId){
 const b=before?.patches?.find(p=>p.id===bankId),n=now?.patches?.find(p=>p.id===bankId);
 if(!b)return null;
 const at=(p,k)=>p?.fieldCapturedAt?.[k]??p?.capturedAt;
 const keys=Object.keys(b.fields).filter(k=>!(n&&k in n.fields&&same(n.fields[k],b.fields[k])&&at(n,k)===at(b,k)));
 return keys.length?{fields:Object.fromEntries(keys.map(k=>[k,b.fields[k]])),fieldCapturedAt:Object.fromEntries(keys.map(k=>[k,at(b,k)]))}:null;
}
/**
 * `stale` without what a merge of `pair` copied to its bank card; `own` holds both cards' readings after the undo. `was` is
 * the document both sides last agreed on: when the manual card was removed after the undo, its reading is gone from `own`
 * and what the bank card held then and `own` no longer has is the copy (#1625).
 */
function withoutCopy(stale,own,{manualId,bankId},merge,was){
 const of=(s,from,to)=>merge(s,null,id=>id===from?to:null),copy=of(own,manualId,bankId),held=of(stale,bankId,bankId);
 if(!stale?.banks)return stableJson(held)===stableJson(merge(of(own,bankId,bankId),copy,id=>id))?merge(stale,null,id=>id===bankId?null:id):stale;
 // Bank readings are kept per field: the copied ones go, a field read since stays.
 const at=(p,k)=>p?.fieldCapturedAt?.[k]??p?.capturedAt;
 return {...stale,banks:Object.fromEntries(Object.entries(stale.banks).map(([bank,e])=>{
  const from=copy.banks[bank]?.patches[0]||goneFrom(was?.banks?.[bank],own.banks?.[bank],bankId);
  if(!from)return [bank,e];
  return [bank,{...e,patches:e.patches.flatMap(p=>{
   if(p.id!==bankId)return [p];
   const keep=Object.keys(p.fields).filter(k=>!(same(p.fields[k],from.fields[k])&&at(p,k)===at(from,k)));
   const only=o=>o&&Object.fromEntries(keep.filter(k=>k in o).map(k=>[k,o[k]]));
   return keep.length?[{...p,fields:only(p.fields),...(p.fieldCapturedAt?{fieldCapturedAt:only(p.fieldCapturedAt)}:{}),...(p.fieldSources?{fieldSources:only(p.fieldSources)}:{})}]:[];
  })}];
 }))};
}
/**
 * The registry after a sync, by the page's own rules, so both keep the same row (#1614): first the card merge with its
 * plan and its handling of edits and card types, then dedupeRegistry for the rest, then the merge again for a pair that
 * folding made plain. `dropped` are manual rows one side no longer has: when they were merged into a card held here,
 * what the other side changed on them since (`changed`, by card id) follows too.
 */
function settleRegistry({cards,edits,choices,declined,dropped,changed}){
 let state={registry:cards,edits,choices,costEvents:[],benefitEvents:[]};
 const moved=new Map();
 const merge=(manual,bank)=>{
  for(const {manualId,bankId} of planCardMerges({manual,bank,choices:state.choices,declined}).merges){
   const row=state.registry.find(c=>c.id===bankId);if(!row)continue;
   state=applyCardMerge(state,manualId,row,0).state;moved.set(manualId,bankId);
  }
 };
 const plan=()=>merge(state.registry,state.registry.filter(isBankPage));
 plan();
 const folded=dedupeRegistry(state.registry,{choices:state.choices,declined});
 // A row for a card that was folded into another follows it, unless the kept card has its own.
 const follow=rows=>{const out=new Map();for(const x of rows){let id=x.cardId;while(folded.moved.has(id))id=folded.moved.get(id);if(!out.has(id)||x.cardId===id)out.set(id,{...x,cardId:id});}return [...out.values()];};
 for(const [from,to] of folded.moved)moved.set(from,to);
 state={...state,registry:folded.cards,edits:follow(state.edits),choices:follow(state.choices)};
 plan();
 const held=new Set(state.registry.map(c=>c.id));
 for(const old of dropped){
  if(held.has(old.id)||moved.has(old.id))continue;
  const page=state.registry.filter(isBankPage),to=planCardMerges({manual:[old],bank:page,choices:state.choices,declined}).merges[0]?.bankId;
  if(!to)continue;
  // The merge carried over what it held when the two sides last agreed (`before`): that is no newer than a change here.
  const {edit,choice,wins,before}=changed(old.id),own=state.edits.find(e=>e.cardId===to),rest=l=>l.filter(x=>x.cardId!==old.id&&x.cardId!==to);
  const takes=(mine,was)=>wins||mine===undefined||same(mine,was);
  const next={...own,...Object.fromEntries(Object.entries(edit).filter(([k])=>takes(own?.[k],before.edit?.[k]))),cardId:to},chosen=state.choices.find(c=>c.cardId===to);
  const type=choice&&takes(chosen?.productId,before.choice?.productId)?{...choice,cardId:to}:chosen;
  state={...state,edits:[...rest(state.edits),...(Object.keys(next).length>1?[next]:[])],choices:[...rest(state.choices),...(type?[type]:[])]};
  moved.set(old.id,to);
 }
 return {cards:state.registry,edits:state.edits,choices:state.choices,moved};
}

/**
 * Merges this device's document with the server's. `base` is the document both last agreed on (null on the first
 * sync of this device, which then unions both sides). `localNewer` breaks ties where both changed the same field.
 * All three must already be migrated to the current format.
 */
export function mergeWalletDocuments({base,local,remote,localNewer}){
 const B=base||{};
 const sec=(name,field)=>[B[name]?.[field],local[name]?.[field]??[],remote[name]?.[field]??[]];
 const tie=(l,r,b)=>mergeFields(b,l,r,localNewer);
 const newer=(l,r)=>localNewer?l:r;

 const removed=mergeKeyed(...sec('walletCards','removed'),r=>r.id,newer);
 const gone=new Set(removed.map(r=>r.id));
 const declined=unionPairs(local.cardMerges?.declined,remote.cardMerges?.declined);
 const all=mergeKeyed(...sec('walletCards','cards'),c=>c.id,tie),picked=mergeKeyed(...sec('cardProducts','choices'),c=>c.cardId,newer);
 // A card removed on one side while the other merged it into its bank-page row is that row: it goes too. Only a side that
 // has the new row, and no longer has the card without having removed it, merged them; any other row stays.
 const wasHeld=B.walletCards?.cards||[],wasPicked=B.cardProducts?.choices||[];
 for(const [side,other] of [[local,remote],[remote,local]]){
  const has=(l,id)=>!!l?.some(x=>x.id===id),{cards:held=[],removed:off=[]}=side.walletCards||{};
  const merged=wasHeld.filter(c=>!isBankPage(c)&&!has(held,c.id)&&!has(off,c.id)&&has(other.walletCards?.removed,c.id));
  const pages=held.filter(isBankPage),fresh=pages.filter(c=>!has(wasHeld,c.id));
  const choices=[...picked,...wasPicked.filter(c=>!picked.some(p=>p.cardId===c.cardId))];
  // An older bank-page row with the same digits may be the one it went into: then nothing is taken along.
  const sure=merged.filter(m=>!pages.some(p=>has(wasHeld,p.id)&&p.bank===m.bank&&sameDigits(p.tail,m.tail)));
  if(sure.length)for(const {bankId} of planCardMerges({manual:sure,bank:fresh,choices,declined}).merges)gone.add(bankId);
 }
 const cards=all.filter(c=>!gone.has(c.id)),present=new Set(cards.map(c=>c.id));
 // What one side changed on a card since `base`; `wins` when that side is the newer one.
 const changed=id=>{
  const of=(doc,name,field)=>doc?.[name]?.[field]?.find(x=>x.cardId===id),mine=(local.walletCards?.cards||[]).some(c=>c.id===id),doc=mine?local:remote;
  const edit=of(doc,'cardEdits','edits'),old=of(B,'cardEdits','edits'),choice=of(doc,'cardProducts','choices'),chosen=of(B,'cardProducts','choices');
  return {edit:Object.fromEntries(Object.entries(edit||{}).filter(([k,v])=>k!=='cardId'&&!same(v,old?.[k]))),choice:choice&&!same(choice,chosen)?choice:null,wins:mine===!!localNewer,before:{edit:old,choice:chosen}};
 };
 const dropped=[...new Map(sec('walletCards','cards').flatMap(l=>l||[]).filter(c=>!isBankPage(c)&&!present.has(c.id)&&!gone.has(c.id)).map(c=>[c.id,c])).values()];
 const registry=settleRegistry({cards,dropped,declined,edits:mergeKeyed(...sec('cardEdits','edits'),e=>e.cardId,tie),choices:picked,changed});
 // The server's order, so two devices never push only their own order at each other.
 const place=new Map((remote.walletCards?.cards||[]).map((c,i)=>[c.id,i])),at=c=>place.get(c.id)??place.size;
 registry.cards=[...registry.cards].sort((a,b)=>at(a)-at(b));
 const inOrder=(rows,theirs,key)=>{const p=new Map((theirs||[]).map((x,i)=>[key(x),i]));return [...rows].sort((a,b)=>(p.get(key(a))??p.size)-(p.get(key(b))??p.size));};
 // A card can be folded into one that is itself folded later, so follow the chain.
 const moveId=id=>{while(registry.moved.has(id))id=registry.moved.get(id);return id;};
 // A row for a card that was folded into another follows it, unless the kept card has its own.
 const follow=rows=>{const out=new Map();for(const x of rows){const id=moveId(x.cardId);if(!out.has(id)||x.cardId===id)out.set(id,{...x,cardId:id});}return [...out.values()];};

 const edits=inOrder(registry.edits,remote.cardEdits?.edits,x=>x.cardId),choices=inOrder(registry.choices,remote.cardProducts?.choices,x=>x.cardId);
 const byKey=new Map();
 for(const m of mergeKeyed(...sec('paymentMarks','marks'),m=>m.key,later)){const from=benefitCard(m),key=registry.moved.has(from)?remapKey(m.key,from,moveId(from)):m.key,row={...m,key};byKey.set(key,byKey.has(key)?later(byKey.get(key),row):row);}
 const marks=inOrder(byKey.values(),remote.paymentMarks?.marks,m=>m.key);
 const values=inOrder(mergeKeyed(...sec('pointValues','values'),v=>v.id,later),remote.pointValues?.values,v=>v.id);
 const favorites=inOrder(new Set(mergeKeyed(B.favorites,local.favorites||[],remote.favorites||[],x=>x,newer).map(moveId)),remote.favorites,x=>x);
 const links=inOrder(normalizePlaidLinks(follow(mergeKeyed(...sec('plaidLinks','links'),l=>l.key,newer)).filter(l=>!gone.has(l.cardId))),remote.plaidLinks?.links,l=>l.key);
 const settings=mergeFields(B.reminderSettings,local.reminderSettings||{},remote.reminderSettings||{},localNewer);

 let snapshot=pick3(base?snapshotOf(base):undefined,snapshotOf(local),snapshotOf(remote));
 if(snapshot===CONFLICT)snapshot=newer(snapshotOf(local),snapshotOf(remote));

 const held=new Set(registry.cards.map(c=>c.id));
 const records=moveRecords(union(B.costLedger?.events,local.costLedger?.events,remote.costLedger?.events,e=>e.cardId,held),
  union(B.personalBenefits?.events,local.personalBenefits?.events,remote.personalBenefits?.events,benefitCard,held),registry.moved.keys(),moveId);

 // Readings are a union, so a merge undone on one side since the last sync would come back from the other: there, the
 // bank card's readings that are only the copy the merge made are left out.
 const undone=(a,b)=>base?(a.cardMerges?.declined||[]).filter(p=>[b,B].every(d=>!d.cardMerges?.declined?.some(x=>x.manualId===p.manualId&&x.bankId===p.bankId))):[];
 const mergeReadings=(name,merge,mapId)=>{
  const strip=(stale,by)=>undone(by,stale).reduce((s,p)=>withoutCopy(s,by[name],p,merge,B[name]),stale[name]);
  return merge(strip(local,remote),strip(remote,local),mapId);
 };

 return sortedLedgers({
  ...snapshot,
  formatVersion:WALLET_FORMAT_VERSION,
  walletCards:{cards:registry.cards,removed:inOrder(removed,remote.walletCards?.removed,r=>r.id)},
  cardEdits:{...local.cardEdits,schema:1,edits},
  cardProducts:{...local.cardProducts,schema:1,choices},
  paymentMarks:{...local.paymentMarks,schema:1,marks},
  pointValues:{...remote.pointValues,...local.pointValues,values},
  reminderSettings:settings,
  favorites,
  plaidLinks:{schema:1,links},
  cardMerges:{schema:1,declined},
  personalBenefits:{schema:1,events:records.benefit},
  costLedger:{schema:1,events:records.cost},
  // Bank amounts: the later reading of each field wins; a removed card's readings go with it and a folded card's follow it.
  bankReadings:mergeReadings('bankReadings',mergeBankReadings,id=>gone.has(id)?null:moveId(id)),
  // Point balances follow the same rule per card and programme.
  rewardReadings:mergeReadings('rewardReadings',mergeRewardReadings,id=>gone.has(id)?null:moveId(id)),
  manualBalances:mergeReadings('manualBalances',mergeManualBalances,id=>gone.has(id)?null:moveId(id)),
  offerReadings:mergeReadings('offerReadings',mergeOfferReadings,id=>gone.has(id)?null:moveId(id)),
  // What was changed stays in the log after a card is removed; a folded card's changes follow it.
  changeLog:mergeChangeLogs(local.changeLog,remote.changeLog,{mapId:moveId,held}),
 });
}

// ---- transport ---------------------------------------------------------------------------------------------------
/** The gateway's wallet route. `token()` returns the session token, or null when signed out. */
export function createAccountTransport({gateway,token,fetchFn=(...a)=>globalThis.fetch(...a)}){
 const call=async(method,body)=>{
  const t=token();
  if(!t)throw Error('signed_out');
  const r=await fetchFn(gateway+'/v2/account/wallet',{method,headers:{Authorization:'Bearer '+t,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer'});
  if(r.status===401)throw Error('signed_out');
  return r;
 };
 return {
  async get(){const r=await call('GET');if(!r.ok)throw Error('sync_'+r.status);return r.json();},
  async put(body){
   const r=await call('PUT',body);
   if(r.ok)return {ok:true,...await r.json()};
   if(r.status===409)return {ok:false,status:409};
   if(REFUSALS[r.status])throw Error(REFUSALS[r.status]);
   throw Error('sync_'+r.status);
  },
 };
}

// ---- engine ------------------------------------------------------------------------------------------------------
/**
 * The sync engine. `readLocal()` returns this device's document; `applyLocal(doc, from)` replaces this device's stores with
 * it; `from` is the document this round read. `isOn()` is checked before every request. Status codes for `onStatus`: syncing, synced, offline, signed_out,
 * newer (the server copy comes from a newer build: nothing is written here until a reload), too_large and
 * invalid_document (the server refused this device's document: no automatic run follows; a sync the user asks for tries
 * an invalid_document again, since a gateway deploy can fix it), error.
 */
export function createWalletSync({transport,readLocal,applyLocal,storage,isOn,now=()=>Date.now(),onStatus=()=>{},timers={set:(f,ms)=>setTimeout(f,ms),clear:id=>clearTimeout(id)}}){
 let running=null,again=false,timer=null,blocked=false,refused=null,stopped=false;
 const save=patch=>writeSyncState(storage,{...readSyncState(storage),...patch});

 async function round(pushFirst){
  const st=readSyncState(storage);
  const local=migrateWalletDocument(await readLocal());
  if(pushFirst&&st.base&&st.revision>0&&!same(local,st.base)){
   const r=await transport.put({baseRevision:st.revision,formatVersion:WALLET_FORMAT_VERSION,document:compactWalletWire(local)});
   if(r.ok){save({revision:r.revision,base:local,changedAt:null,syncedAt:now()});return true;}
  }
  const remote=await transport.get();
  if(Number.isInteger(remote.formatVersion)&&remote.formatVersion>WALLET_FORMAT_VERSION){const e=Error('wallet_format_newer');throw e;}
  const remoteDoc=remote.document?migrateWalletDocument(remote.document):null;
  noteEmptyAccount(storage,!remoteDoc?.walletCards?.cards?.length);
  const localNewer=st.changedAt!=null&&(remote.updatedAt==null||st.changedAt>=remote.updatedAt*1000);
  const merged=remoteDoc?mergeWalletDocuments({base:st.base,local,remote:remoteDoc,localNewer}):local;
  if(!same(merged,local))await applyLocal(merged,local);
  if(remoteDoc&&same(merged,remoteDoc)){save({revision:remote.revision,base:merged,changedAt:null,syncedAt:now()});return true;}
  const r=await transport.put({baseRevision:remote.revision||0,formatVersion:WALLET_FORMAT_VERSION,document:compactWalletWire(merged)});
  if(r.ok){save({revision:r.revision,base:merged,changedAt:null,syncedAt:now()});return true;}
  // 409: someone wrote in between. The merged copy is already this device's, so the next round starts from it.
  return false;
 }

 async function run(pushFirst){
  if(blocked||!isOn())return 'off';
  if(refused)return refused;
  onStatus('syncing');
  try{
   for(let i=0;i<MAX_ROUNDS;i++)if(await round(pushFirst&&i===0)){try{await markSyncedAccount(storage);}catch{/* the marker is a safeguard, never a reason to fail a sync */}onStatus('synced');return 'synced';}
   onStatus('error');return 'error';
  }catch(e){
   const code=e?.message==='signed_out'||e?.message==='wallet_format_newer'?e.message:e instanceof TypeError?'offline':'error';
   if(code==='wallet_format_newer'){blocked=true;onStatus('newer');return 'newer';}
   if(Object.values(REFUSALS).includes(e?.message)){refused=e.message;onStatus(refused);return refused;}
   onStatus(code);return code;
  }
 }
 /** Runs one sync now; calls made while one runs are folded into one more run after it. `asked`: the user asked for it. */
 function sync(pushFirst=false,{asked=false}={}){
  if(stopped)return Promise.resolve('off');
  if(asked&&refused==='invalid_document')refused=null;
  if(running){again=true;return running;}
  running=run(pushFirst).finally(()=>{running=null;if(again){again=false;sync(true);}});
  return running;
 }
 return {
  sync,
  /** A local change: remember when, and push after a quiet moment. */
  changed(){
   if(blocked||!isOn())return;
   save({changedAt:now()});
   if(stopped||refused)return;
   if(timer!=null)timers.clear(timer);
   timer=timers.set(()=>{timer=null;sync(true);},PUSH_DEBOUNCE_MS);
  },
  /** Compares this device's document with the last synced copy and counts a difference as a change. Local only. */
  async check(){
   if(blocked||refused||!isOn())return false;
   const st=readSyncState(storage);
   if(!st.base)return false;
   const local=migrateWalletDocument(await readLocal());
   if(same(local,st.base))return false;
   this.changed();return true;
  },
  /** No new run after this; one already in flight finishes. */
  stop(){stopped=true;again=false;if(timer!=null)timers.clear(timer);timer=null;},
 };
}

/**
 * Starts sync for the page when it is on and the user is signed in; otherwise does nothing at all (no request, no
 * listener, no renewal) and returns a no-op. Returns `stop`.
 */
export function startWalletSync({gateway,storage=globalThis.localStorage,win=globalThis.window,doc=globalThis.document,fetchFn,readLocal,applyLocal,onStatus,renew=null,interval={set:(f,ms)=>setInterval(f,ms),clear:id=>clearInterval(id)},timers={set:(f,ms)=>setTimeout(f,ms),clear:id=>clearTimeout(id)}}){
 const isOn=()=>!!gateway&&readSyncState(storage).on&&!!readSessionToken(storage);
 if(!isOn())return ()=>{};
 // The stores' own change events fire while a pulled copy is applied; those are not local edits.
 let applying=false;
 const apply=async(merged,from)=>{applying=true;try{await applyLocal(merged,from);}finally{applying=false;}};
 const hidden=()=>!!doc&&doc.visibilityState==='hidden';
 // One timer for the next unprompted sync: the periodic pull after a good run, the retry after a failed one.
 let next=null,failures=0,stopped=false;
 const cancel=()=>{if(next!=null)timers.clear(next);next=null;};
 const schedule=status=>{
  cancel();
  if(status==='synced')failures=0;
  // `syncing` has a run in flight; `signed_out`, `newer` and the two refusals cannot be fixed by trying again on a timer.
  const failed=status==='error'||status==='offline';
  if(stopped||hidden()||!(failed||status==='synced'))return;
  const ms=failed?RETRY_DELAYS_MS[Math.min(failures++,RETRY_DELAYS_MS.length-1)]:PULL_INTERVAL_MS;
  next=timers.set(()=>{next=null;pull();},ms);
 };
 const engine=createWalletSync({transport:createAccountTransport({gateway,token:()=>readSessionToken(storage),fetchFn}),readLocal,applyLocal:apply,storage,isOn,timers,onStatus:s=>{schedule(s);onStatus?.(s);}});
 const pull=()=>{if(!hidden())engine.sync(true);};
 const visibility=()=>{if(hidden())cancel();else pull();};
 const changed=()=>{if(!applying)engine.changed();};
 const check=()=>{if(!hidden())engine.check().catch(()=>{});};
 const asked=()=>{engine.sync(true,{asked:true});};
 win.addEventListener(SYNC_NOW_EVENT,asked);
 win.addEventListener('focus',pull);win.addEventListener('online',pull);doc?.addEventListener('visibilitychange',visibility);
 for(const ev of CHANGE_EVENTS)win.addEventListener(ev,changed);
 const id=interval.set(check,CHECK_INTERVAL_MS);
 // `renew()` (accountClient renewIfDue, #766) runs once before the first sync so a device in use stays signed in; its
 // failure never blocks sync, which then meets a 401 like before.
 if(renew)Promise.resolve().then(renew).catch(()=>{}).then(()=>engine.sync(true));
 else engine.sync(true);
 return ()=>{
  stopped=true;cancel();engine.stop();interval.clear(id);
  win.removeEventListener(SYNC_NOW_EVENT,asked);
  win.removeEventListener('focus',pull);win.removeEventListener('online',pull);doc?.removeEventListener('visibilitychange',visibility);
  for(const ev of CHANGE_EVENTS)win.removeEventListener(ev,changed);
 };
}
