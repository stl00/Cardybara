// What was changed in the wallet through a change set (walletChanges.js, stl00/Cardybara#1393): who proposed it, when it was
// saved, and the value before and after, so the user can see it and undo it. A section of the wallet document
// (`changeLog`), so it syncs and is in a backup.
//
//   {schema:1, sets:[{id, source:'user'|'assistant'|'agent', agent?, at, changes:[change]}]}
//   change: {n, card, kind, from, to, undone?}   n: its place in the set; undone: when it was undone
//     opened_on, bonus_on  from/to: a day, from may be null
//     fee_date             from/to: {month, day, year?}, from may be null; conflict? (cardEdits.js feeDateConflict) goes with from
//     closed               from/to: {on: day|null}, from may be null
//     credit_used          from: the status before ('used' when only the day changed), to: 'used'; rule, cycle ("<first day>
//                          <last day>", or "four-year"/"one-off"); usedOn, uses: what was saved with it; was: what the
//                          mark before said besides its status, {usedOn?, uses?, amount?, currency?}
//     add_card             from: null, to: {bank, name, tail, productId, openedOn?, bonusOn?, feeDate?}
//
// The wallet has a byte budget (docs/GATEWAY.md, tests/wallet-size.test.mjs): the newest sets are kept up to MAX_LOGGED
// changes in all, and an older set goes whole, the same way on every device.
import {validCardName,validDate,validTail} from './cardEdits.js';
import {cleanFeeDate} from './feeDate.js';
export const CHANGE_LOG_KEY='cardybara-change-log-v1',CHANGE_LOG_EVENT='cardybara-change-log-change';
export const MAX_LOGGED=100,MAX_CHANGES=50;
export const CHANGE_KINDS=['opened_on','bonus_on','fee_date','closed','credit_used','add_card'];
export const SOURCES=['user','assistant','agent'];
const ID=/^[A-Za-z0-9-]{1,64}$/,CARD=/^[^<>\u0000-\u001f]{1,100}$/,AT=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,PRODUCT=/^[A-Za-z0-9._-]{1,120}$/;
const RULE=/^rule\.[^<>\s]{1,250}$/,STATUS=new Set(['unknown','unused','partial','skipped','used']);
const plain=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const isTime=v=>typeof v==='string'&&AT.test(v)&&Number.isFinite(Date.parse(v));
const text=(v,re)=>typeof v==='string'&&re.test(v);
/** An agent's name as it gave it: one short plain line, or null. Nobody checked it; the page says so. */
export const cleanAgentName=v=>{const s=typeof v==='string'?v.normalize('NFKC').replace(/\s+/g,' ').trim():'';return s&&s.length<=60&&!/[<>\p{C}]/u.test(s)&&!/(?:\d[ -]?){9,}/.test(s)?s:null;};
const fail=()=>{throw Error('invalid_change');};
const day=v=>validDate(v)?v:fail();
const fee=v=>cleanFeeDate(v)||fail();
const closedOn=v=>plain(v)&&(v.on===null||validDate(v.on))?{on:v.on}:fail();
const VALUES={opened_on:day,bonus_on:day,fee_date:fee,closed:closedOn};
function cleanCycle(v){
 if(v==='four-year'||v==='one-off')return v;
 const [start,end,more]=typeof v==='string'?v.split(' '):[];
 return more===undefined&&validDate(start)&&validDate(end)&&start<=end?v:fail();
}
const cleanMark=m=>({...(m.usedOn!=null?{usedOn:day(m.usedOn)}:{}),...(m.uses!=null?{uses:Number.isInteger(m.uses)&&m.uses>=0&&m.uses<=1000?m.uses:fail()}:{})});
const cleanAmount=m=>m.amount==null?{}:Number.isFinite(m.amount)&&m.amount>=0&&m.amount<=1e9&&text(m.currency,/^[A-Z]{3}$/)?{amount:m.amount,currency:m.currency}:fail();
function cleanAdded(v){
 if(!plain(v)||!text(v.bank,/^[^<>\u0000-\u001f]{1,100}$/)||!validCardName(v.name)||!validTail(v.tail)||!text(v.productId,PRODUCT))fail();
 return {bank:v.bank,name:v.name,tail:v.tail,productId:v.productId,...(v.openedOn!=null?{openedOn:day(v.openedOn)}:{}),...(v.bonusOn!=null?{bonusOn:day(v.bonusOn)}:{}),...(v.feeDate!=null?{feeDate:fee(v.feeDate)}:{})};
}
function cleanChange(c){
 if(!plain(c)||!Number.isInteger(c.n)||c.n<0||c.n>=MAX_CHANGES||!text(c.card,CARD)||!CHANGE_KINDS.includes(c.kind)||c.undone!=null&&!isTime(c.undone))fail();
 const out={n:c.n,card:c.card,kind:c.kind};
 if(c.kind==='credit_used'){
  if(!text(c.rule,RULE)||!STATUS.has(c.from)||c.to!=='used')fail();
  Object.assign(out,{rule:c.rule,cycle:cleanCycle(c.cycle),from:c.from,to:'used',...cleanMark(c)});
  if(c.was!=null){if(!plain(c.was))fail();const was={...cleanMark(c.was),...cleanAmount(c.was)};if(Object.keys(was).length)out.was=was;}
 }else if(c.kind==='add_card')Object.assign(out,{from:null,to:cleanAdded(c.to)});
 else{
  Object.assign(out,{from:c.from==null?null:VALUES[c.kind](c.from),to:VALUES[c.kind](c.to)});
  if(c.kind==='fee_date'&&c.from&&Array.isArray(c.conflict)&&c.conflict.length>1&&c.conflict.length<=20&&c.conflict.every(d=>text(d,/^\d{2}-\d{2}$/)))out.conflict=[...c.conflict];
 }
 return {...out,...(c.undone!=null?{undone:c.undone}:{})};
}
const attempt=(f,v)=>{try{return f(v)}catch{return null}};
function cleanSet(s){
 if(!plain(s)||!text(s.id,ID)||!SOURCES.includes(s.source)||!isTime(s.at)||!Array.isArray(s.changes))return null;
 const agent=s.source==='agent'?cleanAgentName(s.agent):null;if(s.source==='agent'&&!agent)return null;
 const byN=new Map();for(const c of s.changes.slice(0,MAX_CHANGES)){const v=attempt(cleanChange,c);if(v&&!byN.has(v.n))byN.set(v.n,v);}
 return byN.size?{id:s.id,source:s.source,...(agent?{agent}:{}),at:s.at,changes:[...byN.values()].sort((a,b)=>a.n-b.n)}:null;
}
const section=sets=>({schema:1,sets});
export const emptyChangeLog=()=>section([]);
/** Newest first, cut to the budget by whole sets; the newest set always fits (MAX_CHANGES <= MAX_LOGGED). */
function settle(sets){
 let room=MAX_LOGGED;const out=[];
 for(const s of [...sets].sort((a,b)=>a.at<b.at?1:a.at>b.at?-1:a.id<b.id?-1:1)){room-=s.changes.length;if(room<0)break;out.push(s);}
 return out;
}
const setsOf=s=>plain(s)&&s.schema===1&&Array.isArray(s.sets)?s.sets.map(cleanSet).filter(Boolean):[];
// The same change on two devices: undone on either is undone, at the earlier time.
const undoneOf=(a,b)=>[a?.undone,b?.undone].filter(Boolean).sort()[0];
/**
 * The union of two logs by set and change. Values never change after they are saved, only `undone` is added. `mapId`
 * gives the card a folded card's changes move to. When another device folded the card earlier, the two logs name different
 * cards for one change: the one in `held`, the ids the merged wallet has, is kept, so both devices end with the same log.
 */
