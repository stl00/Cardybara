// The assistant's chat history follows the account (stl00/Cardybara#1227): signed in with sync on, a device sends its finished
// turns, one row per turn and never the whole history, and merges other devices' turns into its own store (chatStore.js),
// which stays what the screens read. One switch for wallet and chats (walletSync.js); like the wallet copy, the server's copy
// is readable there, not end-to-end encrypted (owner decision 2027-01-01).
//
// Two devices that both added to a conversation keep both turns, in the order the server numbered them. A turn is known by a
// hash of its text, so nothing has to be added to the stored records and a retry stores nothing twice. State is device-only,
// in its own IndexedDB database: whose chats these are, the last number pulled, which turns the server has, and deletions
// still to send. It outlives a sign-out, so chats synced with one account are never sent to the next one.
import {chatStore,keepable,MAX_TURNS_SAVED,cleanTurns} from './chatStore.js';
import {trimHistory} from './cloudProtocol.js';
import {ACCOUNT_SESSION_KEY,hashAccount,readSyncState} from './walletSync.js';

export const DB='cardybara-chat-sync';
const STORE='state',KEY='state',DELETES='deletes';
// Within the gateway's caps (gateway/src/chats.js): items per request, its 256 KB body limit and 128 KB a turn, in bytes.
const PUT_ITEMS=40,PUT_BYTES=250000,ITEM_BYTES=128*1024,BODY_ITEM_BYTES=240000;
const bytes=s=>new TextEncoder().encode(s).length;
const PAYLOAD=1;

/** The IndexedDB backend: get / put / clear. Tests pass an in-memory one. */
export function idbState(){
 const run=(mode,action)=>new Promise((resolve,reject)=>{
  if(typeof indexedDB==='undefined'){reject(Error('storage_unavailable'));return;}
  const r=indexedDB.open(DB,1);
  r.onupgradeneeded=()=>r.result.createObjectStore(STORE);
  r.onerror=()=>reject(r.error);r.onblocked=()=>reject(Error('storage_blocked'));
  r.onsuccess=()=>{const db=r.result,tx=db.transaction(STORE,mode);let q;
   tx.oncomplete=()=>{db.close();resolve(q?.result)};tx.onerror=tx.onabort=()=>{db.close();reject(tx.error||Error('storage_failed'))};
   q=action(tx.objectStore(STORE));};
 });
 return {get:key=>run('readonly',s=>s.get(key)),put:(key,value)=>run('readwrite',s=>s.put(value,key)),clear:()=>run('readwrite',s=>s.clear())};
}
export const memoryState=()=>{const m=new Map();return {get:async k=>m.get(k),put:async(k,v)=>{m.set(k,v)},clear:async()=>{m.clear()}};};

