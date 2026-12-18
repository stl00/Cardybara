// Sliding account sessions (stl00/Cardybara#766): a device in use stays signed in. Gateway half on a fake clock with
// the in-memory D1 of gateway/src/local.mjs and the real migrations; client half over an injected fetch and a Storage
// stand-in. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {localGateway,memoryD1,memoryMail} from '../gateway/src/local.mjs';
import {ROUTES} from '../gateway/src/gateway.js';
import {SESSION_TTL_SECONDS,SESSION_MAX_SECONDS,SESSION_RENEW_BELOW_SECONDS} from '../gateway/src/accounts.js';
import {createAccountClient,RENEW_WINDOW_SECONDS} from '../src/accountClient.js';
import {ACCOUNT_SESSION_KEY,startWalletSync,setSyncOn} from '../src/walletSync.js';

const ORIGIN='https://app.cardybara.test',GATEWAY='https://gateway.test';
const MIGRATION=['0001_accounts','0002_passkeys','0003_plaid','0004_plaid_created'].map(f=>readFileSync(new URL(`../gateway/migrations/${f}.sql`,import.meta.url),'utf8')).join('\n');
const PASSWORD='synthetic-pass-0001';
const T0=Date.parse('2026-11-16T12:00:00Z'),DAY=86400;

async function setup(){
 const db=memoryD1();await db.exec(MIGRATION);
 const mail=memoryMail();let clock=T0;
 const g=localGateway({vars:{ALLOWED_ORIGINS:ORIGIN,ACCOUNT_EMAIL_FROM:'Cardybara <no-reply@mail.cardybara.test>'},bindings:{DB:db,EMAIL:mail},log:()=>{},now:()=>clock});
 const call=(method,path,body,token)=>g.handle(new Request(GATEWAY+path,{method,headers:{Origin:ORIGIN,...(token?{Authorization:'Bearer '+token}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})}));
 const account=async email=>{
  assert.equal((await call('POST',ROUTES.signUp,{email,password:PASSWORD})).status,202);
  const m=[...mail.sent].reverse().find(x=>x.to===email);
  const r=await call('POST',ROUTES.verify,{email,code:/\b(\d{6})\b/.exec(m.text)[1]});
  assert.equal(r.status,200);return (await r.json()).token;
 };
 return {db,call,account,day:n=>{clock=T0+n*DAY*1000;},nowSec:()=>Math.floor(clock/1000)};
}
const renew=async(t,token)=>{const r=await t.call('POST',ROUTES.sessionRenew,undefined,token);return {status:r.status,body:await r.json()};};
const pull=(t,token)=>t.call('GET',ROUTES.wallet,undefined,token).then(r=>r.status);

test('defaults: 30-day window, renew below half, 365-day cap',()=>{
 assert.equal(SESSION_TTL_SECONDS,30*DAY);assert.equal(SESSION_RENEW_BELOW_SECONDS,15*DAY);assert.equal(SESSION_MAX_SECONDS,365*DAY);
 assert.equal(RENEW_WINDOW_SECONDS,SESSION_RENEW_BELOW_SECONDS,'the client asks exactly when the gateway would renew');
});

test('a session used (renewed) on day 20 is still valid on day 45',async()=>{
 const t=await setup();const token=await t.account('renew.a@example.test');
 t.day(20);
 const r=await renew(t,token);
 assert.equal(r.status,200);assert.deepEqual(Object.keys(r.body),['expiresAt'],'only the expiry comes back: no token, user id or email');
 assert.equal(r.body.expiresAt,t.nowSec()+SESSION_TTL_SECONDS);
 t.day(45);assert.equal(await pull(t,token),200);
});

test('more than half the window left: no write, same expiry', async()=>{
 const t=await setup();const token=await t.account('renew.b@example.test');
 const before=t.db.tables.get('sessions')[0].expires_at;
 t.day(10);const r=await renew(t,token);
 assert.equal(r.status,200);assert.equal(r.body.expiresAt,before);
 assert.equal(t.db.tables.get('sessions')[0].expires_at,before);
});

test('a session not used for 31 days is rejected and its row deleted',async()=>{
 const t=await setup();const token=await t.account('renew.c@example.test');
 assert.equal(t.db.tables.get('sessions').length,1);
 t.day(31);
 const r=await renew(t,token);
 assert.equal(r.status,401);assert.equal(r.body.error.code,'unauthorized');
 assert.equal(t.db.tables.get('sessions').length,0);
 assert.equal(await pull(t,token),401);
});

test('a session at the absolute cap is rejected even if renewed daily',async()=>{
 const t=await setup();const token=await t.account('renew.d@example.test');
 for(let d=1;d<365;d++){t.day(d);assert.equal((await renew(t,token)).status,200,'day '+d);}
 t.day(364);const last=await renew(t,token);
 assert.equal(last.body.expiresAt,Math.floor(T0/1000)+SESSION_MAX_SECONDS,'never past the cap');
 t.day(365);
 assert.equal((await renew(t,token)).status,401);
 assert.equal(t.db.tables.get('sessions').length,0,'row deleted');
 assert.equal(await pull(t,token),401);
});

