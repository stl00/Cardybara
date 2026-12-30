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
// A US card bill is due at least 21 days after its statement closes, mostly 25; Plaid links US cards only.
const MIN_GRACE_DAYS=21,USUAL_GRACE_DAYS=25;
// A bank page can show a new statement a day after it closed.
const POSTING_DAYS=2;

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

/** Drops the page's dates once a newer reading was taken after the next statement must have closed: they date an earlier bill. */
function dropPassedDates(card,drop){
 const newest=Math.max(...FIGURES.filter(k=>card[k]!=null).map(k=>Date.parse(readTime(card,k))).filter(Number.isFinite));
 if(!Number.isFinite(newest))return;
 const seen=readDayOf(new Date(newest).toISOString()),due=cardDue(card)?.date;
 const next={statementDate:day(card.statementDate),due:due&&plusDays(due,-MIN_GRACE_DAYS)};
 next.duePartial=next.due;
 for(const [k,closed] of Object.entries(next))if(closed&&card[k]!=null&&newest-Date.parse(readTime(card,k))>SAME_RUN_MS&&seen>plusDays(closed,MAX_CYCLE_DAYS+POSTING_DAYS))drop(card,k);
}

/** How the bill due on `due` stands to the statement closed on `closed`: 'same', 'later', 'earlier', or null when it could be either. */
function dueAgainstClosing(due,closed){
 const days=gap(closed,due);
 return days>=MIN_CYCLE_DAYS+MIN_GRACE_DAYS?'later':days>=MIN_GRACE_DAYS?'same':days<=0?'earlier':null;
}
/** The days on which a page can only have shown Plaid's statement. Without its closing day, what every grace period allows. */
const openDays=p=>p.closed?[plusDays(p.closed,POSTING_DAYS),plusDays(p.closed,MIN_CYCLE_DAYS-1)]:p.due?[plusDays(p.due,POSTING_DAYS-MIN_GRACE_DAYS),p.due]:null;

/** 'plaid' when Plaid's bill is of a later cycle, 'same', 'bank' when the page's is later, or null when nothing proves an order. */
function laterCycle(bank,plaid,bankDay){
 const days=bank.closed&&plaid.closed?gap(bank.closed,plaid.closed):bank.due&&plaid.due?gap(bank.due,plaid.due):null;
 if(days!=null)return Math.abs(days)<=SAME_CYCLE_DAYS?'same':days>0?'plaid':'bank';
 if(bank.closed&&plaid.due)return {same:'same',later:'plaid',earlier:'bank'}[dueAgainstClosing(plaid.due,bank.closed)]||null;
 if(bank.due&&plaid.closed){const order=dueAgainstClosing(bank.due,plaid.closed);if(order)return {same:'same',later:'bank',earlier:'plaid'}[order];}
 // The page's bill has no date: the day it was read says which statement it can have shown. In doubt about a day or two
 // after closing, Plaid's bill is taken: it is the same or the next one, and a bill must not stay hidden.
 const open=openDays(plaid);if(!open||!bankDay)return null;
 const closed=plaid.closed||plusDays(plaid.due,-USUAL_GRACE_DAYS);
 return bankDay<plusDays(closed,POSTING_DAYS)?'plaid':bankDay>=open[0]&&bankDay<=open[1]?'same':null;
}

/** Drops what the page showed for an earlier bill: anything read before this cycle's statement closed, and a due date no later than that. */
function dropEarlierBill(card,{closed,due},drop){
 const start=closed||(due?plusDays(due,-MAX_CYCLE_DAYS):null);if(!start)return;
 for(const k of BILL_FIELDS){
  if(card[k]==null)continue;
  const read=readDayOf(readTime(card,k));
  if(read&&read<start||closed&&k==='due'&&day(card.due)&&card.due<=closed)drop(card,k);
 }
}

/** Whether every figure the page gave is of the shared cycle, so a missing one may come from Plaid: read with a date of that cycle, or on a day that allows no other. */
function provenSameCycle(card,plaid,figures){
 const found=cardDue(card),closed=day(card.statementDate),open=openDays(plaid);
 if(!agree(closed,plaid.closed)||!agree(found?.date,plaid.due))return false;
 const dated=[closed&&'statementDate',found?.field].filter(Boolean).map(k=>Date.parse(readTime(card,k)));
 return figures.every(k=>{
  const time=readTime(card,k),d=readDayOf(time);
  return !!d&&(dated.some(t=>Math.abs(Date.parse(time)-t)<=SAME_RUN_MS)||d>=open[0]&&d<=open[1]);
 });
}

/** The page's figures that count: not a due date a newer one replaced, nor a "nothing is due" that is out of date. */
function figuresOf(card){
 const due=latestDueField(card),nothingDue=latestNoPayment(card);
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
 // What an earlier pass took from Plaid is not the page's reading.
 for(const k of BILL_FIELDS)if(bank.fieldSources[k]?.method==='plaid')drop(bank,k);
 if(!['statement','minimum','due'].some(k=>p[FROM_PLAID[k]]!=null))return bank;
 const plaid={closed:day(p.statementDate),due:day(p.dueDate)};
 dropPassedDates(bank,drop);
 let figures=figuresOf(bank),later='plaid';
 if(figures.length||bank.statementDate!=null){
  const cycle=bankCycle(bank),bankDay=figures.map(k=>readDayOf(readTime(bank,k))).filter(Boolean).sort().at(-1);
  later=laterCycle(cycle,plaid,bankDay);
  // Where the bank says nothing is due, Plaid's figures for that cycle would bring the settled bill back.
  if(latestNoPayment(bank)&&later!=='plaid')return bank;
  if(later==='same')dropEarlierBill(bank,{closed:plaid.closed||cycle.closed,due:plaid.due||cycle.due},drop);
  if(later==='bank')dropEarlierBill(bank,cycle,drop);
  figures=figuresOf(bank);
 }
 if(later==='plaid'||later!=='bank'&&!figures.length){
  for(const k of BILL_FIELDS){drop(bank,k);if(FROM_PLAID[k])take(bank,k);}
 }else if(later==='same'&&provenSameCycle(bank,plaid,figures)){
  for(const k of Object.keys(FROM_PLAID))if(bank[k]==null&&!(k==='due'&&bank.duePartial!=null))take(bank,k);
 }
 return bank;
}
