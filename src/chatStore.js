// The assistant's chat history on this device (stl00/Cardybara#1224). One record per conversation in its own IndexedDB
// database, written once after each completed turn. It is not part of the wallet document (tests/wallet-document.test.mjs
// lists it as device-only). The screens read only this store; the account's sync (chatSync.js, #1227)
// copies finished turns out of it and merges other devices' turns into it.
import {validateState} from './conversationState.js';
import {validateHistory} from './cloudProtocol.js';
import {cleanResults} from './chatResults.js';
import {hashAccount,sessionEmail} from './walletSync.js';
export const DB='cardybara-chats',STORE='conversations',SCHEMA=1;
export const MAX_CONVERSATIONS=50,MAX_AGE_DAYS=90,TITLE_CHARS=40,MAX_TURNS_SAVED=200;
const DAY=86400000;
const isText=v=>typeof v==='string';
const isId=v=>isText(v)&&/^[A-Za-z0-9-]{8,64}$/.test(v);
export const newConversationId=()=>globalThis.crypto.randomUUID();
export const titleOf=turns=>{const q=(turns.find(t=>t.role==='user')?.content||'').replace(/\s+/g,' ').trim();return q.length>TITLE_CHARS?q.slice(0,TITLE_CHARS-1)+'…':q;};
/** The displayed turns as stored: role, text and (for answers) tool names and drawn results (#1644), each with its sequence number. Anything else is dropped, so an older build keeps the text of a newer one's record. */
export function cleanTurns(turns){
 if(!Array.isArray(turns))throw Error('invalid_chat');
 return turns.slice(-MAX_TURNS_SAVED).map((t,i)=>{
  if(!t||!['user','assistant'].includes(t.role)||!isText(t.content)||t.content.length>20000)throw Error('invalid_chat');
  const results=t.role==='assistant'?cleanResults(t.results):[];
  return {seq:i,role:t.role,content:t.content,...(t.role==='assistant'&&Array.isArray(t.tools)?{tools:t.tools.filter(isText).slice(0,20)}:{}),...(results.length?{results}:{})};
 });
}
/** Reads a stored record back, or null when it is not one this build wrote. Model context that fails its checks is dropped, the visible turns stay. */
export function readRecord(raw){
 try{
  if(!raw||raw.schema!==SCHEMA||!isId(raw.id)||!Number.isFinite(raw.updatedAt)||!Number.isFinite(raw.createdAt))return null;
  const turns=cleanTurns(raw.turns);if(!turns.length)return null;
  let history=[],memory={};
  try{validateHistory(raw.history);history=raw.history;memory=validateState(raw.memory||{});}catch{history=[];memory={};}
  return {schema:SCHEMA,id:raw.id,title:isText(raw.title)?raw.title.slice(0,TITLE_CHARS):titleOf(turns),createdAt:raw.createdAt,updatedAt:raw.updatedAt,turns,history,memory,held:isText(raw.held)?raw.held:undefined,...(isText(raw.owner)?{owner:raw.owner}:{})};
 }catch{return null;}
}
/** What is kept: no older than 90 days, at most 50, newest first. */
export function keepable(records,now=Date.now()){
 // The count is per owner, so one account's chats never push out another's on a shared device.
 const count=new Map(),fits=r=>{const n=count.get(r.owner)||0;count.set(r.owner,n+1);return n<MAX_CONVERSATIONS;};
 return records.filter(r=>now-r.updatedAt<=MAX_AGE_DAYS*DAY).sort((a,b)=>b.updatedAt-a.updatedAt).filter(fits);
}
/** The IndexedDB backend: getAll / put / remove / clear. Tests pass an in-memory one with the same four functions. */
export function idbBackend(){
 const run=(mode,action)=>new Promise((resolve,reject)=>{
  if(typeof indexedDB==='undefined'){reject(Error('storage_unavailable'));return;}
  const r=indexedDB.open(DB,1);
  r.onupgradeneeded=()=>r.result.createObjectStore(STORE,{keyPath:'id'});
  r.onerror=()=>reject(r.error);r.onblocked=()=>reject(Error('storage_blocked'));
  r.onsuccess=()=>{const db=r.result,tx=db.transaction(STORE,mode);let result;
   tx.oncomplete=()=>{db.close();resolve(result)};tx.onerror=tx.onabort=()=>{db.close();reject(tx.error||Error('storage_failed'))};
   try{action(tx.objectStore(STORE),v=>{result=v})}catch(e){tx.abort();reject(e)}};
 });
 return {
  getAll:()=>run('readonly',(s,done)=>{const q=s.getAll();q.onsuccess=()=>done(q.result)}),
  put:record=>run('readwrite',s=>{s.put(record)}),
  remove:id=>run('readwrite',s=>{s.delete(id)}),
  clear:()=>run('readwrite',s=>{s.clear()}),
 };
}
const locked=fn=>globalThis.navigator?.locks&&typeof indexedDB!=='undefined'?navigator.locks.request(DB+'-write',fn):fn();
/** The signed-in account as the hash sync knows it by, or null. */
const accountHere=()=>typeof localStorage==='undefined'?null:hashAccount(sessionEmail(localStorage));
/**
 * The chat store. A conversation belongs to the account signed in when it was saved (`owner`), whether sync is on or not; one
 * made signed out belongs to nobody until an account syncs it. While someone is signed in, `list`, `latest` and `load` leave
 * out other accounts' conversations and `save` refuses to add to one. `now` and `backend` are replaced in tests. Every read drops what is over the caps (and what this build
 * cannot read), so the store never holds more than 50 conversations or anything older than 90 days after a read or a save.
 */