test('renewing touches only the caller\'s own token hash; no token or a made-up one is refused',async()=>{
 const t=await setup();
 const mine=await t.account('renew.e@example.test'),theirs=await t.account('renew.f@example.test');
 const hashes=t.db.tables.get('sessions').map(r=>({...r}));
 t.day(20);
 assert.equal((await renew(t,mine)).status,200);
 const after=t.db.tables.get('sessions');
 const changed=after.filter(r=>hashes.find(h=>h.token_hash===r.token_hash).expires_at!==r.expires_at);
 assert.equal(changed.length,1,'one row changed');
 assert.equal(changed[0].token_hash,hashes[0].token_hash,'the row changed is the caller\'s (signed up first)');
 assert.equal((await renew(t,undefined)).status,401);
 assert.equal((await renew(t,'cbs_'+'A'.repeat(43))).status,401);
 t.day(31);assert.equal(await pull(t,theirs),401,'the other session was not renewed');
 assert.equal(await pull(t,mine),200);
 // A body is ignored, so a user id in it can never pick another row.
 const r=await t.call('POST',ROUTES.sessionRenew,{userId:changed[0].user_id,token:theirs});
 assert.equal(r.status,401);
});

// --- client
const memory=()=>{const m=new Map();return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)};};
const NOW=Date.parse('2026-12-20T00:00:00Z'),NOW_S=NOW/1000;
const TOKEN='cbs_'+'b'.repeat(43);
function clientWith(expiresAt,answer={status:200,body:{expiresAt:NOW_S+30*DAY}}){
 const storage=memory(),calls=[],mirrored=[];
 if(expiresAt!==undefined)storage.setItem(ACCOUNT_SESSION_KEY,JSON.stringify({token:TOKEN,expiresAt,email:'renew.client@example.test'}));
 const fetchFn=async(url,init)=>{calls.push({url,init});return {ok:answer.status<300,status:answer.status,json:async()=>answer.body};};
 const client=createAccountClient({gateway:GATEWAY,storage,fetchFn,now:()=>NOW,win:null,mirror:s=>mirrored.push(s)});
 return {storage,calls,mirrored,client};
}

test('client: inside the renewal window, exactly one renew request and the new expiry is stored and mirrored',async()=>{
 const c=clientWith(NOW_S+5*DAY);
 const r=await c.client.renewIfDue();
 assert.equal(r.ok,true);assert.equal(r.renewed,true);
 assert.equal(c.calls.length,1);
 assert.equal(c.calls[0].url,GATEWAY+'/v2/account/session/renew');
 assert.equal(c.calls[0].init.method,'POST');assert.equal(c.calls[0].init.headers.Authorization,'Bearer '+TOKEN);
 assert.equal(c.calls[0].init.body,undefined);
 const stored=JSON.parse(c.storage.getItem(ACCOUNT_SESSION_KEY));
 assert.deepEqual(stored,{token:TOKEN,expiresAt:NOW_S+30*DAY,email:'renew.client@example.test'});
 assert.deepEqual(c.mirrored,[stored],'the extension mirror gets the same session');
});

test('client: outside the window, signed out or expired: no request',async()=>{
 for(const exp of [NOW_S+20*DAY,NOW_S+RENEW_WINDOW_SECONDS,NOW_S-1,undefined]){
  const c=clientWith(exp);await c.client.renewIfDue();
  assert.equal(c.calls.length,0,String(exp));assert.equal(c.mirrored.length,0);
 }
});

test('client: a 401 on renew leaves the session as it is (today\'s signed-out path follows)',async()=>{
 const c=clientWith(NOW_S+DAY,{status:401,body:{error:{code:'unauthorized'}}});
 const before=c.storage.getItem(ACCOUNT_SESSION_KEY);
 const r=await c.client.renewIfDue();
 assert.deepEqual(r,{ok:false,code:'unauthorized'});
 assert.equal(c.calls.length,1);assert.equal(c.storage.getItem(ACCOUNT_SESSION_KEY),before);assert.equal(c.mirrored.length,0);
});

test('sync start: renew runs once before the first pull; sync off or signed out sends 0 requests',async()=>{
 const win={addEventListener(){},removeEventListener(){}},interval={set:()=>1,clear(){}};
 const readLocal=async()=>({formatVersion:1});
 // Sync on and signed in, session inside the window: renew first, then the wallet pull.
 const c=clientWith(NOW_S+DAY);setSyncOn(c.storage,true);
 const order=[];
 const fetchFn=async(url,init)=>{order.push(init.method+' '+url.slice(GATEWAY.length));
  if(url.endsWith('/renew'))return {ok:true,status:200,json:async()=>({expiresAt:NOW_S+30*DAY})};
  return {ok:true,status:200,json:async()=>({revision:0,document:null})};};
 const client=createAccountClient({gateway:GATEWAY,storage:c.storage,fetchFn,now:()=>NOW,win:null});
 const stop=startWalletSync({gateway:GATEWAY,storage:c.storage,win,doc:null,fetchFn,readLocal,applyLocal:async()=>{},renew:()=>client.renewIfDue(),interval});
 for(let i=0;i<20&&order.length<2;i++)await new Promise(r=>setTimeout(r,0));
 stop();
 assert.deepEqual(order.slice(0,2),['POST /v2/account/session/renew','GET /v2/account/wallet']);
 assert.equal(order.filter(x=>x.endsWith('/renew')).length,1);
 // Sync off (signed in) and signed out (sync on): nothing at all, renew included.
 const off=clientWith(NOW_S+DAY);
 const on=memory();setSyncOn(on,true);
 for(const storage of [off.storage,on]){
  const calls=[];const f=async(...a)=>{calls.push(a);throw Error('must not be called');};
  const cl=createAccountClient({gateway:GATEWAY,storage,fetchFn:f,now:()=>NOW,win:null});
  startWalletSync({gateway:GATEWAY,storage,win,doc:null,fetchFn:f,readLocal,applyLocal:async()=>{},renew:()=>cl.renewIfDue(),interval})();
  await new Promise(r=>setTimeout(r,0));
  assert.equal(calls.length,0);
 }
});
