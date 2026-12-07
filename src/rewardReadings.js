// Point balances in the synced wallet (stl00/Cardybara#1001, epic #577). The extension keeps a point reading as an agent
// record in its own collector state; what travels with the wallet document is, per card and programme, the balance, its
// unit, when it was read and whether rules or the model read it. No evidence text, page or URL: anything not listed here,
// or not in its field's format, is dropped on the way out and again on the way in. A reading belongs to the card it was
// read on: nothing here sums a pool or copies a balance to another card (only pointsPooling.js sums).
import {canonicalProgramme} from '../extension-next/bank-adapters.js';
import {formatReadDate} from './i18n-core.js';

export const REWARD_READINGS_KEY='cardybara-reward-readings-v1';
export const REWARD_READINGS_SCHEMA=1;
export const MAX_REWARD_READINGS=200;
const BANK=/^[A-Za-z][A-Za-z0-9 ]{0,29}$/,CARD_ID=/^[a-zA-Z0-9-]{1,64}$/;
// A programme title as a bank prints it, in any script: one short line, no markup and no long run of digits.
const LABEL=/^\p{L}[\p{L}\p{M}\p{N} .,&'’()（）+/·®™℠°*†‡-]{0,59}$/u;
const UNITS=['points','miles','MR','UR','USD','HKD','CAD','CNY'];
const ISO=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})$/;
const plain=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const keyOf=r=>r.card+'\n'+canonicalProgramme(r.label);

function cleanRow(r){
 if(!plain(r)||typeof r.card!=='string'||!CARD_ID.test(r.card)||typeof r.bank!=='string'||!BANK.test(r.bank))return null;
 const label=typeof r.label==='string'?r.label.replace(/\s+/g,' ').trim():'';
 if(!LABEL.test(label)||/\d{5}/.test(label))return null;
 if(typeof r.amount!=='number'||!Number.isFinite(r.amount)||r.amount<0||r.amount>1e12||!UNITS.includes(r.unit))return null;
 if(typeof r.capturedAt!=='string'||!ISO.test(r.capturedAt)||!Number.isFinite(Date.parse(r.capturedAt)))return null;
 return {card:r.card,bank:r.bank,label,amount:r.amount,unit:r.unit,capturedAt:r.capturedAt,...(['rules','ai'].includes(r.method)?{method:r.method}:{})};
}
// One row per card and programme, the later reading winning; sorted so two equal sets compare equal.
function latest(rows,mapId=id=>id){
 const byKey=new Map();
 for(const row of rows){
  const id=mapId(row.card);if(id==null)continue;
  const r={...row,card:id},k=keyOf(r),old=byKey.get(k);
  if(!old||Date.parse(r.capturedAt)>Date.parse(old.capturedAt))byKey.set(k,r);
 }
 return [...byKey].sort(([a],[b])=>a<b?-1:1).map(([,r])=>r).slice(0,MAX_REWARD_READINGS);
}
const section=rows=>({schema:REWARD_READINGS_SCHEMA,rows});
export const emptyRewardReadings=()=>section([]);
const rowsOf=s=>plain(s)&&s.schema===REWARD_READINGS_SCHEMA&&Array.isArray(s.rows)?s.rows:[];
/** A document's section, cleaned; anything that is not a point readings section reads as none. */
export const cleanRewardReadings=s=>section(latest(rowsOf(s).map(cleanRow).filter(Boolean)));
/** Per card and programme the later reading wins, whichever device took it. `mapId` as in mergeBankReadings. */
export const mergeRewardReadings=(a,b,mapId)=>section(latest([...cleanRewardReadings(a).rows,...cleanRewardReadings(b).rows],mapId));

// The device's store also marks the rows its own collector read (`collector:true`), so that clearing a bank in the
// extension takes them away again. The mark never leaves this device: cleanRow drops it.
const stored=storage=>{try{const v=JSON.parse(storage.getItem(REWARD_READINGS_KEY));return rowsOf(v)}catch{return []}};
const save=(storage,rows,mine)=>storage.setItem(REWARD_READINGS_KEY,JSON.stringify(section(rows.map(r=>mine.has(keyOf(r)+'\n'+r.capturedAt)?{...r,collector:true}:r))));
const marks=rows=>new Set(rows.filter(r=>r?.collector===true).map(cleanRow).filter(Boolean).map(r=>keyOf(r)+'\n'+r.capturedAt));
export const readRewardReadings=storage=>cleanRewardReadings(section(stored(storage)));
/** Writes a document's readings into this device's store. With `replace` the store becomes exactly the section. */
export function storeRewardReadings(storage,readings,{replace=false}={}){
 const next=replace?cleanRewardReadings(readings):mergeRewardReadings(readRewardReadings(storage),readings);
 save(storage,next.rows,marks(stored(storage)));
}
/** The collector's current reward records, for the cards this wallet holds, replace what it had stored before. */
export function storeCollectorRewards(storage,records,cards){
 const rows=(Array.isArray(records)?records:[]).filter(i=>i?.kind==='reward'&&cards.some(c=>c.id===i.cardId&&c.bank===i.bank))
  .map(i=>cleanRow({card:i.cardId,bank:i.bank,label:i.key,amount:i.value,unit:i.currency,capturedAt:i.capturedAt,method:i.method==='rules'?'rules':'ai'})).filter(Boolean);
 const own=latest(rows);
 const others=stored(storage).filter(r=>r?.collector!==true).map(cleanRow).filter(Boolean);
 save(storage,latest([...others,...own]),new Set(own.map(r=>keyOf(r)+'\n'+r.capturedAt)));
}
/** A removed card's readings go with it. */
export function removeRewardReadings(storage,cardId){
 const rows=stored(storage);
 save(storage,latest(rows.map(cleanRow).filter(r=>r&&r.card!==cardId)),marks(rows));
}

/** The stored readings as the `rewardObservations` rows the points pages show; a later row already there stays. */
export function applyRewardReadings(data,readings){
 const rows=cleanRewardReadings(readings).rows.filter(r=>data.cards.some(c=>c.id===r.card&&c.bank===r.bank));
 if(!rows.length)return data;
 const observations=[...(data.rewardObservations||[])];
 for(const r of rows){
  const id=`observed-${r.bank}-${r.card}-${canonicalProgramme(r.label)}`;
  const row={id,card:r.card,bank:r.bank,region:data.cards.find(c=>c.id===r.card).region,label:r.label,amount:r.amount,unit:r.unit,date:formatReadDate(r.capturedAt),capturedAt:r.capturedAt,poolStatus:'unconfirmed'};
  const at=observations.findIndex(o=>o.id===id);
  if(at<0)observations.push(row);else if(Date.parse(observations[at].capturedAt)<Date.parse(r.capturedAt))observations[at]=row;
 }
 return {...data,rewardObservations:observations};
}
