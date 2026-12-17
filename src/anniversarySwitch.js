// A credit rule that changes at an account's first card anniversary on or after a date (#1183). Bilt Card 2.0 is the case:
// from 2027-01-01 an account keeps the earlier terms until its first anniversary on or after that day, and an account
// opened on or after it has the new terms from opening. A rule's `effectiveFrom` stays what the terms say; this field is
// the per-account part, and lives in `validity.anniversarySwitch`: {date:'YYYY-MM-DD', side:'before'|'after'}.
//   side 'after'  (the new terms): a card-year cycle counts only when it starts on or after the date.
//   side 'before' (the earlier terms): a card-year cycle counts only when it starts before the date; a calendar-cycle credit
//     (a half-year credit, say) counts through the cycle that contains the first anniversary on or after the date, and
//     never for an account opened on or after the date.
// Without a fee date nothing is guessed: a card-year rule keeps its "set the fee date" row and a calendar-cycle rule stays
// listed with a note that says when it ends only once the fee date is known. Legacy Election is assumed to be none.
import {cleanFeeDate,feeDayIn,nextFeeDay} from './feeDate.js';
export const SWITCH_SIDES=['before','after'];
const isDate=v=>typeof v==='string'&&/^20\d{2}-\d{2}-\d{2}$/.test(v)&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
/** Whether a stored value has the shape {date, side} and nothing else. */
export const validSwitch=v=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join()==='date,side'&&isDate(v.date)&&SWITCH_SIDES.includes(v.side);
/** The day the account was opened when the fee date carries the opening year, else null (the year is never guessed). */
const openedOn=feeDate=>{const d=cleanFeeDate(feeDate);return d?.year!=null?feeDayIn(d,d.year):null;};
/** The first card anniversary on or after the date; null without a fee date. */
export const switchAnniversary=(feeDate,date)=>nextFeeDay(feeDate,date);
/** An account opened on or after the date never had the earlier terms. */
export const neverApplies=(rule,feeDate)=>{
 const sw=rule?.anniversarySwitch;if(!sw||sw.side!=='before')return false;
 const opened=openedOn(feeDate);return opened!=null&&opened>=sw.date;
};
/** Whether the cycle `period` of a rule counts for this account. Rules without the field always count. */
export function switchApplies(rule,period,feeDate){
 const sw=rule?.anniversarySwitch;if(!sw||!period)return true;
 if(neverApplies(rule,feeDate))return false;
 if(sw.side==='after')return period.start>=sw.date;
 if(rule.period==='account-anniversary')return period.start<sw.date;
 const anniversary=switchAnniversary(feeDate,sw.date);
 return anniversary==null||period.start<=anniversary;
}
/** What a credit row shows about the switch: which side, the date, and the anniversary when the fee date gives it. */
export const switchInfo=(rule,feeDate)=>rule?.anniversarySwitch?{side:rule.anniversarySwitch.side,date:rule.anniversarySwitch.date,anniversary:rule.anniversarySwitch.side==='before'?switchAnniversary(feeDate,rule.anniversarySwitch.date):null}:null;
/** The sentence for a row's details, in the wallet language through `t`. */
export function switchText(info,t){
 if(!info)return '';
 if(info.side==='after')return t('本项从 {0} 或之后的第一个开卡周年日起适用；{0} 或之后开户的账户从开户起适用。按未作 Legacy Election 计算。',[info.date]);
 return info.anniversary?t('本项只适用到 {0} 或之后的第一个开卡周年日（{1}）；此后改用新规则。按未作 Legacy Election 计算。',[info.date,info.anniversary]):t('本项只适用到 {0} 或之后的第一个开卡周年日；设置年费日期后才能知道是哪一天。按未作 Legacy Election 计算。',[info.date]);
}
