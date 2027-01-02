// The chat history that follows the account (stl00/Cardybara#1227), client side against the gateway's own code on SQLite: two
// devices merging, deletions, sign-out, another account, and a lost connection or copy. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {exchangesOf,turnId} from '../src/chatSync.js';
import {rig,ask,words,PASSWORD} from './helpers/chat-sync-rig.mjs';
import {ROUTES} from '../gateway/src/gateway.js';

const CHAT='11111111-aaaa-4bbb-8ccc-000000000001',OTHER='11111111-aaaa-4bbb-8ccc-000000000002',EMAIL='synthetic.chat@example.test';
const ok=r=>{assert.equal(r.ok,true,JSON.stringify(r));return r;};
async function pair(){
 const t=await rig(),session=await t.signUp(EMAIL),a=t.device(session);ok(await a.sync.sync());
 return {t,session,a,b:async()=>{const d=t.device(session);ok(await d.sync.sync());return d;}};
}

test('a second device gets the chat with its context just by signing in, and the follow-up comes back',async()=>{
 const {t,a,b:another}=await pair();
 await ask(a,CHAT,'Which card for a 240 dollar dinner?','Use your Synthetic Gold.',{memory:{turns:{completed:1,shownFrom:0}}});
 const puts=()=>t.requests.filter(r=>r.method==='PUT'),before=puts().length;
 ok(await a.sync.sync());assert.equal(puts().length,before+1,'one write for one turn');
 const b=await another();
 assert.deepEqual(await b.store.load(CHAT),await a.store.load(CHAT),'the same record: turns, model context, memory and title');
 assert.ok(b.events.some(e=>e.changed.includes(CHAT)));
 await ask(b,CHAT,'Does that card have a fee?','Yes.',{memory:{turns:{completed:2,shownFrom:0}}});
 ok(await b.sync.sync());assert.equal(JSON.parse(puts().at(-1).body).items.length,1,'only the new turn is sent');
 ok(await a.sync.sync());
 assert.deepEqual(await words(a,CHAT),['Which card for a 240 dollar dinner?','Use your Synthetic Gold.','Does that card have a fee?','Yes.']);
 const back=await a.store.load(CHAT);assert.equal(back.history.length,4);assert.equal(back.memory.turns.completed,2);
 const n=puts().length;ok(await a.sync.sync());ok(await b.sync.sync());assert.equal(puts().length,n,'nothing new: no more writes');
});

test('signed out or with sync off nothing is sent; chats made meanwhile go up when it is back on',async()=>{
 const {t,a}=await pair();a.setSync(false);const n=t.requests.length;
 await ask(a,CHAT,'one','1');assert.equal((await a.sync.sync()).code,'off');assert.equal(a.sync.status().on,false);
 a.setSync(true);a.signIn(null);assert.equal((await a.sync.sync()).code,'off');assert.equal(t.requests.length,n);
});

test('turns added on two devices at once are both kept, in the same order on both',async()=>{
 const {t,a,b:another}=await pair();
 await ask(a,CHAT,'one','1');ok(await a.sync.sync());const b=await another();
 t.offline=true;
 await ask(a,CHAT,'from A','A');assert.equal((await a.sync.sync()).code,'offline');
 await ask(b,CHAT,'from B','B');await ask(b,OTHER,'new on B','B2');assert.equal((await b.sync.sync()).code,'offline');
 t.offline=false;
 ok(await b.sync.sync());ok(await a.sync.sync());ok(await b.sync.sync());
 const both=['one','1','from B','B','from A','A'];
 assert.deepEqual(await words(a,CHAT),both);assert.deepEqual(await words(b,CHAT),both);
 assert.deepEqual(await words(a,OTHER),['new on B','B2']);
 assert.deepEqual((await a.store.load(CHAT)).history.filter(m=>m.role==='user').map(m=>m.content),['one','from B','from A']);
});

test('the same question asked twice stays two turns; a turn overwritten on the device is merged back',async()=>{
 const {a,b:another}=await pair();
 await ask(a,CHAT,'again?','yes');await ask(a,CHAT,'again?','yes');ok(await a.sync.sync());
 const b=await another();assert.deepEqual(await words(b,CHAT),['again?','yes','again?','yes']);
 const stale=await a.store.load(CHAT);
 await ask(b,CHAT,'third','3');ok(await b.sync.sync());ok(await a.sync.sync());
 await a.store.save({...stale,turns:[...stale.turns,{role:'user',content:'stale tab'},{role:'assistant',content:'4'}]});
 ok(await a.sync.sync());
 assert.deepEqual(await words(a,CHAT),['again?','yes','again?','yes','third','3','stale tab','4']);
});

test('context made with other cards is not handed to the model after a merge',async()=>{
 const {a,b:another}=await pair();
 await ask(a,CHAT,'old cards','1',{held:'card-a'});ok(await a.sync.sync());const b=await another();
 const r=await b.store.load(CHAT);
 await b.store.save({...r,held:'card-b',turns:[...r.turns,{role:'user',content:'new cards'},{role:'assistant',content:'2'}],history:[{role:'user',content:'new cards'},{role:'assistant',content:'2'}]});
 ok(await b.sync.sync());ok(await a.sync.sync());
 const got=await a.store.load(CHAT);
 assert.equal(got.turns.length,4);assert.equal(got.held,'card-b');assert.deepEqual(got.history.map(m=>m.content),['new cards','2']);
});