export function mergeChangeLogs(a,b,{mapId=id=>id,held=new Set()}={}){
 const cardOf=(x,y)=>x===y?x:held.has(x)!==held.has(y)?(held.has(x)?x:y):x<y?x:y;
 const sets=new Map();
 for(const s of [...setsOf(a),...setsOf(b)].map(s=>({...s,changes:s.changes.map(c=>({...c,card:mapId(c.card)}))}))){
  const old=sets.get(s.id);
  if(!old){sets.set(s.id,s);continue;}
  const changes=new Map(old.changes.map(c=>[c.n,c]));
  for(const c of s.changes){const had=changes.get(c.n),undone=undoneOf(had,c);changes.set(c.n,{...(had||c),card:cardOf(had?.card??c.card,c.card),...(undone?{undone}:{})});}
  sets.set(s.id,{...old,changes:[...changes.values()].sort((x,y)=>x.n-y.n)});
 }
 return section(settle([...sets.values()]));
}
/** A document's section, cleaned; anything that is not a change log reads as none. */
export const cleanChangeLog=s=>mergeChangeLogs(s,null);
export function readChangeLog(storage){try{return cleanChangeLog(JSON.parse(storage.getItem(CHANGE_LOG_KEY)))}catch{return emptyChangeLog()}}
export function storeChangeLog(storage,log,{replace=false,held}={}){storage.setItem(CHANGE_LOG_KEY,JSON.stringify(replace?cleanChangeLog(log):mergeChangeLogs(readChangeLog(storage),log,{held})));}
/** A card merge moved `from` onto `to` (cardMergeFlow.js): its changes follow. Returns the moved changes as [set id, n]. */
export function moveLoggedChanges(storage,from,to,only=null){
 const log=readChangeLog(storage),moved=[];
 const hit=(s,c)=>c.card===from&&(!only||only.some(([id,n])=>id===s.id&&n===c.n));
 const sets=log.sets.map(s=>({...s,changes:s.changes.map(c=>{if(!hit(s,c))return c;moved.push([s.id,c.n]);return {...c,card:to};})}));
 if(moved.length)try{storage.setItem(CHANGE_LOG_KEY,JSON.stringify(section(sets)));}catch{return []}
 return moved;
}
