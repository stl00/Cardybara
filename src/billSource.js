// Which source a card's bill comes from (stl00/Cardybara#1615, docs/BILLS.md). A card can hold a bill the bank's own page
// gave (the plug-in) and a bill from Plaid. They are never mixed field by field: Plaid can be read today and still return
// last month's statement, so the billing cycle decides, not the read time.
import {cardDue,latestNoPayment,SAME_RUN_MS} from './agentData.js';
import {readDayOf} from './dueYear.js';

/** The card fields that make up one bill. Balance, available and limit are live amounts and not part of it. */
export const BILL_FIELDS=['statement','minimum','due','duePartial','statementDate','paymentStatus'];
// A statement date alone is no bill: it says nothing about what to pay or when.
const FIGURES=BILL_FIELDS.filter(k=>k!=='statementDate');
const FROM_PLAID={statement:'statementBalance',minimum:'minimumPayment',due:'dueDate',statementDate:'statementDate'};
const DAY_MS=86400000;
// Cycles are about a month apart. Two sources can date one cycle a few days apart (closing or issue day, a weekend).
const SAME_CYCLE_DAYS=7;
// A US card bill is due at least this long after its statement closes, and Plaid links US cards only. It bounds the
// closing day of a bill that gives only its due date.
const MIN_GRACE_DAYS=21,MIN_CYCLE_DAYS=28;

const day=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)?readDayOf(v):null;
const gap=(a,b)=>Math.round((Date.parse(b)-Date.parse(a))/DAY_MS);
const plusDays=(d,n)=>new Date(Date.parse(d)+n*DAY_MS).toISOString().slice(0,10);
const readTime=(card,k)=>card.fieldDates?.[k]||card.updated;
const agree=(a,b)=>!a||!b||Math.abs(gap(a,b))<=SAME_CYCLE_DAYS;

/** The dates that tell which cycle the bank page's bill is in. A date left behind by an earlier read is not used. */
function bankCycle(card){
 // The bank says nothing is due: a due date it showed before belongs to a bill that is settled.
 if(latestNoPayment(card))return {closed:null,due:null};
 const found=cardDue(card),closed=day(card.statementDate),due=found?.date||null;
 if(closed&&due){
  const ahead=Date.parse(readTime(card,'statementDate'))-Date.parse(readTime(card,found.field));
  if(ahead<-SAME_RUN_MS)return {closed:null,due};
  if(ahead>SAME_RUN_MS&&due<=closed)return {closed,due:null};
 }
 return {closed,due};
}

/** 'plaid' when Plaid's bill is of a later cycle, 'same', 'bank' when the page's is later, or null when nothing proves an order. */
function laterCycle(bank,plaid,bankDay){
 const days=bank.closed&&plaid.closed?gap(bank.closed,plaid.closed):bank.due&&plaid.due?gap(bank.due,plaid.due):null;
 if(days!=null)return Math.abs(days)<=SAME_CYCLE_DAYS?'same':days>0?'plaid':'bank';
 // The next statement closes a cycle later, and its bill is due a grace period after that.
 if(bank.closed&&plaid.due)return gap(bank.closed,plaid.due)>=MIN_CYCLE_DAYS+MIN_GRACE_DAYS?'plaid':null;
 // A page read before Plaid's statement closed cannot have shown that statement.
 const closed=plaid.closed||(plaid.due?plusDays(plaid.due,-MIN_GRACE_DAYS):null);
 return closed&&bankDay&&closed>bankDay?'plaid':null;
}

/** Whether every figure the page gave was read while the shared cycle was open, so a missing one may come from Plaid. */
function provenSameCycle(card,plaid,figures){
 const due=cardDue(card)?.date||null,closed=day(card.statementDate);
 if(!agree(closed,plaid.closed)||!agree(due,plaid.due))return false;
 const end=plaid.due||due||plusDays(plaid.closed,MIN_GRACE_DAYS),start=plaid.closed||closed||plusDays(end,-MIN_GRACE_DAYS);
 return figures.every(k=>{const d=readDayOf(readTime(card,k));return !!d&&d>=start&&d<=end;});
}

/**
 * The card with its whole bill from one source: the later billing cycle, and the bank page's own bill when the cycle is
 * the same or cannot be compared. Plaid fills a field the page did not give only in a cycle proven to be the same.
 * `p` is a Plaid card as plaidClient.js keeps it, `readAt` its read time (ISO). Pure, and applying it twice changes nothing.
 */
export function withOneBill(card,p,readAt){
 const bank={...card,fieldDates:{...card.fieldDates},fieldSources:{...card.fieldSources}};
 const drop=(c,k)=>{delete c[k];delete c.fieldDates[k];delete c.fieldSources[k];};
 const take=(c,k)=>{const v=p[FROM_PLAID[k]];if(v==null)return;c[k]=v;c.fieldDates[k]=readAt;c.fieldSources[k]={method:'plaid'};};
 // What an earlier pass took from Plaid is not the page's reading.
 for(const k of BILL_FIELDS)if(bank.fieldSources[k]?.method==='plaid')drop(bank,k);
 if(!['statement','minimum','due'].some(k=>p[FROM_PLAID[k]]!=null))return bank;
 const figures=FIGURES.filter(k=>bank[k]!=null),plaid={closed:day(p.statementDate),due:day(p.dueDate)};
 const bankDay=figures.map(k=>readDayOf(readTime(bank,k))).filter(Boolean).sort().at(-1);
 const later=figures.length?laterCycle(bankCycle(bank),plaid,bankDay):'plaid';
 if(later==='plaid'){
  for(const k of BILL_FIELDS){drop(bank,k);if(FROM_PLAID[k])take(bank,k);}
  return bank;
 }
 // Where the bank says nothing is due, Plaid's figures for that cycle would bring the settled bill back.
 if(later==='same'&&!latestNoPayment(bank)&&provenSameCycle(bank,plaid,figures)){
  for(const k of Object.keys(FROM_PLAID))if(bank[k]==null&&!(k==='due'&&bank.duePartial!=null))take(bank,k);
 }
 return bank;
}
