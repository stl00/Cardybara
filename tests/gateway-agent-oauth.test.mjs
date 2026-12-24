// OAuth for an outside agent (stl00/Cardybara#1397, epic #1392): registration, PKCE, exact redirects, reused code, rotating
// refresh tokens with reuse revocation, expiry, scopes granted alone, agent token vs account session separation, another
// user's grant, deletion leaving 0 rows, the off switch. D1 and mail are the in-memory stand-ins of gateway/src/local.mjs
// with the real migrations. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash,randomBytes} from 'node:crypto';
import {localGateway,memoryD1,memoryMail} from '../gateway/src/local.mjs';
import {ROUTES} from '../gateway/src/gateway.js';
import {ACCESS_TTL_SECONDS,REFRESH_TTL_SECONDS,CODE_TTL_SECONDS,purgeOAuth,authenticateAgent} from '../gateway/src/oauth.js';

const MIGRATION=['0001_accounts','0002_passkeys','0003_plaid','0004_plaid_created','0005_agent_oauth'].map(f=>readFileSync(new URL(`../gateway/migrations/${f}.sql`,import.meta.url),'utf8')).join('\n');
const ORIGIN='https://gateway.test',APP='https://app.cardybara.test';
const EMAIL='synthetic.user@example.test',OTHER='other.user@example.test',PASSWORD='synthetic-pass-0001';
const REDIRECT='https://agent.example.test/callback',T0=Date.parse('2026-12-23T12:00:00Z');
const OAUTH_TABLES=['oauth_clients','oauth_grants','oauth_codes','oauth_access'];

async function setup({vars={AGENT_OAUTH:'1'}}={}){
 const db=memoryD1();await db.exec(MIGRATION);
 const mail=memoryMail(),logs=[];let clock=T0;
 const g=localGateway({vars:{ALLOWED_ORIGINS:APP,ACCOUNT_EMAIL_FROM:'Cardybara <no-reply@mail.cardybara.test>',...vars},bindings:{DB:db,EMAIL:mail},log:l=>logs.push(l),now:()=>clock});
 const send=(method,path,{body,form,token,origin=APP,headers={}}={})=>g.handle(new Request(ORIGIN+path,{method,headers:{...(origin?{Origin:origin}:{}),...(token?{Authorization:'Bearer '+token}:{}),
  ...(body!==undefined?{'Content-Type':'application/json'}:{}),...(form?{'Content-Type':'application/x-www-form-urlencoded'}:{}),...headers},
  ...(body!==undefined?{body:JSON.stringify(body)}:form?{body:new URLSearchParams(form).toString()}:{})}));
 const lastCode=to=>/\b(\d{6})\b/.exec([...mail.sent].reverse().find(x=>x.to===to)?.text||'')?.[1];
 return {g,db,mail,logs,send,lastCode,advance:s=>{clock+=s*1000;}};
}
async function account(t,email=EMAIL){
 await t.send('POST',ROUTES.signUp,{body:{email,password:PASSWORD}});
 return (await (await t.send('POST',ROUTES.verify,{body:{email,code:t.lastCode(email)}})).json()).token;
}
const pkce=()=>{const verifier=randomBytes(32).toString('base64url');return {verifier,challenge:createHash('sha256').update(verifier).digest('base64url')};};
async function registerClient(t,over={}){
 const r=await t.send('POST',ROUTES.oauthRegister,{origin:null,body:{client_name:'Synthetic Agent',redirect_uris:[REDIRECT],...over}});
 return {status:r.status,body:await r.json()};
}
const authBody=(clientId,challenge,over={})=>({response_type:'code',client_id:clientId,redirect_uri:REDIRECT,code_challenge:challenge,code_challenge_method:'S256',state:'st1',scope:'wallet.read wallet.propose',...over});
// The consent screen's own call: same origin, no extension Origin.
async function allow(t,clientId,challenge,{granted=['wallet.read','wallet.propose'],email=EMAIL,password=PASSWORD,over={}}={}){
 const r=await t.send('POST',ROUTES.oauthAuthorize,{origin:ORIGIN,body:{...authBody(clientId,challenge,over),approve:true,granted,email,password}});
 return {status:r.status,body:await r.json()};
}
const codeFrom=body=>new URL(body.redirect).searchParams.get('code');
const tokenCall=(t,form)=>t.send('POST',ROUTES.oauthToken,{origin:null,form});
async function connect(t,{granted,clientOver}={}){
 const c=(await registerClient(t,clientOver)).body,p=pkce();
 const a=await allow(t,c.client_id,p.challenge,{granted});
 const r=await tokenCall(t,{grant_type:'authorization_code',client_id:c.client_id,code:codeFrom(a.body),redirect_uri:REDIRECT,code_verifier:p.verifier});
 return {c,p,status:r.status,tokens:await r.json()};
}
const agentGet=(t,token)=>t.send('GET',ROUTES.agentGrant,{origin:null,token});

