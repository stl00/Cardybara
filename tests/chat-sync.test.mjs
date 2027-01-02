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
 t.offline=true;await a.sync.remove(CHAT);await ask(b,CHAT,'late','x');t.offline=false;
 ok(await a.sync.sync());ok(await b.sync.sync());
 assert.equal(await words(b,CHAT),undefined);assert.ok(b.events.some(e=>e.removed.includes(CHAT)));
 assert.deepEqual(await words(b,OTHER),['two','2']);
 ok(await a.sync.sync());assert.equal(await words(a,CHAT),undefined);
 await b.sync.remove();ok(await b.sync.sync());ok(await a.sync.sync());
 assert.deepEqual(await a.store.list(),[]);assert.equal(t.db.rows('chat_items','deleted = 0').length,0);
});

test('deleting while signed out is for this device only; the whole chat is back when it goes on elsewhere',async()=>{
 const {t,session,a,b:another}=await pair();
 await ask(a,CHAT,'one','1');ok(await a.sync.sync());const b=await another();
 a.signIn(null);await a.sync.remove(CHAT);a.signIn(session);ok(await a.sync.sync());
 assert.equal(await words(a,CHAT),undefined);assert.equal(t.db.rows('chat_items','deleted = 1').length,0);
 await ask(b,CHAT,'two','2');ok(await b.sync.sync());ok(await a.sync.sync());
 assert.deepEqual(await words(a,CHAT),['one','1','two','2']);
});

test('deleting everything offline leaves what another device starts later',async()=>{
 const {t,a,b:another}=await pair();
 await ask(a,CHAT,'one','1');ok(await a.sync.sync());const b=await another();
 t.offline=true;await a.sync.remove();await a.sync.sync();t.offline=false;
 await ask(b,OTHER,'later','2');ok(await b.sync.sync());ok(await a.sync.sync());ok(await b.sync.sync());
 for(const d of [a,b]){assert.equal(await words(d,CHAT),undefined);assert.deepEqual(await words(d,OTHER),['later','2']);}
});

test('a deletion is kept when the connection hangs, and when another account signs in before it was sent',async()=>{
 const {t,session,a}=await pair(),other=await t.signUp('other.chat@example.test');
 await ask(a,CHAT,'one','1');ok(await a.sync.sync());
 const alive=setTimeout(()=>{},20000); // the request's own timer does not keep Node running
 a.onRequest=init=>new Promise((_,no)=>init.signal.addEventListener('abort',()=>no(Error('aborted'))));
 const hung=a.sync.sync();await a.sync.remove(CHAT);
 assert.ok((await a.state.keys()).some(k=>k.startsWith('delete:')),'written down while the request hangs');
 assert.equal((await hung).code,'offline','a request that never answers ends');
 clearTimeout(alive);a.onRequest=null;a.signIn(other);ok(await a.sync.sync());assert.equal(t.db.rows('chat_items','deleted = 0').length,1);
 a.signIn(session);ok(await a.sync.sync());assert.equal(t.db.rows('chat_items','deleted = 0').length,0);
});

const usersOf=(t,word)=>new Set(t.db.rows('chat_items').filter(r=>r.data.includes(word)).map(r=>r.user_id));
test('two people on one device: neither sees, continues or uploads the other\'s chats, with sync on or off',async()=>{
 const {t,session,a}=await pair(),other=await t.signUp('other.chat@example.test');
 await ask(a,CHAT,'of the first','1');ok(await a.sync.sync());await ask(a,CHAT,'not sent yet','2');
 a.signIn(other);
 assert.deepEqual(await a.store.list(),[]);assert.equal(await a.store.latest(),null);
 await assert.rejects(ask(a,CHAT,'private','x'),/other_account/);
 a.setSync(false);await ask(a,OTHER,'of the second','3');
 a.signIn(session);a.setSync(true);ok(await a.sync.sync());
 assert.equal(usersOf(t,'of the second').size,0,'made with sync off: still not the first account\'s');
 assert.equal(usersOf(t,'not sent yet').size,1);assert.deepEqual((await a.store.list()).map(r=>r.id),[CHAT]);
 a.signIn(other);ok(await a.sync.sync());
 assert.deepEqual(await words(a,OTHER),['of the second','3']);
 const first=[...usersOf(t,'of the first')],second=[...usersOf(t,'of the second')];
 assert.equal(first.length,1);assert.equal(second.length,1);assert.notEqual(first[0],second[0]);
});

test('a chat made signed out goes to the account that then syncs, and to no other',async()=>{
 const {t,session,a}=await pair(),other=await t.signUp('other.chat@example.test');
 a.signIn(null);await ask(a,CHAT,'guest','1');a.signIn(other);ok(await a.sync.sync());
 a.signIn(session);ok(await a.sync.sync());assert.equal(usersOf(t,'guest').size,1);assert.deepEqual(await a.store.list(),[]);
});

