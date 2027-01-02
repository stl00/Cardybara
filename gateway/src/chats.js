// The server copy of the assistant's chat history, end-to-end encrypted (stl00/Cardybara#1227; docs/GATEWAY.md "Chat
// history"). Everything a user wrote or read arrives here as AES-GCM ciphertext made in the browser (src/chatCrypto.js); the
// key arrives only wrapped by the user's recovery code or a passkey, so nothing here can read a chat. What the server does see:
// random conversation ids, a keyed id per turn, sizes, times and how many there are.
//
// chat_keys has one row per account: the id of its chat key and `seq`, a counter that numbers every stored change. A device
// pulls what is above the last number it saw. Turns are only ever added; a deleted conversation becomes one tombstone row, so
// other devices drop it too and a late turn for it is refused. Every request names the key id it was made for: after "delete
// the server copy" and a fresh start, a device still on the old key is told so instead of mixing two keys.
import {AccountError,session,one,run,sec} from './accounts.js';

const fail=(code,extra)=>{throw new AccountError(code,extra);};
const plain=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const exact=(o,keys)=>plain(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const missingTable=e=>/no such table/i.test(String(e?.message||e));
export const CHAT_TABLES=['chat_keys','chat_wraps','chat_items'];
// The same caps as on the device (src/chatStore.js), plus what one account may store in all.
export const MAX_CONVERSATIONS=50;
export const MAX_AGE_SECONDS=90*86400;
export const MAX_ACCOUNT_BYTES=8*1024*1024;
export const MAX_ITEM_CHARS=128*1024;
export const MAX_ITEMS_PER_PUT=40;
export const PAGE_ITEMS=40;
const MAX_WRAPS=11;
export const PURGE_ROWS=500;
const isB64=(v,min,max)=>typeof v==='string'&&v.length>=min&&v.length<=max&&/^[A-Za-z0-9_-]+$/.test(v);
const isKeyId=v=>isB64(v,22,22);
const isConversation=v=>typeof v==='string'&&/^[A-Za-z0-9-]{8,64}$/.test(v);
const rows=async(env,sql,...args)=>(await env.DB.prepare(sql).bind(...args).all()).results;
const st=(env,sql,...args)=>env.DB.prepare(sql).bind(...args);

const keyRow=(env,userId)=>one(env.DB,'SELECT key_id, seq FROM chat_keys WHERE user_id = ?',userId);
/** The account's key row, or a refusal when the request was made for another key (or there is none any more). */
async function needKey(env,userId,keyId){
 if(!isKeyId(keyId))fail('bad_request');
 const key=await keyRow(env,userId);
 if(!key||key.key_id!==keyId)fail('chat_key_changed');
 return key;
}
/** `id` is 'code' for the recovery code, else the credential id of a passkey. */
function wrapOf(w){
 if(!exact(w,['id','salt','iv','data'])||!isB64(w.id,4,1024)||!isB64(w.salt,22,22)||!isB64(w.iv,16,16)||!isB64(w.data,64,64))fail('bad_request');
 return w;
}
const insertWrap=(env,userId,keyId,w)=>st(env,'INSERT OR REPLACE INTO chat_wraps (user_id, id, salt, iv, data) SELECT ?, ?, ?, ?, ? FROM chat_keys WHERE user_id = ? AND key_id = ?',userId,w.id,w.salt,w.iv,w.data,userId,keyId);

/** GET /v2/account/chats/key: the key's id and its wrapped copies, or keyId null when the account has no chat copy. */
export async function getKey({env,token,now,audit}){
 const {userId}=await session(env,token,sec(now),audit);
 const key=await keyRow(env,userId);
 return {status:200,body:key?{keyId:key.key_id,wraps:await rows(env,'SELECT id, salt, iv, data FROM chat_wraps WHERE user_id = ?',userId)}:{keyId:null,wraps:[]}};
}

/** PUT /v2/account/chats/key {keyId, wrap}: the first device's key, wrapped by the recovery code. Never replaces one. */
export async function createKey({env,body:b,token,now,audit}){
 const at=sec(now),{userId}=await session(env,token,at,audit);
 if(!exact(b,['keyId','wrap'])||!isKeyId(b.keyId)||wrapOf(b.wrap).id!=='code')fail('bad_request');
 await env.DB.batch([
  st(env,'INSERT OR IGNORE INTO chat_keys (user_id, key_id, seq, created_at) VALUES (?, ?, 0, ?)',userId,b.keyId,at),
  insertWrap(env,userId,b.keyId,b.wrap),
 ]);
 if((await keyRow(env,userId))?.key_id!==b.keyId)fail('chat_key_exists');
 return {status:200,body:{keyId:b.keyId}};
}

/** POST /v2/account/chats/key/passkey {keyId, wrap}: one more way to unwrap the same key, by a passkey of this account. */
export async function addPasskeyWrap({env,body:b,token,now,audit}){
 const {userId}=await session(env,token,sec(now),audit);
 if(!exact(b,['keyId','wrap']))fail('bad_request');
 const w=wrapOf(b.wrap);
 await needKey(env,userId,b.keyId);
 if(!(await one(env.DB,'SELECT id FROM passkeys WHERE id = ? AND user_id = ?',w.id,userId)))fail('bad_request');
 if((await rows(env,'SELECT id FROM chat_wraps WHERE user_id = ?',userId)).filter(r=>r.id!==w.id).length>=MAX_WRAPS)fail('bad_request');
 await insertWrap(env,userId,b.keyId,w).run();
 return {status:200,body:{status:'added'}};
}
/** A removed passkey no longer unlocks the chats. */
export async function forgetPasskeyWrap(env,userId,credentialId){
 try{await run(env.DB,'DELETE FROM chat_wraps WHERE user_id = ? AND id = ?',userId,credentialId);}catch(e){if(!missingTable(e))throw e;}
}

/** GET /v2/account/chats?key=&since=: the stored changes after `since`, oldest first, one page at a time. */
export async function listChanges({env,token,now,audit,url}){
 const {userId}=await session(env,token,sec(now),audit);
 const since=url.searchParams.get('since')||'0';
 if(!/^\d{1,15}$/.test(since))fail('bad_request');
 await needKey(env,userId,url.searchParams.get('key'));
 const found=await rows(env,'SELECT seq, conversation_id, turn_id, iv, data, size, deleted FROM chat_items WHERE user_id = ? AND seq > ? ORDER BY seq LIMIT ?',userId,Number(since),PAGE_ITEMS+1);
 const page=found.slice(0,PAGE_ITEMS);
 audit.size=page.reduce((n,r)=>n+r.size,0);
 return {status:200,body:{
  items:page.map(r=>r.deleted?{seq:r.seq,conversationId:r.conversation_id,deleted:true}:{seq:r.seq,conversationId:r.conversation_id,turnId:r.turn_id,iv:r.iv,data:r.data}),
  cursor:page.length?page.at(-1).seq:Number(since),more:found.length>PAGE_ITEMS}};
}

// Every change is set-based over json_each, so a request costs D1 a handful of statements however many rows it writes. The
// counter moves first; the rows then take its last `n` numbers.
const bump=(env,userId,keyId,n)=>st(env,'UPDATE chat_keys SET seq = seq + ? WHERE user_id = ? AND key_id = ?',n,userId,keyId);
/** Statements that turn conversations into tombstones, each with its own number. */
const bury=(env,userId,keyId,ids,at)=>[
 bump(env,userId,keyId,ids.length),
 st(env,'DELETE FROM chat_items WHERE user_id = ? AND conversation_id IN (SELECT value FROM json_each(?)) AND EXISTS (SELECT 1 FROM chat_keys WHERE user_id = ? AND key_id = ?)',userId,JSON.stringify(ids),userId,keyId),
 st(env,"INSERT INTO chat_items (user_id, conversation_id, turn_id, seq, iv, data, size, updated_at, deleted) SELECT k.user_id, j.value, '', k.seq - ? + 1 + j.key, '', '', 0, ?, 1 FROM chat_keys k, json_each(?) j WHERE k.user_id = ? AND k.key_id = ?",ids.length,at,JSON.stringify(ids),userId,keyId),
];

/**
 * PUT /v2/account/chats {keyId, items}: adds finished turns. A turn already stored is left as it is, so a retry is safe; a
 * turn of a deleted conversation is not stored and its conversation is named in `deleted`. `at` (seconds) is when the turn
 * was last used, for the 50-conversation and 90-day caps only.
 */
export async function putTurns({env,body:b,token,now,audit}){
 const at=sec(now),{userId}=await session(env,token,at,audit);
 if(!exact(b,['keyId','items'])||!Array.isArray(b.items)||!b.items.length||b.items.length>MAX_ITEMS_PER_PUT)fail('bad_request');
 for(const i of b.items)if(!exact(i,['conversationId','turnId','iv','data','at'])||!isConversation(i.conversationId)||!isB64(i.turnId,43,43)||!isB64(i.iv,16,16)||!isB64(i.data,22,MAX_ITEM_CHARS)||!Number.isInteger(i.at)||i.at<0)fail('bad_request');
 await needKey(env,userId,b.keyId);
 const size=b.items.reduce((n,i)=>n+i.data.length,0);audit.size=size;
 if((await one(env.DB,'SELECT COALESCE(SUM(size), 0) AS n FROM chat_items WHERE user_id = ?',userId)).n+size>MAX_ACCOUNT_BYTES)fail('chat_full');
 await env.DB.batch([
  bump(env,userId,b.keyId,b.items.length),
  st(env,"INSERT OR IGNORE INTO chat_items (user_id, conversation_id, turn_id, seq, iv, data, size, updated_at, deleted) SELECT k.user_id, j.value ->> 'conversationId', j.value ->> 'turnId', k.seq - ? + 1 + j.key, j.value ->> 'iv', j.value ->> 'data', length(j.value ->> 'data'), min(j.value ->> 'at', ?), 0 FROM chat_keys k, json_each(?) j WHERE k.user_id = ? AND k.key_id = ? AND NOT EXISTS (SELECT 1 FROM chat_items d WHERE d.user_id = k.user_id AND d.conversation_id = j.value ->> 'conversationId' AND d.deleted = 1)",
   b.items.length,at,JSON.stringify(b.items),userId,b.keyId),
 ]);
 const over=await rows(env,'SELECT conversation_id FROM chat_items WHERE user_id = ? AND deleted = 0 GROUP BY conversation_id ORDER BY MAX(updated_at) DESC, conversation_id LIMIT -1 OFFSET ?',userId,MAX_CONVERSATIONS);
 if(over.length)await env.DB.batch(bury(env,userId,b.keyId,over.map(r=>r.conversation_id),at));
 const kept=new Map((await rows(env,"SELECT turn_id, seq FROM chat_items WHERE user_id = ? AND deleted = 0 AND turn_id IN (SELECT value ->> 'turnId' FROM json_each(?))",userId,JSON.stringify(b.items.map(i=>({turnId:i.turnId}))))).map(r=>[r.turn_id,r.seq]));
 const stored=b.items.filter(i=>kept.has(i.turnId)).map(i=>({turnId:i.turnId,seq:kept.get(i.turnId)})),deleted=new Set(b.items.filter(i=>!kept.has(i.turnId)).map(i=>i.conversationId));
 return {status:200,body:{stored,deleted:[...deleted]}};
}

/** POST /v2/account/chats/delete {keyId, conversationIds} or {keyId, all:true}: the ciphertext goes at once, a tombstone stays for the other devices. */
export async function deleteConversations({env,body:b,token,now,audit}){
 const at=sec(now),{userId}=await session(env,token,at,audit);
 const all=exact(b,['keyId','all'])&&b.all===true;
 if(!all&&!(exact(b,['keyId','conversationIds'])&&Array.isArray(b.conversationIds)&&b.conversationIds.length&&b.conversationIds.length<=MAX_CONVERSATIONS&&b.conversationIds.every(isConversation)))fail('bad_request');
 await needKey(env,userId,b.keyId);
 const live=(await rows(env,'SELECT DISTINCT conversation_id FROM chat_items WHERE user_id = ? AND deleted = 0',userId)).map(r=>r.conversation_id);
 const ids=live.filter(id=>all||b.conversationIds.includes(id));
 if(ids.length)await env.DB.batch(bury(env,userId,b.keyId,ids,at));
 return {status:200,body:{deleted:ids.length}};
}

/** Removes the whole server copy: ciphertext, tombstones and the wrapped key. Tolerates a database without these tables. */
export async function deleteUserChats(env,userId){
 try{await env.DB.batch(['chat_items','chat_wraps','chat_keys'].map(t=>st(env,`DELETE FROM ${t} WHERE user_id = ?`,userId)));}catch(e){if(!missingTable(e))throw e;}
}
/** DELETE /v2/account/chats: "delete the server copy". Chats on the user's devices are not touched. */
export async function deleteCopy({env,token,now,audit}){
 const {userId}=await session(env,token,sec(now),audit);
 await deleteUserChats(env,userId);
 return {status:200,body:{status:'deleted'}};
}

/** For the account export: how much is stored. The content cannot be read here; the user's own devices can. */
export async function chatSummary(env,userId){
 try{
  const key=await keyRow(env,userId);if(!key)return null;
  const r=await one(env.DB,'SELECT COUNT(*) AS turns, COUNT(DISTINCT conversation_id) AS conversations, COALESCE(SUM(size), 0) AS bytes FROM chat_items WHERE user_id = ? AND deleted = 0',userId);
  return {conversations:r.conversations,turns:r.turns,bytes:r.bytes,content:'stored end-to-end encrypted (the server cannot read it)'};
 }catch(e){if(missingTable(e))return null;throw e;}
}

/** Hourly (worker.js): drops conversations nothing was added to for 90 days, and tombstones as old. Logs a count only. */
export async function purgeChats(env,{now=Date.now,log=l=>console.log(l)}={}){
 if(!env?.DB||typeof env.DB.prepare!=='function')return {skipped:true};
 const before=sec(now())-MAX_AGE_SECONDS,counts={};
 try{
  const r=await env.DB.prepare('DELETE FROM chat_items WHERE rowid IN (SELECT i.rowid FROM chat_items i WHERE i.updated_at <= ? AND NOT EXISTS (SELECT 1 FROM chat_items j WHERE j.user_id = i.user_id AND j.conversation_id = i.conversation_id AND j.updated_at > ?) LIMIT ?)').bind(before,before,PURGE_ROWS).run();
  counts.chat_items=Number(r?.meta?.changes)||0;
 }catch{counts.chat_items='failed';}
 log(JSON.stringify({purge_chats:counts}));
 return counts;
}
