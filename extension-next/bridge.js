// The connector bridge (#1114): the desktop PWA, on its own origin, talks to this worker over chrome.runtime
// (externally_connectable). Pure helpers, no browser API, so the boundary can be tested without Chrome.
// A sender is answered only when it is the top frame of a tab on an allowed origin; a request is answered only when it
// passes the same protocol.js validation as the extension's own wallet page; and what goes back is the same exposed
// engine state, minus tab ids and page evidence.
import {request} from './protocol.js';
import {FIELDS} from './providers.js';
// The PWA's origin (src/extensionSignIn.js APP_ORIGIN; a test keeps the two equal). No wildcard, no other host.
export const APP_ORIGIN='https://cardybara.dev';
export const PORT_NAME='cardybara-connector';
const LOOPBACK=['127.0.0.1','localhost'];
const TYPES=['hello','refresh','cancel','export','connect','disconnect','clear','focus-bank','remove-card'];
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
 return request(raw);
}
// What a job may carry over the bridge: the fields publicState() (background.js) exposes for a run's jobs, minus tabId.
export const JOB_FIELDS=['bank','status','received','finishedAt','guideExpiresAt','phase','sections','pages','rejected','rejectReasons','diagnostic','readError','cardErrors'];
// The assistant's records the PWA may apply, and only their structured fields: no title (offer terms, transaction
// descriptions and printed statements are page text), no evidence and no page address.
export const RECORD_KINDS=['card','billing','reward'];
export const RECORD_FIELDS=['kind','bank','cardId','key','value','currency','date','status','capturedAt','method','region'];
const pick=(o,keys)=>Object.fromEntries(keys.filter(k=>Object.hasOwn(o,k)).map(k=>[k,o[k]]));
const job=j=>j&&typeof j==='object'?pick(j,JOB_FIELDS):j;
// The exposed engine state as the bridge sends it: jobs and the assistant's records projected through the lists above.
export function bridgeState(s){
 if(!s||typeof s!=='object')return s;
 return {...s,
  run:s.run?{...s.run,jobs:(s.run.jobs||[]).map(job)}:null,
  lastBankJobs:Object.fromEntries(Object.entries(s.lastBankJobs||{}).map(([bank,j])=>[bank,job(j)])),
  agentRecords:(s.agentRecords||[]).filter(r=>r&&typeof r==='object'&&RECORD_KINDS.includes(r.kind)).map(r=>pick(r,RECORD_FIELDS))};
}
// Keys no bridge message may hold anywhere: page text and evidence, credentials and cookies, tab and document ids.
export const FORBIDDEN_KEY=/^(?:tabId|documentId|frameId|evidence|cookies?|html|url|href)$|pass(?:word|code)|^pwd$|one[-_]?time|^otp$|session[-_]?token|auth(?:orization|[-_]?code)|^secret$|api[-_]?key|raw[-_]?(?:text|html|page)|page[-_]?text/i;
export const MAX_MESSAGE=4000000;
// Problems with a message the worker is about to send over the bridge; the worker sends only a message with none.
// Readings (state.records) may hold only the protocol's numeric fields, each a finite number.
export function bridgeProblems(message){
 const problems=[];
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
 for(const r of state?.agentRecords||[])if(!RECORD_KINDS.includes(r?.kind)||Object.keys(r||{}).some(k=>!RECORD_FIELDS.includes(k)))problems.push(`assistant record ${r?.kind}`);
 for(const [bank,cards] of Object.entries(state?.records||{}))for(const [id,fields] of Object.entries(cards||{}))for(const [key,field] of Object.entries(fields||{}))
  if(!FIELDS.includes(key)||typeof field?.value!=='number'||!Number.isFinite(field.value))problems.push(`reading ${bank}/${id}/${key}`);
 return problems;
}
