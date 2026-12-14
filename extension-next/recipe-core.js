// Bank reading recipes as data (#1125): the schema, the allow-list check and the signature check. Pure functions, no
// chrome.* and no network, so the connector, the signing script, the gateway bundle and the tests share them.
// A recipe is data only: strings from a fixed vocabulary, never code, never an expression, never a regular expression.
// Patterns are plain path strings; the connector escapes them before it builds a matcher.
export const RECIPE_SCHEMA=1;
// The step types a recipe may use. Each one is behaviour the packaged connector already has; a recipe can only
// reorder or retarget it within the bank's packaged hosts. A new step type needs a new package.
export const STEP_TYPES=['openDetailsPage'];
const RECIPE_KEYS=['hosts','entry','regionPaths','steps'];
const STEP_KEYS={openDetailsPage:['type','fromPaths','url']};
const PAYLOAD_KEYS=['schema','version','paused','recipes'];
export const MAX_PAYLOAD_BYTES=65536;
const PATH_PART=/^[a-z0-9/_.-]{1,80}$/;
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const plain=o=>!!o&&typeof o==='object'&&!Array.isArray(o)&&Object.getPrototypeOf(o)===Object.prototype;
const onlyKeys=(o,keys)=>plain(o)&&Object.keys(o).every(k=>keys.includes(k));
const strings=(a,test,max=20)=>Array.isArray(a)&&a.length>=1&&a.length<=max&&a.every(s=>typeof s==='string'&&test(s))&&new Set(a).size===a.length;

/** The allow-list a remote recipe is held to: per bank, the hosts of the packaged recipe. No new bank, no new host. */
export function allowList(packaged){
 return Object.fromEntries(Object.entries(packaged.recipes).map(([bank,r])=>[bank,{hosts:[...r.hosts]}]));
}

// An https URL with no credentials or port, on one of the given hosts, not a sign-out link.
function safeUrl(href,hosts){
 if(typeof href!=='string'||href.length>300)return false;
 try{const u=new URL(href);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&hosts.includes(u.hostname)&&u.href===href&&!/(?:log.?out|log.?off|signout|signoff)/i.test(u.pathname);}catch{return false;}
}

/** Reasons a recipe for `bank` breaks the schema or the allow-list; empty when it is acceptable. */
export function recipeProblems(bank,recipe,allow){
 const limit=allow[bank];
 if(!limit)return ['unknown_bank'];
 if(!onlyKeys(recipe,RECIPE_KEYS))return ['schema'];
 const problems=[];
 if(!strings(recipe.hosts,h=>/^[a-z0-9.-]{1,100}$/.test(h)))problems.push('schema');
 else if(!recipe.hosts.every(h=>limit.hosts.includes(h)))problems.push('host_not_allowed');
 const hosts=Array.isArray(recipe.hosts)?recipe.hosts.filter(h=>limit.hosts.includes(h)):[];
 if(!safeUrl(recipe.entry,hosts))problems.push('entry_not_allowed');
 if(own(recipe,'regionPaths')&&!strings(recipe.regionPaths,s=>PATH_PART.test(s)))problems.push('schema');
 if(own(recipe,'steps')){
  if(!Array.isArray(recipe.steps)||recipe.steps.length>10)problems.push('schema');
  else for(const step of recipe.steps){
   if(!plain(step)||typeof step.type!=='string'){problems.push('schema');continue;}
   if(!STEP_TYPES.includes(step.type)){problems.push('step_not_allowed');continue;}
   if(!onlyKeys(step,STEP_KEYS[step.type]))problems.push('schema');
   else if(step.type==='openDetailsPage'){
    if(!strings(step.fromPaths,s=>PATH_PART.test(s)&&s.startsWith('/')))problems.push('schema');
    if(!safeUrl(step.url,hosts))problems.push('entry_not_allowed');
   }
  }
 }
 return [...new Set(problems)];
}

/** Reasons a whole recipe document breaks the schema or the allow-list; empty when acceptable. */
export function payloadProblems(payload,allow){
 if(!onlyKeys(payload,PAYLOAD_KEYS)||payload.schema!==RECIPE_SCHEMA||!Number.isSafeInteger(payload.version)||payload.version<1)return ['schema'];
 if(!Array.isArray(payload.paused)||!payload.paused.every(b=>typeof b==='string')||!plain(payload.recipes))return ['schema'];
 const problems=[];
 if(!payload.paused.every(b=>own(allow,b)))problems.push('unknown_bank');
 for(const [bank,recipe] of Object.entries(payload.recipes))problems.push(...recipeProblems(bank,recipe,allow));
 return [...new Set(problems)];
}

const escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
/** The navigation fields of a PROVIDERS entry, built from a recipe that passed recipeProblems. */
export function navigation(recipe){
 const fields={hosts:[...recipe.hosts],url:recipe.entry};
 if(recipe.regionPaths)fields.regionPath=new RegExp(recipe.regionPaths.map(escape).join('|'),'i');
 const details=(recipe.steps||[]).find(s=>s.type==='openDetailsPage');
 if(details)fields.readPage={from:new RegExp('^(?:'+details.fromPaths.map(escape).join('|')+')$'),url:details.url};
 return fields;
}

const fromBase64Url=s=>{const b=atob(s.replace(/-/g,'+').replace(/_/g,'/'));return Uint8Array.from(b,c=>c.charCodeAt(0));};
/**
 * Checks a signed document {schema, payload, signature}: an ECDSA P-256 / SHA-256 signature (IEEE P1363, base64url)
 * over the exact UTF-8 bytes of `payload`, against the public key in the package. Returns the parsed payload or null.
 */
export async function verifySigned(doc,publicKey,subtle=globalThis.crypto?.subtle){
 try{
  if(!publicKey||!subtle||!onlyKeys(doc,['schema','payload','signature'])||doc.schema!==RECIPE_SCHEMA)return null;
  if(typeof doc.payload!=='string'||new TextEncoder().encode(doc.payload).length>MAX_PAYLOAD_BYTES)return null;
  if(typeof doc.signature!=='string'||!/^[A-Za-z0-9_-]{80,100}$/.test(doc.signature))return null;
  const key=await subtle.importKey('jwk',publicKey,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
  const ok=await subtle.verify({name:'ECDSA',hash:'SHA-256'},key,fromBase64Url(doc.signature),new TextEncoder().encode(doc.payload));
  return ok?JSON.parse(doc.payload):null;
 }catch{return null;}
}
