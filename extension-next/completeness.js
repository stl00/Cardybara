// The one answer to "is this card's bill completely read?" (#1617). The run summary (mvp.js), the problem report
// (problem-report.js) and the wallet all use it. Pure: field keys and our own codes in, field names and codes out.
export const BILL_FIELDS=['balance','statement','minimum','due'];
// What counts as each field. A due date the bank prints without a year (`duePartial`) is the bank's whole answer: it
// is stored as printed and no year is added here. A statement closing balance is a statement amount.
const COUNTS_AS={balance:['balance'],statement:['statement','statementClosing'],minimum:['minimum'],due:['due','duePartial']};
export const hasBillField=(keys,field)=>COUNTS_AS[field].some(k=>keys.has(k));

/**
 * One card's bill. `keys`: every field key read for it; `minimum`: its minimum amounts, if any; `noPayment`: the bank's
 * own statement that no payment is due. That statement settles minimum and due (docs/RELEASE.md) unless a positive
 * minimum or a printed due date contradicts it. Returns the fields missing and the fields it settles.
 */
export function billState(keys,{minimum=[],noPayment=false}={}){
 const absent=BILL_FIELDS.filter(f=>!hasBillField(keys,f));
 const settled=noPayment&&!hasBillField(keys,'due')&&!minimum.some(v=>v>0);
 const notApplicable=settled?absent.filter(f=>f==='minimum'||f==='due'):[];
 return {missing:absent.filter(f=>!notApplicable.includes(f)),notApplicable};
}

// Why a field is missing, as fixed words. Besides these, a card that failed carries its card error's own code
// (document_changed, card_not_identified, chase_detail_timeout, ...).
//  page_not_opened       the card's own page was not read in this run
//  not_on_page           its page was read and shows no wording for the field
//  label_not_recognised  its page mentions the field, but no value could be read from it
//  no_payment_wording    its page says something about no payment being due, in wording this version does not know
export const MISSING_REASONS=['page_not_opened','not_on_page','label_not_recognised','no_payment_wording'];
// Every code a missing field may carry: the four above and the card errors parser-client.js records. Nothing else passes.
export const REASON_CODES=[...MISSING_REASONS,'document_changed','card_not_identified','chase_account_button_timeout','chase_detail_timeout','chase_navigation_changed'];
/** {field: code} for the missing fields of one card. `hints`: codes from reader.js billHints for the pages read. */
export function missingReasons(missing,{error=null,opened=false,hints=new Set()}={}){
 return Object.fromEntries(missing.map(f=>[f,REASON_CODES.includes(error)?error:!opened?'page_not_opened':
  (f==='minimum'||f==='due')&&hints.has('no_payment')?'no_payment_wording':hints.has(f)?'label_not_recognised':'not_on_page']));
}

/**
 * Fields the bank does not print because nothing is billed (#1633; the owner's decision of 2026-12-31): the statement
 * amount is zero, or the balance is zero and no statement is printed, and the card's own page was read and has no wording
 * for any missing field. Reading is then finished. It is not the bank saying that no payment is due, so it is never
 * `notApplicable`, and release acceptance (docs/RELEASE.md) does not accept it. A printed due date, a positive minimum or
 * any other reason code keeps the card partial. The lists hold every amount this run read for the field.
 */
export function notPrinted(missing,reasons,{balance=[],statement=[],minimum=[]}={}){
 const zero=list=>list.length>0&&list.every(v=>v===0);
 if(!missing.includes('due')||missing.includes('balance')||!missing.every(f=>reasons?.[f]==='not_on_page')||minimum.some(v=>v>0))return false;
 return missing.includes('statement')?zero(balance):zero(statement);
}

// Section states with nothing left to read. The bank as a whole is read when its bills and points are: the list of
// card-linked offers has its own state, shown with the offers, and does not make a complete bill read "partial".
const DONE=['updated','checked_empty','not_collected'];
export const sectionDone=s=>DONE.includes(s?.status);
export const bankRead=sections=>Object.entries(sections||{}).every(([k,s])=>k==='offer'||sectionDone(s));
