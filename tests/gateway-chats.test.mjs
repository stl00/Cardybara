// The gateway's encrypted chat rows (stl00/Cardybara#1227) on real SQLite with the real migrations: no plaintext anywhere in
// the database, logs or export, auth, one account's rows only, caps, deletion, purge. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {ROUTES} from '../gateway/src/gateway.js';
import {CHAT_TABLES,MAX_ACCOUNT_BYTES,MAX_CONVERSATIONS,MAX_AGE_SECONDS,PAGE_ITEMS,MAX_ITEMS_PER_PUT,purgeChats} from '../gateway/src/chats.js';
import * as device from '../src/chatStore.js';
import {toB64u} from '../src/chatCrypto.js';
import {rig,ask,PASSWORD} from './helpers/chat-sync-rig.mjs';

const EMAIL='synthetic.chat@example.test',CHAT='11111111-aaaa-4bbb-8ccc-000000000001';
const MERCHANT='Zanzibar Synthetic Bistro',AMOUNT='48173.29';
const b64=n=>toB64u(crypto.getRandomValues(new Uint8Array(n)));
const wrap=(id='code')=>({id,salt:b64(16),iv:b64(12),data:b64(48)});
const item=(conversationId=CHAT,{at=0,data=b64(60)}={})=>({conversationId,turnId:b64(32),iv:b64(12),data,at});
const chat=n=>'11111111-aaaa-4bbb-8ccc-'+String(n).padStart(12,'0');
async function keyed(t,email=EMAIL){
 const s=await t.signUp(email),keyId=b64(16);
 assert.equal((await t.call('PUT',ROUTES.chatKey,{keyId,wrap:wrap()},s.token)).status,200);
 const call=(method,path,body)=>t.call(method,path,body,s.token);
 return {...s,keyId,call,put:(...items)=>call('PUT',ROUTES.chats,{keyId,items}),list:(since=0)=>call('GET',`${ROUTES.chats}?key=${keyId}&since=${since}`)};
}

test('nothing the user said is readable in any table, log line or export',async()=>{
 const t=await rig(),session=await t.signUp(EMAIL),a=t.device(session),draft=a.sync.draft();
 assert.ok((await a.sync.turnOn(draft)).ok);
 await ask(a,CHAT,`I spent ${AMOUNT} at ${MERCHANT}`,`At ${MERCHANT} use your Synthetic Gold for ${AMOUNT}.`,{held:'synthetic-card-id'});
 assert.ok((await a.sync.sync()).ok);assert.equal(t.db.rows('chat_items').length,1);
 const exported=await t.call('GET',ROUTES.export,undefined,session.token);
 assert.equal(exported.body.chats.conversations,1);assert.equal(exported.body.chats.turns,1);
 const everything=[t.db.dump(),t.logs.join('\n'),JSON.stringify(exported.body),t.requests.map(r=>r.url+(r.body||'')).join('\n')].join('\n');
 for(const secret of [MERCHANT,'Zanzibar',AMOUNT,'Synthetic Gold','synthetic-card-id',draft.code,draft.code.replaceAll('-',''),toB64u(draft.raw),Buffer.from(draft.raw).toString('hex')])assert.ok(!everything.includes(secret),secret);
 // Positive control: the same strings are on the device.
 assert.ok(JSON.stringify([...a.rows.values()]).includes(MERCHANT));
});

test('every route needs a session, and one account never sees or touches another',async()=>{
 const t=await rig(),a=await keyed(t),b=await keyed(t,'other.chat@example.test');
 for(const [m,p,body] of [['GET',ROUTES.chatKey],['PUT',ROUTES.chatKey,{}],['POST',ROUTES.chatKeyPasskey,{}],['GET',ROUTES.chats],['PUT',ROUTES.chats,{}],['DELETE',ROUTES.chats],['POST',ROUTES.chatDelete,{}]])assert.equal((await t.call(m,p,body)).status,401,m+' '+p);
 assert.equal((await a.put(item())).status,200);
 assert.deepEqual((await b.list()).body.items,[]);
 assert.equal((await b.call('GET',`${ROUTES.chats}?key=${a.keyId}&since=0`)).body.error.code,'chat_key_changed');
 assert.equal((await b.call('POST',ROUTES.chatDelete,{keyId:b.keyId,conversationIds:[CHAT]})).body.deleted,0);
 assert.equal((await b.call('DELETE',ROUTES.chats)).status,200);
 assert.equal((await a.list()).body.items.length,1);
});

test('the key is made once; requests for another key are refused; a passkey wrap needs a passkey of the account',async()=>{
 const t=await rig(),a=await keyed(t);
 const again=await a.call('PUT',ROUTES.chatKey,{keyId:b64(16),wrap:wrap()});assert.equal(again.status,409);assert.equal(again.body.error.code,'chat_key_exists');
 const key=(await a.call('GET',ROUTES.chatKey)).body;assert.equal(key.keyId,a.keyId);assert.equal(key.wraps.length,1,'the refused key left no wrap');
 assert.equal((await a.call('PUT',ROUTES.chats,{keyId:b64(16),items:[item()]})).status,409);
 assert.equal((await a.call('POST',ROUTES.chatKeyPasskey,{keyId:a.keyId,wrap:wrap(b64(16))})).status,400);
 for(const bad of [{keyId:a.keyId},{keyId:a.keyId,items:[]},{keyId:a.keyId,items:[{...item(),title:'plain'}]},{keyId:a.keyId,items:[{...item(),data:'not base64!'.repeat(4)}]},{keyId:a.keyId,items:Array.from({length:MAX_ITEMS_PER_PUT+1},()=>item())}])assert.equal((await a.call('PUT',ROUTES.chats,bad)).status,400);
});

