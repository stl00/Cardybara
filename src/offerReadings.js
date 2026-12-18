// Card offers in the synced wallet (stl00/Cardybara#1121, epic #1113). The connector reads the offers a bank lists for a
// card; what travels with the wallet document is, per bank and card, the list as of its last complete read: merchant, the
// value as the bank printed it, the end date, whether the offer is added to the card, when it was read and which part of
// the connector read it. No page text, page address or evidence: anything not listed here, or not in its field's format,
// is dropped on the way out and again on the way in. The section is `offerReadings`; the top-level `offers` of a document
// is the older snapshot array and stays as it is.
//
// Merge rule: the later complete read of a card replaces that card's list. A partial read only adds or updates rows, so it
// never deletes an offer. Each card keeps `readAt`, the time of its last complete read; a row read later than that came
// from a partial read and survives a replacement made by an earlier complete read on another device.
export const OFFER_READINGS_KEY='cardybara-offer-readings-v1';
export const OFFER_READINGS_SCHEMA=1;
// The synced wallet has a byte budget (docs/GATEWAY.md, tests/wallet-size.test.mjs): per card, per wallet in all, and the cards
// that carry rows. Cards past the wallet total lose their last rows, in id order, the same way on every device.
export const MAX_OFFERS_PER_CARD=12,MAX_OFFER_CARDS=40,MAX_OFFER_ROWS=24;
const BANK=/^[A-Za-z][A-Za-z0-9 ]{0,29}$/,CARD_ID=/^[a-zA-Z0-9-]{1,64}$/,SOURCE=/^[A-Za-z0-9_.:-]{1,60}$/;
const ISO=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})$/;
const DAY=/^\d{4}-\d{2}-\d{2}$/;
export const OFFER_STATUSES=['added','available'];
const plain=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const ms=v=>Date.parse(v);
// A merchant or value as a bank prints it: one short line, no markup and no long run of digits (a card number).
const line=(v,max)=>{
 if(typeof v!=='string')return null;
 const t=v.replace(/\s+/g,' ').trim();
 return t.length>=1&&t.length<=max&&!/[<>\u0000-\u001f]/.test(t)&&!/(?:\d[ -]?){9,}/.test(t)?t:null;
};
const validIso=v=>typeof v==='string'&&ISO.test(v)&&Number.isFinite(ms(v));
const validDay=v=>typeof v==='string'&&DAY.test(v)&&Number.isFinite(ms(v))&&new Date(ms(v)).toISOString().slice(0,10)===v;
const rowKey=r=>r.merchant.toLowerCase()+'\n'+r.valueText.toLowerCase();

/** One offer row in the allow-listed shape, or null. */
export function cleanOffer(o){
 if(!plain(o))return null;
 const merchant=line(o.merchant,80),valueText=line(o.valueText,60);
 if(!merchant||!valueText||!OFFER_STATUSES.includes(o.status)||!validIso(o.readAt))return null;
 if(o.endDate!==null&&o.endDate!==undefined&&!validDay(o.endDate))return null;
 if(typeof o.source!=='string'||!SOURCE.test(o.source))return null;
 return {merchant,valueText,endDate:o.endDate??null,status:o.status,readAt:o.readAt,source:o.source};
}
// One row per merchant and value, the later reading winning; sorted so two equal lists compare equal.
function rowsOf(list){
 const byKey=new Map();
 for(const o of list){const r=cleanOffer(o);if(!r)continue;const k=rowKey(r),old=byKey.get(k);if(!old||ms(r.readAt)>=ms(old.readAt))byKey.set(k,r);}
 return [...byKey].sort(([a],[b])=>a<b?-1:1).map(([,r])=>r).slice(0,MAX_OFFERS_PER_CARD);
}
function cleanEntry(e){
 if(!plain(e)||typeof e.bank!=='string'||!BANK.test(e.bank)||typeof e.card!=='string'||!CARD_ID.test(e.card)||!validIso(e.readAt))return null;
 return {bank:e.bank,card:e.card,readAt:e.readAt,offers:rowsOf(Array.isArray(e.offers)?e.offers:[])};
}
const section=cards=>({schema:OFFER_READINGS_SCHEMA,cards});
export const emptyOfferReadings=()=>section([]);
const entriesOf=s=>plain(s)&&s.schema===OFFER_READINGS_SCHEMA&&Array.isArray(s.cards)?s.cards:[];

