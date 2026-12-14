// Point balances the user typed in (stl00/Cardybara#775): US Membership Rewards and Ultimate Rewards only. A row is
// kept per card and programme, apart from bank readings, so it is never taken for one. `at` is when it was entered and
// the later row wins; `amount:null` records a cleared entry, so another device's older copy cannot bring it back.
// Nothing here sums a pool: the rows join the card readings and pointsPooling.js decides what is shown.
import {poolingRules,poolingRuleForRow} from './pointsPooling.js';
import {formatReadDate} from './i18n-core.js';
import {writeStored} from './walletStorage.js';

export const MANUAL_BALANCES_KEY='cardybara-manual-balances-v1';
export const MANUAL_BALANCES_EVENT='cardybara-manual-balances-change';
export const MANUAL_BALANCE_PROGRAMMES=['programme.amex-membership-rewards-us','programme.chase-ultimate-rewards'];
export const MAX_MANUAL_BALANCE=1e9;
const MAX_ROWS=200,CARD_ID=/^[a-zA-Z0-9-]{1,64}$/;
const ISO=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})$/;
const plain=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const ruleOf=programmeId=>MANUAL_BALANCE_PROGRAMMES.includes(programmeId)?poolingRules.find(r=>r.programmeId===programmeId):null;
const keyOf=r=>r.card+'\n'+r.programmeId;

function cleanRow(r){
 if(!plain(r)||typeof r.card!=='string'||!CARD_ID.test(r.card)||!ruleOf(r.programmeId))return null;
 if(r.amount!==null&&!(Number.isSafeInteger(r.amount)&&r.amount>=0&&r.amount<=MAX_MANUAL_BALANCE))return null;
 if(typeof r.at!=='string'||!ISO.test(r.at)||!Number.isFinite(Date.parse(r.at)))return null;
 return {card:r.card,programmeId:r.programmeId,amount:r.amount,at:r.at};
}
// One row per card and programme, the later entry winning; sorted so two equal sets compare equal.
function latest(rows,mapId=id=>id){
 const byKey=new Map();
 for(const row of rows){
  const id=mapId(row.card);if(id==null)continue;
  const r={...row,card:id},k=keyOf(r),old=byKey.get(k);
  if(!old||Date.parse(r.at)>Date.parse(old.at))byKey.set(k,r);
 }
 // Over the limit, the oldest entries go.
 return [...byKey.values()].sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)).slice(0,MAX_ROWS).sort((a,b)=>keyOf(a)<keyOf(b)?-1:1);
}
const section=rows=>({schema:1,rows});
export const emptyManualBalances=()=>section([]);
export const cleanManualBalances=s=>section(latest((plain(s)&&s.schema===1&&Array.isArray(s.rows)?s.rows:[]).map(cleanRow).filter(Boolean)));
export const mergeManualBalances=(a,b,mapId)=>section(latest([...cleanManualBalances(a).rows,...cleanManualBalances(b).rows],mapId));
export function readManualBalances(storage){try{return cleanManualBalances(JSON.parse(storage.getItem(MANUAL_BALANCES_KEY)))}catch{return emptyManualBalances()}}
// A change the user makes answers false when the device refuses it (walletStorage.js).
const save=(storage,rows)=>writeStored(MANUAL_BALANCES_KEY,section(latest(rows)),storage);
/** Writes a document's entries into this device's store. With `replace` the store becomes exactly the section. */
export function storeManualBalances(storage,entries,{replace=false}={}){
 // Import and sync write all their stores or report a failure themselves, so this one throws.
 storage.setItem(MANUAL_BALANCES_KEY,JSON.stringify(section(latest((replace?cleanManualBalances(entries):mergeManualBalances(readManualBalances(storage),entries)).rows))));
}
// A new entry must be later than the one it replaces, even when this device's clock is behind the one that wrote it.
const stamp=(old,now)=>new Date(Math.max(now,old?Date.parse(old.at)+1:0)).toISOString();
/** Enters or changes (`amount` a whole number) or clears (`amount:null`) the balances of these cards in one programme. */
export function setManualBalance(storage,{cardIds,programmeId,amount},now=Date.now()){
 const rows=readManualBalances(storage).rows,next=new Map(rows.map(r=>[keyOf(r),r]));
 for(const card of cardIds){
  const old=next.get(keyOf({card,programmeId}));
  if(amount===null&&old?.amount==null)continue;
  const row=cleanRow({card,programmeId,amount,at:stamp(old,now)});
  if(!row)throw Error('invalid_manual_balance');
  next.set(keyOf(row),row);
 }
 return save(storage,[...next.values()]);
}
/** A removed card's entries go with it. */
export const removeManualBalances=(storage,cardId)=>save(storage,readManualBalances(storage).rows.filter(r=>r.card!==cardId));
/** Card merge: the kept card takes the entries of the card merged into it, with their own entry dates. */
export function copyManualBalances(storage,from,to){
 const rows=readManualBalances(storage).rows;
 return save(storage,[...rows,...rows.filter(r=>r.card===from).map(r=>({...r,card:to}))]);
}
/** Undoing that merge clears the copies the kept card still holds unchanged, so the balance is not counted twice. */
export function uncopyManualBalances(storage,from,to,now=Date.now()){
 const rows=readManualBalances(storage).rows;
 const copied=r=>r.card===to&&r.amount!==null&&rows.some(o=>o.card===from&&o.programmeId===r.programmeId&&o.amount===r.amount&&o.at===r.at);
 return save(storage,rows.map(r=>copied(r)?{...r,amount:null,at:stamp(r,now)}:r));
}

/**
 * The entries as `rewardObservations` rows marked `source:'manual'`. rewardAccounts keeps the later of an entry and a
 * bank reading for the same card and programme, so the two are never added together.
 */
export function applyManualBalances(data,entries){
 const rows=cleanManualBalances(entries).rows.flatMap(r=>{
  const rule=ruleOf(r.programmeId),card=data.cards.find(c=>c.id===r.card&&c.bank===rule.bank);
  return card&&r.amount!==null?[{id:`manual-${r.card}-${r.programmeId}`,card:r.card,bank:rule.bank,region:rule.region,label:rule.label,amount:r.amount,unit:'points',date:formatReadDate(r.at),capturedAt:r.at,source:'manual'}]:[];
 });
 return rows.length?{...data,rewardObservations:[...(data.rewardObservations||[]),...rows]}:data;
}
/**
 * What the assistant may be told: only entries that still stand (no newer bank reading), with their entry date.
 * A shared pool is one balance, given only when its newest figure is the entry. Bank readings are never returned.
 */
export function standingManualBalances(accounts){
 return MANUAL_BALANCE_PROGRAMMES.flatMap(programmeId=>{
  const rule=ruleOf(programmeId),rows=(accounts?.current||[]).filter(r=>r.card&&Number.isFinite(Date.parse(r.capturedAt))&&poolingRuleForRow(r)===rule);
  const manual=rows.filter(r=>r.source==='manual');
  if(rule.pooling==='shared'){
   const newest=rows.toSorted((a,b)=>Date.parse(b.capturedAt)-Date.parse(a.capturedAt))[0];
   return newest?.source==='manual'?[{programmeId,card:null,amount:newest.amount,enteredAt:newest.capturedAt.slice(0,10)}]:[];
  }
  return manual.map(r=>({programmeId,card:r.card,amount:r.amount,enteredAt:r.capturedAt.slice(0,10)}));
 });
}
