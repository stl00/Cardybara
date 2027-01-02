// The connector bridge (#1114): the desktop PWA, on its own origin, talks to this worker over chrome.runtime
// (externally_connectable). Pure helpers, no browser API, so the boundary can be tested without Chrome.
// A sender is answered only when it is the top frame of a tab on an allowed origin; a request is answered only when it
// passes the same protocol.js validation as the extension's own wallet page; and what goes back is the same exposed
// engine state, minus tab ids and page evidence.
import {REASON_CODES} from './completeness.js';
import {request} from './protocol.js';
import {FIELDS,PROVIDERS} from './providers.js';
import {billingObservation,billingTitle} from './agent-core.js';
import {redactStructureText} from './structure-report.js';
import {BILLING,PRIVACY_NOTE} from './problem-report.js';
import {ADD_OFFER_RESULTS,ADD_OFFER_VERB,validateAddOffer} from './offer-add.js';
import {ADD_REFUSALS} from './offer-add-service.js';
// The PWA's origin (src/extensionSignIn.js APP_ORIGIN; a test keeps the two equal). No wildcard, no other host.
export const APP_ORIGIN='https://cardybara.dev';
export const PORT_NAME='cardybara-connector';
const LOOPBACK=['127.0.0.1','localhost'];
const TYPES=['hello','refresh','cancel','export','connect','disconnect','clear','focus-bank','remove-card','problem-report','wallet-handover','wallet-handover-done','health-reports','add_offer','action-log'];
export const MAX_REQUEST=16000;
// The origins this build answers. Chrome exposes the bridge only to pages the manifest's externally_connectable lists;
// of those, the code accepts only the PWA's origin and, when the manifest lists it (the local dev build), loopback.
// A pattern that is anything else (a wildcard, another host) adds nothing.
export function bridgeOrigins(manifest){
 const out=new Set();
 for(const pattern of manifest?.externally_connectable?.matches||[]){
  const m=/^(https?):\/\/([a-z0-9.-]+)\/\*$/.exec(String(pattern));if(!m)continue;
  if(`${m[1]}://${m[2]}`===APP_ORIGIN)out.add(APP_ORIGIN);
  else if(m[1]==='http'&&LOOPBACK.includes(m[2]))out.add('http://'+m[2]);
 }
 return out;
}
// The page origin a sender may speak for, or null. Loopback is allowed on any port, like the manifest pattern.
function senderOrigin(sender,origins){
 const url=new URL(sender.url);
 if(url.origin!==sender.origin)return null;
 if(sender.origin===APP_ORIGIN)return origins.has(APP_ORIGIN)?APP_ORIGIN:null;
 return url.protocol==='http:'&&origins.has('http://'+url.hostname)?sender.origin:null;
}
// A web page in a tab, its top frame, an active document, on an allowed origin. Another extension (sender.id), a frame,
// a prerendered or cached page, a page with no tab and any other origin get false: the caller then answers nothing.
export function bridgeSender(sender,origins){
 try{
  if(!sender||typeof sender!=='object'||sender.id!==undefined||sender.frameId!==0||!Number.isInteger(sender.tab?.id))return false;
  if(sender.documentLifecycle!==undefined&&sender.documentLifecycle!=='active')return false;
  if(typeof sender.origin!=='string'||typeof sender.url!=='string')return false;
  return senderOrigin(sender,origins)!==null;
 }catch{return false;}
}
// The URL of a tab the bridge serves (the guide's "back to the wallet" goes there).
export function bridgeUrl(url,origins){
 try{const u=new URL(url);return u.origin===APP_ORIGIN?origins.has(APP_ORIGIN):u.protocol==='http:'&&origins.has('http://'+u.hostname);}catch{return false;}
}
// The request, validated exactly as the wallet page's (protocol.js request()), or a thrown error: no reply then.
export function bridgeRequest(raw){
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||!TYPES.includes(raw.type))throw Error('invalid_request');
 let size;try{size=JSON.stringify(raw).length;}catch{throw Error('invalid_request');}
 if(size>MAX_REQUEST)throw Error('invalid_request');
 if(raw.type===ADD_OFFER_VERB||raw.type==='action-log')return addRequest(raw);
 return request(raw);
}
// The two requests only the bridge has (#1237). `add_offer` carries the chosen offers (offer-add.js validateAddOffer, one
// card, as the connector read them) and `resume: true` only when the user confirmed in the PWA that a paused bank may be
// tried again; the answer to a request without it is `paused` while the bank is. `action-log` reads the local action log.
const REQUEST_ID=/^[a-zA-Z0-9-]{1,64}$/;
function addRequest(raw){
 const {requestId,channel,resume,...rest}=raw;
 if(typeof requestId!=='string'||!REQUEST_ID.test(requestId)||(channel!==undefined&&typeof channel!=='string'))throw Error('invalid_request');
 if(raw.type==='action-log'){if(Object.keys(rest).length!==1||resume!==undefined)throw Error('invalid_request');return {type:'action-log',requestId,...(channel!==undefined?{channel}:{})};}
 if(resume!==undefined&&typeof resume!=='boolean')throw Error('invalid_request');
 return {type:ADD_OFFER_VERB,requestId,...(channel!==undefined?{channel}:{}),resume:resume===true,add:validateAddOffer(rest)};
}
// What a job may carry over the bridge: the fields publicState() (background.js) exposes for a run's jobs, minus tabId.
// In its place `hasTab` says only whether the job still has a bank tab, so the PWA can offer "back to the bank page"
// (the focus-bank request, which the worker resolves to the tab itself) without learning which tab it is (#1117).
export const JOB_FIELDS=['bank','status','received','finishedAt','guideExpiresAt','phase','sections','pages','rejected','rejectReasons','diagnostic','readError','cardErrors','hasTab'];
// The assistant's records the PWA may apply, and only their structured fields: no evidence, no page address, and no
// title (offer terms, transaction descriptions and printed statements are page text) with one exception below.
export const RECORD_KINDS=['card','billing','reward'];
export const RECORD_FIELDS=['kind','bank','cardId','key','value','currency','date','status','capturedAt','method','region'];
// The exception (#1117): a no-payment notice or a yearless due date is its printed wording, and the wallet shows it as
// printed. The worker checks it against its evidence here (agent-core.js billingObservation) and sends only a title of
// the fixed shape billingTitle allows: one of a few phrases, or a month and day. A record that fails is not sent.
export const TITLED=['paymentStatus','duePartial'];
const titled=r=>r.kind==='billing'&&TITLED.includes(r.key);
const pick=(o,keys)=>Object.fromEntries(keys.filter(k=>Object.hasOwn(o,k)).map(k=>[k,o[k]]));
const job=j=>j&&typeof j==='object'?{...pick(j,JOB_FIELDS.filter(k=>k!=='hasTab')),hasTab:Number.isInteger(j.tabId)}:j;
const checked=r=>{try{return billingObservation(r)&&billingTitle(r.key,r.title);}catch{return false;}};
const record=r=>titled(r)?{...pick(r,RECORD_FIELDS),title:r.title}:pick(r,RECORD_FIELDS);
// The exposed engine state as the bridge sends it: jobs and the assistant's records projected through the lists above.
export function bridgeState(s){
 if(!s||typeof s!=='object')return s;
 return {...s,
  run:s.run?{...s.run,jobs:(s.run.jobs||[]).map(job)}:null,
  lastBankJobs:Object.fromEntries(Object.entries(s.lastBankJobs||{}).map(([bank,j])=>[bank,job(j)])),
  agentRecords:(s.agentRecords||[]).filter(r=>r&&typeof r==='object'&&RECORD_KINDS.includes(r.kind)&&(!titled(r)||checked(r))).map(record)};
}

