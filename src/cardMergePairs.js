// What the card merge flow stores about pairs (stl00/Cardybara#457). Apart from cardMergeFlow.js, so the wallet document can
// read it without importing the flow, which reaches the document back through the Plaid links.
import {writeStored} from './walletStorage.js';
/** Pairs the user said are not the same card (document section cardMerges: they follow the wallet to other devices). */
export const MERGE_DECLINED_KEY='cardybara-card-merges-v1';
/** Undo records and the sync-cycle counter. This device only: an undo lasts one sync cycle and its ledger ids are local. */
export const MERGE_STATE_KEY='cardybara-card-merge-state-v1';
const MAX_DECLINED=200;
const read=(storage,key)=>{try{return JSON.parse(storage.getItem(key))}catch{return null}};
export const isPair=p=>p&&typeof p.manualId==='string'&&p.manualId.length<=100&&typeof p.bankId==='string'&&p.bankId.length<=100;
const cleanDeclined=rows=>Array.isArray(rows)?rows.filter(isPair).slice(-MAX_DECLINED).map(({manualId,bankId})=>({manualId,bankId})):[];
export const readDeclined=storage=>{const d=read(storage,MERGE_DECLINED_KEY);return d?.schema===1?cleanDeclined(d.declined):[]};
export const writeDeclined=(storage,declined)=>writeStored(MERGE_DECLINED_KEY,{schema:1,declined:cleanDeclined(declined)},storage);
/** Backup and sync: the union of declined pairs. A backup with a malformed section is refused whole. */
export function mergeDeclinedPairs(declined,backup){
 if(backup?.schema!==1||!Array.isArray(backup.declined)||backup.declined.length>MAX_DECLINED||cleanDeclined(backup.declined).length!==backup.declined.length)throw Error('invalid_card_merges_backup');
 const all=new Map(declined.map(p=>[p.manualId+'\n'+p.bankId,p]));for(const p of cleanDeclined(backup.declined))all.set(p.manualId+'\n'+p.bankId,p);
 return [...all.values()].slice(-MAX_DECLINED);
}
