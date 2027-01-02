// The account's copy of the assistant's chat history (stl00/Cardybara#1227; docs/GATEWAY.md "Chat history"). Like the wallet
// copy it follows the account and is readable here, not end-to-end encrypted (owner decision 2027-01-01); like the wallet
// copy, its content never reaches a log line or a metric.
//
// chat_state has one row per account: `seq`, a counter that numbers every stored change, and the id of this copy. A device
// pulls what is above the last number it saw, and starts over when the copy's id is not the one it knew. Turns are only ever
// added; a deleted conversation becomes one tombstone row, so other devices drop it too and a late turn for it is refused.
import {AccountError,session,one,sec} from './accounts.js';

const fail=(code,extra)=>{throw new AccountError(code,extra);};
const plain=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const exact=(o,keys)=>plain(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const missingTable=e=>/no such table/i.test(String(e?.message||e));
export const CHAT_TABLES=['chat_state','chat_items'];
// The same caps as on the device (src/chatStore.js), plus what one account may store in all.
export const MAX_CONVERSATIONS=50;
export const MAX_AGE_SECONDS=90*86400;
export const MAX_ACCOUNT_BYTES=8*1024*1024;
export const MAX_ITEM_BYTES=128*1024;
export const MAX_ITEMS_PER_PUT=40;
export const PAGE_ITEMS=40;
export const PURGE_ROWS=500;
const bytes=s=>new TextEncoder().encode(s).length;
const isTurn=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{43}$/.test(v);
const isConversation=v=>typeof v==='string'&&/^[A-Za-z0-9-]{8,64}$/.test(v);
const isData=v=>{if(typeof v!=='string'||bytes(v)>MAX_ITEM_BYTES)return false;try{return plain(JSON.parse(v));}catch{return false;}};
const rows=async(env,sql,...args)=>(await env.DB.prepare(sql).bind(...args).all()).results;
const st=(env,sql,...args)=>env.DB.prepare(sql).bind(...args);
/** Makes the account's row if it has none; nothing when the account was deleted meanwhile. */
const ensure=(env,userId)=>st(env,'INSERT OR IGNORE INTO chat_state (user_id, copy_id, seq) SELECT id, ?, 0 FROM users WHERE id = ?',crypto.randomUUID(),userId);

/** GET /v2/account/chats?since=: the stored changes after `since`, oldest first, one page at a time. */
export async function listChanges({env,token,now,audit,url}){
 const {userId}=await session(env,token,sec(now),audit);
 const since=url.searchParams.get('since')||'0';
 if(!/^\d{1,15}$/.test(since))fail('bad_request');
 await ensure(env,userId).run();
 const state=await one(env.DB,'SELECT copy_id FROM chat_state WHERE user_id = ?',userId);if(!state)fail('unauthorized');
 const found=await rows(env,'SELECT seq, conversation_id, turn_id, data, size, deleted FROM chat_items WHERE user_id = ? AND seq > ? ORDER BY seq LIMIT ?',userId,Number(since),PAGE_ITEMS+1);
 const page=found.slice(0,PAGE_ITEMS);
 audit.size=page.reduce((n,r)=>n+r.size,0);
 return {status:200,body:{copy:state.copy_id,
  items:page.map(r=>r.deleted?{seq:r.seq,conversationId:r.conversation_id,deleted:true}:{seq:r.seq,conversationId:r.conversation_id,turnId:r.turn_id,data:r.data}),
  cursor:page.length?page.at(-1).seq:Number(since),more:found.length>PAGE_ITEMS}};
}

// Every change is set-based over json_each, so a request costs D1 a handful of statements however many rows it writes. The
// counter moves first; the rows then take its last `n` numbers.
const bump=(env,userId,n)=>st(env,'UPDATE chat_state SET seq = seq + ? WHERE user_id = ?',n,userId);
/** Statements that turn conversations into tombstones, each with its own number. */
const bury=(env,userId,ids,at)=>[
 bump(env,userId,ids.length),
 st(env,'DELETE FROM chat_items WHERE user_id = ? AND conversation_id IN (SELECT value FROM json_each(?))',userId,JSON.stringify(ids)),
 st(env,"INSERT INTO chat_items (user_id, conversation_id, turn_id, seq, data, size, updated_at, deleted) SELECT s.user_id, j.value, '', s.seq - ? + 1 + j.key, '', 0, ?, 1 FROM chat_state s, json_each(?) j WHERE s.user_id = ?",ids.length,at,JSON.stringify(ids),userId),
];

/**
 * PUT /v2/account/chats {items}: adds finished turns. `data` is the turn as JSON text. A turn already stored is left as it
 * is, so a retry is safe; a turn of a deleted conversation is not stored and its conversation is named in `deleted`. `at`
 * (seconds) is when the turn was last used, for the 50-conversation and 90-day caps only.
 */
export async function putTurns({env,body:b,token,now,audit}){
 const at=sec(now),{userId}=await session(env,token,at,audit);
 if(!exact(b,['items'])||!Array.isArray(b.items)||!b.items.length||b.items.length>MAX_ITEMS_PER_PUT)fail('bad_request');
 for(const i of b.items)if(!exact(i,['conversationId','turnId','data','at'])||!isConversation(i.conversationId)||!isTurn(i.turnId)||!isData(i.data)||!Number.isInteger(i.at)||i.at<0)fail('bad_request');
 const size=b.items.reduce((n,i)=>n+bytes(i.data),0);audit.size=size;
 if((await one(env.DB,'SELECT COALESCE(SUM(size), 0) AS n FROM chat_items WHERE user_id = ?',userId)).n+size>MAX_ACCOUNT_BYTES)fail('chat_full');
 await env.DB.batch([
  ensure(env,userId),
  bump(env,userId,b.items.length),
  st(env,"INSERT OR IGNORE INTO chat_items (user_id, conversation_id, turn_id, seq, data, size, updated_at, deleted) SELECT s.user_id, j.value ->> 'conversationId', j.value ->> 'turnId', s.seq - ? + 1 + j.key, j.value ->> 'data', length(CAST(j.value ->> 'data' AS BLOB)), min(j.value ->> 'at', ?), 0 FROM chat_state s, json_each(?) j WHERE s.user_id = ? AND NOT EXISTS (SELECT 1 FROM chat_items d WHERE d.user_id = s.user_id AND d.conversation_id = j.value ->> 'conversationId' AND d.deleted = 1)",
   b.items.length,at,JSON.stringify(b.items),userId),
 ]);
 const over=await rows(env,'SELECT conversation_id FROM chat_items WHERE user_id = ? AND deleted = 0 GROUP BY conversation_id ORDER BY MAX(updated_at) DESC, conversation_id LIMIT -1 OFFSET ?',userId,MAX_CONVERSATIONS);
 if(over.length)await env.DB.batch(bury(env,userId,over.map(r=>r.conversation_id),at));
 const kept=new Map((await rows(env,"SELECT turn_id, seq FROM chat_items WHERE user_id = ? AND deleted = 0 AND turn_id IN (SELECT value FROM json_each(?))",userId,JSON.stringify(b.items.map(i=>i.turnId)))).map(r=>[r.turn_id,r.seq]));
 const stored=b.items.filter(i=>kept.has(i.turnId)).map(i=>({turnId:i.turnId,seq:kept.get(i.turnId)})),deleted=new Set(b.items.filter(i=>!kept.has(i.turnId)).map(i=>i.conversationId));
 return {status:200,body:{stored,deleted:[...deleted]}};
}

/** POST /v2/account/chats/delete {conversationIds} or {all:true}: the content goes at once, a tombstone stays for the other devices. */
export async function deleteConversations({env,body:b,token,now,audit}){
 const at=sec(now),{userId}=await session(env,token,at,audit);
 const all=exact(b,['all'])&&b.all===true;
 if(!all&&!(exact(b,['conversationIds'])&&Array.isArray(b.conversationIds)&&b.conversationIds.length&&b.conversationIds.length<=MAX_CONVERSATIONS&&b.conversationIds.every(isConversation)))fail('bad_request');
 const live=(await rows(env,'SELECT DISTINCT conversation_id FROM chat_items WHERE user_id = ? AND deleted = 0',userId)).map(r=>r.conversation_id);
 const ids=live.filter(id=>all||b.conversationIds.includes(id));
 if(ids.length)await env.DB.batch(bury(env,userId,ids,at));
 return {status:200,body:{deleted:ids.length}};
}

/** Removes everything stored for the account. Tolerates a database without these tables. */
export async function deleteUserChats(env,userId){
 try{await env.DB.batch(CHAT_TABLES.map(t=>st(env,`DELETE FROM ${t} WHERE user_id = ?`,userId)));}catch(e){if(!missingTable(e))throw e;}
}

/** For the account export: every stored turn, by conversation. */
export async function exportChats(env,userId){
 try{
  const out=new Map();
  for(const r of await rows(env,'SELECT conversation_id, data, updated_at FROM chat_items WHERE user_id = ? AND deleted = 0 ORDER BY seq',userId)){
   if(!out.has(r.conversation_id))out.set(r.conversation_id,{id:r.conversation_id,turns:[]});
   out.get(r.conversation_id).turns.push({updatedAt:r.updated_at,...JSON.parse(r.data)});
  }
  return [...out.values()];
 }catch(e){if(missingTable(e))return [];throw e;}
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
