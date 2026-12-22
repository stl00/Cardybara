import {profileForCard,benefitPeriod,benefitProfiles} from './benefitRules.js';
import {dismissKey,dismissedKeys,ONE_OFF_PERIODS,taskMark,offCycleStatus,latestOf,isUnlockedMark} from './personalBenefits.js';
import {anniversaryPeriod,cleanFeeDate,feeDayIn,switchPeriod} from './feeDate.js';
import {ruleRevisions,knowledgeManifest,isTrackableCredit,countQuota,isSpendUnlock} from './knowledge.js';
// Per-card credit ledger. A pure function of cards, the user's own marks and a day: no clock, no storage, so the
// wallet page and the assistant read the same numbers. Amounts are the published per-cycle limits; "used" is only
// what the user marked. A cycle that ended with no mark is "not captured": the wallet does not know, and never
// calls it used or missed.
export const LEDGER_BASES=['card-year','calendar-year'];
const CYCLES=new Set(['calendar-month','calendar-quarter','calendar-half-year','calendar-year','account-anniversary','fee-month-year']);
const FEE_DATE_PERIODS=new Set(['account-anniversary','fee-month-year']);
const ZERO=()=>({available:0,used:0,unused:0,skipped:0,notCaptured:0,open:0});
const addDay=day=>new Date(Date.parse(day+'T00:00:00Z')+86400000).toISOString().slice(0,10);
const cents=n=>Math.round(n*100)/100;
/** The window a basis covers: the card year containing asOf (null without a usable fee date) or the calendar year of asOf; `previous` steps back one period (null before the card's first fee date). */
export function ledgerWindow(basis,feeDate,asOf,{previous=false}={}){
 if(basis==='calendar-year'){const y=String(Number(asOf.slice(0,4))-(previous?1:0));return {start:`${y}-01-01`,end:`${y}-12-31`};}
 const now=anniversaryPeriod(feeDate,asOf);
 if(!previous||!now)return now;
 return anniversaryPeriod(feeDate,new Date(Date.parse(now.start+'T00:00:00Z')-86400000).toISOString().slice(0,10));
}
/**
 * Every cycle of a credit that starts inside the window, in order. Counting by start day gives a monthly credit 12
 * cycles, a quarterly one 4, a half-yearly one 2 and a calendar-year or card-year one 1, whichever basis is used.
 */
export function cyclesInWindow(rule,window,feeDate){
 const out=[];let probe=window.start;
 for(let guard=0;guard<40&&probe<=window.end;guard++){
  const p=benefitPeriod(rule,probe,{feeDate});if(!p)break;
  if(p.start>=window.start&&p.start<=window.end)out.push(p);
  probe=addDay(p.end);
 }
 return out;
}
// A card-year or fee-month credit has no cycle before the card's first one, and cyclesInWindow stops at a day with no cycle,
// so in the opening year it starts looking at that first cycle: the opening day, or the first of the month after it (#985).
// Both bases need this: the first card year starts on the opening day, before the first fee-month window (#1004).
function sinceOpened(rule,window,opened){
 if(!opened||!FEE_DATE_PERIODS.has(rule.period))return window;
 const first=rule.period==='account-anniversary'?opened:new Date(Date.UTC(Number(opened.slice(0,4)),Number(opened.slice(5,7)),1)).toISOString().slice(0,10);
 return first>window.start?{start:first,end:window.end}:window;
}
// partialAtLimit: a partly-used mark with no amount counts the cycle's public limit (earlier-product credits, #806).
/**
 * The cycles of one credit inside the window, each with the terms of the rule revision in force on the cycle's start day
 * (#892). The profile carries only the revision chosen for the knowledge day, so a revision with a later effectiveFrom
 * would otherwise hide the rule's earlier cycles. A cycle starting before the rule's first revision is kept when it
 * overlaps that revision's span, as before. Returns [{period,rule}], or null when the rule has no revision records.
 */