test('changes page in order from a cursor; a repeated turn is stored once',async()=>{
 const t=await rig(),a=await keyed(t),items=Array.from({length:PAGE_ITEMS},()=>item()),first=item();
 const r=await a.put(first);assert.deepEqual(r.body,{stored:[{turnId:first.turnId,seq:1}],deleted:[]});
 assert.equal((await a.put(first)).body.stored[0].seq,1,'a retry');assert.equal((await a.put(...items)).status,200);
 const one=(await a.list()).body;assert.equal(one.items.length,PAGE_ITEMS);assert.equal(one.more,true);
 const two=(await a.list(one.cursor)).body;assert.equal(two.more,false);
 const all=[...one.items,...two.items];assert.deepEqual(all.map(x=>x.turnId),[first,...items].map(x=>x.turnId));
 assert.ok(all.every((x,i)=>!i||x.seq>all[i-1].seq));assert.deepEqual((await a.list(two.cursor)).body.items,[]);
});

test('a deleted conversation leaves only a tombstone, and takes no more turns',async()=>{
 const t=await rig(),a=await keyed(t);await a.put(item(),item(),item(chat(2)));
 assert.equal((await a.call('POST',ROUTES.chatDelete,{keyId:a.keyId,conversationIds:[CHAT,chat(9)]})).body.deleted,1);
 const rows=t.db.rows('chat_items',`conversation_id = '${CHAT}'`);assert.equal(rows.length,1);assert.equal(rows[0].data,'');assert.equal(rows[0].deleted,1);
 assert.deepEqual((await a.list(3)).body.items,[{seq:4,conversationId:CHAT,deleted:true}]);
 assert.deepEqual((await a.put(item())).body,{stored:[],deleted:[CHAT]});
 await a.put(item(chat(3)));assert.equal((await a.call('POST',ROUTES.chatDelete,{keyId:a.keyId,all:true})).body.deleted,2);
 assert.equal(t.db.rows('chat_items','deleted = 0').length,0);
 const seqs=t.db.rows('chat_items').map(r=>r.seq);assert.equal(new Set(seqs).size,seqs.length,'each tombstone has its own number');
});

test('caps: the 50 newest conversations, and a byte limit for the account',async()=>{
 assert.equal(MAX_CONVERSATIONS,device.MAX_CONVERSATIONS);assert.equal(MAX_AGE_SECONDS,device.MAX_AGE_DAYS*86400);
 const t=await rig(),a=await keyed(t),at=Math.floor(t.clock/1000);
 const all=Array.from({length:MAX_CONVERSATIONS},(_,i)=>item(chat(i+1),{at:at-1000+i}));
 await a.put(...all.slice(0,40));await a.put(...all.slice(40));
 const r=await a.put(item(chat(99),{at}));assert.equal(r.body.stored.length,1);
 assert.deepEqual(t.db.rows('chat_items','deleted = 1').map(x=>x.conversation_id),[chat(1)],'the oldest made room');
 const old=await a.put(item(chat(98),{at:at-5000}));assert.deepEqual(old.body,{stored:[],deleted:[chat(98)]});
 await t.db.prepare('UPDATE chat_items SET size = ? WHERE conversation_id = ?').bind(MAX_ACCOUNT_BYTES,chat(99)).run();
 const full=await a.put(item(chat(99)));assert.equal(full.status,413);assert.equal(full.body.error.code,'chat_full');
});

test('deleting the account or the server copy empties every chat table',async()=>{
 const t=await rig(),a=await keyed(t),b=await keyed(t,'other.chat@example.test');
 for(const x of [a,b]){await x.put(item(),item(chat(2)));await x.call('POST',ROUTES.chatDelete,{keyId:x.keyId,conversationIds:[CHAT]});}
 assert.equal((await a.call('DELETE',ROUTES.account,{password:PASSWORD})).status,200);
 assert.equal(new Set(t.db.rows('chat_items').map(r=>r.user_id)).size,1,'the other account is untouched');
 assert.equal((await b.call('DELETE',ROUTES.chats)).status,200);
 for(const table of CHAT_TABLES)assert.equal(t.db.rows(table).length,0,table);
 assert.deepEqual((await b.call('GET',ROUTES.chatKey)).body,{keyId:null,wraps:[]});
});

test('purge drops conversations idle for 90 days whole, and old tombstones; an active one keeps its old turns',async()=>{
 const t=await rig(),a=await keyed(t),at=Math.floor(t.clock/1000),old=at-MAX_AGE_SECONDS-10;
 await a.put(item(chat(1),{at:old}),item(chat(1),{at:old}),item(chat(2),{at:old}),item(chat(2),{at}),item(chat(3),{at}));
 await a.call('POST',ROUTES.chatDelete,{keyId:a.keyId,conversationIds:[chat(3)]});
 const logs=[],run=now=>purgeChats(t.env,{now:()=>now,log:l=>logs.push(l)});
 assert.deepEqual(await run(t.clock),{chat_items:2});
 assert.deepEqual(t.db.rows('chat_items').map(r=>r.conversation_id).sort(),[chat(2),chat(2),chat(3)]);
 assert.deepEqual(await run(t.clock+(MAX_AGE_SECONDS+1)*1000),{chat_items:3});
 assert.equal(logs[0],'{"purge_chats":{"chat_items":2}}');
});