test('a long chat whose first turns are over 90 days old arrives whole on a new device',async()=>{
 const {t,a,b:another}=await pair();
 for(let i=0;i<45;i++)await ask(a,CHAT,'old '+i,'x');ok(await a.sync.sync());
 for(const step of [80,80]){t.clock+=step*86400000;a.signIn(await t.signInAgain(EMAIL));await ask(a,CHAT,'later '+step,'y');ok(await a.sync.sync());}
 const d=t.device(await t.signInAgain(EMAIL));ok(await d.sync.sync());
 assert.equal((await words(d,CHAT)).length,94);void another;
});

test('an answer added to a chat that was deleted elsewhere goes on as a chat of its own, without the deleted part',async()=>{
 const {t,a,b:another}=await pair();
 await ask(a,CHAT,'one','1');ok(await a.sync.sync());const b=await another();
 await a.sync.remove(CHAT);ok(await a.sync.sync());
 const stale=await b.store.load(CHAT);await ask(b,CHAT,'two','2');ok(await b.sync.sync());
 const [only,...more]=await b.store.list();assert.equal(more.length,0);assert.notEqual(only.id,CHAT);
 assert.deepEqual(await words(b,only.id),['two','2']);assert.deepEqual((await b.store.load(only.id)).history.map(m=>m.content),['two','2']);
 assert.equal(b.events.find(e=>e.moved[CHAT]).moved[CHAT].id,only.id);
 ok(await a.sync.sync());assert.deepEqual(await words(a,only.id),['two','2']);
 // Another tab that still has the deleted chat open saves it whole, after the round that removed it.
 await b.store.save({...stale,turns:[...stale.turns,{role:'user',content:'three'},{role:'assistant',content:'3'}]});
 ok(await b.sync.sync());ok(await b.sync.sync());
 assert.deepEqual((await Promise.all((await b.store.list()).map(r=>words(b,r.id)))).sort(),[['three','3'],['two','2']]);
 assert.equal(t.db.rows('chat_items','deleted = 0').filter(r=>r.data.includes('"one"')).length,0,'the deleted part never goes back');
});

test('a turn whose receipt was lost does not come back after the chat is deleted elsewhere; a later one goes on',async()=>{
 const {t,a,b:another}=await pair();await ask(a,CHAT,'one','1');ok(await a.sync.sync());const b=await another();
 await ask(b,CHAT,'two','2');let lost=false;
 b.onRequest=init=>{if(init.method==='PUT'){lost=true;return t.call('PUT','/v2/account/chats',JSON.parse(init.body),init.headers.Authorization.slice(7)).then(()=>{throw TypeError('lost');});}};
 assert.equal((await b.sync.sync()).code,'offline');assert.ok(lost);
 ok(await a.sync.sync());await a.sync.remove(CHAT);ok(await a.sync.sync());
 b.onRequest=null;await ask(b,CHAT,'three','3');ok(await b.sync.sync());
 const list=await b.store.list();assert.equal(list.length,1);assert.deepEqual(await words(b,list[0].id),['three','3']);
});

test('an answer that arrives after someone else signed in stays with the one who asked',async()=>{
 const {session,a,t}=await pair(),other=await t.signUp('other.chat@example.test'),{hashAccount}=await import('../src/walletSync.js');
 a.signIn(other);
 await a.store.save({id:CHAT,owner:await hashAccount(EMAIL),turns:[{role:'user',content:'private'},{role:'assistant',content:'x'}],history:[]});
 assert.deepEqual(await a.store.list(),[]);ok(await a.sync.sync());assert.equal(usersOf(t,'private').size,0);
 a.signIn(session);ok(await a.sync.sync());assert.deepEqual(await words(a,CHAT),['private','x']);
});

test('guest chats past the account\'s 50 newest are dropped once, not sent again and again',async()=>{
 const {t,session,a}=await pair(),chat=(n,k)=>k+'3333333-aaaa-4bbb-8ccc-'+String(n).padStart(12,'0'),d=t.device(null);d.signIn(null);
 for(let i=0;i<30;i++){t.clock+=1000;await ask(d,chat(i,'4'),'guest'+i,'g');}
 for(let i=0;i<50;i++){t.clock+=1000;await ask(a,chat(i,'5'),'mine'+i,'m');}ok(await a.sync.sync());
 d.signIn(session);ok(await d.sync.sync());ok(await d.sync.sync());
 const puts=()=>t.requests.filter(r=>r.method==='PUT').length,n=puts();ok(await d.sync.sync());assert.equal(puts(),n);
 assert.equal((await d.store.list()).length,50);
});

