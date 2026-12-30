// Rules that must hold for every wallet, whatever cards and banks it has (stl00/Cardybara#1618, docs/WALLET_CHECK.md). CI runs
// them on synthetic wallets; the PWA runs the same code on the device (walletCheck.js). Pure: nothing is read, stored or
// sent here, and the only answer is a count per rule code (walletCheckReport.js), never which card or value.
//
// No rule may name an issuer, a card or a number: a finding on a real wallet becomes a general rule and a synthetic test.
import {canTakePlaid,plaidBank,plaidCardKey,plaidCardsToAdd} from './plaidCards.js';
import {SAME_RUN_MS,cardDue,latestNoPayment} from './agentData.js';
import {paymentCycle,paymentItem} from './paymentStates.js';
import {readDayOf} from './dueYear.js';
import {isDeclined,productOf,sameDigits} from './sameCard.js';
import {BILL_FIELDS,withOneBill} from './billSource.js';
import {BILL_FIELDS as BILL_KEYS,hasBillField} from '../extension-next/completeness.js';
import {RULES} from './walletCheckReport.js';

const DAY_MS=86400000;
const DATED=['due','duePartial','statementDate'];
// Two sources can date one billing cycle a few days apart, and two cycles are about a month apart.
const SAME_CYCLE_DAYS=7;
// A bill is due within about two months of its statement; further apart the two dates belong to different bills.
const MAX_BILL_DAYS=62;
// Nobody gets six weeks to pay. Some banks give Plaid the next due date with the last statement: from then on (or when it
// is not after the closing day) that due date does not say which bill Plaid holds.
const MAX_GRACE_DAYS=42;
const day=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)?readDayOf(v):null;
const daysBetween=(a,b)=>Math.round((Date.parse(b)-Date.parse(a))/DAY_MS);
const tailsOf=c=>[c.tail,c.detected?.tail].filter(t=>typeof t==='string'&&t);
/** Whether two rows are one card by bank and digits, four digits against five included. */
export const sameCard=(a,b)=>a.bank===b.bank&&tailsOf(a).some(x=>tailsOf(b).some(y=>sameDigits(x,y)));

/**
 * 1. One card has one row, unless the user said that two rows are two cards. As in sameCard.js, four digits against five
 * are weaker evidence: two different known products are two cards, and four digits that fit two different five-digit
 * rows are the user's to place.
 */
export function duplicateCards(cards,{declined=[],choices=[]}={}){
 const equal=(a,b)=>tailsOf(a).some(t=>tailsOf(b).includes(t));
 const fits=(a,b)=>{
  if(!sameCard(a,b)||isDeclined(a,b,declined))return false;
  if(equal(a,b))return true;
  const pa=productOf(a,choices),pb=productOf(b,choices);
  return !pa||!pb||pa===pb;
 };
 const twin=(a,b)=>{
  if(!fits(a,b))return false;
  if(equal(a,b))return true;
  const [four,five]=String(a.tail||'').length===4?[a,b]:[b,a];
  return !cards.some(c=>c!==four&&c!==five&&String(c.tail||'').length===5&&c.tail!==five.tail&&fits(four,c));
 };
 return cards.filter((c,i)=>cards.slice(0,i).some(o=>twin(o,c))).length;
}

/** 2. The number of rows does not move after the wallet has settled. `rows`: the count at first settle, then later ones. */
export const rowCountChanged=(rows=[])=>rows.reduce((most,n)=>Math.max(most,Math.abs(n-rows[0])),0);

const fromPlaid=(card,k)=>card.fieldSources?.[k]?.method==='plaid';
const isTyped=(card,k)=>!!card.manualBill?.[k]||k==='duePartial'&&!!card.manualBill?.due;
/**
 * Whether a shown bill joins two billing cycles or keeps the older one, told from the dates of both sources alone. It does
 * not ask billSource.js, so a fault there is still seen.
 */