export function revisionCycles(b,window,feeDate,knownAt,records=ruleRevisions(b.knowledgeRuleId)){
 const revs=records.filter(r=>r.status==='published'&&r.evidence.checkedAt<=knownAt);
 if(!revs.length)return null;
 const view=r=>{const {effectiveFrom:f,effectiveThrough:t}=r.validity,x={...b,...r.terms,revisionId:r.revisionId};delete x.validFrom;delete x.validThrough;if(f)x.validFrom=f;if(t)x.validThrough=t;return x;};
 const views=revs.map(view);
 const inForce=day=>{let best=null;for(const v of views)if((!v.validFrom||v.validFrom<=day)&&(!v.validThrough||v.validThrough>=day)&&(!best||revs.find(r=>r.revisionId===v.revisionId).revision>revs.find(r=>r.revisionId===best.revisionId).revision))best=v;return best;};
 // No revision in force on a day before the rule starts: the earliest later-starting one owns it.
 const owner=day=>inForce(day)||views.filter(v=>v.validFrom&&v.validFrom>day).sort((x,y)=>x.validFrom<y.validFrom?-1:1)[0]||null;
 const out=[];
 for(const v of views){
  for(const p of cyclesInWindow(v,window,feeDate)){
   if(owner(p.start)!==v||(v.validFrom&&v.validFrom>p.end)||(v.validThrough&&v.validThrough<p.start))continue;
   out.push({period:p,rule:v});
  }
 }
 return out.sort((x,y)=>x.period.start<y.period.start?-1:1);
}
// `span` is the published cycle; a rule that ends at a card anniversary may cut it short or leave it out (#1183). The key
// keeps the published cycle, the same as the credit list.
function cycleRow(card,rule,span,events,asOf,{partialAtLimit=false}={}){
 const period=switchPeriod(rule,span,card.feeDate);if(!period)return null;
 const key=JSON.stringify([card.id,rule.knowledgeRuleId,span.start,span.end]);
 const per=rule.monthlyAmounts?.[Number(period.start.slice(5,7))-1]??rule.amount;
 if(!Number.isFinite(per)||per<=0)return null;
 const limit=cents(rule.quantity?per*rule.quantity:per),ended=period.end<asOf;
 // An ended cycle keeps a mark made under an older revision of the rule; a current one only while its terms are unchanged (#771).
 const {status,mark}=taskMark({key,ruleId:rule.knowledgeRuleId,revisionId:rule.revisionId,period},events,asOf),b=ZERO();b.available=limit;
 // Money still behind a spend threshold is not available until the user says it is unlocked (#1246).
 if(isSpendUnlock(rule)&&!isUnlockedMark(mark))return null;
 const rest=amount=>{b[ended?'notCaptured':'open']+=amount;};
 if(status==='skipped')b.skipped=limit;
 else if(status==='used'||status==='partial'){
  const amount=mark.usage?.amount,known=Number.isFinite(amount)&&amount>=0;
  if(known||status==='used'||partialAtLimit){const u=cents(Math.min(known?amount:limit,limit));b.used=u;if(limit>u)b[ended?'unused':'open']+=cents(limit-u);}
  else rest(limit); // partly used with no amount written down: nothing is known to be used
 }
 else if(status==='unused')b[ended?'unused':'open']=limit;
 else rest(limit);
 return {key,start:period.start,end:period.end,status,ended,...b};
}
/**
 * The day a four-year or one-off credit was used: the used-on date the user entered (four-year), or the day the one-off
 * mark was made (a one-off mark carries no separate usage date). Null when the latest mark is not "used".
 */
export function offCycleUsedDay(rule,card,events){
 const kind=rule.period==='rolling-four-years'?'four-year':ONE_OFF_PERIODS.has(rule.period)?'one-off':null;if(!kind)return null;
 // Same reading as the credit list: a mark made before the terms changed needs confirming, so it is not counted.
 const key=JSON.stringify([card.id,rule.knowledgeRuleId,kind]),mark=latestOf(events,key);
 if(!mark||offCycleStatus({state:kind,key,ruleId:rule.knowledgeRuleId,revisionId:rule.revisionId},events)?.status!=='used')return null;
 const day=kind==='four-year'?mark.usedOn:String(mark.at||'').slice(0,10);
 return /^\d{4}-\d{2}-\d{2}$/.test(day||'')?{kind,day}:null;
}
// Whether a card with no fee date has anything to add to a calendar-year total: a calendar-cycle credit, or a mark that
// counts in the year (a four-year / one-off credit, or one made under the card's earlier product). Without any of these
// it joins no total, so zeros are never made up for it (#986, #1006).
export const hasCalendarFigures=l=>l.credits.length>0||l.offCycle.count>0||l.earlierProduct?.count>0;
// Every credit rule in the knowledge data by id, so marks made under a card's earlier product can still be read (#806).
let rulesById=null;
const knownRule=id=>{
 if(!rulesById){rulesById=new Map();for(const p of benefitProfiles)for(const b of p.benefits||[])if(!rulesById.has(b.knowledgeRuleId))rulesById.set(b.knowledgeRuleId,b);}
 return rulesById.get(id)||null;
};
const inTerms=(b,day)=>(!b.validFrom||b.validFrom<=day)&&(!b.validThrough||b.validThrough>=day);
/**
 * Credits the user marked used or partly used under this card's earlier product, after a product change or another
 * card type chosen for the same card (#806). A partly-used mark counts its recorded amount, else the cycle's public limit. Only rule ids that are not on the current profile but
 * are still in the knowledge data; the same window rule as current credits. Only used marks count here, so a dismissed
 * credit counts too: stopping reminders does not undo what the user captured (#832). Null when
 * there is nothing, so a card without a product change gets exactly the entry it always did.
 */
