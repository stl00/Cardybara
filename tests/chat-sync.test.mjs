// Encrypted chat sync (stl00/Cardybara#1227), client side against the gateway's own code on SQLite: recovery code and passkey
// wrapping, two devices merging, deletions, and what happens when keys, turns or the connection go missing. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {newRecoveryCode,readRecoveryCode,newChatKey,wrapKey,unwrapKey,deviceKeys,sealTurn,openTurn,turnId,passkeySecret,toB64u} from '../src/chatCrypto.js';
import {exchangesOf} from '../src/chatSync.js';
import {rig,ask,words} from './helpers/chat-sync-rig.mjs';

const CHAT='11111111-aaaa-4bbb-8ccc-000000000001',OTHER='11111111-aaaa-4bbb-8ccc-000000000002',EMAIL='synthetic.chat@example.test';
const ok=r=>{assert.equal(r.ok,true,JSON.stringify(r));return r;};
/** Device A with sync on and its recovery code; `b()` makes another device that unlocked with it. */
async function pair(options){
 const t=await rig(options),session=await t.signUp(EMAIL),a=t.device(session),draft=a.sync.draft();
 ok(await a.sync.turnOn(draft));ok(await a.sync.sync());
 const b=async()=>{const d=t.device(session);ok(await d.sync.unlockWithCode(ok(await d.sync.look()),draft.code));ok(await d.sync.sync());return d;};
 return {t,session,a,b,draft};
}

test('recovery code: 120 random bits, read back whatever the case, dashes or look-alike letters',()=>{
 const code=newRecoveryCode();
 assert.match(code,/^([0-9A-HJKMNP-TV-Z]{4}-){5}[0-9A-HJKMNP-TV-Z]{4}$/);assert.notEqual(code,newRecoveryCode());
 const bytes=readRecoveryCode(code);assert.equal(bytes.length,15);
 assert.deepEqual(readRecoveryCode(' '+code.toLowerCase().replaceAll('-',' ')),bytes);
 assert.deepEqual(readRecoveryCode('O0IL-1111-2222-3333-4444-5555'),readRecoveryCode('0011-1111-2222-3333-4444-5555'));
 for(const bad of ['','1234',code+'0',code.replace(/.$/,'U'),null])assert.equal(readRecoveryCode(bad),null);
});

test('the chat key unwraps only with its own secret, key id and place',async()=>{
 const {keyId,raw}=newChatKey(),code=readRecoveryCode(newRecoveryCode()),wrap=await wrapKey(raw,code,keyId,'code');
 assert.deepEqual(await unwrapKey(wrap,code,keyId),raw);
 await assert.rejects(unwrapKey(wrap,readRecoveryCode(newRecoveryCode()),keyId),/wrong_secret/);
 await assert.rejects(unwrapKey(wrap,code,newChatKey().keyId),/wrong_secret/);
 await assert.rejects(unwrapKey({...wrap,id:'passkey'},code,keyId),/wrong_secret/);
});

test('a turn opens only as the turn it was sealed as, and the device keys cannot be exported',async()=>{
 const {keyId,raw}=newChatKey(),keys=await deviceKeys(raw),id=await turnId(keys,CHAT,'q','a',0),sealed=await sealTurn(keys,keyId,CHAT,id,{hello:'there'});
 assert.deepEqual(await openTurn(keys,keyId,{conversationId:CHAT,turnId:id,...sealed}),{hello:'there'});
 assert.equal(await openTurn(keys,keyId,{conversationId:OTHER,turnId:id,...sealed}),null,'moved to another conversation');
 assert.equal(await openTurn(keys,keyId,{conversationId:CHAT,turnId:await turnId(keys,CHAT,'q','a',1),...sealed}),null,'under another id');
 assert.equal(await openTurn(await deviceKeys(newChatKey().raw),keyId,{conversationId:CHAT,turnId:id,...sealed}),null,'with another key');
 for(const key of Object.values(keys)){assert.equal(key.extractable,false);await assert.rejects(crypto.subtle.exportKey('raw',key));}
});

