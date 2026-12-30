// Which source a card's bill comes from (stl00/Cardybara#1615, docs/BILLS.md). A card can hold a bill the bank's own page
// gave (the plug-in) and a bill from Plaid. They are never mixed field by field: Plaid can be read today and still return
// last month's statement, so the billing cycle decides, not the read time.
import {cardDue,latestDueField,latestNoPayment,SAME_RUN_MS} from './agentData.js';
import {readDayOf} from './dueYear.js';

/** The card fields that make up one bill. Balance, available and limit are live amounts and not part of it. */
export const BILL_FIELDS=['statement','minimum','due','duePartial','statementDate','paymentStatus'];
// A statement date alone is no bill: it says nothing about what to pay or when. It can still show that Plaid's is past.
const FIGURES=BILL_FIELDS.filter(k=>k!=='statementDate');
const FROM_PLAID={statement:'statementBalance',minimum:'minimumPayment',due:'dueDate',statementDate:'statementDate'};
const DAY_MS=86400000;
// Cycles are about a month apart. Two sources can date one cycle a few days apart (closing or issue day, a weekend).
const SAME_CYCLE_DAYS=7;
const MIN_CYCLE_DAYS=28,MAX_CYCLE_DAYS=31;
// A US card bill is due at least 21 days after its statement closes; Plaid links US cards only.
const MIN_GRACE_DAYS=21;
// A bank page can show a new statement a day after it closed.
const POSTING_DAYS=2;

const day=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)?readDayOf(v):null;
const gap=(a,b)=>Math.round((Date.parse(b)-Date.parse(a))/DAY_MS);
const plusDays=(d,n)=>new Date(Date.parse(d)+n*DAY_MS).toISOString().slice(0,10);
const readTime=(card,k)=>card.fieldDates?.[k]||card.updated;
const agree=(a,b)=>!a||!b||Math.abs(gap(a,b))<=SAME_CYCLE_DAYS;

const earliest=(...days)=>days.filter(Boolean).sort()[0]||null;
const togetherWith=(time,times)=>times.some(t=>Math.abs(Date.parse(time)-Date.parse(t))<=SAME_RUN_MS);

/** The dates that tell which cycle the bank page's bill is in. A date left behind by an earlier read is not used. */
function bankCycle(card){
 // The bank says nothing is due: a due date it showed before belongs to a bill that is settled.
 // Only a closing day it printed with that answer still says which bill the answer is about.
 if(latestNoPayment(card))return {closed:card.statementDate!=null&&togetherWith(readTime(card,'statementDate'),[readTime(card,'paymentStatus')])?day(card.statementDate):null,due:null};
 const found=cardDue(card),closed=day(card.statementDate),due=found?.date||null;
 if(closed&&due){
  const ahead=Date.parse(readTime(card,'statementDate'))-Date.parse(readTime(card,found.field));
  if(ahead<-SAME_RUN_MS)return {closed:null,due};
  if(ahead>SAME_RUN_MS&&due<=closed)return {closed,due:null};
 }
 return {closed,due};
}

/** Once a newer figure was read after the next statement must have closed, a date from before dates an earlier bill: it goes, with all that was read by then. */
function dropPassedDates(card,drop){
 const newest=Math.max(...FIGURES.filter(k=>card[k]!=null).map(k=>Date.parse(readTime(card,k))).filter(Number.isFinite));
 if(!Number.isFinite(newest))return;
 const seen=readDayOf(new Date(newest).toISOString()),due=cardDue(card);
 for(const [k,closed] of [['statementDate',day(card.statementDate)],[due?.field,due&&plusDays(due.date,-MIN_GRACE_DAYS)]]){
  const at=k&&card[k]!=null?Date.parse(readTime(card,k)):NaN;
  if(!closed||!(newest-at>SAME_RUN_MS)||seen<=plusDays(closed,MAX_CYCLE_DAYS+POSTING_DAYS))continue;
  for(const f of BILL_FIELDS)if(card[f]!=null&&Date.parse(readTime(card,f))<=at+SAME_RUN_MS)drop(card,f);
 }
}