export function createChatStore({backend=idbBackend(),now=()=>Date.now(),account=accountHere}={}){
 // One write at a time, across tabs too, so a turn saved while another device's turns are merged in is not overwritten.
 let last=Promise.resolve();
 const alone=fn=>{const p=last.then(()=>locked(fn));last=p.catch(()=>{});return p;};
 const prune=async()=>{
  const rows=await backend.getAll(),good=[];
  for(const raw of rows){const r=readRecord(raw);if(r)good.push(r);else if(raw?.id!==undefined)await backend.remove(raw.id);}
  const keep=new Set(keepable(good,now()).map(r=>r.id));
  for(const r of good)if(!keep.has(r.id))await backend.remove(r.id);
  return good.filter(r=>keep.has(r.id)).sort((a,b)=>b.updatedAt-a.updatedAt);
 };
 const visible=async()=>{const rows=await prune(),me=await account();return me?rows.filter(r=>!r.owner||r.owner===me):rows;};
 return {
  /** Newest first, each with id, title and updatedAt only. */
  async list(){return (await visible()).map(({id,title,updatedAt})=>({id,title,updatedAt}));},
  async latest(){return (await visible())[0]||null;},
  async load(id){return (await visible()).find(r=>r.id===id)||null;},
  /** Writes one conversation after a completed turn (`owner`: whose question it was, when the account may have changed since): its displayed turns and what a reopened chat needs to continue. */
  save:({id,turns,history,memory,held,createdAt,owner:whose})=>alone(async()=>{
   if(!isId(id))throw Error('invalid_chat');
   const clean=cleanTurns(turns);if(!clean.length)throw Error('invalid_chat');
   const old=(await backend.getAll()).find(r=>r.id===id),mine=whose??await account(),owner=old?.owner??mine;
   if(mine&&owner!==mine)throw Error('other_account');
   const record={schema:SCHEMA,id,title:titleOf(clean),createdAt:old?.createdAt??createdAt??now(),updatedAt:now(),turns:clean,history:Array.isArray(history)?history:[],memory:memory||{},...(held!==undefined?{held}:{}),...(owner?{owner}:{})};
   if(!readRecord(record))throw Error('invalid_chat');
   await backend.put(record);await prune();return id;
  }),
  remove:id=>alone(()=>backend.remove(id)),
  clear:()=>alone(()=>backend.clear()),
  /** Every conversation in full, newest first: what sync compares with the server copy. */
  records:()=>alone(prune),
  /** Gives a conversation made signed out to the account that now syncs it. */
  own:(id,owner)=>alone(async()=>{const r=(await backend.getAll()).find(x=>x.id===id);if(r&&!r.owner)await backend.put({...r,owner});}),
  /** Removes a conversation in favour of a new one: `pick(record)` answers what goes on under `newId`, or null for nothing. Answers {record} or null when there was none. */
  replace:(id,newId,pick)=>alone(async()=>{
   const old=readRecord((await backend.getAll()).find(r=>r.id===id));if(!old)return null;
   const next=await pick(old),record=next&&readRecord({schema:SCHEMA,id:newId,title:titleOf(next.turns),...next});
   if(record)await backend.put(record);
   await backend.remove(id);return {record:record||null};
  }),
  /** Rewrites one conversation: `change(record or null)` answers the new record, or null to leave it. True when written and kept. */
  merge:(id,change)=>alone(async()=>{
   const old=readRecord((await backend.getAll()).find(r=>r.id===id)),next=await change(old);
   if(!next)return false;
   const record={schema:SCHEMA,id,title:titleOf(next.turns),...next};
   if(!readRecord(record))return false;
   await backend.put(record);return (await prune()).some(r=>r.id===id);
  }),
 };
}
let shared=null;
/** The one store of this page, on IndexedDB. */
export const chatStore=()=>shared||(shared=createChatStore());
/** Chat history is a convenience: a store that cannot be read or written (private mode, blocked storage) never breaks the chat. */
export const quietly=async(fn,fallback=null)=>{try{return await fn()}catch{return fallback}};