test('device B unlocks with the recovery code, gets the chat with its context, and the follow-up comes back to A',async()=>{
 const {t,a,b:another}=await pair();
 const memory={turns:{completed:1,shownFrom:0}};
 await ask(a,CHAT,'Which card for a 240 dollar dinner?','Use your Synthetic Gold.',{memory});
 const puts=()=>t.requests.filter(r=>r.method==='PUT'&&r.url.endsWith('/chats'));
 const before=puts().length;ok(await a.sync.sync());assert.equal(puts().length,before+1,'one write for one turn');
 assert.equal(JSON.parse(puts().at(-1).body).items.length,1);
 const b=await another();
 const at=await a.store.load(CHAT),got=await b.store.load(CHAT);
 assert.deepEqual(got,at,'the same record: turns, model context, memory and title');
 assert.ok(b.events.some(e=>e.changed?.includes(CHAT)));
 await ask(b,CHAT,'Does that card have a fee?','Yes.',{memory:{turns:{completed:2,shownFrom:0}}});
 ok(await b.sync.sync());assert.equal(JSON.parse(puts().at(-1).body).items.length,1,'only the new turn is sent');
 ok(await a.sync.sync());
 assert.deepEqual(await words(a,CHAT),['Which card for a 240 dollar dinner?','Use your Synthetic Gold.','Does that card have a fee?','Yes.']);
 const back=await a.store.load(CHAT);assert.equal(back.history.length,4);assert.equal(back.memory.turns.completed,2);
 // Nothing new: no more writes.
 const n=puts().length;ok(await a.sync.sync());ok(await b.sync.sync());assert.equal(puts().length,n);
});

test('a wrong recovery code is refused and leaves sync off',async()=>{
 const {t,session}=await pair(),c=t.device(session),found=ok(await c.sync.look());
 for(const bad of [newRecoveryCode(),'nonsense'])assert.deepEqual(await c.sync.unlockWithCode(found,bad),{ok:false,code:'wrong_secret'});
 assert.equal((await c.sync.status()).on,false);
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
 // B added a turn and A has it; then a stale tab on A writes the conversation without it.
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
 assert.equal(await words(b,CHAT),undefined);assert.ok(b.events.some(e=>e.removed?.includes(CHAT)));
 assert.deepEqual(await words(b,OTHER),['two','2']);
 ok(await a.sync.sync());assert.equal(await words(a,CHAT),undefined);
 await b.store.clear();await b.sync.removed();ok(await a.sync.sync());
 assert.deepEqual(await a.store.list(),[]);assert.equal(t.db.rows('chat_items','deleted = 0').length,0);
});

test('turning off keeps the chats; deleting the server copy stops the other device, whose chats stay too',async()=>{
 const {t,a,b:another}=await pair();
 await ask(a,CHAT,'one','1');ok(await a.sync.sync());const b=await another();
 ok(await b.sync.turnOff());assert.equal((await b.sync.status()).on,false);assert.deepEqual(await words(b,CHAT),['one','1']);
 assert.equal(t.db.rows('chat_items').length,1,'the server copy stays');
 const c=await another();
 ok(await a.sync.turnOff({deleteServerCopy:true}));
 for(const table of ['chat_keys','chat_wraps','chat_items'])assert.equal(t.db.rows(table).length,0,table);
 await ask(c,CHAT,'two','2');assert.equal((await c.sync.sync()).code,'chat_key_changed');
 const s=await c.sync.status();assert.equal(s.on,false);assert.equal(s.error,'replaced');
 assert.deepEqual(await words(c,CHAT),['one','1','two','2']);
});

test('a second device that turns sync on at the same time is told to unlock instead',async()=>{
 const t=await rig(),session=await t.signUp(EMAIL),a=t.device(session),b=t.device(session);
 const first=a.sync.draft(),second=b.sync.draft();
 ok(await a.sync.turnOn(first));assert.deepEqual(await b.sync.turnOn(second),{ok:false,code:'chat_key_exists'});
 const found=ok(await b.sync.look());assert.equal(found.keyId,first.keyId);ok(await b.sync.unlockWithCode(found,first.code));
});

test('signing out or in as someone else ends sync here and forgets the key; no chat goes to the other account',async()=>{
 const {t,a}=await pair(),other=await t.signUp('other.chat@example.test');
 await ask(a,CHAT,'one','1');ok(await a.sync.sync());
 a.storage.setItem('cardybara-account-session-v1',JSON.stringify(other));
 assert.equal((await a.sync.status()).on,false);assert.equal((await a.sync.sync()).code,'off');
 assert.equal(await a.state.get('state'),undefined);
 assert.equal(new Set(t.db.rows('chat_items').map(r=>r.user_id)).size,1);assert.deepEqual(await words(a,CHAT),['one','1']);
});

