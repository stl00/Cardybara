// Face value vs the user's own expected value of each credit (#1248). Face value is the published amount; the personal
// value is what the user says the credit is worth to them. An empty entry is "unvalued" and never counts as zero.
import {profileForCard} from './benefitRules.js';
import {isTrackableCredit,isSpendUnlock} from './knowledge.js';
export const EXPECTED_VALUE_KEY='cardybara-credit-expected-values-v1';
const PER_YEAR={'calendar-month':12,'calendar-quarter':4,'calendar-half-year':2,'calendar-year':1};
const round=n=>Math.round(n*100)/100;
/** Published face value of one benefit over a year, from its schedule or amount and period; null when it is not stated. */
export function yearlyFace(b){
 const q=b.quantity||1;
 if(Array.isArray(b.monthlyAmounts)&&b.monthlyAmounts.length===12&&b.monthlyAmounts.every(Number.isFinite))return round(b.monthlyAmounts.reduce((a,n)=>a+n,0)*q);
 if(Number.isFinite(b.amount)&&b.amount>0&&PER_YEAR[b.period])return round(b.amount*PER_YEAR[b.period]*q);
 return null;
}
export const expectedKey=(cardId,ruleId)=>JSON.stringify([cardId,ruleId]);
export function loadExpectedValues(storage=globalThis.localStorage){
 try{const raw=JSON.parse(storage.getItem(EXPECTED_VALUE_KEY));return raw&&typeof raw==='object'&&!Array.isArray(raw)?Object.fromEntries(Object.entries(raw).filter(([,v])=>Number.isFinite(v)&&v>=0)):{};}catch{return {};}
}
/** A blank or invalid value removes the entry, so the credit goes back to unvalued. */
export function setExpectedValue(map,cardId,ruleId,value){
 const next={...map},key=expectedKey(cardId,ruleId);
 if(Number.isFinite(value)&&value>=0)next[key]=round(value);else delete next[key];
 return next;
}
export function saveExpectedValues(map,storage=globalThis.localStorage){try{storage.setItem(EXPECTED_VALUE_KEY,JSON.stringify(map));return true;}catch{return false;}}
/**
 * The card's credits over a year, each with face value and the user's value. `personal` sums only the valued rows
 * (a value is capped at the row's face value); `unvalued` counts the rest, which are left out, never counted as zero.
 */
export function creditYearView(card,expected={},asOf){
 const rows=[];
 for(const b of profileForCard(card)?.benefits||[]){
  if(!isTrackableCredit(b)||isSpendUnlock(b)||b.facets?.form==='cash-bonus'||b.applicability||asOf&&(b.validFrom&&b.validFrom>asOf||b.validThrough&&b.validThrough<asOf))continue;
  const face=yearlyFace(b),currency=b.currency||card.currency;
  if(face==null||currency!==card.currency)continue;
  const v=expected[expectedKey(card.id,b.knowledgeRuleId)],personal=Number.isFinite(v)?Math.min(v,face):null;
  rows.push({ruleId:b.knowledgeRuleId,title:b.title,original:b.original,translations:b.translations,valueBasis:b.facets?.valueBasis||null,face,personal,currency});
 }
 const valued=rows.filter(r=>r.personal!=null);
 return {currency:card.currency,rows,face:round(rows.reduce((a,r)=>a+r.face,0)),personal:valued.length?round(valued.reduce((a,r)=>a+r.personal,0)):null,valued:valued.length,unvalued:rows.length-valued.length};
}
