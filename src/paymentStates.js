import {cardDue,latestDueField,latestNoPayment} from './agentData.js';
import {walletDay} from './personalBenefits.js';
import {fieldReason} from './fieldReason.js';

// Everything the payment assistant says about a bill is decided here, so the honesty rules
// (unknown is not zero, a missing year comes only from the read day, old readings are labelled) can be tested without a browser.
export const PAYMENT_MARKS_KEY='cardybara-payment-handled-v1';
export const SOON_DAYS=7,STALE_DAYS=14,VISIBLE_ITEMS=4;
// A yearless date repeats every year, so its mark cannot outlive roughly one billing cycle. Only a date
// whose month and day cannot be read stays yearless now; a mark made on the label before the year was
// inferred still covers the inferred date within that window.
const YEARLESS_MARK_DAYS=45,MAX_MARKS=2000;
const DAY_MS=86400000;
const isoDay=/^\d{4}-\d{2}-\d{2}$/;
const chicagoDay=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'});
const daysBetween=(from,to)=>Math.round((Date.parse(to+'T00:00:00Z')-Date.parse(from+'T00:00:00Z'))/DAY_MS);
const validDate=value=>typeof value==='string'&&isoDay.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
// An unusable or future reading date says nothing about the reading's age, so it counts as unknown.
function readDay(value,asOf){
 let day=null;
 if(isoDay.test(value||''))day=validDate(value)?value:null;
 else{const date=new Date(value);if(value&&Number.isFinite(date.getTime()))day=chicagoDay.format(date);}
 return day&&daysBetween(day,asOf)>=-1?day:null;
}

/**
 * The bill a card is currently in: a calendar date, a yearless bank label, or none. A yearless bank date
 * becomes a date with the year its read day implies (`inferred`); it stays a label only when its month and
 * day cannot be read. `field` is the reading the date came from.
 */
export function paymentCycle(card){
 if(latestNoPayment(card))return null;
 const due=cardDue(card);
 if(due)return {kind:'date',date:due.date,field:due.field,...(due.inferred?{inferred:true,label:due.label}:{})};
 if(latestDueField(card)==='duePartial'&&card.duePartial)return {kind:'yearless',field:'duePartial',label:String(card.duePartial)};
 return null;
}
export function paymentKey(card,cycle){return cycle?JSON.stringify([card.id,cycle.kind,cycle.kind==='date'?cycle.date:cycle.label]):null;}

// The oldest of the readings on the row, because one fresh field does not make the others fresh.
function oldestReading(card,keys,asOf){
 let oldest=null;
 for(const key of keys){
  const day=readDay(card.fieldDates?.[key]||card.updated,asOf);
  if(!day)return null;
  if(!oldest||day<oldest)oldest=day;
 }
 return oldest;
}
export function isHandled(key,marks,asOf=walletDay()){
 const mark=key&&marks.find(m=>m.key===key);if(!mark)return false;
 if(JSON.parse(key)[1]!=='yearless')return true;
 const day=readDay(mark.at,asOf);return !!day&&daysBetween(day,asOf)<=YEARLESS_MARK_DAYS;
}

/** The balance is not part of a bill's state, so its age is judged on its own (#1373). */
export function balanceStale(card,asOf=walletDay()){
 if(card.balance==null)return false;
 const day=oldestReading(card,['balance'],asOf);return !day||daysBetween(day,asOf)>STALE_DAYS;
}
/** One card's payment state. `stale` is separate because an old reading can be in any state. */
export function paymentItem(card,marks=[],asOf=walletDay()){
 const cycle=paymentCycle(card),noPayment=latestNoPayment(card),key=paymentKey(card,cycle);
 // The key a mark had before the year was inferred; undo clears it too.
 const legacyKey=cycle?.inferred?paymentKey(card,{kind:'yearless',label:cycle.label}):null;
 const known=noPayment?['paymentStatus']:[...(cycle?[cycle.field]:[]),...['statement','minimum'].filter(k=>card[k]!=null),...(card.autopay==='on'||card.autopay==='off'?['autopay']:[])];
 const isOld=day=>!day||daysBetween(day,asOf)>STALE_DAYS;
 const readAt=known.length?oldestReading(card,known,asOf):null,stale=known.length>0&&isOld(readAt);
 // Only the due date's own reading can say a bill is overdue; an old autopay reading cannot hide it.
 const dueOld=cycle?.kind==='date'&&isOld(oldestReading(card,[cycle.field],asOf));
 // A zero statement older than the due date belongs to an earlier bill and says nothing about this one.
 const statementDay=readDay(card.fieldDates?.statement||card.updated,asOf),dueDay=cycle?readDay(card.fieldDates?.[cycle.field]||card.updated,asOf):null;
 const nothingBilled=Number.isFinite(card.statement)&&card.statement<=0&&(card.minimum==null||card.minimum===0)&&!!statementDay&&(!cycle||(!!dueDay&&statementDay>=dueDay));
 const days=cycle?.kind==='date'?daysBetween(asOf,cycle.date):null,autopayOn=card.autopay==='on';
 let state;
 if(noPayment)state='no_payment';
 else if(nothingBilled)state='nothing_billed'; // As read from the bank; not the same as the bank saying no payment is due.
 else if(days!=null&&days<0)state=dueOld?'stale':'overdue'; // An old reading cannot show that today's bill is unpaid.
 else if(autopayOn)state='autopay';
 else if(cycle?.kind==='yearless')state='yearless';
 else if(cycle)state='due';
 else state='unknown'; // Amounts without a due date still cannot say when to pay.
 const soon=state==='due'&&days<=SOON_DAYS;
 return {card,key,cycle,state,soon,days,stale,readAt,autopay:autopayOn?'on':card.autopay==='off'?'off':'unknown',autopayOld:autopayOn&&isOld(oldestReading(card,['autopay'],asOf)),handled:state!=='nothing_billed'&&(isHandled(key,marks,asOf)||!!legacyKey&&isHandled(legacyKey,marks,asOf)),legacyKey,dueReason:state==='unknown'?fieldReason(card,'due').reason:null,canMark:!!key&&state!=='nothing_billed'};
}