/** How the bill due on `due` stands to the statement closed on `closed`: 'same', 'later', 'earlier', or null when it could be either. The closing day can be Plaid's issue day, up to a week off, and the bill before is due by about the closing day. */
function dueAgainstClosing(due,closed){
 const days=gap(closed,due);
 return days>=MIN_CYCLE_DAYS+MIN_GRACE_DAYS?'later':days>=MIN_GRACE_DAYS-SAME_CYCLE_DAYS&&days<MIN_CYCLE_DAYS+MIN_GRACE_DAYS-SAME_CYCLE_DAYS?'same':days<=0?'earlier':null;
}
/** Plaid's dates. Some banks give the next due date with the last statement: such a due date does not say which bill this is. */
function plaidCycle(p){
 const closed=day(p.statementDate),due=day(p.dueDate),order=closed&&due?dueAgainstClosing(due,closed):null;
 return {closed,due:order==='later'||order==='earlier'||closed&&due&&gap(closed,due)>=MIN_CYCLE_DAYS+MIN_GRACE_DAYS-SAME_CYCLE_DAYS?null:due};
}

/** The days on which a page can only have shown Plaid's statement. Without its closing day, what every grace period allows. */
const openDays=p=>p.closed?[plusDays(p.closed,POSTING_DAYS),earliest(plusDays(p.closed,MIN_CYCLE_DAYS-1-POSTING_DAYS),p.due)]:p.due?[plusDays(p.due,POSTING_DAYS-MIN_GRACE_DAYS),p.due]:null;

/** The last day on which a page can still have shown Plaid's bill: after it the next statement must be out. Null when Plaid gives no due date for a bill still to pay. */
function lastDayOf(p){
 const due=day(p.dueDate),closed=day(p.statementDate);
 return !due||closed&&due<=closed?null:plusDays(closed||plusDays(due,-MIN_GRACE_DAYS),MAX_CYCLE_DAYS+POSTING_DAYS);
}

/** Whether Plaid's due date is the page's bill's: Plaid holds the last statement with the next due date, and every figure on the page is of that next statement. */
function nextDueFits(card,p,figures){
 const due=day(p.dueDate),closed=day(p.statementDate);
 if(!due||!closed||due<=closed||plaidCycle(p).due)return false;
 const own=day(card.statementDate);
 if(own)return gap(closed,own)>SAME_CYCLE_DAYS&&dueAgainstClosing(due,own)==='same'&&provenSameCycle(card,{closed:own,due},figures);
 return gap(closed,due)<2*MIN_CYCLE_DAYS+MIN_GRACE_DAYS-SAME_CYCLE_DAYS&&!!figures.length&&figures.every(k=>{const d=readDayOf(readTime(card,k));return !!d&&d>lastDayOf(p)&&d<=due;});
}

/** 'plaid' when Plaid's bill is of a later cycle, 'same', 'bank' when the page's is later, or null when nothing proves an order. */
function laterCycle(bank,plaid,bankDay){
 const days=bank.closed&&plaid.closed?gap(bank.closed,plaid.closed):bank.due&&plaid.due?gap(bank.due,plaid.due):null;
 if(days!=null)return Math.abs(days)<=SAME_CYCLE_DAYS?'same':days>0?'plaid':'bank';
 if(bank.closed&&plaid.due){
  // Nobody gets six weeks to pay: from then on it is the next bill's due date, and the page's closing day is a late one.
  const order=gap(bank.closed,plaid.due)>=MIN_CYCLE_DAYS+MIN_GRACE_DAYS-SAME_CYCLE_DAYS?'later':dueAgainstClosing(plaid.due,bank.closed);
  return {same:'same',later:'plaid',earlier:'bank'}[order]||null;
 }
 if(bank.due&&plaid.closed){const order=dueAgainstClosing(bank.due,plaid.closed);if(order)return {same:'same',later:'bank',earlier:'plaid'}[order];}
 if(bank.closed||bank.due)return null;
 // The page's bill has no date: the day it was read says which statement it can have shown. In doubt about the days
 // around closing, Plaid's bill is taken: it is the same or the next one, and a bill must not stay hidden.
 const open=openDays(plaid);if(!open||!bankDay)return null;
 return bankDay<open[0]?'plaid':bankDay<=open[1]?'same':null;
}

/**
 * Drops what the page showed for an earlier bill: anything read before `start`, the first day the page is sure to have
 * shown this one, and a due date no later than its closing day. What was read together with the page's own date of the
 * cycle (`dated`, read times) always stays.
 */