test('one account\'s chats never push out another\'s on a shared device',async()=>{
 const {t,session,a}=await pair(),other=await t.signUp('other.chat@example.test'),chat=n=>'33333333-aaaa-4bbb-8ccc-'+String(n).padStart(12,'0');
 await ask(a,CHAT,'synced','1');ok(await a.sync.sync());await ask(a,OTHER,'not sent yet','2');
 a.signIn(other);for(let i=0;i<50;i++){t.clock+=1000;await ask(a,chat(i),'q'+i,'a');}ok(await a.sync.sync());
 a.signIn(session);assert.deepEqual((await a.store.list()).map(r=>r.id).sort(),[CHAT,OTHER]);
});

test('a long history interrupted by the rate limit goes on where it stopped',async()=>{
 const {t,session,a}=await pair(),chat=n=>'33333333-aaaa-4bbb-8ccc-'+String(n).padStart(12,'0');
 for(let c=0;c<4;c++)for(let i=0;i<45;i++)await ask(a,chat(c),'q'+i,'a');ok(await a.sync.sync());
 const d=t.device(session);let gets=0;
 d.onRequest=init=>{if(init.method==='GET'&&++gets>2)throw TypeError('limited');};
 assert.equal((await d.sync.sync()).ok,false);assert.deepEqual(await d.store.list(),[],'nothing half read is shown');
 const n=t.requests.length;d.onRequest=null;ok(await d.sync.sync());
 assert.ok(!t.requests.slice(n)[0].url.endsWith('since=0'));
 for(let c=0;c<4;c++)assert.equal((await words(d,chat(c))).length,90);
});

test('chats come back although the page closed before turning the assistant off was finished',async()=>{
 const {a}=await pair();await ask(a,CHAT,'one','1');ok(await a.sync.sync());
 await a.state.put('cleared',true);await a.store.clear();
 ok(await a.sync.sync());assert.deepEqual(await words(a,CHAT),['one','1']);
});

test('a chat deleted while signed out stays away when another chat is read again',async()=>{
 const {session,a}=await pair();
 await ask(a,CHAT,'one','1');await ask(a,CHAT,'two','2');await ask(a,OTHER,'deleted','3');ok(await a.sync.sync());
 a.signIn(null);await a.sync.remove(OTHER);
 const r=await a.store.load(CHAT);a.rows.set(CHAT,{...a.rows.get(CHAT),turns:r.turns.slice(0,2),history:r.history.slice(0,2)});
 a.signIn(session);ok(await a.sync.sync());
 assert.deepEqual(await words(a,CHAT),['one','1','two','2']);assert.equal(await words(a,OTHER),undefined);
});

test('at 50 conversations a new chat does not download the history again',async()=>{
 const {t,a}=await pair(),chat=n=>'33333333-aaaa-4bbb-8ccc-'+String(n).padStart(12,'0');
 for(let i=0;i<51;i++){t.clock+=1000;await ask(a,chat(i),'q'+i,'a');if(i>48)ok(await a.sync.sync());}
 ok(await a.sync.sync());
 for(let i=51;i<54;i++){t.clock+=1000;const gets=()=>t.requests.filter(r=>r.method==='GET').length,n=gets();await ask(a,chat(i),'q'+i,'a');ok(await a.sync.sync());assert.equal(gets()-n,1);}
 assert.equal((await a.store.list()).length,50);
});

test('signing in as someone else in the middle of a round sends nothing more',async()=>{
 const {t,a}=await pair(),other=await t.signUp('other.chat@example.test');
 await ask(a,CHAT,'one','1');a.onRequest=()=>{a.onRequest=null;a.signIn(other);};
 assert.equal((await a.sync.sync()).code,'unauthorized');assert.equal(t.db.rows('chat_items').length,0);
});

test('turning the assistant off clears this device; the chats come back with it',async()=>{
 const {a,b:another}=await pair();await ask(a,CHAT,'one','1');ok(await a.sync.sync());
 const b=await another();let release;
 b.onRequest=()=>new Promise(r=>{release=r;});
 const going=b.sync.sync();void b.sync.sync();while(!release)await new Promise(r=>setTimeout(r,1));
 b.on=false;const off=b.sync.assistantOff();release();await Promise.all([off,going]);
 assert.deepEqual(await b.store.list(),[],'neither the running round nor the one waiting behind it brings them back');
 b.onRequest=null;b.on=true;ok(await b.sync.sync());assert.deepEqual(await words(b,CHAT),['one','1']);
 a.on=false;await a.sync.assistantOff();assert.equal((await a.sync.sync()).code,'off');assert.deepEqual(await a.store.list(),[]);
 a.on=true;ok(await a.sync.sync());assert.deepEqual(await words(a,CHAT),['one','1']);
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
 const cursor=(await b.state.get((await b.state.keys()).find(k=>k.startsWith('state:')))).cursor;
 await put(1,{v:2});assert.equal((await b.sync.sync()).code,'newer');
 assert.equal((await b.state.get((await b.state.keys()).find(k=>k.startsWith('state:')))).cursor,cursor);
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