export function cyclesMixed(card,read,plaid){
 const closed=day(plaid.statementDate),due=day(plaid.dueDate),loose=!!closed&&!!due&&(daysBetween(closed,due)>=MAX_GRACE_DAYS||daysBetween(closed,due)<=0);
 const own=BILL_FIELDS.filter(k=>card[k]!=null&&!isTyped(card,k)),taken=own.filter(k=>fromPlaid(card,k)&&!(loose&&k==='due')),kept=own.filter(k=>!fromPlaid(card,k));
 // A bank date read in an earlier run than the figures kept beside Plaid's belongs to a bill that has passed,
 // unless it is still on screen.
 const time=k=>Date.parse(read.fieldDates?.[k]||read.updated),newest=Math.max(...kept.map(time).filter(Number.isFinite));
 const dated=kept.length?Object.fromEntries(Object.entries(read).filter(([k])=>!DATED.includes(k)||kept.includes(k)||!(newest-time(k)>SAME_RUN_MS))):read;
 const readDue=latestNoPayment(dated)?null:cardDue(dated)?.date||null,readClosed=day(dated.statementDate);
 // Compared by the same kind of date. Only dates that all agree count as proof.
 const gaps=[[readClosed,closed],[readDue,loose?null:due]].filter(([a,b])=>a&&b).map(([a,b])=>daysBetween(a,b));
 const plaidLater=gaps.length>0&&gaps.every(g=>g>SAME_CYCLE_DAYS),readLater=gaps.length>0&&gaps.every(g=>g<-SAME_CYCLE_DAYS);
 if(taken.length)return kept.length?plaidLater||readLater:readLater;
 return kept.length>0&&plaidLater&&plaid.statementBalance!=null;
}
/** 3. A bill's fields come from one source and one cycle. `read` is the card before Plaid, `plaid` the Plaid card that fills it. */
export function billIsMixed(card,read,plaid){
 // What the user typed always wins and may stand beside a reading.
 const own=BILL_FIELDS.filter(k=>card[k]!=null&&!isTyped(card,k));
 const due=own.some(k=>k==='due'||k==='duePartial')?cardDue(card)?.date||null:null,closed=own.includes('statementDate')?day(card.statementDate):null;
 // Two dates of one Plaid read are one source, however odd.
 // Nor is an old due date beside a statement of zero: nothing is billed, and the wallet says so.
 const nothing=card.statement<=0&&!(card.minimum>0)&&card.statement!=null;
 if(due&&closed&&!nothing&&!latestNoPayment(card)&&!(fromPlaid(card,'due')&&fromPlaid(card,'statementDate'))){const gap=daysBetween(closed,due);if(gap<=0||gap>MAX_BILL_DAYS)return true;}
 if(!plaid||!read)return own.some(k=>fromPlaid(card,k));
 if(cyclesMixed(card,read,plaid))return true;
 // The wallet's own rule (billSource.js) must be what is on screen.
 if(!Number.isFinite(plaid.readAt))return own.some(k=>fromPlaid(card,k));
 const right=withOneBill(read,plaid,new Date(plaid.readAt*1000).toISOString());
 return BILL_FIELDS.some(k=>!isTyped(card,k)&&(card[k]??null)!==(right[k]??null));
}

/** 4. Every Plaid card fills exactly one wallet card, or is one the Plaid panel rightly lists as not in the wallet. */
export function plaidUnplaced({cards,plaid=[],pairs=[],dismissed=[],removed=[],bankPages=false}){
 const ids=new Set(cards.map(c=>c.id));
 return plaid.filter(p=>{
  const filled=pairs.filter(([,x])=>x===p||x?.accountId===p.accountId);
  if(filled.length)return filled.length>1||!ids.has(filled[0][0])||pairs.filter(([id])=>id===filled[0][0]).length>1;
  const bank=plaidBank(p),row={bank,tail:typeof p.mask==='string'?p.mask.replace(/\D/g,''):''};
  if(!bank||dismissed.includes(plaidCardKey(p)))return false;
  const same=cards.filter(c=>sameCard(c,row));
  // Its card holds another currency, or another link of the same card already fills it. Two free rows with its digits: the
  // user says which one it is, in the panel; when the two are one card, that is duplicate_card.
  if(same.length)return same.filter(c=>canTakePlaid(c,p)&&!pairs.some(([id])=>id===c.id)).length===1;
  // The wallet's own rule for a card it does not have: one it would add must be there by now, one it would not is listed.
  return plaidCardsToAdd({plaidCards:[p],dismissed,removed,bankPages}).length>0;
 }).length;
}

