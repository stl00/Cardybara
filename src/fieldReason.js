import {cardDue,latestNoPayment} from './agentData.js';
import {manualOnly} from './manualBanks.js';
import {offSiteHost} from './offSiteCard.js';
import {connectable} from '../extension-next/providers.js';

// The one place that says why a balance, statement, minimum, due date or autopay setting is shown or missing (#1339).
// Screens use `reason` instead of choosing their own word. Pure: no clock, no storage. Staleness stays in paymentItem().
export const REASON_FIELDS=['balance','statement','minimum','due','autopay'];
// The no-payment statement is the bank's answer for these; balance and autopay are not part of it.
const NO_PAYMENT_FIELDS=new Set(['statement','minimum','due']);
const has=(card,field)=>{
 if(field==='due')return !!cardDue(card);
 if(field==='autopay')return card.autopay==='on'||card.autopay==='off';
 return card[field]!=null;
};
// How the shown value was read. A hand entry is listed in `manualBill`; Plaid marks its fields; anything else came from the bank.
function valueSource(card,field){
 const key=field==='due'?cardDue(card)?.field||'due':field;
 if(card.manualBill?.[key])return {source:'entered',readAt:card.manualBill[key]};
 const readAt=card.fieldDates?.[key]||null;
 return {source:card.fieldSources?.[key]?.method==='plaid'?'plaid':'bank',readAt};
}
// A read reached this card when some field carries a bank or Plaid reading date. A hand entry is not a read, and a Plaid link alone only makes the card automatic.
function readReached(card){
 return Object.entries(card.fieldDates||{}).some(([k,date])=>date&&!card.manualBill?.[k]);
}

/**
 * Where one field of one card stands: `{reason, source?, readAt?}`.
 * reason: value | bank_says_none | not_automatic | not_read_yet | not_found.
 * Without evidence of a failed read it answers not_read_yet; it never claims a failure it cannot show (#1291 adds synced read status).
 */
export function fieldReason(card,field,{products,scope}={}){
 if(!REASON_FIELDS.includes(field))throw Error('unknown_field');
 if(NO_PAYMENT_FIELDS.has(field)&&latestNoPayment(card))return {reason:'bank_says_none'};
 if(has(card,field))return {reason:'value',...valueSource(card,field)};
 const automatic=!!card.plaid||!(manualOnly(card.bank)||offSiteHost(card,products)||!connectable(card.bank,scope));
 if(!automatic)return {reason:'not_automatic'};
 return {reason:readReached(card)?'not_found':'not_read_yet'};
}