function dropEarlierBill(card,start,closed,dated,drop){
 for(const k of BILL_FIELDS){
  if(card[k]==null||togetherWith(readTime(card,k),dated))continue;
  const read=readDayOf(readTime(card,k));
  if(read&&start&&read<start||closed&&k==='due'&&day(card.due)&&card.due<=closed)drop(card,k);
 }
}

/** Whether every figure the page gave is of the shared cycle, so a missing one may come from Plaid: read with a date of that cycle, or on a day that allows no other. */
function provenSameCycle(card,plaid,figures){
 const found=cardDue(card),closed=day(card.statementDate),open=openDays(plaid);
 if(!agree(closed,plaid.closed)||!agree(found?.date,plaid.due))return false;
 const dated=[closed&&'statementDate',found?.field].filter(Boolean).map(k=>readTime(card,k));
 return figures.every(k=>{
  const time=readTime(card,k),d=readDayOf(time);
  return !!d&&(togetherWith(time,dated)||d>=open[0]&&d<=open[1]);
 });
}

/** The page's figures that count: not a due date a newer one replaced or a due text that holds no date, nor a "nothing is due" that is out of date. */
function figuresOf(card){
 const due=cardDue(card)&&latestDueField(card),nothingDue=latestNoPayment(card);
 return FIGURES.filter(k=>card[k]!=null&&(k!=='paymentStatus'||nothingDue)&&(!['due','duePartial'].includes(k)||k===due));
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
 const takeDue=()=>{drop(bank,'duePartial');take(bank,'due');};
 const takeWhole=()=>{for(const k of BILL_FIELDS){drop(bank,k);if(FROM_PLAID[k])take(bank,k);}};
 // What an earlier pass took from Plaid is not the page's reading.
 for(const k of BILL_FIELDS)if(bank.fieldSources[k]?.method==='plaid')drop(bank,k);
 if(!['statement','minimum','due'].some(k=>p[FROM_PLAID[k]]!=null))return bank;
 const plaid=plaidCycle(p);
 dropPassedDates(bank,drop);
 let figures=figuresOf(bank),later='plaid',bankDay=null;
 if(figures.length||bank.statementDate!=null){
  const cycle=bankCycle(bank);
  bankDay=figures.map(k=>readDayOf(readTime(bank,k))).filter(Boolean).sort().at(-1);
  later=laterCycle(cycle,plaid,bankDay);
  // Where the bank says nothing is due, Plaid's figures for that cycle would bring the settled bill back.
  if(latestNoPayment(bank)&&later!=='plaid')return bank;
  if(later!=='plaid'){
   const dated=[cycle.closed&&'statementDate',cycle.due&&cardDue(bank).field].filter(Boolean).map(k=>readTime(bank,k));
   // A page without a date was last read after Plaid's statement closed, or Plaid's bill would be the later one.
   // Of two sources' dates for one cycle the earlier counts.
   const {closed,due}=later==='same'?{closed:earliest(cycle.closed,plaid.closed),due:earliest(cycle.due,plaid.due)}:dated.length?cycle:plaid;
   // Without a closing day: Plaid has this same bill, so a doubtful figure can go; otherwise only one that is surely older.
   const start=closed?plusDays(closed,POSTING_DAYS):due?plusDays(due,later==='same'?POSTING_DAYS-MIN_GRACE_DAYS:-MAX_CYCLE_DAYS):null;
   dropEarlierBill(bank,start,closed,dated,drop);
  }
  figures=figuresOf(bank);
 }
 // A statement of zero answers it: nothing is billed, so there is nothing to fill in.
 const zero=bank.statement!=null&&bank.statement<=0&&!bank.minimum;
 if(later==='plaid'||later!=='bank'&&!figures.length){
  takeWhole();
 }else if(zero){
  return bank;
 }else if(later==='same'&&provenSameCycle(bank,plaid,figures)){
  if(!cardDue(bank)&&plaid.due)takeDue();
  for(const k of Object.keys(FROM_PLAID))if(k!=='due'&&bank[k]==null)take(bank,k);
 }
 // A bill without a due date reminds nobody. It gets the due date Plaid already has for it; else, unless it is proven
 // later, Plaid's whole bill is shown until the page was read on a day when the next statement must have been out.
 if(!cardDue(bank)&&!latestNoPayment(bank)){
  const last=lastDayOf(p);
  if(nextDueFits(bank,p,figures))takeDue();
  else if(later!=='bank'&&last&&(!bankDay||bankDay<=last))takeWhole();
 }
 return bank;
}