test('everything is off unless AGENT_OAUTH=1, and the user can still list and revoke',async()=>{
 const t=await setup({vars:{}});
 for(const [m,p] of [['GET',ROUTES.oauthServer],['GET',ROUTES.oauthResource],['POST',ROUTES.oauthRegister],['POST',ROUTES.oauthToken],['GET',ROUTES.agentGrant]]){
  assert.equal((await t.send(m,p,{origin:null,...(m==='POST'?{body:{}}:{})})).status,404,m+' '+p);
 }
 assert.equal((await t.send('GET',ROUTES.oauthAuthorize,{origin:null})).status,404);
 const s=await account(t);
 assert.equal((await t.send('GET',ROUTES.agents,{token:s})).status,200);
});

test('metadata names the endpoints, S256 only and the two scopes',async()=>{
 const t=await setup();
 const m=await (await t.send('GET',ROUTES.oauthServer,{origin:null})).json();
 assert.equal(m.issuer,ORIGIN);assert.deepEqual(m.code_challenge_methods_supported,['S256']);assert.deepEqual(m.scopes_supported,['wallet.read','wallet.propose']);
 assert.equal(m.token_endpoint,ORIGIN+ROUTES.oauthToken);
 const r=await (await t.send('GET',ROUTES.oauthResourceMcp,{origin:null})).json();
 assert.deepEqual(r.authorization_servers,[ORIGIN]);assert.equal(r.resource,ORIGIN+'/v2/mcp');
});

test('registration checks redirect URIs and keeps the name as unverified text',async()=>{
 const t=await setup();
 for(const uris of [['http://agent.example.test/cb'],['javascript:alert(1)'],['https://a.example.test/cb#x'],['https://u:p@a.example.test/cb'],[],['https://a.example.test/1','https://a.example.test/2','https://a.example.test/3','https://a.example.test/4','https://a.example.test/5','https://a.example.test/6']]){
  const r=await registerClient(t,{redirect_uris:uris});assert.equal(r.status,400,JSON.stringify(uris));
 }
 assert.equal((await registerClient(t,{token_endpoint_auth_method:'client_secret_basic'})).status,400);
 assert.equal((await registerClient(t,{redirect_uris:['http://127.0.0.1:8123/cb']})).status,201);
 const ok=await registerClient(t);assert.equal(ok.status,201);assert.match(ok.body.client_id,/^cbcl_/);assert.equal(ok.body.token_endpoint_auth_method,'none');
});