// The problem report (#1117), sent only as the answer to the PWA's problem-report request, which a person's click
// makes. It is the redacted structure report problem-report.js builds (fixed vocabulary, # for every digit), projected
// once more here into a fixed shape, then checked by reportProblems: no page text, value, address or evidence crosses.
const ARIA_ROLES=new Set('alert alertdialog application article banner button cell checkbox columnheader combobox complementary contentinfo definition dialog directory document feed figure form grid gridcell group heading img link list listbox listitem log main marquee math menu menubar menuitem menuitemcheckbox menuitemradio navigation none note option presentation progressbar radio radiogroup region row rowgroup rowheader scrollbar search searchbox separator slider spinbutton status switch tab table tablist tabpanel term textbox timer toolbar tooltip tree treegrid treeitem'.split(' '));
const ISO=/^\d{4}-\d\d-\d\dT[\d:.]+Z$/;
// Run fields are our own lowercase codes (a page string the report redacted reads [word]); language tags, element
// tags and input types have fixed shapes. A name has none of these shapes once it has a capital, a space or a digit.
const CODE=/^(?:[a-z][a-z_]{0,39}|\[word\])$/;
const LANG=/^(?:[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2})?$/;
const TAG=/^(?:h[1-6]|[a-z]{1,15})$/;
const ADAPTER=/^[a-z0-9#._-]{1,80}$/;
const INPUT_TYPES=new Set('button checkbox color date datetime-local email file hidden image month number password radio range reset search select-multiple select-one submit tel text textarea time url week'.split(' '));
const PLACEHOLDER=/\[word\]|\[字\]|\[x\]|#/g;
const ROW_KEYS=['tag','role','id','aria','text','shadow','type'];
const VERSION_SHAPE=/^\d{1,5}(?:\.\d{1,5}){0,3}$/,BUILD_SHAPE=/^[A-Za-z0-9._-]{1,80}$/;
const MAX_ROWS=1500,MAX_CARD_ROWS=300,MAX_CARD_PAGES=6;
// Page text as the redaction leaves it: no digit, and every word either a placeholder or a word the redaction keeps
// (structure-report.js's fixed vocabulary). Anything else, a name or a merchant, fails.
export function redactedText(v){
 if(typeof v!=='string'||v.length>120||/\p{N}/u.test(v))return false;
 // A token with no letter may hold only placeholders, punctuation and currency or math signs (not circled letters).
 return v.split(' ').every(token=>{const rest=token.replace(PLACEHOLDER,'');return /\p{L}/u.test(rest)?redactStructureText(token)===token:/^[\p{P}\p{Sc}\p{Sm}®™©]*$/u.test(rest);});
}
// An element id, page path or hash: only vocabulary and generic page words, # for anything else.
export const redactedIdentifier=v=>typeof v==='string'&&v.length<=160&&!/\p{N}/u.test(v)&&redactStructureText(v,true)===v;
// A placeholder is longer than the word it stands for, so a redacted line can pass 120 characters. It is cut between
// words: half a placeholder or half a word is not redacted text, and would hold back the whole report (#1617).
const cut=v=>v.length<=120?v:v.slice(0,121).replace(/\s\S*$/,'').slice(0,120);
const text=v=>{if(typeof v!=='string')return '';if(redactedText(v))return v;const out=cut(v.replace(/\p{N}/gu,'#').split(' ').map(t=>redactedText(t)?t:'[word]').join(' '));return redactedText(out)?out:'[word]';};
const ident=v=>{const s=String(v??'').replace(/\p{N}/gu,'#').slice(0,160);return redactedIdentifier(s)?s:redactStructureText(s,true).replace(/\p{N}/gu,'#');};
const tag=v=>{const t=String(v??'').toLowerCase();return TAG.test(t)?t:undefined;};
const lang=v=>{const l=String(v??'');return LANG.test(l)?l:'';};
const inputType=v=>INPUT_TYPES.has(v)?v:undefined;
const row=r=>({...(tag(r?.tag)?{tag:tag(r.tag)}:{}),...(ARIA_ROLES.has(r?.role)?{role:r.role}:{}),...(r?.id!=null?{id:ident(r.id)}:{}),...(r?.aria!=null?{aria:text(r.aria)}:{}),...(r?.text!=null?{text:text(r.text)}:{}),...(r?.shadow===true?{shadow:true}:{}),...(inputType(r?.type)?{type:r.type}:{})});
const page=(p,max)=>({lang:lang(p?.lang),path:ident(p?.path),hashShape:ident(p?.hashShape),title:text(p?.title||''),rows:(Array.isArray(p?.rows)?p.rows:[]).slice(0,max).map(row)});
const count=v=>Number.isInteger(v)&&v>=0&&v<=100000?v:null;
const code=v=>typeof v==='string'&&CODE.test(v)?v:null;
const codes=v=>Array.isArray(v)?v.map(code).filter(Boolean).slice(0,20):undefined;
const shown=(o,keys)=>Object.fromEntries(keys.filter(k=>o?.[k]!==undefined).map(k=>[k,o[k]]));
// Why a field is missing: a bill field to one of our own codes, nothing else.
const reasonsOf=v=>{const kept=Object.entries(v&&typeof v==='object'?v:{}).filter(([k,x])=>BILLING.includes(k)&&REASON_CODES.includes(x));return kept.length?{reasons:Object.fromEntries(kept)}:{};};
export function bridgeReport(r){
 if(!r||typeof r!=='object'||r.kind!=='cardybara-problem-report')return null;
 const run=r.run||{};
 const sections=Object.fromEntries(Object.entries(run.sections||{}).filter(([k])=>CODE.test(k)).slice(0,10).map(([k,v])=>[k,shown({status:code(v?.status),reason:v?.reason===undefined?undefined:code(v.reason),missing:codes(v?.missing)},['status','reason','missing'])]));
 const structure=r.structure&&typeof r.structure==='object'?{capturedAt:ISO.test(r.structure.capturedAt)?r.structure.capturedAt:null,...(['rows','lang','path','hashShape','title'].some(k=>r.structure[k]!==undefined)?page(r.structure,MAX_ROWS):{}),
  ...(Array.isArray(r.structure.cards)?{cards:r.structure.cards.filter(p=>/^card-\d{1,3}$/.test(p?.card)).slice(-MAX_CARD_PAGES).map(p=>({card:p.card,capturedAt:ISO.test(p.capturedAt)?p.capturedAt:null,...page(p,MAX_CARD_ROWS)}))}:{})}:null;
 return {schema:1,kind:'cardybara-problem-report',createdAt:ISO.test(r.createdAt)?r.createdAt:null,
  extension:{version:VERSION_SHAPE.test(r.extension?.version)?r.extension.version:null,build:BUILD_SHAPE.test(r.extension?.build)?r.extension.build:null},
  bank:Object.hasOwn(PROVIDERS,r.bank)?r.bank:null,region:['US','HK','CA','UK'].includes(r.region)?r.region:null,
  run:{status:code(run.status),phase:code(run.phase),readError:code(run.readError),received:count(run.received),pages:count(run.pages),rejected:count(run.rejected),
   rejectReasons:Object.fromEntries(Object.entries(run.rejectReasons||{}).filter(([k])=>CODE.test(k)).slice(0,20).map(([k,v])=>[k,count(v)])),sections,
   diagnostic:run.diagnostic?{adapterBuild:ADAPTER.test(run.diagnostic.adapterBuild)?run.diagnostic.adapterBuild:null,language:lang(run.diagnostic.language)||null,locale:lang(run.diagnostic.locale)||null,cards:count(run.diagnostic.cards),fieldCount:count(run.diagnostic.fieldCount)}:null},
  cards:(Array.isArray(r.cards)?r.cards:[]).slice(0,40).filter(c=>/^card-\d{1,3}$/.test(c?.card)).map(c=>({card:c.card,fields:Object.fromEntries(BILLING.map(k=>[k,['read','missing','not_due','not_shown'].includes(c.fields?.[k])?c.fields[k]:'missing'])),other:(Array.isArray(c.other)?c.other:[]).filter(k=>FIELDS.includes(k)),...reasonsOf(c.reasons)})),
  structure,privacy:PRIVACY_NOTE};
}
// Problems with a report about to cross the bridge; the worker sends it only with none (fail closed: a bare error).
export function reportProblems(r){
 const problems=[],bad=what=>problems.push('report '+what);
 if(!r||typeof r!=='object'||Array.isArray(r))return ['report not an object'];
 const only=(o,keys,what)=>{if(!o||typeof o!=='object'||Array.isArray(o))return bad(what);for(const k of Object.keys(o))if(!keys.includes(k))bad(`${what}.${k}`);};
 only(r,['schema','kind','createdAt','extension','bank','region','run','cards','structure','privacy'],'');
 if(r.schema!==1||r.kind!=='cardybara-problem-report')bad('kind');
 if(r.createdAt!==null&&!ISO.test(r.createdAt))bad('createdAt');
 if(r.privacy!==PRIVACY_NOTE)bad('privacy');
 if(r.bank!==null&&!Object.hasOwn(PROVIDERS,r.bank))bad('bank');
 if(r.region!==null&&!['US','HK','CA','UK'].includes(r.region))bad('region');
 only(r.extension,['version','build'],'extension');
 // The connector's own version and build id (BUILD_ID), never anything from a page.
 if(r.extension?.version!==null&&!VERSION_SHAPE.test(r.extension?.version))bad('extension version');
 if(r.extension?.build!==null&&!BUILD_SHAPE.test(r.extension?.build))bad('extension build');
 // The run: each part with its exact keys, our own lowercase codes and small counts. Digit-free words, a name or a
 // merchant, fail as surely as an amount.
 const runCode=(v,what)=>{if(v!==null&&!(typeof v==='string'&&CODE.test(v)))bad(what);};
 const runCount=(v,what)=>{if(v!==null&&count(v)===null)bad(what);};
 const u=r.run;only(u,['status','phase','readError','received','pages','rejected','rejectReasons','sections','diagnostic'],'run');
 if(u&&typeof u==='object'){
  for(const k of ['status','phase','readError'])runCode(u[k],'run '+k);
  for(const k of ['received','pages','rejected'])runCount(u[k],'run '+k);
  if(!u.rejectReasons||typeof u.rejectReasons!=='object'||Array.isArray(u.rejectReasons))bad('run rejectReasons');
  else for(const [k,v] of Object.entries(u.rejectReasons)){if(!CODE.test(k))bad('run rejectReasons key');runCount(v,'run rejectReasons');}
  if(!u.sections||typeof u.sections!=='object'||Array.isArray(u.sections))bad('run sections');
  else for(const [k,v] of Object.entries(u.sections)){if(!CODE.test(k))bad('run sections key');only(v,['status','reason','missing'],'run section');if(!v||typeof v!=='object')continue;
   runCode(v.status??null,'run section status');if(v.reason!==undefined)runCode(v.reason,'run section reason');if(v.missing!==undefined&&(!Array.isArray(v.missing)||v.missing.some(x=>typeof x!=='string'||!CODE.test(x))))bad('run section missing');}
  if(u.diagnostic!==null){const d=u.diagnostic;only(d,['adapterBuild','language','locale','cards','fieldCount'],'run diagnostic');
   if(d&&typeof d==='object'){if(d.adapterBuild!==null&&!ADAPTER.test(d.adapterBuild))bad('run diagnostic adapterBuild');for(const k of ['language','locale'])if(d[k]!==null&&!(typeof d[k]==='string'&&d[k]&&LANG.test(d[k])))bad('run diagnostic '+k);runCount(d.cards,'run diagnostic cards');runCount(d.fieldCount,'run diagnostic fieldCount');}}
 }
 if(!Array.isArray(r.cards)||r.cards.length>40)bad('cards');
 for(const c of Array.isArray(r.cards)?r.cards:[]){only(c,['card','fields','other','reasons'],'card');if(c?.reasons!==undefined){only(c.reasons,BILLING,'card reasons');for(const v of Object.values(c.reasons||{}))if(!REASON_CODES.includes(v))bad('card reason');}if(!/^card-\d{1,3}$/.test(c?.card))bad('card id');only(c?.fields,BILLING,'card fields');
  for(const v of Object.values(c?.fields||{}))if(!['read','missing','not_due','not_shown'].includes(v))bad('card field');if(!Array.isArray(c?.other)||c.other.some(k=>!FIELDS.includes(k)))bad('card other');}
 const pageProblems=(p,max,what)=>{
  if(typeof p.lang!=='string'||!LANG.test(p.lang))bad(what+' lang');
  for(const k of ['path','hashShape'])if(!redactedIdentifier(p[k]))bad(`${what} ${k}`);
  if(!redactedText(p.title))bad(what+' title');
  if(!Array.isArray(p.rows)||p.rows.length>max)return bad(what+' rows');
  p.rows.forEach((x,i)=>{const at=`${what} row ${i}`;only(x,ROW_KEYS,at);if(!x||typeof x!=='object')return;
   if(x.tag!==undefined&&!TAG.test(x.tag))bad(at+' tag');if(x.role!==undefined&&!ARIA_ROLES.has(x.role))bad(at+' role');if(x.type!==undefined&&!INPUT_TYPES.has(x.type))bad(at+' type');
   if(x.id!==undefined&&!redactedIdentifier(x.id))bad(at+' id');for(const k of ['aria','text'])if(x[k]!==undefined&&!redactedText(x[k]))bad(`${at} ${k}`);if(x.shadow!==undefined&&x.shadow!==true)bad(at+' shadow');});
 };
 if(r.structure!==null){
  const s=r.structure;only(s,['capturedAt','lang','path','hashShape','title','rows','cards'],'structure');
  if(s&&typeof s==='object'){
   if(s.capturedAt!==null&&!ISO.test(s.capturedAt))bad('structure capturedAt');
   // A page's fields are checked whenever any of them is there: title, path or lang cannot ride along without rows.
   if(['rows','lang','path','hashShape','title'].some(k=>s[k]!==undefined))pageProblems(s,MAX_ROWS,'page');
   if(s.cards!==undefined){if(!Array.isArray(s.cards)||s.cards.length>MAX_CARD_PAGES)bad('card pages');else s.cards.forEach((p,i)=>{only(p,['card','capturedAt','lang','path','hashShape','title','rows'],'card page');if(!/^card-\d{1,3}$/.test(p?.card))bad('card page id');if(p?.capturedAt!==null&&!ISO.test(p?.capturedAt))bad('card page capturedAt');if(p&&typeof p==='object')pageProblems(p,MAX_CARD_ROWS,'card page '+i);});}
  }
 }
 return problems;
}
// Keys no bridge message may hold anywhere: page text and evidence, credentials and cookies, tab and document ids.
export const FORBIDDEN_KEY=/^(?:tabId|documentId|frameId|evidence|cookies?|html|url|href)$|pass(?:word|code)|^pwd$|one[-_]?time|^otp$|session[-_]?token|auth(?:orization|[-_]?code)|^secret$|api[-_]?key|raw[-_]?(?:text|html|page)|page[-_]?text/i;
export const MAX_MESSAGE=4000000;
// The add_offer answer and the action log (#1237) in a fixed shape: only the fields offer-add.js records.
const addProblems=m=>{
 const problems=[],bad=w=>problems.push('add '+w);
 const only=(o,keys,w)=>{if(!o||typeof o!=='object'||Array.isArray(o))return bad(w);for(const k of Object.keys(o))if(!keys.includes(k))bad(w+'.'+k);};
 if(m.add!==undefined){
  const a=m.add;only(a,['bank','cardId','stopped','paused','results'],'result');
  if(a&&typeof a==='object'){
   if(a.stopped!==null&&!ADD_OFFER_RESULTS.includes(a.stopped))bad('stopped');
   if(typeof a.paused!=='boolean')bad('paused');
   if(!Array.isArray(a.results))bad('results');
   else for(const r of a.results){only(r,['merchant','valueText','result'],'row');if(!ADD_OFFER_RESULTS.includes(r?.result))bad('row result');}
  }
 }
 if(m.actionLog!==undefined){
  const l=m.actionLog;only(l,['log','paused','enabled'],'log');
  if(l&&typeof l==='object'){
   if(!Array.isArray(l.log))bad('log entries');
   else for(const e of l.log){only(e,['bank','cardId','merchant','at','result','clicked'],'entry');if(!ADD_OFFER_RESULTS.includes(e?.result)||typeof e?.clicked!=='boolean')bad('entry value');}
   only(l.paused,Object.keys(l.paused||{}),'paused');for(const v of Object.values(l.paused||{}))only(v,['reason','at'],'pause');
   only(l.enabled,Object.keys(l.enabled||{}),'enabled');for(const v of Object.values(l.enabled||{}))if(typeof v!=='boolean')bad('enabled value');
  }
 }
 if(m.reason!==undefined&&!ADD_REFUSALS.includes(m.reason))bad('reason');
 return problems;
};
// Problems with a message the worker is about to send over the bridge; the worker sends only a message with none.
// Readings (state.records) may hold only the protocol's numeric fields, each a finite number.
export function bridgeProblems(message){
 const problems=[];
 if(message&&typeof message==='object')problems.push(...addProblems(message));
 let size=0;try{size=JSON.stringify(message).length;}catch{return ['not serializable'];}
 if(size>MAX_MESSAGE)problems.push('too large');
 const visit=(v,path)=>{
  if(Array.isArray(v))return v.forEach((x,i)=>visit(x,`${path}[${i}]`));
  if(!v||typeof v!=='object')return;
  for(const [k,x] of Object.entries(v)){if(FORBIDDEN_KEY.test(k))problems.push(`${path}.${k}`);visit(x,`${path}.${k}`);}
 };
 visit(message,'message');
 const state=message?.state;
 for(const j of [...(state?.run?.jobs||[]),...Object.values(state?.lastBankJobs||{})])for(const k of Object.keys(j||{}))if(!JOB_FIELDS.includes(k))problems.push(`job field ${k}`);
 for(const r of state?.agentRecords||[])if(!RECORD_KINDS.includes(r?.kind)||Object.keys(r||{}).some(k=>!RECORD_FIELDS.includes(k)&&!(k==='title'&&titled(r))))problems.push(`assistant record ${r?.kind}`);
 for(const [bank,cards] of Object.entries(state?.records||{}))for(const [id,fields] of Object.entries(cards||{}))for(const [key,field] of Object.entries(fields||{}))
  if(!FIELDS.includes(key)||typeof field?.value!=='number'||!Number.isFinite(field.value))problems.push(`reading ${bank}/${id}/${key}`);
 for(const j of [...(state?.run?.jobs||[]),...Object.values(state?.lastBankJobs||{})])if(j&&Object.hasOwn(j,'hasTab')&&typeof j.hasTab!=='boolean')problems.push('job hasTab');
 for(const r of state?.agentRecords||[])if(r&&Object.hasOwn(r,'title')&&!(titled(r)&&r.value===null&&billingTitle(r.key,r.title)))problems.push(`assistant record title ${r.kind}/${r.key}`);
 if(message&&typeof message==='object'&&Object.hasOwn(message,'report'))problems.push(...reportProblems(message.report));
 return problems;
}

// The wallet hand-over (#1118). The extension's own wallet page stores the wallet it offers under HANDOVER_KEY in
// chrome.storage.local (src/platform/extension.js): the document sync would upload (src/walletDocument.js, no page
// content) and its card count. The worker sends it only as the answer to the PWA's wallet-handover request, and it
// never deletes it or the wallet page's own storage: the PWA's confirmation only marks it moved.
export const HANDOVER_KEY='cardybara:wallet-handover';
const plainObject=v=>v&&typeof v==='object'&&!Array.isArray(v);
const offered=h=>plainObject(h)&&h.schema===1&&plainObject(h.document)&&Number.isInteger(h.cards)&&h.cards>=0;
export const bridgeHandover=stored=>offered(stored)?{schema:1,document:stored.document,cards:stored.cards}:null;
// The PWA's confirmation: kept only when it holds at least the cards offered; anything else changes nothing.
export function confirmHandover(stored,cards,now){
 if(!offered(stored)||!Number.isInteger(cards)||cards<stored.cards)return stored;
 return {...stored,confirmedAt:now,confirmedCards:cards};
}
// After an update in place (same extension id), the worker opens the PWA once while an offered wallet is not yet
// confirmed. A different install (the tagged package's fixed id) has its own, empty storage and opens nothing.
export const openAfterUpdate=(stored,details,version)=>details?.reason==='update'&&offered(stored)&&!stored.confirmedAt&&stored.openedFor!==version;