function earlierProductLine(card,profile,events,window,feeDate,asOf,opened,firstDay){
 if(!window)return null;
 const current=new Set((profile.benefits||[]).map(b=>b.knowledgeRuleId)),ids=new Set();
 for(const e of events||[]){
  let key;try{key=JSON.parse(e.key);}catch{continue;}
  if(!Array.isArray(key)||key[0]!==card.id||typeof key[1]!=='string'||(key.length!==3&&key.length!==4))continue;
  if(!current.has(key[1]))ids.add(key[1]);
 }
 const line={used:0,count:0,credits:[]};
 for(const id of [...ids].sort()){
  const b=knownRule(id);
  if(!b||!isTrackableCredit(b)||b.applicability)continue;
  let used=0,count=0;
  if(CYCLES.has(b.period)){
   for(const p of cyclesInWindow(b,sinceOpened(b,window,firstDay),feeDate).filter(p=>(!opened||p.end>=opened)&&(!b.validFrom||b.validFrom<=p.end)&&(!b.validThrough||b.validThrough>=p.start))){
    const row=cycleRow(card,b,p,events,asOf,{partialAtLimit:true});
    if(row&&row.used>0&&(row.status==='used'||row.status==='partial')){used=cents(used+row.used);count++;}
   }
  }else{
   const day=offCycleUsedDay(b,card,events),limit=b.quantity?b.amount*b.quantity:b.amount;
   if(day&&day.day>=window.start&&day.day<=window.end&&Number.isFinite(limit)&&limit>0&&inTerms(b,day.day)){used=cents(limit);count=1;}
  }
  if(!count)continue;
  line.credits.push({ruleId:id,title:b.title,cycle:b.period,count,used});line.used=cents(line.used+used);line.count+=count;
 }
 return line.count?line:null;
}
const sum=(into,row)=>{for(const k of Object.keys(ZERO()))into[k]=cents(into[k]+row[k]);return into;};
/**
 * @param {object[]} cards wallet cards (id, name, bank, region, currency, feeDate)
 * @param {object[]} events the user's credit marks
 * @param {string} asOf wallet day, YYYY-MM-DD
 * @param {{basis?:'card-year'|'calendar-year',previous?:boolean,knowledgeAsOf?:string}} options knowledgeAsOf: resolve the knowledge profile at this day instead of the shipped manifest day. previous: the period before the current one. Its cycles have all ended, so nothing in it is open
 * @returns one entry per card with a known credit profile: amounts in the card's currency (available = used +
 * unused + skipped + notCaptured + open), the published annual fee, and a note when the basis cannot be worked out.
 * A card whose product changed may also carry `earlierProduct` ({used,count,credits:[{ruleId,title,cycle,count,used}]}):
 * credits marked used under the earlier product inside the window. They are added to `used` and `netOfFee.used` only,
 * so for such a card available = used - earlierProduct.used + unused + skipped + notCaptured + open.
 * `beforeCard` (no period, no figures): the previous card year, or a calendar year, ended before the card was opened (the
 * year on its fee date). On the calendar-year basis the cycles that ended before the opening day are also left out (#985).
 * A dismissed credit ("stop reminding", #126/#832) keeps only its cycles whose latest mark is used or partly used with
 * something used, counted exactly as if it were not dismissed: each such cycle's full limit is in `available` (and any
 * rest of it in unused/open), so available = used + unused + skipped + notCaptured + open still holds. Its other cycles
 * are left out, and the credit carries `dismissed: true`. A dismissed four-year / one-off credit still counts in `offCycle`
 * for the window it was used in. A dismissed credit with nothing used in the window leaves the entry as if it did not exist.
 */
