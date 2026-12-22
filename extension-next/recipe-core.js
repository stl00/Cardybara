// Bank reading recipes as data (#1125): the schema, the allow-list check and the signature check. Pure functions, no
// chrome.* and no network, so the connector, the signing script, the gateway bundle and the tests share them.
// A recipe is data only: strings from a fixed vocabulary, never code, never an expression, never a regular expression.
// Patterns are plain path strings; the connector escapes them before it builds a matcher.
export const RECIPE_SCHEMA=1;
// The step types a recipe may use. Each one is behaviour the packaged connector already has; a recipe can only
// reorder or retarget it within the bank's packaged hosts. A new step type needs a new package.
// The page data types (#1142) hold the labels, selectors and paths a bank's page code reads. Each is a named set: a
// remote recipe may change the values of a set the packaged recipe already has, never add a set or a key to one.
export const STEP_TYPES=['openDetailsPage','labelSet','selectorList','pathAllowList'];
const DATA_TYPES={labelSet:'labels',selectorList:'selectors',pathAllowList:'paths'};
const RECIPE_KEYS=['hosts','entry','regionPaths','steps'];
const STEP_KEYS={openDetailsPage:['type','fromPaths','url'],labelSet:['type','name','labels'],selectorList:['type','name','selectors'],pathAllowList:['type','name','paths']};
const PAYLOAD_KEYS=['schema','version','paused','recipes','writes'];
// The only write verbs the connector has (#1230, owner-approved 2026-12-18 for user-started adds only). Each is code in
// the package (offer-add.js); a recipe can switch one off for a bank (the kill switch) but never define a new one,
// and a remote recipe can never switch on a verb the packaged recipe does not already allow for that bank.
// `writes` is optional: a bank with no entry has every write switched off.
export const WRITE_VERBS=['add_offer'];
export const MAX_PAYLOAD_BYTES=65536;
const PATH_PART=/^[a-z0-9/_.-]{1,80}$/;
const NAME=/^[a-z][A-Za-z0-9]{0,39}$/;
// Visible text a page shows (a button's name, a field's label, an id part): no quotes, backslashes, angle brackets or
// control characters, so a label can never close the attribute selector it may be placed in.
const LABEL=/^[^"\\<>\u0000-\u001f\u007f]{1,80}$/u;
// A CSS selector from a small character set: ids, classes, attribute tests and combinators. No backslash escapes,
// no braces, no at-rules, no single quotes; the page code only ever passes it to querySelectorAll.
const SELECTOR=/^[A-Za-z0-9 _#.\-\[\]="^$*~|:,()>+]{1,200}$/;
// A page path or a hash route, matched by the page code as an exact string or a route prefix.
const PAGE_PATH=/^[#]?\/[A-Za-z0-9/_.-]{0,79}$/;
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const plain=o=>!!o&&typeof o==='object'&&!Array.isArray(o)&&Object.getPrototypeOf(o)===Object.prototype;
const onlyKeys=(o,keys)=>plain(o)&&Object.keys(o).every(k=>keys.includes(k));
const strings=(a,test,max=20)=>Array.isArray(a)&&a.length>=1&&a.length<=max&&a.every(s=>typeof s==='string'&&test(s))&&new Set(a).size===a.length;
const dataKeys=step=>step.type!=='pathAllowList'&&plain(step[DATA_TYPES[step.type]])?Object.keys(step[DATA_TYPES[step.type]]).sort():[];
// A named set of strings keyed by identifiers, every value passing `test`.
const keyed=(o,test)=>plain(o)&&Object.keys(o).length>=1&&Object.keys(o).length<=20&&Object.entries(o).every(([k,v])=>NAME.test(k)&&typeof v==='string'&&v===v.trim()&&test(v));

/**
 * The allow-list a remote recipe is held to: per bank, the hosts of the packaged recipe and its named page data sets
 * (type and keys). No new bank, no new host, no new set and no new key.
 */
export function allowList(packaged){
 const writes=plain(packaged.writes)?packaged.writes:{};
 return Object.fromEntries(Object.entries(packaged.recipes).map(([bank,r])=>[bank,{hosts:[...r.hosts],
  writes:own(writes,bank)&&Array.isArray(writes[bank])?writes[bank].filter(v=>WRITE_VERBS.includes(v)):[],
  sets:Object.fromEntries((Array.isArray(r.steps)?r.steps:[]).filter(s=>plain(s)&&own(DATA_TYPES,s.type)&&typeof s.name==='string').map(s=>[s.name,{type:s.type,keys:dataKeys(s)}]))}]));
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
  if(!Array.isArray(recipe.steps)||recipe.steps.length>16)problems.push('schema');
  else for(const [index,step] of recipe.steps.entries()){
   if(!plain(step)||typeof step.type!=='string'){problems.push('schema');continue;}
   if(!STEP_TYPES.includes(step.type)){problems.push('step_not_allowed');continue;}
   if(!onlyKeys(step,STEP_KEYS[step.type]))problems.push('schema');
   else if(step.type==='openDetailsPage'){
    if(!strings(step.fromPaths,s=>PATH_PART.test(s)&&s.startsWith('/')))problems.push('schema');
    if(!safeUrl(step.url,hosts))problems.push('entry_not_allowed');
   }
   else{
    const values=step[DATA_TYPES[step.type]];
    // One label can only name one field: two keys with the same text (ignoring case) would read one line twice.
    const valid=NAME.test(step.name||'')&&(step.type==='labelSet'?keyed(values,v=>LABEL.test(v))&&new Set(Object.values(values).map(v=>v.toLowerCase())).size===Object.keys(values).length:step.type==='selectorList'?keyed(values,v=>SELECTOR.test(v)):strings(values,v=>PAGE_PATH.test(v)));
    if(!valid){problems.push('schema');continue;}
    if(recipe.steps.findIndex(s=>plain(s)&&s.name===step.name&&own(DATA_TYPES,s.type))!==index)problems.push('schema');
    const set=limit.sets&&own(limit.sets,step.name)?limit.sets[step.name]:null;
    if(!set||set.type!==step.type||set.keys.join('\n')!==dataKeys(step).join('\n'))problems.push('step_not_allowed');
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
 if(own(payload,'writes'))problems.push(...writesProblems(payload.writes,allow));
 for(const [bank,recipe] of Object.entries(payload.recipes))problems.push(...recipeProblems(bank,recipe,allow));
 return [...new Set(problems)];
}

// The per-bank write switches: {bank: [verb]}. A verb outside WRITE_VERBS, or one the allow-list does not give that
// bank, is `verb_not_allowed`; the whole document is then rejected like any other allow-list break.
function writesProblems(writes,allow){
 if(!plain(writes))return ['schema'];
 const problems=[];
 for(const [bank,verbs] of Object.entries(writes)){
  if(!own(allow,bank)){problems.push('unknown_bank');continue;}
  if(!Array.isArray(verbs)||verbs.length>8||!verbs.every(v=>typeof v==='string')||new Set(verbs).size!==verbs.length){problems.push('schema');continue;}
  if(!verbs.every(v=>WRITE_VERBS.includes(v)&&(allow[bank].writes||[]).includes(v)))problems.push('verb_not_allowed');
 }
 return problems;
}

/** Whether a payload that passed payloadProblems switches `verb` on for `bank`: listed in `writes`, and the bank not paused. */
export function writeAllowed(payload,bank,verb){
 return WRITE_VERBS.includes(verb)&&!!payload&&Array.isArray(payload.paused)&&!payload.paused.includes(bank)
  &&plain(payload.writes)&&own(payload.writes,bank)&&Array.isArray(payload.writes[bank])&&payload.writes[bank].includes(verb);
}

const escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
/**
 * The navigation fields of a PROVIDERS entry, built from a recipe that passed recipeProblems. A recipe with page data
 * sets also gives `page`: {hosts, labels, selectors, paths}, each keyed by set name; page code receives it as an
 * argument (it runs in the bank tab and cannot import), and fails closed without it.
 */
export function navigation(recipe){
 const fields={hosts:[...recipe.hosts],url:recipe.entry};
 if(recipe.regionPaths)fields.regionPath=new RegExp(recipe.regionPaths.map(escape).join('|'),'i');
 const details=(recipe.steps||[]).find(s=>s.type==='openDetailsPage');
 if(details)fields.readPage={from:new RegExp('^(?:'+details.fromPaths.map(escape).join('|')+')$'),url:details.url};
 const data=(recipe.steps||[]).filter(s=>own(DATA_TYPES,s.type));
 if(data.length){
  fields.page={hosts:[...recipe.hosts],labels:{},selectors:{},paths:{}};
  for(const s of data){const kind=DATA_TYPES[s.type];fields.page[kind][s.name]=Array.isArray(s[kind])?[...s[kind]]:{...s[kind]};}
 }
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