/** The one tag a wallet tile may show: an overdue bill, else its due date, else a due date a read looked for and did not find, else nothing. A handled bill shows nothing. */
export function tileDue(card,marks=[],asOf=walletDay()){
 const item=paymentItem(card,marks,asOf);
 if(item.handled||item.state==='no_payment')return null;
 if(item.state==='overdue')return {kind:'overdue'};
 if(item.cycle?.kind==='date')return {kind:'date',date:item.cycle.date};
 if(item.cycle)return {kind:'yearless',label:item.cycle.label};
 // Only a read that reached the card and missed the date says so (#1340); a manual or never-read card is not an error.
 return item.dueReason==='not_found'?{kind:'unknown_due'}:null;
}

const RANKS={overdue:0,yearless:3,stale:5,autopay:6,nothing_billed:7,no_payment:7,unknown:8};
export function paymentRank(item){
 if(item.state==='overdue')return item.autopay==='on'?1:0;
 if(item.state==='due')return item.soon?2:4;
 return RANKS[item.state];
}
function compare(a,b){
 return paymentRank(a)-paymentRank(b)
  ||(a.days??Infinity)-(b.days??Infinity)
  ||String(a.card.name).localeCompare(String(b.card.name))
  ||String(a.card.id).localeCompare(String(b.card.id));
}
const needsAction=item=>paymentRank(item)<=4;

/** The overview's answer: a few bills to act on now, a rollup of what cannot be judged, and the rest. */
export function paymentView(cards,marks=[],asOf=walletDay()){
 const items=cards.map(card=>paymentItem(card,marks,asOf)).sort(compare);
 const open=items.filter(i=>!i.handled),action=open.filter(needsAction);
 const top=action.slice(0,VISIBLE_ITEMS),shown=new Set(top);
 return {
  items,top,
  rest:open.filter(i=>!shown.has(i)),
  handled:items.filter(i=>i.handled),
  refresh:open.filter(i=>i.state==='unknown'||i.stale),
  urgent:action.filter(i=>paymentRank(i)<=2).length,
  action:action.length,
 };
}
export function paymentGroup(item){
 if(item.state==='unknown'||item.state==='stale'||item.stale)return 'unknown';
 if(['overdue','due','yearless'].includes(item.state))return 'due';
 return item.state;
}

const validMark=m=>m&&typeof m.key==='string'&&m.key.length<=300&&typeof m.at==='string'&&Number.isFinite(Date.parse(m.at))&&Date.parse(m.at)<=Date.now()+DAY_MS&&(()=>{try{const k=JSON.parse(m.key);return Array.isArray(k)&&k.length===3&&k.every(x=>typeof x==='string')&&['date','yearless'].includes(k[1]);}catch{return false}})();
export function readPaymentMarks(storage){
 try{const rows=JSON.parse(storage.getItem(PAYMENT_MARKS_KEY));return Array.isArray(rows)?rows.filter(validMark).map(({key,at})=>({key,at})):[];}catch{return []}
}
export function withPaymentMark(marks,key,at=new Date().toISOString()){return [...marks.filter(m=>m.key!==key),{key,at}].slice(-MAX_MARKS);}
export function withoutPaymentMark(marks,...keys){return marks.filter(m=>!keys.includes(m.key));}
/** Backup restore: rejects a malformed file as a whole; on a conflict the later mark wins. */
export function mergePaymentMarks(marks,backup){
 if(backup?.schema!==1||!Array.isArray(backup.marks)||backup.marks.length>MAX_MARKS||!backup.marks.every(validMark))throw Error('invalid_payment_backup');
 const merged=new Map(marks.map(m=>[m.key,m]));
 for(const {key,at} of backup.marks)if(!merged.has(key)||Date.parse(merged.get(key).at)<Date.parse(at))merged.set(key,{key,at});
 return [...merged.values()];
}
