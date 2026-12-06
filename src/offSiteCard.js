// A card whose issuer page says it is managed on a host the bank connection does not read (#919). Only the product's own
// `accountSite` (card-products.json, #918) and the hosts the provider reads decide this; no bank or product name is listed here.
import {PROVIDERS} from '../extension-next/providers.js';
import {cardProducts,matchCardProduct} from './productCatalog.js';

/** The host the issuer says manages this card, when the connection for its bank does not read that host; else null. */
export function offSiteHost(card,products=cardProducts){
 const provider=Object.hasOwn(PROVIDERS,card?.bank)?PROVIDERS[card.bank]:null;
 if(!provider)return null;
 const m=matchCardProduct(card,products);
 const host=m.status==='matched'?m.product.accountSite?.host:null;
 return typeof host==='string'&&host&&!provider.hosts.includes(host.toLowerCase())?host:null;
}

const NONE=4,done=new Set(['updated','checked_empty','not_collected']);
/**
 * A finished reading with the cards the connection does not read set aside (#919). `cards` are the wallet's cards, `records`
 * the card ids with a stored reading. Returns {job, offSite:[{cardId,host}]}: offSite lists such cards the pages did not show;
 * `job` is the same job with its status and card sections no lower than the other cards earn. Without such a card it is unchanged.
 */
export function setAsideOffSite(job,cards,records=[],products=cardProducts){
 const none={job,offSite:[]};
 if(!job||!Object.hasOwn(PROVIDERS,job.bank))return none;
 const own=cards.filter(c=>c.bank===job.bank&&(!Array.isArray(job.cards)||job.cards.some(x=>x.id===c.id)));
 const coverage=job.sections?.card?.coverage,readIds=new Set(records);
 const seen=id=>readIds.has(id)||(coverage?.some(c=>c.cardId===id&&c.missing.length<NONE)??false);
 const offSite=own.map(c=>({cardId:c.id,host:offSiteHost(c,products)})).filter(o=>o.host&&!seen(o.cardId));
 if(!offSite.length)return none;
 const aside=new Set(offSite.map(o=>o.cardId));
 if(job.status!=='partial')return {job,offSite};
 const others=own.filter(c=>!aside.has(c.id));
 const failed=(job.cardErrors||[]).some(e=>e.cardIds?.some(id=>!aside.has(id)));
 const sections=job.sections&&Object.fromEntries(Object.entries(job.sections).map(([k,s])=>{
  const list=s?.coverage?.filter(c=>!aside.has(c.cardId));
  if(!list||s.status==='updated'||!list.every(c=>c.complete)||(k==='reward'&&!list.length))return [k,s];
  return [k,{...s,status:k==='reward'&&!s.readCards?'not_collected':'updated'}];
 }));
 const sectionsDone=sections?Object.values(sections).every(s=>done.has(s?.status)):others.every(c=>readIds.has(c.id));
 const ok=!job.readError&&!failed&&others.length>0&&sectionsDone;
 return {job:{...job,...(sections?{sections}:{}),status:ok?'updated':job.status},offSite};
}