/** A stored record as finished exchanges: question, answer, and the model messages of that exchange when they are still in `history`. */
export function exchangesOf(record){
 const out=[];
 for(let i=0;i+1<record.turns.length;i++)if(record.turns[i].role==='user'&&record.turns[i+1].role==='assistant'){out.push({turns:[record.turns[i],record.turns[i+1]],messages:null});i++;}
 // `history` is a trimmed tail, so its exchanges are matched from the end and checked against the question.
 const groups=[];for(const m of record.history)if(m.role==='user')groups.push([m]);else groups.at(-1)?.push(m);
 for(let i=1;i<=Math.min(out.length,groups.length);i++){
  const e=out.at(-i),g=groups.at(-i);
  if(g[0].content!==e.turns[0].content.slice(0,4000))break;
  e.messages=g;e.held=record.held;
 }
 return out;
}
/** The id of a finished turn: the same conversation, question and answer (and how many times it came before) give the same id on every device. */
export async function turnId(conversationId,question,answer,nth){
 const d=new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([conversationId,question,answer,nth]))));
 return btoa(String.fromCharCode(...d)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
async function withIds(exchanges,conversationId){
 const seen=new Map(),out=[];
 for(const e of exchanges){
  const [q,a]=e.turns.map(t=>t.content),k=JSON.stringify([q,a]),nth=seen.get(k)||0;seen.set(k,nth+1);
  out.push({...e,id:await turnId(conversationId,q,a,nth)});
 }
 return out;
}
/** The model's context for a merged conversation: the newest run of exchanges made with the same cards. */
function contextOf(exchanges){
 const last=exchanges.at(-1),run=[];
 for(const e of [...exchanges].reverse()){if(!e.messages||e.held!==last.held)break;run.unshift(...e.messages);}
 const history=trimHistory(run);while(history.length&&history[0].role!=='user')history.shift();
 return history;
}
/** Exchanges merged in the server's order; what the server does not have yet keeps its place at the end. */
export function mergeExchanges(record,local,remote,known){
 const have=new Set(local.map(e=>e.id)),added=remote.filter(e=>!have.has(e.id));
 const all=[...local,...added].map((e,i)=>({e,i,seq:known[e.id]??Infinity})).sort((a,b)=>a.seq===b.seq?a.i-b.i:a.seq-b.seq).map(x=>x.e);
 if(!added.length&&all.every((e,i)=>e===local[i]))return null;
 const last=all.at(-1),createdAt=Math.min(...[record?.createdAt,...added.map(e=>e.createdAt)].filter(Number.isFinite));
 const held=last.held??(have.has(last.id)?record?.held:undefined);
 return {createdAt,updatedAt:Math.max(record?.updatedAt||0,...added.map(e=>e.at)),turns:cleanTurns(all.flatMap(e=>e.turns)),history:contextOf(all),
  memory:(have.has(last.id)&&record?record.memory:last.memory)||{},...(held!==undefined?{held}:{})};
}
/** A stored turn as an exchange, null when it is not one, or 'newer' when a later version wrote it. */
function readPayload(id,data){
 let p;try{p=JSON.parse(data);}catch{return null;}
 if(Number.isInteger(p?.v)&&p.v>PAYLOAD)return 'newer';
 try{
  if(p?.v!==PAYLOAD||!Number.isFinite(p.at)||!Number.isFinite(p.createdAt))return null;
  const turns=cleanTurns(p.turns);
  if(turns.length!==2||turns[0].role!=='user'||turns[1].role!=='assistant')return null;
  const messages=trimHistory(p.messages);
  return {id,at:p.at,createdAt:p.createdAt,turns,messages:messages[0]?.role==='user'?messages:null,memory:p.memory&&typeof p.memory==='object'?p.memory:undefined,held:typeof p.held==='string'?p.held:undefined};
 }catch{return null;}
}

/**
 * The sync of one page. Calls never throw. `onChange` listeners get {changed, removed} (conversation ids) after another
 * device's changes were merged in, both empty when a round only changed the status.
 */
export function createChatSync({gateway,storage=globalThis.localStorage,store=chatStore(),state=idbState(),fetchFn=(...a)=>globalThis.fetch(...a),now=()=>Date.now()}){
 const listeners=new Set(),tell=detail=>{for(const f of listeners)f(detail);};
 let last=Promise.resolve(),running=null,again=false,error=null;
 // The state has one writer at a time; across tabs the browser's own lock says so.
 const alone=fn=>{const locked=()=>globalThis.navigator?.locks&&typeof indexedDB!=='undefined'?navigator.locks.request(DB,fn):fn();const p=last.then(locked);last=p.catch(()=>{});return p;};
 /** The signed-in session while the account's sync switch is on, else null. */
 const session=()=>{try{const v=JSON.parse(storage.getItem(ACCOUNT_SESSION_KEY));return typeof v?.token==='string'&&v.token&&readSyncState(storage).on?v:null;}catch{return null}};
 const fail=code=>Object.assign(Error(code),{code});
 const save=st=>state.put(KEY,st);
 const queued=async()=>(await state.get(DELETES))||{all:false,ids:[]};
 /** This account's state, made on first use, or null while signed out or with sync off (nothing is forgotten then). */
 async function current(){
  const s=session(),account=s&&await hashAccount(s.email);if(!account)return null;
  const st=await state.get(KEY);
  if(st?.account===account)return {...st,token:s.token};
  // Another account was here: every chat already on the device counts as that account's and is not sent to this one.
  const owners={...st?.owners};
  if(st){for(const r of await store.records())owners[r.id]??=st.account;await state.put(DELETES,{all:false,ids:[]});}
  const fresh={account,copy:null,cursor:0,known:{},owners};
  await save(fresh);return {...fresh,token:s.token};
 }
 // The token of this round's own account, so a round cut by another sign-in cannot write to that account.
 const keep=({token:_t,...st})=>save(st);
 async function call(st,method,path,body){
  if(session()?.token!==st.token)throw fail('unauthorized');
  let r;
  try{r=await fetchFn(gateway+'/v2/account/chats'+path,{method,headers:{Authorization:'Bearer '+st.token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer'});}
  catch{throw fail('offline');}
  let data=null;try{data=await r.json();}catch{/* an empty body */}
  if(r.ok)return data||{};
  const code=data?.error?.code;
  throw fail(['unauthorized','chat_full'].includes(code)?code:r.status===429?'busy':r.status===404||r.status===503?'unavailable':'error');
 }

 async function sendDeletes(st){
  const d=await queued();
  if(d.all)await call(st,'POST','/delete',{all:true});
  else for(let i=0;i<d.ids.length;i+=50)await call(st,'POST','/delete',{conversationIds:d.ids.slice(i,i+50)});
  if(d.all||d.ids.length)await state.put(DELETES,{all:false,ids:[]});
 }
 async function pull(st,out){
  for(let more=true;more;){
   const page=await call(st,'GET',`?since=${st.cursor}`),byChat=new Map();
   // Not the copy this device knew (the account was deleted and made again): what it remembers about it is void.
   if(page.copy!==st.copy){const first=st.copy===null&&st.cursor===0;st.copy=page.copy;st.cursor=0;st.known={};await keep(st);if(!first)continue;}
   for(const item of page.items){
    const id=item.conversationId;
    if(item.deleted){byChat.delete(id);delete st.known[id];if(await store.load(id)){await store.remove(id);out.removed.add(id);}out.changed.delete(id);continue;}
    const e=readPayload(item.turnId,item.data);
    // A later version wrote it: stop here without moving on, and take it after the reload.
    if(e==='newer')throw fail('newer');
    if(!e)continue;
    (st.known[id]??={})[e.id]=item.seq;
    if(!byChat.has(id))byChat.set(id,[]);byChat.get(id).push(e);
   }
   for(const [id,entries] of byChat){
    const wrote=await store.merge(id,async old=>mergeExchanges(old,old?await withIds(exchangesOf(old),id):[],entries,st.known[id]));
    if(wrote)out.changed.add(id);
    // Past this device's own caps: not kept here, so not expected here either.
    else if(!await store.load(id))delete st.known[id];
   }
   more=page.more&&page.cursor>st.cursor;st.cursor=page.cursor;await keep(st);
  }
 }
 async function push(st,out){
  const items=[];
  for(const rec of keepable(await store.records(),now())){
   if(st.owners[rec.id]&&st.owners[rec.id]!==st.account)continue;
   const all=await withIds(exchangesOf(rec),rec.id);
   for(const e of all){
    if(st.known[rec.id]?.[e.id])continue;
    // The assistant's state is a snapshot after the newest turn; the earlier ones go without it.
    const full={v:PAYLOAD,at:rec.updatedAt,createdAt:rec.createdAt,turns:e.turns,...(e.messages?{messages:e.messages}:{}),...(e.held!==undefined?{held:e.held}:{}),...(e===all.at(-1)?{memory:rec.memory}:{})};
    const itemOf=payload=>{const item={conversationId:rec.id,turnId:e.id,data:JSON.stringify(payload),at:Math.floor(rec.updatedAt/1000)};return {item,size:bytes(JSON.stringify(item))+1,fits:bytes(item.data)<=ITEM_BYTES};};
    let one=itemOf(full);
    // Too large to store whole: the words go without what was drawn beside them.
    if(!one.fits||one.size>BODY_ITEM_BYTES){const {messages:_m,memory:_s,...rest}=full;one=itemOf({...rest,turns:e.turns.map(({results:_r,...t})=>t)});}
    if(one.fits&&one.size<=BODY_ITEM_BYTES)items.push(one);
   }
  }
  while(items.length){
   const batch=[];let size=0;
   while(items.length&&batch.length<PUT_ITEMS&&(!batch.length||size+items[0].size<=PUT_BYTES)){size+=items[0].size;batch.push(items.shift().item);}
   const r=await call(st,'PUT','',{items:batch}),chat=new Map(batch.map(i=>[i.turnId,i.conversationId]));
   for(const {turnId:id,seq} of r.stored)(st.known[chat.get(id)]??={})[id]=seq;
   // Numbers that follow on from the last pull are all this device's own, so they need not come back.
   const seqs=r.stored.map(x=>x.seq).sort((a,b)=>a-b);
   if(seqs.length===batch.length&&seqs[0]===st.cursor+1&&seqs.at(-1)===st.cursor+seqs.length)st.cursor=seqs.at(-1);
   // Deleted on another device, or past the 50 newest.
   for(const id of r.deleted){delete st.known[id];await store.remove(id);out.removed.add(id);}
   await keep(st);
  }
 }
 async function round(){
  const st=await current();if(!st){error=null;return {ok:false,code:'off'};}
  const out={changed:new Set(),removed:new Set()};
  let result={ok:true};
  try{
   await sendDeletes(st);
   // A turn the server has but this device lost (another tab wrote over it, or it was deleted here while signed out): read
   // everything again and merge it back.
   const mine=new Map((await store.records()).map(r=>[r.id,r]));
   for(const [id,known] of Object.entries(st.known)){
    const rec=mine.get(id);if(rec?.turns.length>=MAX_TURNS_SAVED)continue;
    const have=new Set(rec?(await withIds(exchangesOf(rec),id)).map(e=>e.id):[]);
    if(Object.keys(known).some(k=>!have.has(k))){st.cursor=0;st.known={};break;}
   }
   await pull(st,out);
   await push(st,out);
   error=null;
  }catch(e){error=e.code||'error';result={ok:false,code:error};}
  tell({changed:[...out.changed],removed:[...out.removed]});
  return result;
 }
 const api={
  subscribe(f){listeners.add(f);return()=>listeners.delete(f);},
  /** {on, error}: for the screens. */
  status:()=>({on:!!session(),error:session()?error:null}),
  /** One round: deletions out, other devices' changes in, new turns out. Calls during a round make one more after it. */
  sync(){
   if(running){again=true;return running;}
   running=(async()=>{let r;do{again=false;try{r=await alone(round);}catch{r={ok:false,code:'error'};}}while(again);return r;})().finally(()=>{running=null;});
   return running;
  },
  /** The user deleted a conversation, or all of them, here: the other devices drop it too, once this device is online. */
  async removed(id){
   try{
    const on=await alone(async()=>{
     const st=await current();if(!st)return false;
     const d=await queued();await state.put(DELETES,id===undefined?{all:true,ids:[]}:{...d,ids:[...new Set([...d.ids,id])]});
     // Deleted on purpose, so the next round does not take it for lost and read everything again.
     if(id===undefined)st.known={};else delete st.known[id];
     await keep(st);return true;
    });
    if(on)await api.sync();
   }catch{/* storage unavailable: nothing was synced either */}
  },
  /** The assistant was turned off, which clears this device's chats. The account's copy stays and comes back when it is turned on again. */
  async assistantOff(){try{await alone(async()=>{await store.clear();const st=await state.get(KEY);if(st)await save({...st,cursor:0,known:{},owners:{}});});}catch{/* nothing stored */}},
 };
 return api;
}
