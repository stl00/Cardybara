// What the Offers screen (OffersView.jsx) shows (#1124, epic #1113): the card offers in the wallet document (src/offerReadings.js), put next to
// the held cards, grouped by merchant, with how fresh each card's read is. Pure functions, so the rules are tested without a browser.
// An offer is never invented: no row means the bank was not read, or listed none; the state of each card says which.
export const ENDING_SOON_DAYS=14;
// A card with only partial reads is stored with this placeholder as its complete-read time (offerReadings.js).
const NEVER_COMPLETE=Date.parse('1970-01-02T00:00Z');
const ms=v=>Date.parse(v);
const dayNumber=day=>Math.floor(Date.parse(day+'T00:00:00Z')/86400000);
const dayOf=iso=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(iso));

/**
 * Days from `today` (a wallet day, YYYY-MM-DD) to an offer's end day: 0 on the last day, negative once it has ended,
 * null when the bank printed no end date.
 */
export const daysLeft=(endDate,today)=>typeof endDate==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(endDate)?dayNumber(endDate)-dayNumber(today):null;
export const endingSoon=(endDate,today,within=ENDING_SOON_DAYS)=>{const d=daysLeft(endDate,today);return d!==null&&d>=0&&d<=within;};
export const ended=(endDate,today)=>{const d=daysLeft(endDate,today);return d!==null&&d<0;};

/**
 * One card's read state from its entry in the offers section:
 *   never    no entry: the connector has not read this card's offers
 *   partial  no complete read yet, or rows newer than the last complete read; `at` is the latest read of any row
 *   complete the list is as of the last complete read, `at`
 */
export function readState(entry){
 if(!entry)return {state:'never',at:null};
 const complete=ms(entry.readAt)>NEVER_COMPLETE;
 const later=(entry.offers||[]).filter(o=>ms(o.readAt)>ms(entry.readAt));
 const latest=[...(complete?[entry.readAt]:[]),...later.map(o=>o.readAt)].toSorted((a,b)=>ms(b)-ms(a))[0]??null;
 if(!complete||later.length)return {state:'partial',at:latest};
 return {state:'complete',at:entry.readAt};
}

/**
 * The screen's model. `cards` are the held cards, `readings` the offers section. Only a held card shows; an entry whose card is
 * not held is left out. `cardsState` has one row per held card whose bank lists offers or has been read, in card order.
 * Each offer row carries its card and the days left; ended offers sort last.
 */
export function offersModel({readings,cards,today,card='all',soonOnly=false}){
 const entries=new Map((readings?.cards||[]).map(e=>[e.card,e]));
 const held=(cards||[]).filter(c=>c&&typeof c.id==='string');
 const cardsState=held.map(c=>({card:c,...readState(entries.get(c.id))}));
 const rows=[];
 for(const c of held)for(const o of entries.get(c.id)?.offers||[]){
  const left=daysLeft(o.endDate,today);
  rows.push({...o,cardId:c.id,cardName:c.name,bank:c.bank,daysLeft:left,ended:left!==null&&left<0,soon:left!==null&&left>=0&&left<=ENDING_SOON_DAYS,readDay:dayOf(o.readAt)});
 }
 const shown=rows.filter(r=>(card==='all'||r.cardId===card)&&(!soonOnly||r.soon));
 const groups=new Map();
 for(const r of shown){const k=r.merchant.toLowerCase();const g=groups.get(k)||{key:k,merchant:r.merchant,rows:[]};g.rows.push(r);groups.set(k,g);}
 const order=r=>r.ended?1:0;
 const list=[...groups.values()].map(g=>({...g,rows:g.rows.toSorted((a,b)=>order(a)-order(b)||((a.endDate??'9999')<(b.endDate??'9999')?-1:1))}))
  .toSorted((a,b)=>order(a.rows[0])-order(b.rows[0])||a.merchant.localeCompare(b.merchant));
 return {groups:list,total:rows.length,shown:shown.length,soon:rows.filter(r=>r.soon).length,cardsState,
  anyRead:cardsState.some(s=>s.state!=='never')};
}
