// Syncs the assistant's chat history between the user's devices, end-to-end encrypted (stl00/Cardybara#1227). Opt-in and
// separate from wallet sync. The device's own store (chatStore.js) stays what the screens read: this module sends its
// finished turns as ciphertext, one row per turn and never the whole history, and merges other devices' turns into it.
//
// Two devices that both added to a conversation keep both turns, in the order the server numbered them. A turn is known by a
// keyed id of its text (chatCrypto.js turnId), so nothing has to be added to the stored records and a retry stores nothing
// twice. State is device-only, in its own IndexedDB database: the two derived keys (not extractable), the key's id, the last
// number pulled, which turns the server has, and deletions still to send.
import {chatStore,keepable,MAX_TURNS_SAVED,cleanTurns} from './chatStore.js';
import {trimHistory} from './cloudProtocol.js';
import {ACCOUNT_SESSION_KEY,hashAccount} from './walletSync.js';
import {newChatKey,newRecoveryCode,readRecoveryCode,wrapKey,unwrapKey,deviceKeys,turnId,sealTurn,openTurn,passkeySecret} from './chatCrypto.js';

export const DB='cardybara-chat-sync';
const STORE='state',KEY='state',DELETES='deletes';
// Within the gateway's caps (gateway/src/chats.js): items per request, and its 256 KB body limit.
const PUT_ITEMS=40,PUT_CHARS=200000,ITEM_CHARS=128*1024;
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
async function withIds(exchanges,keys,conversationId){
 const seen=new Map(),out=[];
 for(const e of exchanges){
  const [q,a]=e.turns.map(t=>t.content),k=JSON.stringify([q,a]),nth=seen.get(k)||0;seen.set(k,nth+1);
  out.push({...e,id:await turnId(keys,conversationId,q,a,nth)});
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
/** A decrypted payload as an exchange, null when it is not one, or 'newer' when a later version wrote it. */
function readPayload(id,p){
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
 * The sync of one page. Every call answers `{ok:true,...}` or `{ok:false,code}` and never throws. `onChange` listeners get
 * {changed, removed} (conversation ids) after another device's changes were merged in, and {} when the status changed.
 */
export function createChatSync({gateway,storage=globalThis.localStorage,store=chatStore(),state=idbState(),fetchFn=(...a)=>globalThis.fetch(...a),now=()=>Date.now(),credentials=globalThis.navigator?.credentials}){
 const listeners=new Set(),tell=(detail={})=>{for(const f of listeners)f(detail);};
 // The unwrapped key, only between turning sync on and closing that screen: to add a passkey without asking for the code again.
 let fresh=null,last=Promise.resolve(),running=null,again=false,error=null;
 // The state has one writer at a time; across tabs the browser's own lock says so.
 const alone=fn=>{const locked=()=>globalThis.navigator?.locks&&typeof indexedDB!=='undefined'?navigator.locks.request(DB,fn):fn();const p=last.then(locked);last=p.catch(()=>{});return p;};
 const session=()=>{try{const v=JSON.parse(storage.getItem(ACCOUNT_SESSION_KEY));return typeof v?.token==='string'&&v.token?v:null;}catch{return null}};
 const fail=code=>Object.assign(Error(code),{code});
 async function call(method,path,body){
  const s=session();if(!s)throw fail('unauthorized');
  let r;
  try{r=await fetchFn(gateway+'/v2/account/chats'+path,{method,headers:{Authorization:'Bearer '+s.token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer'});}
  catch{throw fail('offline');}
  let data=null;try{data=await r.json();}catch{/* an empty body */}
  if(r.ok)return data||{};
  const code=data?.error?.code;
  throw fail(['unauthorized','chat_key_changed','chat_key_exists','chat_full'].includes(code)?code:r.status===429?'busy':r.status===404||r.status===503?'unavailable':'error');
 }
 const answer=async fn=>{try{return {ok:true,...(await fn())};}catch(e){return {ok:false,code:e.code||(['wrong_secret','cancelled','prf_unsupported'].includes(e.message)?e.message:'error')};}};
 const forget=async()=>{fresh=null;error=null;await state.clear();};
 /** This account's state, or null. Signing out, or in to another account, ends chat sync on this device; an expired session only pauses it. */
 async function current(){
  const st=await state.get(KEY);if(!st)return null;
  const s=session();
  if(!s||st.account!==await hashAccount(s.email)){await forget();return null;}
  return st;
 }
 /** The same without touching anything, so a screen need not wait for a running round. */
 async function peek(){const st=await state.get(KEY),s=session();return st&&s&&st.account===await hashAccount(s.email)?st:null;}
 const save=st=>state.put(KEY,st);
 const start=async(keyId,raw)=>{
  const account=await hashAccount(session()?.email);if(!account)throw fail('unauthorized');
  await alone(async()=>{await state.clear();await save({account,keyId,keys:await deviceKeys(raw),cursor:0,known:{},syncedAt:null});});
  fresh={keyId,raw};error=null;
 };
 const queued=async()=>(await state.get(DELETES))||{all:false,ids:[]};

 async function sendDeletes(st){
  const d=await queued();
  if(d.all)await call('POST','/delete',{keyId:st.keyId,all:true});
  else for(let i=0;i<d.ids.length;i+=50)await call('POST','/delete',{keyId:st.keyId,conversationIds:d.ids.slice(i,i+50)});
  if(d.all||d.ids.length)await state.put(DELETES,{all:false,ids:[]});
 }
 async function pull(st,out){
  for(let more=true;more;){
   const page=await call('GET',`?key=${st.keyId}&since=${st.cursor}`),byChat=new Map();
   for(const item of page.items){
    const id=item.conversationId;
    if(item.deleted){byChat.delete(id);delete st.known[id];if(await store.load(id)){await store.remove(id);out.removed.add(id);}out.changed.delete(id);continue;}
    const opened=await openTurn(st.keys,st.keyId,item);if(!opened)continue;
    const e=readPayload(item.turnId,opened);
    // A later version wrote it: stop here without moving on, and take it after the reload.
    if(e==='newer')throw fail('newer');
    if(!e)continue;
    (st.known[id]??={})[e.id]=item.seq;
    if(!byChat.has(id))byChat.set(id,[]);byChat.get(id).push(e);
   }
   for(const [id,entries] of byChat){
    const wrote=await store.merge(id,async old=>mergeExchanges(old,old?await withIds(exchangesOf(old),st.keys,id):[],entries,st.known[id]));
    if(wrote)out.changed.add(id);
   }
   more=page.more&&page.cursor>st.cursor;st.cursor=page.cursor;await save(st);
  }
 }
 async function push(st,out){
  const items=[];
  for(const rec of keepable(await store.records(),now())){
   const all=await withIds(exchangesOf(rec),st.keys,rec.id);
   for(const e of all){
    if(st.known[rec.id]?.[e.id])continue;
    // The assistant's state is a snapshot after the newest turn; the earlier ones go without it.
    const full={v:PAYLOAD,at:rec.updatedAt,createdAt:rec.createdAt,turns:e.turns,...(e.messages?{messages:e.messages}:{}),...(e.held!==undefined?{held:e.held}:{}),...(e===all.at(-1)?{memory:rec.memory}:{})};
    let sealed=await sealTurn(st.keys,st.keyId,rec.id,e.id,full);
    // Too large to store whole: the words go without what was drawn beside them.
    if(sealed.data.length>ITEM_CHARS){const {messages:_m,memory:_s,...rest}=full;sealed=await sealTurn(st.keys,st.keyId,rec.id,e.id,{...rest,turns:e.turns.map(({results:_r,...t})=>t)});}
    if(sealed.data.length<=ITEM_CHARS)items.push({conversationId:rec.id,turnId:e.id,...sealed,at:Math.floor(rec.updatedAt/1000)});
   }
  }
  while(items.length){
   const batch=[];let chars=0;
   while(items.length&&batch.length<PUT_ITEMS&&(!batch.length||chars+items[0].data.length+400<=PUT_CHARS)){chars+=items[0].data.length+400;batch.push(items.shift());}
   const r=await call('PUT','',{keyId:st.keyId,items:batch}),chat=new Map(batch.map(i=>[i.turnId,i.conversationId]));
   for(const {turnId:id,seq} of r.stored)(st.known[chat.get(id)]??={})[id]=seq;
   // Numbers that follow on from the last pull are all this device's own, so they need not come back.
   const seqs=r.stored.map(x=>x.seq).sort((a,b)=>a-b);
   if(seqs.length===batch.length&&seqs[0]===st.cursor+1&&seqs.at(-1)===st.cursor+seqs.length)st.cursor=seqs.at(-1);
   // Deleted on another device, or past the 50 newest.
   for(const id of r.deleted){delete st.known[id];await store.remove(id);out.removed.add(id);}
   await save(st);
  }
 }
 async function round(){
  const st=await current();if(!st)return {ok:false,code:'off'};
  const out={changed:new Set(),removed:new Set()};
  let result={ok:true};
  try{
   const records=await store.records(),mine=new Map(records.map(r=>[r.id,r]));
   for(const id of Object.keys(st.known))if(!mine.has(id))delete st.known[id];
   // A turn the server has but this device lost (another tab wrote over it): read everything again and merge it back.
   for(const [id,known] of Object.entries(st.known)){
    const rec=mine.get(id);if(rec.turns.length>=MAX_TURNS_SAVED)continue;
    const have=new Set((await withIds(exchangesOf(rec),st.keys,id)).map(e=>e.id));
    if(Object.keys(known).some(k=>!have.has(k))){st.cursor=0;st.known={};break;}
   }
   await sendDeletes(st);
   await pull(st,out);
   await push(st,out);
   st.syncedAt=now();await save(st);error=null;
  }catch(e){
   error=e.code||'error';result={ok:false,code:error};
   // The server copy was deleted or started again with a new key: this device's key is of no use. Its chats stay.
   if(error==='chat_key_changed'){await forget();error='replaced';}
  }
  tell({changed:[...out.changed],removed:[...out.removed]});
  return result;
 }
 const api={
  subscribe(f){listeners.add(f);return()=>listeners.delete(f);},
  /** {signedIn, on, syncedAt, error, canAddPasskey}: for the screens. */
  async status(){
   let st=null;try{st=await peek();}catch{/* storage unavailable: reads as off */}
   return {signedIn:!!session(),on:!!st,syncedAt:st?.syncedAt??null,error,canAddPasskey:!!st&&!!fresh};
  },
  /** One round: deletions out, other devices' changes in, new turns out. Calls during a round make one more after it. */
  sync(){
   if(running){again=true;return running;}
   running=(async()=>{let r;do{again=false;try{r=await alone(round);}catch{r={ok:false,code:'error'};}}while(again);return r;})().finally(()=>{running=null;});
   return running;
  },
  /** Whether the account already has an encrypted copy, and how it can be unlocked. */
  look:()=>answer(async()=>{const k=await call('GET','/key');return {exists:!!k.keyId,keyId:k.keyId,wraps:k.wraps,passkey:k.wraps.some(w=>w.id!=='code')};}),
  /** A new key and its recovery code, made here and not sent or kept until `turnOn`: the user saves the code first. */
  draft:()=>({code:newRecoveryCode(),...newChatKey()}),
  turnOn:({code,keyId,raw})=>answer(async()=>{
   await call('PUT','/key',{keyId,wrap:await wrapKey(raw,readRecoveryCode(code),keyId,'code')});
   await start(keyId,raw);tell();void api.sync();
  }),
  unlockWithCode:({keyId,wraps},text)=>answer(async()=>{
   const secret=readRecoveryCode(text),wrap=wraps.find(w=>w.id==='code');
   if(!secret||!wrap)throw Error('wrong_secret');
   await start(keyId,await unwrapKey(wrap,secret,keyId));tell();void api.sync();
  }),
  unlockWithPasskey:({keyId,wraps})=>answer(async()=>{
   const {id,secret}=await passkeySecret(wraps.filter(w=>w.id!=='code').map(w=>w.id),credentials);
   await start(keyId,await unwrapKey(wraps.find(w=>w.id===id),secret,keyId));tell();void api.sync();
  }),
  /** Right after turning sync on or unlocking: lets one of the account's passkeys (`ids`) unlock the chats too. */
  addPasskey:ids=>answer(async()=>{
   if(!fresh)throw fail('error');
   const {keyId,raw}=fresh,{id,secret}=await passkeySecret(ids,credentials);
   await call('POST','/key/passkey',{keyId,wrap:await wrapKey(raw,secret,keyId,id)});fresh=null;tell();
  }),
  /** The screen that turned sync on was closed: the unwrapped key leaves memory. */
  settle(){fresh=null;},
  /** Stops syncing on this device and forgets its key. Chats on this device stay. */
  turnOff:({deleteServerCopy=false}={})=>answer(async()=>{
   if(deleteServerCopy)await call('DELETE','');
   await alone(forget);tell();
  }),
  /** Deletes the server copy so a new recovery code can be made (the old one is lost). */
  startOver:()=>answer(async()=>{await call('DELETE','');await alone(forget);tell();}),
  /** The user deleted a conversation, or all of them, here: the other devices drop it too, once this device is online. */
  async removed(id){
   try{
    const on=await alone(async()=>{if(!await current())return false;const d=await queued();await state.put(DELETES,id===undefined?{all:true,ids:[]}:{...d,ids:[...new Set([...d.ids,id])]});return true;});
    if(on)await api.sync();
   }catch{/* storage unavailable: nothing was synced either */}
  },
  /** The assistant was turned off, which clears this device's chats: sync stops here, the server copy stays. */
  async assistantOff(){try{await alone(forget);tell();}catch{/* nothing stored */}},
 };
 return api;
}
