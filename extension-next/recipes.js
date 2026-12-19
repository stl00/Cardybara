// The connector's bank reading recipes at run time (#1125). The packaged recipes (recipes-packaged.js) are always
// the fallback. At most once a day the connector asks the gateway for a newer signed recipe document and applies
// it only when all of these hold: the signature verifies against the public key in the package (recipe-key.js), the
// schema validates, its version is newer than the packaged one and than the last one accepted, and it names no bank,
// host or step type outside the packaged allow-list. Anything else keeps what is in use. Data only: applying a recipe
// changes host lists, URLs, path strings and the page data sets (labels, selectors, paths; #1142) in PROVIDERS, never
// code (Chrome Web Store remote-code policy). A remote recipe that leaves out a page data set keeps the packaged one.
// A bank listed in `paused` (the kill switch) is not read until a later document lifts it.
// Writes (#1230): a bank's `add_offer` runs only while the document in use lists it under `writes` for that bank and
// the bank is not paused. A newer document that drops it is the write kill switch; it takes effect at the next daily
// check, with no new package.
import {PROVIDERS} from './providers.js';
import {PACKAGED_RECIPES} from './recipes-packaged.js';
import {RECIPE_PUBLIC_KEY} from './recipe-key.js';
import {GATEWAY_ORIGIN,gatewayConfigured} from './model-client.js';
import {allowList,navigation,payloadProblems,verifySigned,writeAllowed} from './recipe-core.js';

export const RECIPES_PATH='/v1/connector/recipes';
export const RECIPES_STORE='cardybara:recipes';
export const RECIPES_EVERY_MS=24*60*60*1000;
const NAV_KEYS=['hosts','url','regionPath','readPage','page'];
const PAGE_KINDS=['labels','selectors','paths'];

/**
 * io: {storage: {get(key), set(obj)} like chrome.storage.local, fetch, now, publicKey, url, providers, packaged}.
 * Returns {ready, refresh(), paused(bank), version()}; `ready` settles once the stored document (if any) is applied.
 */
export function createRecipes(io={}){
 const packaged=io.packaged||PACKAGED_RECIPES,providers=io.providers||PROVIDERS,allow=allowList(packaged);
 const publicKey=io.publicKey===undefined?RECIPE_PUBLIC_KEY:io.publicKey,now=io.now||Date.now;
 const base=Object.fromEntries(Object.keys(packaged.recipes).filter(b=>providers[b]).map(b=>[b,Object.fromEntries(NAV_KEYS.filter(k=>k in providers[b]).map(k=>[k,providers[b][k]]))]));
 let current={version:packaged.version,paused:new Set(packaged.paused),payload:packaged};
 const apply=payload=>{
  for(const [bank,fields] of Object.entries(base)){
   const p=providers[bank];for(const k of NAV_KEYS)delete p[k];
   const nav=payload.recipes[bank]?navigation(payload.recipes[bank]):{};
   if(fields.page)nav.page={hosts:[...(nav.hosts||fields.page.hosts)],...Object.fromEntries(PAGE_KINDS.map(k=>[k,{...fields.page[k],...nav.page?.[k]}]))};
   Object.assign(p,fields,nav);
  }
  current={version:payload.version,paused:new Set(payload.paused),payload};
 };
 // A signed document passes or fails as a whole: one bad bank recipe rejects all of it.
 const accept=async(doc,floor)=>{
  const payload=await verifySigned(doc,publicKey,io.subtle);
  if(!payload)return {ok:false,reason:'signature'};
  if(payloadProblems(payload,allow).length)return {ok:false,reason:'schema'};
  if(payload.version<=floor)return {ok:false,reason:'not_newer'};
  apply(payload);return {ok:true,version:payload.version};
 };
 const read=async()=>{try{return (await io.storage?.get(RECIPES_STORE))?.[RECIPES_STORE]||null;}catch{return null;}};
 const write=async value=>{try{await io.storage?.set({[RECIPES_STORE]:value});}catch{}};
 // On start: re-check the stored document against this package (a newer package may carry a newer packaged version).
 const ready=(async()=>{
  if(!publicKey)return;
  const saved=await read();
  if(saved?.doc)await accept(saved.doc,packaged.version);
 })();
 const refresh=async({force=false}={})=>{
  await ready;
  if(!publicKey||!io.fetch||!io.url)return {ok:false,reason:'no_key'};
  const saved=await read()||{};
  if(!force&&Number.isFinite(saved.checkedAt)&&now()-saved.checkedAt<RECIPES_EVERY_MS&&saved.checkedAt<=now())return {ok:false,reason:'checked_today'};
  await write({...saved,checkedAt:now()});
  let doc;
  try{
   const response=await io.fetch(io.url,{method:'GET',credentials:'omit',cache:'no-store',redirect:'error'});
   if(response.status===204)return {ok:false,reason:'none'};
   if(!response.ok)return {ok:false,reason:'unreachable'};
   const text=await response.text();if(text.length>2*65536)return {ok:false,reason:'schema'};
   doc=JSON.parse(text);
  }catch{return {ok:false,reason:'unreachable'};}
  const result=await accept(doc,current.version);
  if(result.ok)await write({checkedAt:now(),doc});
  return result;
 };
 return {ready,refresh,paused:bank=>current.paused.has(bank),version:()=>current.version,
  writeAllowed:(bank,verb)=>writeAllowed(current.payload,bank,verb)};
}

/** The connector's own instance: chrome.storage.local and the hosted gateway. Without a public key it never fetches. */
export function connectorRecipes(chromeApi=globalThis.chrome){
 return createRecipes({
  storage:chromeApi?.storage?.local,
  fetch:(...a)=>globalThis.fetch(...a),
  url:gatewayConfigured?GATEWAY_ORIGIN+RECIPES_PATH:null,
 });
}
