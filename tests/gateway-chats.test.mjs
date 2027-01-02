// The account's chat rows (stl00/Cardybara#1227) on real SQLite with the real migrations: auth, one account's rows only, no
// content in logs, export, caps, deletion, purge. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {ROUTES} from '../gateway/src/gateway.js';
import {CHAT_TABLES,MAX_ACCOUNT_BYTES,MAX_CONVERSATIONS,MAX_AGE_SECONDS,MAX_ITEM_BYTES,PAGE_ITEMS,MAX_ITEMS_PER_PUT,purgeChats} from '../gateway/src/chats.js';
import * as device from '../src/chatStore.js';
import {rig,ask,PASSWORD} from './helpers/chat-sync-rig.mjs';

const EMAIL='synthetic.chat@example.test',CHAT='11111111-aaaa-4bbb-8ccc-000000000001';
const MERCHANT='Zanzibar Synthetic Bistro',AMOUNT='48173.29';
const item=(conversationId=CHAT,{at=0,data='{"v":1}'}={})=>({conversationId,turnId:Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url'),data,at});
const chat=n=>'11111111-aaaa-4bbb-8ccc-'+String(n).padStart(12,'0');
async function account(t,email=EMAIL){
 const s=await t.signUp(email),call=(method,path,body)=>t.call(method,path,body,s.token);
 return {...s,call,put:(...items)=>call('PUT',ROUTES.chats,{items}),list:(since=0)=>call('GET',`${ROUTES.chats}?since=${since}`)};
}

test('no chat content reaches a log line; the export has it',async()=>{
 const t=await rig(),session=await t.signUp(EMAIL),a=t.device(session);
 await ask(a,CHAT,`I spent ${AMOUNT} at ${MERCHANT}`,`At ${MERCHANT} use your Synthetic Gold.`);
 assert.ok((await a.sync.sync()).ok);assert.equal(t.db.rows('chat_items').length,1);
 const {body}=await t.call('GET',ROUTES.export,undefined,session.token);
 assert.equal(body.chats.length,1);assert.equal(body.chats[0].id,CHAT);assert.equal(body.chats[0].turns[0].turns[0].content,`I spent ${AMOUNT} at ${MERCHANT}`);
 const logged=t.logs.join('\n')+t.requests.map(r=>r.url).join('\n');assert.ok(t.logs.length);
 for(const word of [MERCHANT,AMOUNT,'Synthetic Gold'])assert.ok(!logged.includes(word),word);
});

test('every route needs a session, and one account never sees or touches another',async()=>{
 const t=await rig(),a=await account(t),b=await account(t,'other.chat@example.test');
 for(const [m,p,body] of [['GET',ROUTES.chats],['PUT',ROUTES.chats,{}],['POST',ROUTES.chatDelete,{}]])assert.equal((await t.call(m,p,body)).status,401,m+' '+p);
 assert.equal((await a.put(item())).status,200);
 assert.deepEqual((await b.list()).body.items,[]);
 assert.equal((await b.call('POST',ROUTES.chatDelete,{conversationIds:[CHAT]})).body.deleted,0);
 assert.equal((await a.list()).body.items.length,1);assert.notEqual((await a.list()).body.copy,(await b.list()).body.copy);
});

test('a body that is not finished turns is refused',async()=>{
 const t=await rig(),a=await account(t);
 for(const bad of [{},{items:[]},{items:[{...item(),title:'extra'}]},{items:[item(CHAT,{data:'not json'})]},{items:[item(CHAT,{data:'[1]'})]},{items:[item(CHAT,{data:JSON.stringify({x:'字'.repeat(MAX_ITEM_BYTES/3)})})]},{items:[{...item(),turnId:'short'}]},{items:Array.from({length:MAX_ITEMS_PER_PUT+1},()=>item())}])assert.equal((await a.call('PUT',ROUTES.chats,bad)).status,400);
 await a.put(item(CHAT,{data:'{"x":"字"}'}));assert.equal(t.db.rows('chat_items')[0].size,11,'bytes, not characters');
});

test('changes page in order from a cursor; a repeated turn is stored once',async()=>{
 const t=await rig(),a=await account(t),items=Array.from({length:PAGE_ITEMS},()=>item()),first=item();
 const r=await a.put(first);assert.deepEqual(r.body,{stored:[{turnId:first.turnId,seq:1}],deleted:[]});
 assert.equal((await a.put(first)).body.stored[0].seq,1,'a retry');assert.equal((await a.put(...items)).status,200);
 const one=(await a.list()).body;assert.equal(one.items.length,PAGE_ITEMS);assert.equal(one.more,true);
 const two=(await a.list(one.cursor)).body;assert.equal(two.more,false);
 const all=[...one.items,...two.items];assert.deepEqual(all.map(x=>x.turnId),[first,...items].map(x=>x.turnId));
 assert.ok(all.every((x,i)=>!i||x.seq>all[i-1].seq));assert.deepEqual((await a.list(two.cursor)).body.items,[]);
});

test('a deleted conversation leaves only a tombstone, and takes no more turns',async()=>{
 const t=await rig(),a=await account(t);await a.put(item(),item(),item(chat(2)));
 assert.equal((await a.call('POST',ROUTES.chatDelete,{conversationIds:[CHAT,chat(9)]})).body.deleted,1);
 const rows=t.db.rows('chat_items',`conversation_id = '${CHAT}'`);assert.equal(rows.length,1);assert.equal(rows[0].data,'');assert.equal(rows[0].deleted,1);
 assert.deepEqual((await a.list(3)).body.items,[{seq:4,conversationId:CHAT,deleted:true}]);
 assert.deepEqual((await a.put(item())).body,{stored:[],deleted:[CHAT]});
 await a.put(item(chat(3)));assert.equal((await a.call('POST',ROUTES.chatDelete,{conversationIds:[chat(2),chat(3)]})).body.deleted,2);
 assert.equal(t.db.rows('chat_items','deleted = 0').length,0);
 const seqs=t.db.rows('chat_items').map(r=>r.seq);assert.equal(new Set(seqs).size,seqs.length,'each tombstone has its own number');
});

test('caps: the 50 newest conversations, and a byte limit for the account',async()=>{
 assert.equal(MAX_CONVERSATIONS,device.MAX_CONVERSATIONS);assert.equal(MAX_AGE_SECONDS,device.MAX_AGE_DAYS*86400);
 const t=await rig(),a=await account(t),at=Math.floor(t.clock/1000);
 const all=Array.from({length:MAX_CONVERSATIONS},(_,i)=>item(chat(i+1),{at:at-1000+i}));
 await a.put(...all.slice(0,40));await a.put(...all.slice(40));
 const r=await a.put(item(chat(99),{at}));assert.equal(r.body.stored.length,1);
 assert.deepEqual(t.db.rows('chat_items','deleted = 1').map(x=>x.conversation_id),[chat(1)],'the oldest made room');
 const old=await a.put(item(chat(98),{at:at-5000}));assert.deepEqual(old.body,{stored:[],deleted:[chat(98)]});
 await t.db.prepare('UPDATE chat_items SET size = ? WHERE conversation_id = ?').bind(MAX_ACCOUNT_BYTES,chat(99)).run();
 const full=await a.put(item(chat(99)));assert.equal(full.status,413);assert.equal(full.body.error.code,'chat_full');
});

test('deleting the account empties its chat rows and nobody else\'s',async()=>{
 const t=await rig(),a=await account(t),b=await account(t,'other.chat@example.test');
 for(const x of [a,b]){await x.put(item(),item(chat(2)));await x.call('POST',ROUTES.chatDelete,{conversationIds:[CHAT]});}
 assert.equal((await a.call('DELETE',ROUTES.account,{password:PASSWORD})).status,200);
 for(const table of CHAT_TABLES)assert.equal(new Set(t.db.rows(table).map(r=>r.user_id)).size,1,table);
 assert.equal((await b.list()).body.items.length,2);
});

test('a turn that arrives while the account is being deleted leaves nothing behind',async()=>{
 const t=await rig(),a=await account(t),batch=t.db.batch.bind(t.db);let sent=false;
 t.db.batch=async list=>{const r=await batch(list);if(!sent){sent=true;assert.equal((await a.put(item())).status,200);}return r;};
 assert.equal((await a.call('DELETE',ROUTES.account,{password:PASSWORD})).status,200);assert.ok(sent);
 for(const table of CHAT_TABLES)assert.equal(t.db.rows(table).length,0,table);
});

test('purge drops conversations idle for 90 days whole, and old tombstones; an active one keeps its old turns',async()=>{
 const t=await rig(),a=await account(t),at=Math.floor(t.clock/1000),old=at-MAX_AGE_SECONDS-10;
 await a.put(item(chat(1),{at:old}),item(chat(1),{at:old}),item(chat(2),{at:old}),item(chat(2),{at}),item(chat(3),{at}));
 await a.call('POST',ROUTES.chatDelete,{conversationIds:[chat(3)]});
 const logs=[],run=now=>purgeChats(t.env,{now:()=>now,log:l=>logs.push(l)});
 assert.deepEqual(await run(t.clock),{chat_items:2});
 assert.deepEqual(t.db.rows('chat_items').map(r=>r.conversation_id).sort(),[chat(2),chat(2),chat(3)]);
 assert.deepEqual(await run(t.clock+(MAX_AGE_SECONDS+1)*1000),{chat_items:3});
 assert.equal(logs[0],'{"purge_chats":{"chat_items":2}}');
});
