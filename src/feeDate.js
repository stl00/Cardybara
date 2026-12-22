// A card's annual fee date, which is also its account anniversary. Banks do not show it, so it only ever
// comes from the user: month and day, and the year the card was opened if they know it. Nothing here
// fills it in, defaults it to the 1st or works it out from other dates.
const DAY_MS=86400000;
const pad=n=>String(n).padStart(2,'0');
const leap=y=>y%4===0&&(y%100!==0||y%400===0);
const daysIn=(y,m)=>new Date(Date.UTC(y,m,0)).getUTCDate();
const isDay=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
const shift=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+n*DAY_MS).toISOString().slice(0,10);
/** A valid fee date, cleaned, or null. Feb 29 is allowed without a year; with a year it must be a leap year. */
export function cleanFeeDate(value){
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 const {month,day,year}=value;
 if(!Number.isInteger(month)||month<1||month>12||!Number.isInteger(day)||day<1)return null;
 if(year!=null&&(!Number.isInteger(year)||year<1950||year>2100))return null;
 if(day>(month===2?(year!=null&&!leap(year)?28:29):daysIn(2001,month)))return null;
 return year!=null?{month,day,year}:{month,day};
}
/** The fee date in a given year. Feb 29 falls on Feb 28 in a common year, as a bank posts it on the month's last day. */
export function feeDayIn(feeDate,year){
 const d=cleanFeeDate(feeDate);if(!d)return null;
 return `${year}-${pad(d.month)}-${pad(Math.min(d.day,daysIn(year,d.month)))}`;
}
/**
 * The card year that contains asOf: from the fee date on or before it to the day before the next one.
 * Null without a fee date, and before the first fee date when the user gave the year the card was opened.
 */
export function anniversaryPeriod(feeDate,asOf){
 const d=cleanFeeDate(feeDate);if(!d||!isDay(asOf))return null;
 const y=Number(asOf.slice(0,4)),thisYear=feeDayIn(d,y),startYear=thisYear<=asOf?y:y-1;
 if(d.year!=null&&startYear<d.year)return null;
 return {start:feeDayIn(d,startYear),end:shift(feeDayIn(d,startYear+1),-1)};
}
/**
 * The 12 months that start on the first day of the month after the annual fee posts (fee-month-year), containing asOf.
 * Fee in March: Apr 1 to Mar 31. Fee in December: Jan 1 to Dec 31 of the next year. Null without a fee date, and before the
 * first window when the user gave the year the card was opened.
 */
export function feeMonthPeriod(feeDate,asOf){
 const d=cleanFeeDate(feeDate);if(!d||!isDay(asOf))return null;
 const startIn=y=>d.month===12?`${y+1}-01-01`:`${y}-${pad(d.month+1)}-01`;
 const y=Number(asOf.slice(0,4)),startYear=startIn(y)<=asOf?y:y-1;
 if(d.year!=null&&startYear<d.year)return null;
 return {start:startIn(startYear),end:shift(startIn(startYear+1),-1)};
}
/** The next fee date on or after asOf, or null without a fee date. */
export function nextFeeDay(feeDate,asOf){
 const d=cleanFeeDate(feeDate);if(!d||!isDay(asOf))return null;
 const y=Math.max(Number(asOf.slice(0,4)),d.year??0),day=feeDayIn(d,y);
 return day>=asOf?day:feeDayIn(d,y+1);
}
/** Month-day text for display: 03-15, or 2024-03-15 when the year is known. */
export const feeDateText=feeDate=>{const d=cleanFeeDate(feeDate);return d?`${d.year!=null?d.year+'-':''}${pad(d.month)}-${pad(d.day)}`:'';};
/** The card years from the fee date, newest first: the one containing asOf and the `count-1` before it. */
export function cardYears(feeDate,asOf,count=3){
 const now=anniversaryPeriod(feeDate,asOf);if(!now)return [];
 const out=[now];
 while(out.length<count){const p=anniversaryPeriod(feeDate,shift(out.at(-1).start,-1));if(!p)break;out.push(p);}
 return out;
}
/**
 * A fee date from card years recorded before the fee date drove them: the latest start wins. `conflict` lists
 * every month-day the records used when they disagree, so the wallet can say which dates it chose between.
 */