test('deleting a conversation, also offline, deletes it everywhere; a late turn does not bring it back',async()=>{
 const {t,a,b:another}=await pair();
 await ask(a,CHAT,'one','1');await ask(a,OTHER,'two','2');ok(await a.sync.sync());const b=await another();
 t.offline=true;await a.store.remove(CHAT);await a.sync.removed(CHAT);await ask(b,CHAT,'late','x');t.offline=false;
 ok(await a.sync.sync());ok(await b.sync.sync());
 assert.equal(await words(b,CHAT),undefined);assert.ok(b.events.some(e=>e.removed.includes(CHAT)));
 assert.deepEqual(await words(b,OTHER),['two','2']);
 ok(await a.sync.sync());assert.equal(await words(a,CHAT),undefined);
 await b.store.clear();await b.sync.removed();ok(await a.sync.sync());
 assert.deepEqual(await a.store.list(),[]);assert.equal(t.db.rows('chat_items','deleted = 0').length,0);
});

test('deleting while signed out is for this device only: the whole chat is back after signing in',async()=>{
 const {t,session,a,b:another}=await pair();
 await ask(a,CHAT,'one','1');ok(await a.sync.sync());const b=await another();
 a.signIn(null);await a.store.remove(CHAT);await a.sync.removed(CHAT);
 await ask(b,CHAT,'two','2');ok(await b.sync.sync());
 a.signIn(session);ok(await a.sync.sync());
 assert.deepEqual(await words(a,CHAT),['one','1','two','2']);assert.equal(t.db.rows('chat_items','deleted = 1').length,0);
});

test('another account on the same device never gets the first account\'s chats; the first one continues where it was',async()=>{
 const {t,session,a}=await pair(),other=await t.signUp('other.chat@example.test');
 await ask(a,CHAT,'one','1');ok(await a.sync.sync());await ask(a,CHAT,'not sent yet','2');
 a.signIn(other);ok(await a.sync.sync());
 assert.equal(new Set(t.db.rows('chat_items').map(r=>r.user_id)).size,1);
 await ask(a,OTHER,'of the other account','3');ok(await a.sync.sync());
 const c=t.device(other);ok(await c.sync.sync());
 assert.equal(await words(c,CHAT),undefined);assert.deepEqual(await words(c,OTHER),['of the other account','3']);
 a.signIn(session);ok(await a.sync.sync());
 const d=t.device(session);ok(await d.sync.sync());
 assert.deepEqual(await words(d,CHAT),['one','1','not sent yet','2']);assert.equal(await words(d,OTHER),undefined);
});

test('signing in as someone else in the middle of a round sends nothing more',async()=>{
 const {t,a}=await pair(),other=await t.signUp('other.chat@example.test');
 await ask(a,CHAT,'one','1');a.onRequest=()=>{a.onRequest=null;a.signIn(other);};
 assert.equal((await a.sync.sync()).code,'unauthorized');assert.equal(t.db.rows('chat_items').length,0);
});

test('turning the assistant off clears this device; the chats come back with it',async()=>{
 const {a}=await pair();await ask(a,CHAT,'one','1');ok(await a.sync.sync());
 await a.sync.assistantOff();assert.deepEqual(await a.store.list(),[]);
 ok(await a.sync.sync());assert.deepEqual(await words(a,CHAT),['one','1']);
});

test('an account deleted and made again with the same email starts from what the device has',async()=>{
 const {t,session,a}=await pair();await ask(a,CHAT,'one','1');ok(await a.sync.sync());
 assert.equal((await t.call('DELETE',ROUTES.account,{password:PASSWORD},session.token)).status,200);
 a.signIn(await t.signUp(EMAIL));ok(await a.sync.sync());
 assert.equal(t.db.rows('chat_items').length,1);assert.deepEqual(await words(a,CHAT),['one','1']);
});

test('a turn written by a later version stops the pull without losing it; one that is no turn is skipped',async()=>{
 const {t,session,b:another}=await pair(),b=await another();
 const put=async(n,data)=>assert.equal((await t.call('PUT',ROUTES.chats,{items:[{conversationId:CHAT,turnId:await turnId(CHAT,'q','a',n),data:JSON.stringify(data),at:1}]},session.token)).status,200);
 await put(0,{v:1,nonsense:true});ok(await b.sync.sync());assert.deepEqual(await b.store.list(),[]);
 const cursor=(await b.state.get('state')).cursor;
 await put(1,{v:2});assert.equal((await b.sync.sync()).code,'newer');
 assert.equal((await b.state.get('state')).cursor,cursor);
});

test('long Chinese turns are sent in requests the gateway accepts',async()=>{
 const {t,a,b:another}=await pair();
 for(let i=0;i<30;i++)await ask(a,CHAT,'问题'+i,'答'.repeat(6000));
 ok(await a.sync.sync());const b=await another();
 assert.equal((await words(b,CHAT)).length,60);assert.ok(t.requests.filter(r=>r.method==='PUT').length>1);
});

test('exchanges are matched to the model context from the end',()=>{
 const turn=(q,a)=>[{role:'user',content:q},{role:'assistant',content:a}];
 const e=exchangesOf({held:'x',turns:[...turn('1','a'),...turn('2','b')],history:turn('2','b')});
 assert.equal(e.length,2);assert.equal(e[0].messages,null);assert.equal(e[1].messages.length,2);assert.equal(e[1].held,'x');
 assert.equal(exchangesOf({turns:turn('1','a'),history:turn('other','b')})[0].messages,null);
});