// Two entries for one card: the later complete read is the base; rows the other side read after that base (from a partial
// read) are added to it. Everything older than the base that the base does not list is gone.
function combine(a,b){
 const [base,other]=ms(b.readAt)>ms(a.readAt)?[b,a]:[a,b];
 return {bank:base.bank,card:base.card,readAt:base.readAt,offers:rowsOf([...base.offers,...other.offers.filter(o=>ms(o.readAt)>ms(base.readAt))])};
}
function settle(entries,mapId=id=>id){
 const byCard=new Map();
 for(const e of entries){
  const id=mapId(e.card);if(id==null)continue;
  const m={...e,card:id},k=m.bank+'\n'+m.card,old=byCard.get(k);
  byCard.set(k,old?combine(old,m):m);
 }
 let room=MAX_OFFER_ROWS;
 return [...byCard].sort(([a],[b])=>a<b?-1:1).map(([,e])=>e).slice(0,MAX_OFFER_CARDS).map(e=>{const offers=e.offers.slice(0,room);room-=offers.length;return offers.length===e.offers.length?e:{...e,offers};});
}
const clean=s=>settle(entriesOf(s).map(cleanEntry).filter(Boolean));
/** A document's section, cleaned; anything that is not an offers section reads as none. */
export const cleanOfferReadings=s=>section(clean(s));
/** Per card the later complete read wins, whichever device took it. `mapId` as in mergeBankReadings: null drops a card, another id moves it. */
export const mergeOfferReadings=(a,b,mapId)=>section(settle([...clean(a),...clean(b)],mapId));

const stored=storage=>{try{return entriesOf(JSON.parse(storage.getItem(OFFER_READINGS_KEY)))}catch{return []}};
const save=(storage,cards)=>storage.setItem(OFFER_READINGS_KEY,JSON.stringify(section(cards)));
export const readOfferReadings=storage=>cleanOfferReadings(section(stored(storage)));
/** Writes a document's offers into this device's store. With `replace` the store becomes exactly the section. */
export function storeOfferReadings(storage,readings,{replace=false}={}){
 save(storage,replace?clean(readings):mergeOfferReadings(readOfferReadings(storage),readings).cards);
}
/**
 * The connector's read of one card's offers. `complete` replaces the card's list; anything else (a partial read) adds and
 * updates rows and never removes one. Rows that do not fit the allow-list are dropped; a read with no valid row and
 * `complete:false` changes nothing. A complete read with no offers is a real answer (the bank lists none) and empties the list.
 */
export function storeCollectorOffers(storage,{bank,card,readAt,complete,offers,source='connector'}){
 const rows=(Array.isArray(offers)?offers:[]).map(o=>cleanOffer({...o,readAt:o?.readAt??readAt,source:o?.source??source})).filter(Boolean);
 const entry=cleanEntry({bank,card,readAt,offers:rows});
 if(!entry)return;
 const old=readOfferReadings(storage).cards.find(e=>e.bank===bank&&e.card===card);
 if(complete){
  save(storage,settle([...readOfferReadings(storage).cards.filter(e=>e!==old),old&&ms(old.readAt)>ms(readAt)?combine(old,entry):entry]));
  return;
 }
 if(!rows.length)return;
 // A partial read keeps the card's last complete read time; its rows are newer than that, or are older rows it refreshes.
 const base=old??{bank,card,readAt:'1970-01-01T00:00Z',offers:[]};
 const merged=rowsOf([...base.offers,...rows]);
 save(storage,settle([...readOfferReadings(storage).cards.filter(e=>e!==old),{...base,offers:merged}]));
}
/** A removed card's offers go with it. */
export function removeOfferReadings(storage,cardId){
 save(storage,stored(storage).map(cleanEntry).filter(e=>e&&e.card!==cardId));
}