test('a turn written by a later version stops the pull without losing it; a tampered one is skipped',async()=>{
 const {t,a,b:another,draft}=await pair();const b=await another();
 const keys=await deviceKeys(draft.raw),id=await turnId(keys,CHAT,'q','a',0),sealed=await sealTurn(keys,draft.keyId,CHAT,id,{v:2});
 const {token}=JSON.parse(a.storage.getItem('cardybara-account-session-v1'));
 const put=item=>t.call('PUT','/v2/account/chats',{keyId:draft.keyId,items:[{conversationId:CHAT,at:1,...item}]},token);
 await put({turnId:toB64u(new Uint8Array(32)),iv:sealed.iv,data:sealed.data});ok(await b.sync.sync());assert.deepEqual(await b.store.list(),[]);
 const cursor=(await b.state.get('state')).cursor;
 await put({turnId:id,...sealed});assert.equal((await b.sync.sync()).code,'newer');
 assert.equal((await b.state.get('state')).cursor,cursor);
});

// A passkey as the browser answers with the PRF extension: a secret per credential, or none.
const passkey=(id,{prf=true}={})=>({asked:[],async get({publicKey}){
 this.asked.push(publicKey);if(!publicKey.allowCredentials.some(c=>toB64u(c.id)===id))return null;
 const secret=await crypto.subtle.digest('SHA-256',new Uint8Array([...Buffer.from(id),...publicKey.extensions.prf.eval.first]));
 return {id,getClientExtensionResults:()=>prf?{prf:{results:{first:secret}}}:{}};
}});
test('a passkey with PRF unlocks a new device alone; one without says so, and a removed one no longer unlocks',async()=>{
 const {t,session}=await pair(),userId=t.db.rows('users')[0].id,id=toB64u(crypto.getRandomValues(new Uint8Array(16)));
 await t.db.prepare('INSERT INTO passkeys (id, user_id, name, public_key, alg, sign_count, created_at) VALUES (?, ?, ?, ?, -7, 0, 0)').bind(id,userId,'synthetic','{}').run();
 const a=t.device(session,{credentials:passkey(id)}),found=ok(await a.sync.look());
 assert.equal(found.passkey,false);
 ok(await a.sync.turnOff({deleteServerCopy:true}));const draft=a.sync.draft();ok(await a.sync.turnOn(draft));
 assert.equal((await a.sync.status()).canAddPasskey,true);ok(await a.sync.addPasskey([id]));assert.equal((await a.sync.status()).canAddPasskey,false);
 await ask(a,CHAT,'one','1');ok(await a.sync.sync());
 const authenticator=passkey(id),b=t.device(session,{credentials:authenticator}),look=ok(await b.sync.look());
 assert.equal(look.passkey,true);ok(await b.sync.unlockWithPasskey(look));ok(await b.sync.sync());
 assert.deepEqual(await words(b,CHAT),['one','1']);assert.equal(authenticator.asked[0].userVerification,'required');
 const plain=t.device(session,{credentials:passkey(id,{prf:false})});
 assert.deepEqual(await plain.sync.unlockWithPasskey(look),{ok:false,code:'prf_unsupported'});
 await assert.rejects(passkeySecret([id],{get:async()=>{throw new DOMException('no','NotAllowedError')}}),/cancelled/);
 assert.equal((await t.call('DELETE','/v2/account/passkey/'+id,undefined,session.token)).status,200);
 assert.equal(ok(await b.sync.look()).passkey,false);
});

test('exchanges are matched to the model context from the end',()=>{
 const turn=(q,a)=>[{role:'user',content:q},{role:'assistant',content:a}];
 const e=exchangesOf({held:'x',turns:[...turn('1','a'),...turn('2','b')],history:turn('2','b')});
 assert.equal(e.length,2);assert.equal(e[0].messages,null);assert.equal(e[1].messages.length,2);assert.equal(e[1].held,'x');
 assert.equal(exchangesOf({turns:turn('1','a'),history:turn('other','b')})[0].messages,null);
});