export function feeDateFromCycles(starts){
 const days=(starts||[]).filter(isDay).sort().reverse();if(!days.length)return null;
 const feeDate=cleanFeeDate({month:Number(days[0].slice(5,7)),day:Number(days[0].slice(8,10))});if(!feeDate)return null;
 const seen=[...new Set(days.map(d=>d.slice(5)))];
 return seen.length>1?{feeDate,conflict:seen}:{feeDate};
}

// --- Credit rules that change per account at its first card anniversary on or after a date (#1183). Bilt Card 2.0 is the
// case: from 2027-01-01 an account keeps the earlier terms until its first anniversary on or after that day, and an account
// opened on or after it has the new terms from opening. A rule's `effectiveFrom` stays what the terms say; this field is
// the per-account part, and lives in `validity.anniversarySwitch`: {date:'YYYY-MM-DD', side:'before'|'after'}.
//   side 'after'  (the new terms): a card-year cycle counts only when it starts on or after the date.
//   side 'before' (the earlier terms): a card-year cycle counts only when it starts before the date. A calendar-cycle credit
//     ends the day before that anniversary, even in the middle of a cycle: the issuer says the unused part then expires.
//     Never for an account opened on or after the date.
// Without a fee date nothing is guessed: a card-year rule keeps its "set the fee date" row, and a calendar-cycle rule stays
// listed uncut with a note that it ends at that anniversary. A year after the date every account has passed its
// anniversary, so from then on the earlier terms are gone whatever the fee date. Legacy Election is assumed to be none.
export const SWITCH_SIDES=['before','after'];
/** Whether a stored value has the shape {date, side} and nothing else. */
export const validSwitch=v=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join()==='date,side'&&isDay(v.date)&&SWITCH_SIDES.includes(v.side);
/** The first card anniversary on or after the date; null without a fee date. */
export const switchAnniversary=(feeDate,date)=>nextFeeDay(feeDate,date);
/** The day by which every account has had its first anniversary on or after the date. */
const switchedByAll=date=>`${Number(date.slice(0,4))+1}${date.slice(4)}`;
/** The earlier terms are not this account's on `asOf` or later: it was opened on or after the date, or a year has passed since. */
export function neverApplies(rule,feeDate,asOf){
 const sw=rule?.anniversarySwitch;if(sw?.side!=='before')return false;
 const d=cleanFeeDate(feeDate);
 return d?.year!=null&&feeDayIn(d,d.year)>=sw.date||!!asOf&&asOf>=switchedByAll(sw.date);
}
/**
 * The part of the published cycle `span` that this account has: the span itself, a copy that ends the day before the
 * switch anniversary, or null when the account does not have the rule in that cycle. Rules without the field are untouched.
 */
export function switchPeriod(rule,span,feeDate){
 const sw=rule?.anniversarySwitch;if(!sw||!span)return span||null;
 if(sw.side==='after')return span.start>=sw.date?span:null;
 if(neverApplies(rule,feeDate,span.start))return null;
 if(rule.period==='account-anniversary')return span.start<sw.date?span:null;
 const anniversary=switchAnniversary(feeDate,sw.date);
 if(!anniversary||span.end<anniversary)return span;
 return span.start<anniversary?{start:span.start,end:shift(anniversary,-1)}:null;
}
/**
 * What follows this cycle of a rule on the 'before' side: 'none' when it is the last one, 'unknown' when only a fee date
 * could tell, null when the next cycle starts as usual. Only null may be shown as a next start day.
 */
export function cycleAfterSwitch(rule,period,feeDate){
 const sw=rule?.anniversarySwitch;if(sw?.side!=='before'||!period)return null;
 const next=shift(period.end,1),anniversary=switchAnniversary(feeDate,sw.date);
 return anniversary?(next>=anniversary?'none':null):next>=sw.date?'unknown':null;
}
/** What a credit row shows about the switch: which side, the date, and the anniversary when the fee date gives it; `never` for an account that never had the earlier terms. */
export function switchInfo(rule,feeDate){
 const sw=rule?.anniversarySwitch;if(!sw)return null;
 const never=neverApplies(rule,feeDate);
 return {side:sw.side,date:sw.date,anniversary:sw.side==='before'&&!never?switchAnniversary(feeDate,sw.date):null,...(never?{never:true}:{})};
}