/** 5. A bank read marked partial names a field that is really missing. `jobs`: the last run's jobs as the page holds them; `since`: when that run began (ms). A later reading than the job's end came from another device. */
export function partialUnnamed(jobs=[],cards=[],since=NaN){
 let n=0;
 for(const job of jobs){
  const rows=Object.values(job.sections||{}).flatMap(s=>Array.isArray(s?.coverage)?s.coverage:[]),open=rows.filter(r=>r.complete===false||r.missing?.length);
  for(const r of open){
   if(!r.missing?.length||r.missing.some(k=>typeof k!=='string'||!k)){n++;continue;}
   // What this very run read is not missing (completeness.js): an older reading says nothing about the run.
   const card=cards.find(c=>c.id===r.cardId);if(!card)continue;
   const read=new Set(Object.keys(card.fieldDates||{}).filter(k=>card[k]!=null&&!card.manualBill?.[k]&&!fromPlaid(card,k)&&Date.parse(card.fieldDates[k])>=since&&!(Date.parse(card.fieldDates[k])>job.finishedAt)));
   if(r.missing.some(k=>BILL_KEYS.includes(k)&&hasBillField(read,k)))n++;
  }
  // Nothing is named at all: not a field, and not why the page could not be read.
  if(job.status==='partial'&&!open.length&&!job.cardErrors?.length&&!job.diagnostic&&!job.readError)n++;
 }
 return n;
}

/** 6. A bill the user handled does not come back as unpaid in the same cycle. `folded`: rows merged into another, {from,to}. */
export function handledReturned(cards,marks=[],folded=[],today){
 const into=new Map(folded.map(f=>[f.from,f.to]));
 const done=marks.flatMap(m=>{try{const [id,kind,date]=JSON.parse(m.key);return kind==='date'&&day(date)?[{id:into.get(id)||id,date}]:[];}catch{return [];}});
 return cards.filter(c=>{
  const item=paymentItem(c,marks,today);
  if(item.handled||item.cycle?.kind!=='date'||!['due','overdue','stale'].includes(item.state))return false;
  return done.some(m=>m.id===c.id&&Math.abs(daysBetween(m.date,item.cycle.date))<=SAME_CYCLE_DAYS);
 }).length;
}

const AMOUNTS=['balance','available','creditLimit','statement','statementClosing','minimum'],DATES=['due','statementDate'];
const BROKEN=/\bNaN\b|\bundefined\b|\bInvalid Date\b|\[object \w+\]/;
/** 7. No shown value is NaN, undefined or an invalid date. `texts`: what the page says, already formatted. */
export function badValues(cards,texts=[]){
 const wrong=c=>AMOUNTS.some(k=>c[k]!=null&&!Number.isFinite(c[k]))||DATES.some(k=>c[k]!=null&&!day(c[k]))
  ||Object.entries(c.fieldDates||{}).some(([k,d])=>c[k]!=null&&d!=null&&!Number.isFinite(Date.parse(d)))
  ||['name','bank','tail'].some(k=>typeof c[k]!=='string'||BROKEN.test(c[k]));
 return cards.filter(wrong).length+texts.filter(t=>BROKEN.test(t)).length;
}

/**
 * Every rule on one wallet: {code: count} for all of RULES, 0 where the rule holds. `facts` is what the page shows and holds:
 * cards (shown), read (the same cards before Plaid), registry (stored rows), rows (row counts from first settle on), declined, choices,
 * plaid, pairs, dismissed, removed, bankPages, jobs, since, marks, folded, texts, today.
 */
export function checkWallet(facts){
 const {cards,read=[],registry=[],rows=[],declined,choices,plaid=[],pairs=[],dismissed,removed,bankPages,jobs,since,marks,folded,texts,today}=facts;
 const counts={
  duplicate_card:Math.max(duplicateCards(cards,{declined,choices}),duplicateCards(registry,{declined,choices})),
  row_count_changed:rowCountChanged(rows),
  bill_mixed:cards.filter(c=>billIsMixed(c,read.find(r=>r.id===c.id),pairs.find(([id])=>id===c.id)?.[1])).length,
  plaid_unplaced:plaidUnplaced({cards,plaid,pairs,dismissed,removed,bankPages}),
  partial_unnamed:partialUnnamed(jobs,cards,since),
  handled_returned:handledReturned(cards,marks,folded,today),
  bad_value:badValues(cards,texts),
 };
 return Object.fromEntries(RULES.map(r=>[r,counts[r]]));
}