export function creditLedger(cards,events,asOf,{basis='card-year',previous=false,knowledgeAsOf}={}){
 if(!LEDGER_BASES.includes(basis))throw Error('invalid_ledger_basis');
 const dismissed=dismissedKeys(events),out=[];
 for(const card of cards||[]){
  const profile=profileForCard(card,{asOf:knowledgeAsOf});if(!profile)continue;
  const feeDate=cleanFeeDate(card.feeDate)?card.feeDate:null,span=ledgerWindow(basis,feeDate,asOf,{previous});
  // Leaving cycles out is calendar year only (#985): the card-year window already starts at or after the opening day. Without a year on the fee date the opening day is unknown and nothing is left out.
  const firstDay=feeDate?.year!=null?feeDayIn(feeDate,feeDate.year):null,opened=basis==='calendar-year'?firstDay:null,notOpenYet=!!opened&&span.end<opened,window=notOpenYet?null:span;
  const fee=profile.fees?.currency===card.currency||!card.currency?profile.fees?.primaryAnnual??null:null;
  const entry={cardId:card.id,basis,previous,currency:card.currency||profile.fees?.currency,period:window,annualFee:fee,...ZERO(),credits:[],needsFeeDate:false,beforeCard:notOpenYet,excluded:{cardYearCredits:0,oneOffOrOngoing:0},offCycle:{available:0,used:0,count:0,credits:[]}};
  const totals=ZERO();
  for(const b of profile.benefits||[]){
   if(!isTrackableCredit(b)||countQuota(b)||b.applicability)continue; // uses have no dollar total
   const isDismissed=dismissed.has(dismissKey(card.id,b.knowledgeRuleId));
   if(!CYCLES.has(b.period)){
    if(!isDismissed)entry.excluded.oneOffOrOngoing++;
    // Off-cycle credit: counted only for the window it was used in, at its public limit, on its own line.
    const used=window&&offCycleUsedDay(b,card,events),limit=b.quantity?b.amount*b.quantity:b.amount;
    if(used&&used.day>=window.start&&used.day<=window.end&&Number.isFinite(limit)&&limit>0&&(!b.validFrom||b.validFrom<=used.day)&&(!b.validThrough||b.validThrough>=used.day)){
     const o=entry.offCycle;o.available=cents(o.available+limit);o.used=cents(o.used+limit);o.count++;o.credits.push({ruleId:b.knowledgeRuleId,title:b.title,kind:used.kind,usedOn:used.day});
    }
    continue;
   }
   if(FEE_DATE_PERIODS.has(b.period)&&!feeDate&&basis==='calendar-year'){if(isDismissed)continue;entry.excluded.cardYearCredits++;entry.needsFeeDate=true;continue;}
   if(!window)continue;
   const from=sinceOpened(b,window,firstDay);
   const cycles=revisionCycles(b,from,feeDate,knowledgeAsOf||knowledgeManifest.asOf)||cyclesInWindow(b,from,feeDate).filter(p=>(!b.validFrom||b.validFrom<=p.end)&&(!b.validThrough||b.validThrough>=p.start)).map(p=>({period:p,rule:b}));
   // A cycle that contains the opening day stays, so a mark in it is never dropped.
   const rows=cycles.filter(c=>!opened||c.period.end>=opened).map(c=>cycleRow(card,c.rule,c.period,events,asOf)).filter(r=>r&&(!isDismissed||r.used>0&&(r.status==='used'||r.status==='partial')));
   if(!rows.length)continue;
   const credit={ruleId:b.knowledgeRuleId,title:b.title,cycle:b.period,cycles:rows.length,...rows.reduce(sum,ZERO()),...(isDismissed?{dismissed:true}:{})};
   entry.credits.push(credit);sum(totals,credit);
  }
  if(basis==='card-year'&&!window){if(previous&&feeDate)entry.beforeCard=true;else entry.needsFeeDate=true;}
  const earlier=earlierProductLine(card,profile,events,window,feeDate,asOf,opened,firstDay);
  if(earlier){totals.used=cents(totals.used+earlier.used);entry.earlierProduct=earlier;}
  Object.assign(entry,totals);
  entry.netOfFee={used:fee==null?null:cents(entry.used-fee),available:fee==null?null:cents(entry.available-fee)};
  out.push(entry);
 }
 return out;
}
