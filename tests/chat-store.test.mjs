// #1224: the assistant's chat history store on this device. An in-memory backend stands in for IndexedDB; the browser
// check (tests/web-chat-history.test.mjs) covers the real one. Synthetic text only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createChatStore,cleanTurns,readRecord,titleOf,MAX_CONVERSATIONS,MAX_AGE_DAYS,TITLE_CHARS,DB} from '../src/chatStore.js';

const DAY=86400000;
const memory=()=>{const m=new Map();return {m,getAll:async()=>[...m.values()].map(v=>structuredClone(v)),put:async r=>{m.set(r.id,structuredClone(r))},remove:async id=>{m.delete(id)},clear:async()=>{m.clear()}};};
const id=n=>'chat-' + String(n).padStart(6,'0');
const turns=q=>[{role:'user',content:q},{role:'assistant',content:'Synthetic answer to '+q,tools:['choose_card']}];
const history=q=>[{role:'user',content:q},{role:'assistant',content:'Synthetic answer to '+q}];
function setup(){let clock=Date.UTC(2026,11,1);const backend=memory(),store=createChatStore({backend,now:()=>clock});return {backend,store,tick:ms=>{clock+=ms},at:()=>clock};}

test('save then restore: turns, history, memory and held come back, with sequence numbers',async()=>{
 const {store}=setup();
 await store.save({id:id(1),turns:turns('Which card for dining?'),history:history('Which card for dining?'),memory:{},held:'a|b'});
 const r=await store.latest();
 assert.equal(r.id,id(1));assert.equal(r.title,'Which card for dining?');
 assert.deepEqual(r.turns.map(t=>t.seq),[0,1]);assert.equal(r.turns[1].content,'Synthetic answer to Which card for dining?');assert.deepEqual(r.turns[1].tools,['choose_card']);
 assert.deepEqual(r.history,history('Which card for dining?'));assert.equal(r.held,'a|b');
 assert.equal(DB,'cardybara-chats');
});
test('saving the same conversation again replaces it and keeps its creation time',async()=>{
 const {store,tick}=setup();
 await store.save({id:id(1),turns:turns('first'),history:history('first')});const a=await store.latest();tick(1000);
 await store.save({id:id(1),turns:[...turns('first'),...turns('second')],history:[...history('first'),...history('second')]});
 const list=await store.list(),b=await store.latest();
 assert.equal(list.length,1);assert.equal(b.createdAt,a.createdAt);assert.ok(b.updatedAt>a.updatedAt);assert.equal(b.turns.length,4);assert.equal(b.title,'first');
});
test('the title is the first question, truncated; the list is newest first',async()=>{
 const {store,tick}=setup();const long='x'.repeat(100);
 await store.save({id:id(1),turns:turns(long),history:[]});tick(10);
 await store.save({id:id(2),turns:turns('later'),history:[]});
 const list=await store.list();
 assert.deepEqual(list.map(l=>l.id),[id(2),id(1)]);assert.equal(list[1].title.length,TITLE_CHARS);assert.ok(list[1].title.endsWith('…'));
 assert.equal(titleOf([{role:'user',content:'  two\n words '}]),'two words');
});
test('caps: at most 50 conversations, the oldest dropped',async()=>{
 const {store,tick,backend}=setup();
 for(let i=0;i<MAX_CONVERSATIONS+5;i++){await store.save({id:id(i),turns:turns('q'+i),history:[]});tick(1000);}
 const list=await store.list();
 assert.equal(list.length,MAX_CONVERSATIONS);assert.equal(backend.m.size,MAX_CONVERSATIONS);
 assert.equal(list[0].id,id(MAX_CONVERSATIONS+4));assert.ok(!list.some(l=>l.id===id(0)));
});
test('caps: a conversation older than 90 days is dropped on the next read',async()=>{
 const {store,tick,backend}=setup();
 await store.save({id:id(1),turns:turns('old'),history:[]});tick((MAX_AGE_DAYS-1)*DAY);
 await store.save({id:id(2),turns:turns('newer'),history:[]});
 assert.equal((await store.list()).length,2);
 tick(2*DAY);
 assert.deepEqual((await store.list()).map(l=>l.id),[id(2)]);assert.equal(backend.m.size,1);
});
test('delete one and delete all',async()=>{
 const {store}=setup();
 for(let i=0;i<3;i++)await store.save({id:id(i),turns:turns('q'+i),history:[]});
 await store.remove(id(1));
 assert.equal((await store.list()).length,2);assert.equal(await store.load(id(1)),null);
 await store.clear();
 assert.deepEqual(await store.list(),[]);assert.equal(await store.latest(),null);
});
test('a record this build cannot read is dropped; bad model context is dropped but the turns stay',async()=>{
 const {store,backend}=setup();
 await backend.put({id:'junk-record-1',schema:99});
 await store.save({id:id(1),turns:turns('kept'),history:[]});
 const raw=structuredClone(backend.m.get(id(1)));raw.history=[{role:'system',content:'not allowed'}];raw.memory={nonsense:true};
 await backend.put(raw);
 const r=await store.load(id(1));
 assert.equal(r.turns.length,2);assert.deepEqual(r.history,[]);assert.deepEqual(r.memory,{});
 assert.equal(backend.m.has('junk-record-1'),false);
});
test('invalid saves are refused and nothing is written',async()=>{
 const {store,backend}=setup();
 await assert.rejects(store.save({id:'x',turns:turns('q'),history:[]}),/invalid_chat/);
 await assert.rejects(store.save({id:id(1),turns:[],history:[]}),/invalid_chat/);
 await assert.rejects(store.save({id:id(1),turns:[{role:'tool',content:'x'}],history:[]}),/invalid_chat/);
 assert.equal(backend.m.size,0);
 assert.throws(()=>cleanTurns('nope'),/invalid_chat/);assert.equal(readRecord(null),null);
});
test('a restored conversation keeps the held-cards value, so the hidden-card rule can still apply',async()=>{
 const {store}=setup();
 await store.save({id:id(1),turns:turns('q'),history:history('q'),memory:{},held:'card-a|card-b'});
 assert.equal((await store.latest()).held,'card-a|card-b');
});