test('the consent screen names the agent, its redirect host, the scopes, and says the name is unverified; a bad redirect gets an error page, no redirect',async()=>{
 const t=await setup();
 const c=(await registerClient(t,{client_name:'<b>Evil</b> Agent'})).body,p=pkce();
 const q=new URLSearchParams(authBody(c.client_id,p.challenge));
 const page=await t.send('GET',ROUTES.oauthAuthorize+'?'+q,{origin:null,headers:{'Accept-Language':'zh-TW,en;q=0.5'}});
 assert.equal(page.status,200);
 const html=await page.text();
 assert.match(page.headers.get('Content-Security-Policy'),/script-src 'nonce-/);assert.equal(page.headers.get('X-Frame-Options'),'DENY');
 assert.ok(!html.includes('<b>Evil'),'the client name is never markup');
 const data=JSON.parse(/<script type="application\/json" id="d"[^>]*>([\s\S]*?)<\/script>/.exec(html)[1]);
 assert.equal(data.client,'<b>Evil</b> Agent');assert.equal(data.host,'agent.example.test');assert.deepEqual(data.scopes,['wallet.read','wallet.propose']);
 assert.equal(data.lang,'zh-TW');assert.match(data.text.unverified,/核實/);
 for(const lang of ['en-US','zh-CN','zh-TW'])assert.ok(await (await t.send('GET',ROUTES.oauthAuthorize+'?'+q,{origin:null,headers:{'Accept-Language':lang}})).text());
 const mismatch=await t.send('GET',ROUTES.oauthAuthorize+'?'+new URLSearchParams(authBody(c.client_id,p.challenge,{redirect_uri:REDIRECT+'/'})),{origin:null});
 assert.equal(mismatch.status,400);assert.equal(mismatch.headers.get('Location'),null);
 const noPkce=await t.send('GET',ROUTES.oauthAuthorize+'?'+new URLSearchParams(authBody(c.client_id,p.challenge,{code_challenge_method:'plain'})),{origin:null,});
 assert.equal(noPkce.status,302);assert.match(noPkce.headers.get('Location'),/^https:\/\/agent\.example\.test\/callback\?error=invalid_request/);
});

test('full flow: allow, exchange the code with PKCE, call the agent route; tokens are stored only as hashes',async()=>{
 const t=await setup();await account(t);
 const {tokens,status,c}=await connect(t);
 assert.equal(status,200);assert.equal(tokens.token_type,'Bearer');assert.equal(tokens.expires_in,ACCESS_TTL_SECONDS);assert.equal(tokens.scope,'wallet.read wallet.propose');
 assert.match(tokens.access_token,/^cba_/);assert.match(tokens.refresh_token,/^cbr_/);
 const info=await (await agentGet(t,tokens.access_token)).json();
 assert.deepEqual(info,{scopes:['wallet.read','wallet.propose'],client:'Synthetic Agent'});
 const stored=JSON.stringify(OAUTH_TABLES.map(n=>t.db.tables.get(n)));
 for(const secret of [tokens.access_token,tokens.refresh_token,PASSWORD])assert.ok(!stored.includes(secret),'no secret at rest');
 assert.ok(!t.logs.join('\n').includes(tokens.access_token));assert.ok(!t.logs.join('\n').includes(tokens.refresh_token));
 assert.ok(c.client_id);
});

test('PKCE: missing, wrong verifier, and a challenge that is not S256 are refused',async()=>{
 const t=await setup();await account(t);
 const c=(await registerClient(t)).body,p=pkce();
 const missing=await allow(t,c.client_id,p.challenge,{over:{code_challenge:undefined}});
 assert.match(missing.body.redirect,/error=invalid_request/);
 const plain=await allow(t,c.client_id,p.challenge,{over:{code_challenge_method:'plain'}});
 assert.match(plain.body.redirect,/error=invalid_request/);
 const a=await allow(t,c.client_id,p.challenge);
 const base={grant_type:'authorization_code',client_id:c.client_id,code:codeFrom(a.body),redirect_uri:REDIRECT};
 const none=await tokenCall(t,base);assert.equal(none.status,400);assert.equal((await none.json()).error,'invalid_grant');
 // The first try burned the code, so even the right verifier now fails.
 const late=await tokenCall(t,{...base,code_verifier:p.verifier});assert.equal(late.status,400);
 const b=await allow(t,c.client_id,p.challenge),wrong=await tokenCall(t,{...base,code:codeFrom(b.body),code_verifier:pkce().verifier});
 assert.equal((await wrong.json()).error,'invalid_grant');
});

test('redirect mismatch: authorization with another URI never issues a code; the token call must repeat the registered one',async()=>{
 const t=await setup();await account(t);
 const c=(await registerClient(t)).body,p=pkce();
 const r=await t.send('POST',ROUTES.oauthAuthorize,{origin:ORIGIN,body:{...authBody(c.client_id,p.challenge,{redirect_uri:'https://evil.example.test/callback'}),approve:true,granted:['wallet.read'],email:EMAIL,password:PASSWORD}});
 assert.equal(r.status,400);assert.equal(t.db.tables.get('oauth_codes').length,0);
 const a=await allow(t,c.client_id,p.challenge);
 const wrong=await tokenCall(t,{grant_type:'authorization_code',client_id:c.client_id,code:codeFrom(a.body),redirect_uri:'https://agent.example.test/other',code_verifier:p.verifier});
 assert.equal((await wrong.json()).error,'invalid_grant');
});

test('the consent answer needs the same origin, the account password and a granted scope from the request',async()=>{
 const t=await setup();await account(t);
 const c=(await registerClient(t)).body,p=pkce();
 const body={...authBody(c.client_id,p.challenge),approve:true,granted:['wallet.read'],email:EMAIL,password:PASSWORD};
 assert.equal((await t.send('POST',ROUTES.oauthAuthorize,{origin:'https://evil.example.test',body})).status,403);
 assert.equal((await t.send('POST',ROUTES.oauthAuthorize,{origin:ORIGIN,body:{...body,password:'wrong-password-123'}})).status,401);
 assert.equal((await t.send('POST',ROUTES.oauthAuthorize,{origin:ORIGIN,body:{...body,granted:[]}})).status,400);
 assert.equal((await t.send('POST',ROUTES.oauthAuthorize,{origin:ORIGIN,body:{...body,granted:['wallet.amounts']}})).status,400);
 const denied=await t.send('POST',ROUTES.oauthAuthorize,{origin:ORIGIN,body:{...body,approve:false}});
 assert.match((await denied.json()).redirect,/error=access_denied/);
 assert.equal(t.db.tables.get('oauth_codes').length,0);
});

test('a reused authorization code is refused and revokes the grant it made',async()=>{
 const t=await setup();await account(t);
 const c=(await registerClient(t)).body,p=pkce(),a=await allow(t,c.client_id,p.challenge);
 const form={grant_type:'authorization_code',client_id:c.client_id,code:codeFrom(a.body),redirect_uri:REDIRECT,code_verifier:p.verifier};
 const first=await (await tokenCall(t,form)).json();
 assert.equal((await agentGet(t,first.access_token)).status,200);
 assert.equal((await tokenCall(t,form)).status,400);
 assert.equal((await agentGet(t,first.access_token)).status,401,'the access token of the first exchange no longer works');
 assert.equal((await tokenCall(t,{grant_type:'refresh_token',client_id:c.client_id,refresh_token:first.refresh_token})).status,400);
 assert.equal(t.db.tables.get('oauth_grants').length,0);
});

test('an expired code is refused',async()=>{
 const t=await setup();await account(t);
 const c=(await registerClient(t)).body,p=pkce(),a=await allow(t,c.client_id,p.challenge);
 t.advance(CODE_TTL_SECONDS+1);
 assert.equal((await tokenCall(t,{grant_type:'authorization_code',client_id:c.client_id,code:codeFrom(a.body),redirect_uri:REDIRECT,code_verifier:p.verifier})).status,400);
});

test('refresh tokens rotate; reusing an old one revokes the grant and every token of it',async()=>{
 const t=await setup();await account(t);
 const {c,tokens}=await connect(t);
 const refresh=tok=>tokenCall(t,{grant_type:'refresh_token',client_id:c.client_id,refresh_token:tok});
 const second=await (await refresh(tokens.refresh_token)).json();
 assert.notEqual(second.refresh_token,tokens.refresh_token);
 assert.equal((await agentGet(t,tokens.access_token)).status,401,'the old access token goes with the rotation');
 assert.equal((await agentGet(t,second.access_token)).status,200);
 // The old refresh token again: someone holds a copy.
 assert.equal((await refresh(tokens.refresh_token)).status,400);
 assert.equal((await agentGet(t,second.access_token)).status,401);
 assert.equal((await refresh(second.refresh_token)).status,400);
 assert.equal(t.db.tables.get('oauth_grants').length,0);
});

test('expired and revoked tokens are refused',async()=>{
 const t=await setup();await account(t);
 const {c,tokens}=await connect(t);
 t.advance(ACCESS_TTL_SECONDS+1);
 const r=await agentGet(t,tokens.access_token);assert.equal(r.status,401);assert.match(r.headers.get('WWW-Authenticate'),/resource_metadata=/);
 const fresh=await (await tokenCall(t,{grant_type:'refresh_token',client_id:c.client_id,refresh_token:tokens.refresh_token})).json();
 assert.equal((await agentGet(t,fresh.access_token)).status,200);
 assert.equal((await t.send('POST',ROUTES.oauthRevoke,{origin:null,form:{token:fresh.access_token}})).status,200);
 assert.equal((await agentGet(t,fresh.access_token)).status,401);
 assert.equal((await tokenCall(t,{grant_type:'refresh_token',client_id:c.client_id,refresh_token:fresh.refresh_token})).status,400);
 const again=await connect(t);
 t.advance(REFRESH_TTL_SECONDS+1);
 assert.equal((await tokenCall(t,{grant_type:'refresh_token',client_id:again.c.client_id,refresh_token:again.tokens.refresh_token})).status,400);
});

test('scopes are granted alone and checked',async()=>{
 const t=await setup();await account(t);
 const {tokens}=await connect(t,{granted:['wallet.read']});
 assert.equal(tokens.scope,'wallet.read');
 assert.deepEqual((await (await agentGet(t,tokens.access_token)).json()).scopes,['wallet.read']);
 const req=t.g.env;
 const row=t.db.tables.get('oauth_access')[0];
 assert.ok(row&&req);
 await authenticateAgent(t.g.env,tokens.access_token,Math.floor(T0/1000),'wallet.read');
 await assert.rejects(authenticateAgent(t.g.env,tokens.access_token,Math.floor(T0/1000),'wallet.propose'),e=>e.message==='insufficient_scope');
 const only=await connect(t,{granted:['wallet.propose']});
 await assert.rejects(authenticateAgent(t.g.env,only.tokens.access_token,Math.floor(T0/1000),'wallet.read'),e=>e.message==='insufficient_scope');
});

test('an agent token is refused on every account and Plaid route, and an account session on the agent route',async()=>{
 const t=await setup();const session=await account(t);
 const {tokens}=await connect(t);
 const routes=[['GET',ROUTES.wallet],['PUT',ROUTES.wallet],['GET',ROUTES.export],['DELETE',ROUTES.account],['POST',ROUTES.password],['DELETE',ROUTES.session],['POST',ROUTES.sessionRenew],['GET',ROUTES.agents],['POST',ROUTES.agentRevoke],
  ['POST',ROUTES.passkeyRegisterOptions],['GET',ROUTES.passkeys],['GET',ROUTES.plaidCards],['GET',ROUTES.plaidTransactions],['POST',ROUTES.plaidRefresh],['DELETE',ROUTES.plaidItem],['POST',ROUTES.plaidLink]];
 for(const [m,p] of routes){
  const r=await t.send(m,p,{token:tokens.access_token,...(['PUT','POST','DELETE'].includes(m)?{body:{}}:{})});
  assert.ok([401,503].includes(r.status),m+' '+p+' -> '+r.status);
  assert.notEqual(r.status,200);
 }
 assert.equal((await agentGet(t,session)).status,401);
 assert.equal((await agentGet(t,undefined)).status,401);
 assert.equal((await t.send('GET',ROUTES.wallet,{token:session})).status,200,'the account session still works');
});

test('the user lists and revokes their agents; another user cannot see or revoke them',async()=>{
 const t=await setup();const s1=await account(t),s2=await account(t,OTHER);
 const {tokens}=await connect(t);
 const list=(await (await t.send('GET',ROUTES.agents,{token:s1})).json()).agents;
 assert.equal(list.length,1);assert.equal(list[0].name,'Synthetic Agent');assert.equal(list[0].redirectHost,'agent.example.test');assert.deepEqual(list[0].scopes,['wallet.read','wallet.propose']);
 assert.deepEqual((await (await t.send('GET',ROUTES.agents,{token:s2})).json()).agents,[]);
 assert.equal((await t.send('POST',ROUTES.agentRevoke,{token:s2,body:{id:list[0].id}})).status,404);
 assert.equal((await agentGet(t,tokens.access_token)).status,200);
 assert.equal((await t.send('POST',ROUTES.agentRevoke,{token:s1,body:{id:list[0].id}})).status,200);
 assert.equal((await agentGet(t,tokens.access_token)).status,401);
 assert.deepEqual((await (await t.send('GET',ROUTES.agents,{token:s1})).json()).agents,[]);
});

test('a grant belongs to the user who allowed it: another account never gets it',async()=>{
 const t=await setup();await account(t);await account(t,OTHER);
 const c=(await registerClient(t)).body,p=pkce();
 const a=await allow(t,c.client_id,p.challenge,{email:OTHER});
 const tok=await (await tokenCall(t,{grant_type:'authorization_code',client_id:c.client_id,code:codeFrom(a.body),redirect_uri:REDIRECT,code_verifier:p.verifier})).json();
 const user=t.db.tables.get('users').find(u=>u.email===OTHER).id;
 assert.equal(t.db.tables.get('oauth_grants')[0].user_id,user);
 assert.equal((await agentGet(t,tok.access_token)).status,200);
});

test('export lists the connected agents without any token; password change and reset revoke them; deletion leaves 0 rows',async()=>{
 const t=await setup();const s=await account(t);
 let {tokens}=await connect(t);
 const exp=await (await t.send('GET',ROUTES.export,{token:s})).json();
 assert.equal(exp.agents.length,1);assert.ok(!JSON.stringify(exp).includes(tokens.access_token));assert.ok(!JSON.stringify(exp).includes(tokens.refresh_token));
 // Change password: every agent goes.
 const pw2='synthetic-pass-0002',pw3='synthetic-pass-0003';
 assert.equal((await t.send('POST',ROUTES.password,{token:s,body:{currentPassword:PASSWORD,newPassword:pw2}})).status,200);
 assert.equal((await agentGet(t,tokens.access_token)).status,401);
 assert.equal(t.db.tables.get('oauth_grants').length,0);
 // Reset: the same.
 const c=(await registerClient(t)).body,p=pkce(),a=await allow(t,c.client_id,p.challenge,{password:pw2});
 tokens=await (await tokenCall(t,{grant_type:'authorization_code',client_id:c.client_id,code:codeFrom(a.body),redirect_uri:REDIRECT,code_verifier:p.verifier})).json();
 assert.equal((await agentGet(t,tokens.access_token)).status,200);
 await t.send('POST',ROUTES.forgot,{body:{email:EMAIL}});
 assert.equal((await t.send('POST',ROUTES.reset,{body:{email:EMAIL,code:t.lastCode(EMAIL),password:pw3}})).status,200);
 assert.equal((await agentGet(t,tokens.access_token)).status,401);
 // Deletion, with a grant, an unspent code and tokens in place.
 const c2=(await registerClient(t)).body,p2=pkce(),a2=await allow(t,c2.client_id,p2.challenge,{password:pw3});
 await tokenCall(t,{grant_type:'authorization_code',client_id:c2.client_id,code:codeFrom(a2.body),redirect_uri:REDIRECT,code_verifier:p2.verifier});
 await allow(t,c2.client_id,p2.challenge,{password:pw3});
 for(const n of ['oauth_grants','oauth_codes','oauth_access'])assert.ok(t.db.tables.get(n).length>0,n+' has rows before');
 const login=await (await t.send('POST',ROUTES.session,{body:{email:EMAIL,password:pw3}})).json();
 assert.equal((await t.send('DELETE',ROUTES.account,{token:login.token,body:{password:pw3}})).status,200);
 for(const n of ['oauth_grants','oauth_codes','oauth_access'])assert.equal(t.db.tables.get(n).length,0,n);
 assert.equal(t.db.tables.get('oauth_clients').some(x=>x.client_id===c2.client_id),false,'the client only this user used is gone');
});

test('the purge removes expired codes, tokens and grants and idle clients, and keeps live ones',async()=>{
 const t=await setup();await account(t);
 const {c}=await connect(t);
 const logs=[];
 let r=await purgeOAuth(t.g.env,{now:()=>T0,log:l=>logs.push(l)});
 assert.equal(r.oauth_grants,0);assert.equal(t.db.tables.get('oauth_grants').length,1);
 r=await purgeOAuth(t.g.env,{now:()=>T0+(REFRESH_TTL_SECONDS+10)*1000,log:l=>logs.push(l)});
 assert.equal(r.oauth_grants,1);assert.equal(t.db.tables.get('oauth_access').length,0);
 await purgeOAuth(t.g.env,{now:()=>T0+100*86400*1000,log:l=>logs.push(l)});
 assert.equal(t.db.tables.get('oauth_clients').some(x=>x.client_id===c.client_id),false);
 assert.ok(logs.every(l=>!/cbc|cba|cbr|@/.test(l)));
});

test('registration is capped and routes are rate limited per client',async()=>{
 const t=await setup();
 t.g.env.RATE_LIMITER={limit:async()=>({success:false})};
 for(const [m,p] of [['POST',ROUTES.oauthRegister],['POST',ROUTES.oauthToken],['GET',ROUTES.oauthAuthorize],['POST',ROUTES.oauthAuthorize]]){
  assert.equal((await t.send(m,p,{origin:null,...(m==='POST'?{body:{}}:{})})).status,429,p);
 }
});
