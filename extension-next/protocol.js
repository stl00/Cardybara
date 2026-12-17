import {ORIGIN,PROVIDERS,FIELDS,VERSION,connectable} from './providers.js';
const token=v=>typeof v==='string'&&/^[a-zA-Z0-9-]{1,64}$/.test(v);
const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
const keys=(v,allowed)=>object(v)&&Object.keys(v).every(k=>allowed.includes(k));
// A card's product name lets reward coverage tell a co-brand from a promoted brand. Never a long number.
export const validCardName=n=>typeof n==='string'&&n.length>0&&n.length<=100&&!/[<>\u0000-\u001f]/.test(n)&&!/(?:\d[ -]?){9,}/.test(n);
export const refreshCard=({id,bank,tail,currency,name})=>({id,bank,tail,currency,...(validCardName(name)?{name}:{})});
export function trusted(sender){try{return Number.isInteger(sender?.tab?.id)&&sender.frameId===0&&new URL(sender.url).origin===ORIGIN;}catch{return false;}}
// A run stays active while a job is still working, and after that while a job waits for the user to sign in
// or confirm and its bank page's guide can still read: within the guide window Engine.guide enforces (15
// minutes from the start). Only sign-in and confirmation waits count; a scheduled background run shows no guide.
const WAITING=['needs_login','needs_confirmation'];
export const guideOpen=(run,job,now=Date.now())=>!!run&&!['cancelled','interrupted'].includes(run.status)&&!(run.scheduled&&!run.manual)&&WAITING.includes(job?.status)&&now<=(job.guideExpiresAt||run.startedAt+900000);
export const runActive=(run,now=Date.now())=>!!run&&(run.status==='running'||(run.status==='complete'&&run.jobs.some(j=>guideOpen(run,j,now))));
export function request(m){
 if(!object(m)||JSON.stringify(m).length>16000||!token(m.requestId))throw Error('invalid_request');
 // The read-health switch in the wallet's Settings (#1132).
 if(m.type==='health-reports'){if(!keys(m,['type','requestId','enabled','channel'])||typeof m.enabled!=='boolean')throw Error('invalid_request');return m;}
 if(['hello','cancel','export'].includes(m.type)){if(!keys(m,['type','requestId','channel']))throw Error('invalid_request');return m;}
 // The wallet hand-over (#1118): the PWA asks for the wallet the extension's page offered, then confirms how many cards it holds.
 if(m.type==='wallet-handover'){if(!keys(m,['type','requestId','channel']))throw Error('invalid_request');return m;}
 if(m.type==='wallet-handover-done'){if(!keys(m,['type','requestId','cards','channel'])||!Number.isInteger(m.cards)||m.cards<0||m.cards>10000)throw Error('invalid_request');return m;}
 if(['disconnect','connect','clear','focus-bank','problem-report'].includes(m.type)){
  if(!keys(m,['type','requestId','bank','channel'])||!Object.hasOwn(PROVIDERS,m.bank))throw Error('invalid_bank');
  // Turning a bank on is connecting it; a build that doesn't offer the bank refuses. Turning off and clearing stay open.
  if(m.type==='connect'&&!connectable(m.bank))throw Error('bank_not_offered');return m;
 }
 if(m.type==='remove-card'){
  if(!keys(m,['type','requestId','bank','cardId','tail','channel'])||!Object.hasOwn(PROVIDERS,m.bank)||!token(m.cardId)||!/^\d{4,5}$/.test(m.tail))throw Error('invalid_card');return m;
 }
 if(m.type!=='refresh'||!keys(m,['type','requestId','banks','cards','cardId','channel'])||!Array.isArray(m.banks)||!m.banks.length||m.banks.length>7||new Set(m.banks).size!==m.banks.length||m.banks.some(b=>!Object.hasOwn(PROVIDERS,b))||!Array.isArray(m.cards)||m.cards.length>40)throw Error('invalid_scope');
 // A scoped build (the beta) never opens or reads a bank it doesn't offer, whatever the page asks.
 if(m.banks.some(b=>!connectable(b)))throw Error('bank_not_offered');
 const ids=new Set();
 for(const c of m.cards){
  if(!keys(c,['id','bank','tail','currency','name'])||(c.name!==undefined&&!validCardName(c.name))||!token(c.id)||ids.has(c.id)||!Object.hasOwn(PROVIDERS,c.bank)||!/^\d{4,5}$/.test(c.tail)||!(PROVIDERS[c.bank].cardCurrencies||[PROVIDERS[c.bank].currency]).includes(c.currency))throw Error('invalid_card');ids.add(c.id);
 }
 if(m.cardId!==undefined&&(!token(m.cardId)||m.banks.length!==1||!m.cards.some(c=>c.id===m.cardId&&c.bank===m.banks[0])))throw Error('invalid_card_scope');
 return m;
}
// Card offers a read returns (#1121): per card, whether the bank's list was read to its end (`complete`) and the rows.
// Limits: 60 rows a card and 200 in all; text is one short line with no markup and no long number.
export const OFFER_LIMITS={perCard:60,total:200,merchant:80,value:60};
const offerLine=(v,max)=>typeof v==='string'&&v.trim().length>0&&v.length<=max&&!/[<>\u0000-\u001f]/.test(v)&&!/(?:\d[ -]?){9,}/.test(v);
const offerDay=v=>v===null||(typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v);
function validateOffers(list,job){
 if(!Array.isArray(list)||list.length>40)throw Error('invalid_offers');
 const seen=new Set();let total=0;
 return list.map(e=>{
  const card=job.cards.find(c=>c.id===e?.id);
  if(!keys(e,['id','complete','offers'])||!card||seen.has(e.id)||typeof e.complete!=='boolean'||!Array.isArray(e.offers)||e.offers.length>OFFER_LIMITS.perCard||(total+=e.offers.length)>OFFER_LIMITS.total)throw Error('invalid_offers');
  seen.add(e.id);
  const offers=e.offers.map(o=>{
   if(!keys(o,['merchant','valueText','endDate','status'])||!offerLine(o.merchant,OFFER_LIMITS.merchant)||!offerLine(o.valueText,OFFER_LIMITS.value)||!offerDay(o.endDate===undefined?null:o.endDate)||!['added','available'].includes(o.status))throw Error('invalid_offers');
   return {merchant:o.merchant.trim(),valueText:o.valueText.trim(),endDate:o.endDate??null,status:o.status};
  });
  return {id:e.id,complete:e.complete,offers};
 });
}
export function validateRead(raw,job,now=Date.now()){
 if(!keys(raw,['status','patches','offers'])||!['updated','partial','no_data','needs_login','needs_confirmation','load_error','ambiguous'].includes(raw.status)||!Array.isArray(raw.patches)||raw.patches.length>40||JSON.stringify(raw).length>64000)throw Error('invalid_result');
 if(raw.patches.length&&!['updated','partial'].includes(raw.status))throw Error('contradictory_result');
 const seen=new Set(),patches=[];
 for(const p of raw.patches){
  const card=job.cards.find(c=>c.id===p.id);
  if(!keys(p,['id','fields','capturedAt','locale'])||!card||seen.has(p.id)||!object(p.fields)||!Object.keys(p.fields).length||!Object.keys(p.fields).every(k=>FIELDS.includes(k))||!PROVIDERS[job.bank].locales.includes(p.locale)||!Number.isFinite(Date.parse(p.capturedAt))||Date.parse(p.capturedAt)<job.startedAt-5000||Date.parse(p.capturedAt)>now+60000)throw Error('invalid_fields');
  seen.add(p.id);const fields={};
  for(const [key,value] of Object.entries(p.fields)){
   if(typeof value!=='number'||!Number.isFinite(value)||Math.abs(value)>1e9||(!['balance','statementClosing'].includes(key)&&value<0))throw Error('invalid_amount');
   fields[key]={value,currency:card.currency,capturedAt:p.capturedAt,source:{issuer:PROVIDERS[job.bank].issuer,region:PROVIDERS[job.bank].region,page:'account-overview'},locale:p.locale,adapterVersion:VERSION,status:'observed'};
  }
  if(!job.cardId||job.cardId===p.id)patches.push({id:p.id,fields});
 }
 const offers=raw.offers===undefined?[]:validateOffers(raw.offers,job).filter(e=>!job.cardId||job.cardId===e.id);
 if(offers.length&&!['updated','partial'].includes(raw.status))throw Error('contradictory_result');
 return {offers,status:patches.length?(patches.length===(job.cardId?1:job.cards.length)?'updated':'partial'):raw.status==='updated'||raw.status==='partial'?'no_data':raw.status,patches};
}
