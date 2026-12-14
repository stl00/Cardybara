import {creditLedger,hasCalendarFigures} from './creditLedger.js';
// Wallet-wide credit summary (#568): one creditLedger call over all held cards, each on its own current card year.
// A card without a usable fee date has no card year, so it is computed on the current calendar year instead (#833):
// its monthly / quarterly / half-year / calendar-year credits get figures and join its currency total, while its
// card-year and fee-month credits stay out (counted in cardYearCreditsLeftOut) and the row keeps the fee-date flag.
// Four-year and one-off credits marked used in that year count too, even with no calendar-cycle credit (#986).
// So does a mark made under the card's earlier product (#1006).
// A card without a fee date, without any calendar-cycle credit and without such a mark keeps null figures (never zeros) and joins no total.
// Totals are kept per currency; amounts of different currencies are never added together.
const cents=n=>Math.round(n*100)/100;
// offCycleUsed (#950): four-year and one-off credits marked used inside the same window, kept apart from used and available
// exactly as the per-card ledger and the assistant's walletTotals do (src/creditQuery.js).
const figures=l=>({period:l.period,available:l.available,used:l.used,notCaptured:l.notCaptured,offCycleUsed:l.offCycle?.used||0});
const NONE={period:null,available:null,used:null,notCaptured:null,offCycleUsed:null};
/**
 * @param {object[]} cards held (non-hidden) wallet cards
 * @param {object[]} events the user's credit marks
 * @param {string} asOf wallet day, YYYY-MM-DD
 * @param {{previous?:boolean}} options previous (#951): the period before the current one for every card (previous card year, previous calendar year for a card without a fee date). A card whose previous card year began before it was opened has null figures and beforeCard:true (rows then also carry beforeCard:false otherwise); it joins no total. Omitted: exactly the current-period summary.
 * @returns {{rows:{cardId:string,currency:string,basis:'card-year'|'calendar-year',needsFeeDate:boolean,cardYearCreditsLeftOut:number,period:object|null,available:number|null,used:number|null,notCaptured:number|null,offCycleUsed:number|null}[],totals:{currency:string,available:number,used:number,notCaptured:number,offCycleUsed:number,cards:number}[]}}
 */
export function walletLedgerSummary(cards,events,asOf,{previous=false}={}){
 const cardYear=creditLedger(cards,events,asOf,{basis:'card-year',previous});
 const undated=new Set(cardYear.filter(l=>!l.beforeCard&&(l.needsFeeDate||!l.period)).map(l=>l.cardId));
 const calendar=new Map(undated.size?creditLedger((cards||[]).filter(c=>undated.has(c.id)),events,asOf,{basis:'calendar-year',previous}).map(l=>[l.cardId,l]):[]);
 const rows=cardYear.map(l=>{
  if(l.beforeCard)return {cardId:l.cardId,currency:l.currency,basis:'card-year',needsFeeDate:false,cardYearCreditsLeftOut:0,beforeCard:true,...NONE};
  if(!undated.has(l.cardId))return {cardId:l.cardId,currency:l.currency,basis:'card-year',needsFeeDate:false,cardYearCreditsLeftOut:0,...(previous?{beforeCard:false}:{}),...figures(l)};
  const c=calendar.get(l.cardId),counted=c&&hasCalendarFigures(c);
  return {cardId:l.cardId,currency:l.currency,basis:'calendar-year',needsFeeDate:true,cardYearCreditsLeftOut:c?c.excluded.cardYearCredits:0,...(previous?{beforeCard:false}:{}),...(counted?figures(c):NONE)};
 });
 const byCurrency=new Map();
 for(const r of rows){
  if(r.available==null)continue;
  const t=byCurrency.get(r.currency)||{currency:r.currency,available:0,used:0,notCaptured:0,offCycleUsed:0,cards:0};
  t.available=cents(t.available+r.available);t.used=cents(t.used+r.used);t.notCaptured=cents(t.notCaptured+r.notCaptured);t.offCycleUsed=cents(t.offCycleUsed+r.offCycleUsed);t.cards++;
  byCurrency.set(r.currency,t);
 }
 return {rows,totals:[...byCurrency.values()]};
}
