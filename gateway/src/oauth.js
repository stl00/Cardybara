// OAuth for an outside agent (stl00/Cardybara#1397, epic #1392; docs/GATEWAY.md "Agent access"). An agent the user chose
// (Claude, ChatGPT, ...) gets its own scoped, revocable credential, separate from the account session:
// - access tokens `cba_...` (1 hour) and refresh tokens `cbr_...` (30 days, rotated on every use, reuse revokes the grant);
// - the account session `cbs_...` is refused here and an agent token is refused on every /v2/account and /v2/plaid
//   route, because accounts.bearer() only accepts `cbs_`;
// - scopes `wallet.read` and `wallet.propose`, each grantable alone; no scope for amounts or last digits.
// Spec: MCP authorization of revision 2025-06-18 (OAuth 2.1 draft, RFC 8414 server metadata, RFC 9728 protected resource
// metadata, RFC 7591 dynamic client registration, RFC 7636 PKCE S256, RFC 8707 `resource`). No library: the flow is small,
// the Worker already hand-rolls its account code on WebCrypto, and a dependency would be new supply chain.
// Everything is behind AGENT_OAUTH=1 (unset in production). Codes, tokens and refresh tokens are stored only as SHA-256.
// Nothing here logs; the gateway's one log line carries route, status, error code and a hash of the user id.
import {AccountError,verifyCredentials,sha256,b64u,randomBytes,one,run,sec} from './accounts.js';

export const SCOPES=['wallet.read','wallet.propose'];
export const MCP_PATH='/v2/mcp';
export const ACCESS_TTL_SECONDS=3600;
export const REFRESH_TTL_SECONDS=30*86400;
export const CODE_TTL_SECONDS=300;
export const MAX_CLIENTS=2000;
export const CLIENT_IDLE_SECONDS=90*86400;
export const PURGE_PER_TABLE=500;

export const oauthEnabled=env=>env.AGENT_OAUTH==='1';

/** An OAuth error answer: {error, error_description?} with the status. */
export class OAuthError extends Error{constructor(error,status=400,description){super(error);this.status=status;this.description=description;}}
const bad=(error,status,description)=>{throw new OAuthError(error,status,description);};
/** The consent page cannot say where to send the user (client or redirect not trusted): it shows an error, no redirect. */
export class PageError extends Error{}

const plain=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const newToken=prefix=>prefix+b64u(randomBytes(32));
const newId=prefix=>prefix+b64u(randomBytes(16));
const TOKEN=/^cb[acr]_[A-Za-z0-9_-]{43}$/;
export function agentBearer(request){const m=/^Bearer (cba_[A-Za-z0-9_-]{43})$/.exec(request.headers.get('Authorization')||'');return m?m[1]:null;}

// --- Metadata (RFC 8414, RFC 9728). Public documents; no credential.
export function serverMetadata(origin){
 return {issuer:origin,authorization_endpoint:origin+'/v2/oauth/authorize',token_endpoint:origin+'/v2/oauth/token',
  registration_endpoint:origin+'/v2/oauth/register',revocation_endpoint:origin+'/v2/oauth/revoke',
  response_types_supported:['code'],grant_types_supported:['authorization_code','refresh_token'],
  code_challenge_methods_supported:['S256'],token_endpoint_auth_methods_supported:['none'],scopes_supported:SCOPES,
  authorization_response_iss_parameter_supported:true};
}
export function resourceMetadata(origin){
 return {resource:origin+MCP_PATH,authorization_servers:[origin],scopes_supported:SCOPES,bearer_methods_supported:['header'],
  resource_name:'Cardybara wallet'};
}

// --- Redirect URIs: https, or http on a loopback host (native agents); no fragment, no credentials; matched exactly later.
export function parseRedirect(value){
 if(typeof value!=='string'||value.length>512)return null;
 let u;try{u=new URL(value);}catch{return null;}
 if(u.hash||u.username||u.password||value.includes('#'))return null;
 const loop=['127.0.0.1','[::1]','localhost'].includes(u.hostname);
 if(!(u.protocol==='https:'||(u.protocol==='http:'&&loop)))return null;
 return {uri:value,host:u.host};
}
const cleanName=v=>typeof v==='string'?[...v].filter(c=>c>=' '&&c!=='\u007f').join('').trim().slice(0,80):'';

/** POST /v2/oauth/register (RFC 7591): a public client, no secret. Its name is whatever the agent says; it is not verified. */
export async function register({env,body:b,now:ms}){
 if(!plain(b))bad('invalid_client_metadata');
 const name=cleanName(b.client_name);
 if(!name)bad('invalid_client_metadata',400,'client_name is required');
 if(!Array.isArray(b.redirect_uris)||!b.redirect_uris.length||b.redirect_uris.length>5||!b.redirect_uris.every(u=>parseRedirect(u)))bad('invalid_redirect_uri',400,'1 to 5 https or loopback redirect URIs');
 if(b.token_endpoint_auth_method!==undefined&&b.token_endpoint_auth_method!=='none')bad('invalid_client_metadata',400,'public clients only');
 const allowedGrants=['authorization_code','refresh_token'];
 if(b.grant_types!==undefined&&!(Array.isArray(b.grant_types)&&b.grant_types.every(g=>allowedGrants.includes(g))))bad('invalid_client_metadata',400,'grant types');
 if(b.response_types!==undefined&&!(Array.isArray(b.response_types)&&b.response_types.every(g=>g==='code')))bad('invalid_client_metadata',400,'response types');
 const count=await one(env.DB,'SELECT COUNT(*) AS n FROM oauth_clients');
 if((count?.n??0)>=MAX_CLIENTS)bad('temporarily_unavailable',503);
 const clientId=newId('cbcl_'),now=sec(ms),uris=[...new Set(b.redirect_uris)];
 await run(env.DB,'INSERT INTO oauth_clients (client_id, name, redirect_uris, created_at, last_used_at) VALUES (?, ?, ?, ?, ?)',clientId,name,JSON.stringify(uris),now,now);
 return {status:201,body:{client_id:clientId,client_name:name,redirect_uris:uris,grant_types:allowedGrants,response_types:['code'],token_endpoint_auth_method:'none',client_id_issued_at:now}};
}

// --- Authorization request.
const CHALLENGE=/^[A-Za-z0-9_-]{43}$/;
function parseScopes(value){
 if(value==null||value==='')return [...SCOPES];
 if(typeof value!=='string')return null;
 const list=[...new Set(value.split(' ').filter(Boolean))];
 return list.length&&list.every(s=>SCOPES.includes(s))?list:null;
}
/**
 * Checks an authorization request. A client or redirect that does not match throws PageError (nothing redirects to an
 * unregistered address); any other problem is an `error` the page can send to the registered redirect.
 */
async function checkRequest(env,origin,p){
 if(!plain(p))throw new PageError();
 const client=typeof p.client_id==='string'?await one(env.DB,'SELECT client_id, name, redirect_uris FROM oauth_clients WHERE client_id = ?',p.client_id):null;
 if(!client)throw new PageError();
 const uris=JSON.parse(client.redirect_uris);
 if(typeof p.redirect_uri!=='string'||!uris.includes(p.redirect_uri))throw new PageError();
 const redirect=parseRedirect(p.redirect_uri),state=typeof p.state==='string'&&p.state.length<=512?p.state:'';
 const fail=(error)=>({error,client,redirect,state});
 if(p.response_type!=='code')return fail('unsupported_response_type');
 if(typeof p.code_challenge!=='string'||!CHALLENGE.test(p.code_challenge)||p.code_challenge_method!=='S256')return fail('invalid_request');
 if(p.resource!==undefined&&p.resource!==''&&p.resource!==origin+MCP_PATH)return fail('invalid_target');
 const scopes=parseScopes(p.scope);
 if(!scopes)return fail('invalid_scope');
 return {client,redirect,state,scopes,challenge:p.code_challenge};
}
const redirectTo=(uri,params)=>{const u=new URL(uri);for(const [k,v] of Object.entries(params))if(v!=='')u.searchParams.set(k,v);return u.toString();};

/** POST /v2/oauth/authorize (same origin, from the consent page): deny, or sign in and allow the chosen scopes. */
export async function authorize({env,body:b,now:ms,origin,audit}){
 let r;try{r=await checkRequest(env,origin,b);}catch(e){if(e instanceof PageError)bad('invalid_request',400);throw e;}
 const iss=origin;
 if(r.error)return {status:200,body:{redirect:redirectTo(r.redirect.uri,{error:r.error,state:r.state,iss})}};
 if(b.approve!==true)return {status:200,body:{redirect:redirectTo(r.redirect.uri,{error:'access_denied',state:r.state,iss})}};
 const granted=Array.isArray(b.granted)?[...new Set(b.granted)]:[];
 if(!granted.length||!granted.every(s=>r.scopes.includes(s)))bad('invalid_scope',400);
 const now=sec(ms);
 const user=await verifyCredentials({env,email:b.email,password:b.password,now});
 audit.userId=user.id;
 const code=newToken('cbc_');
 await run(env.DB,'INSERT INTO oauth_codes (code_hash, user_id, client_id, redirect_uri, scopes, challenge, expires_at, used, grant_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  await sha256(code),user.id,r.client.client_id,r.redirect.uri,granted.join(' '),r.challenge,now+CODE_TTL_SECONDS,0,'');
 await run(env.DB,'UPDATE oauth_clients SET last_used_at = ? WHERE client_id = ?',now,r.client.client_id);
 return {status:200,body:{redirect:redirectTo(r.redirect.uri,{code,state:r.state,iss})}};
}

// --- Tokens.
const pkceMatches=async(verifier,challenge)=>{
 if(typeof verifier!=='string'||!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier))return false;
 const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier)));
 return b64u(digest)===challenge;
};
async function dropGrant(env,grantId){
 await run(env.DB,'DELETE FROM oauth_access WHERE grant_id = ?',grantId);
 await run(env.DB,'DELETE FROM oauth_codes WHERE grant_id = ?',grantId);
 return await run(env.DB,'DELETE FROM oauth_grants WHERE id = ?',grantId);
}
async function issue(env,grantId,userId,now){
 const access=newToken('cba_');
 await run(env.DB,'INSERT INTO oauth_access (token_hash, grant_id, user_id, expires_at) VALUES (?, ?, ?, ?)',await sha256(access),grantId,userId,now+ACCESS_TTL_SECONDS);
 return access;
}
const tokenBody=(access,refresh,scopes)=>({access_token:access,token_type:'Bearer',expires_in:ACCESS_TTL_SECONDS,refresh_token:refresh,scope:scopes});

/** POST /v2/oauth/token (form body): authorization_code with PKCE, and refresh_token with rotation. */
export async function token({env,body:p,now:ms,origin,audit}){
 const now=sec(ms);
 if(!(p instanceof URLSearchParams))bad('invalid_request');
 const get=k=>p.get(k)||'';
 const clientId=get('client_id');
 const client=clientId?await one(env.DB,'SELECT client_id FROM oauth_clients WHERE client_id = ?',clientId):null;
 if(!client)bad('invalid_client',401);
 const resource=get('resource');
 if(resource&&resource!==origin+MCP_PATH)bad('invalid_target');
 const type=get('grant_type');
 if(type==='authorization_code'){
  const hash=await sha256(get('code'));
  const row=get('code')?await one(env.DB,'SELECT user_id, client_id, redirect_uri, scopes, challenge, expires_at, used, grant_id FROM oauth_codes WHERE code_hash = ?',hash):null;
  if(!row)bad('invalid_grant');
  // The code is spent by the first try, right or wrong; a second try means someone else may hold it: the grant it made goes.
  const spent=await run(env.DB,'UPDATE oauth_codes SET used = 1 WHERE code_hash = ? AND used = 0',hash);
  if(!(spent?.meta?.changes>0)){if(row.grant_id)await dropGrant(env,row.grant_id);bad('invalid_grant');}
  audit.userId=row.user_id;
  if(row.expires_at<=now||row.client_id!==clientId||row.redirect_uri!==get('redirect_uri')||!(await pkceMatches(get('code_verifier'),row.challenge)))bad('invalid_grant');
  const grantId=newId('g_'),refresh=newToken('cbr_');
  await run(env.DB,'INSERT INTO oauth_grants (id, user_id, client_id, scopes, created_at, refresh_hash, prev_refresh_hash, refresh_expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
   grantId,row.user_id,clientId,row.scopes,now,await sha256(refresh),'',now+REFRESH_TTL_SECONDS);
  await run(env.DB,'UPDATE oauth_codes SET grant_id = ? WHERE code_hash = ?',grantId,hash);
  await run(env.DB,'UPDATE oauth_clients SET last_used_at = ? WHERE client_id = ?',now,clientId);
  return {status:200,body:tokenBody(await issue(env,grantId,row.user_id,now),refresh,row.scopes)};
 }
 if(type==='refresh_token'){
  const presented=get('refresh_token');
  if(!TOKEN.test(presented))bad('invalid_grant');
  const hash=await sha256(presented);
  const g=await one(env.DB,'SELECT id, user_id, client_id, scopes, refresh_expires_at FROM oauth_grants WHERE refresh_hash = ?',hash);
  if(!g){
   // An already-rotated token is a copy: the grant is revoked, so neither the thief's nor the agent's token works.
   const old=await one(env.DB,'SELECT id, user_id FROM oauth_grants WHERE prev_refresh_hash = ?',hash);
   if(old){audit.userId=old.user_id;await dropGrant(env,old.id);}
   bad('invalid_grant');
  }
  audit.userId=g.user_id;
  if(g.client_id!==clientId)bad('invalid_grant');
  if(g.refresh_expires_at<=now){await dropGrant(env,g.id);bad('invalid_grant');}
  if(p.get('scope')!==null&&p.get('scope')!==''){const asked=parseScopes(p.get('scope')),have=g.scopes.split(' ');if(!asked||!asked.every(s=>have.includes(s)))bad('invalid_scope');}
  const refresh=newToken('cbr_');
  const rotated=await run(env.DB,'UPDATE oauth_grants SET refresh_hash = ?, prev_refresh_hash = ?, refresh_expires_at = ? WHERE id = ? AND refresh_hash = ?',await sha256(refresh),hash,now+REFRESH_TTL_SECONDS,g.id,hash);
  if(!(rotated?.meta?.changes>0))bad('invalid_grant');
  await run(env.DB,'DELETE FROM oauth_access WHERE grant_id = ?',g.id);
  await run(env.DB,'UPDATE oauth_clients SET last_used_at = ? WHERE client_id = ?',now,clientId);
  return {status:200,body:tokenBody(await issue(env,g.id,g.user_id,now),refresh,g.scopes)};
 }
 bad('unsupported_grant_type');
}

/** POST /v2/oauth/revoke (RFC 7009): whoever holds a token of the grant may end it; always 200. */
export async function revoke({env,body:p}){
 const t=p instanceof URLSearchParams?p.get('token')||'':'';
 if(TOKEN.test(t)){
  const hash=await sha256(t);
  const a=await one(env.DB,'SELECT grant_id FROM oauth_access WHERE token_hash = ?',hash);
  const g=a?{id:a.grant_id}:await one(env.DB,'SELECT id FROM oauth_grants WHERE refresh_hash = ?',hash);
  if(g)await dropGrant(env,g.id);
 }
 return {status:200,body:{}};
}

/**
 * The agent behind a bearer access token, for the MCP route (and GET /v2/agent/grant): unauthorized for no token, an
 * unknown, expired or revoked one, and for an account session (`cbs_`); insufficient_scope when the grant lacks `scope`.
 * nowSec is in seconds.
 */
export async function authenticateAgent(env,token,nowSec,scope){
 if(!token||!/^cba_[A-Za-z0-9_-]{43}$/.test(token))throw new AccountError('unauthorized');
 const hash=await sha256(token);
 const a=await one(env.DB,'SELECT grant_id, user_id, expires_at FROM oauth_access WHERE token_hash = ?',hash);
 if(!a)throw new AccountError('unauthorized');
 if(a.expires_at<=nowSec){await run(env.DB,'DELETE FROM oauth_access WHERE token_hash = ?',hash);throw new AccountError('unauthorized');}
 const g=await one(env.DB,'SELECT id, user_id, client_id, scopes FROM oauth_grants WHERE id = ?',a.grant_id);
 if(!g||g.user_id!==a.user_id)throw new AccountError('unauthorized');
 const scopes=g.scopes.split(' ');
 if(scope&&!scopes.includes(scope))throw new AccountError('insufficient_scope');
 const client=await one(env.DB,'SELECT name FROM oauth_clients WHERE client_id = ?',g.client_id);
 return {userId:g.user_id,grantId:g.id,clientId:g.client_id,scopes,clientName:client?.name||''};
}
/** GET /v2/agent/grant: what this agent token may do (never anything of the wallet). */
export async function grantInfo({env,agentToken,now:ms,audit}){
 const a=await authenticateAgent(env,agentToken,sec(ms),null);
 audit.userId=a.userId;
 return {status:200,body:{scopes:a.scopes,client:a.clientName}};
}

// --- The user's side (bearer account session): list and revoke connected agents.
const hostOf=uris=>{try{return parseRedirect(JSON.parse(uris)[0])?.host||'';}catch{return '';}};
export async function listGrants(env,userId){
 const grants=(await env.DB.prepare('SELECT id, client_id, scopes, created_at FROM oauth_grants WHERE user_id = ?').bind(userId).all()).results;
 const out=[];
 for(const g of grants){
  const c=await one(env.DB,'SELECT name, redirect_uris FROM oauth_clients WHERE client_id = ?',g.client_id);
  out.push({id:g.id,name:c?.name||'',redirectHost:c?hostOf(c.redirect_uris):'',scopes:g.scopes.split(' '),createdAt:g.created_at});
 }
 return out;
}
const missingTable=e=>/no such table/i.test(String(e?.message||e));
/** The rows of the OAuth tables are absent until migration 0005 is applied: nothing to list or delete then. */
export async function listGrantsSafe(env,userId){try{return await listGrants(env,userId);}catch(e){if(missingTable(e))return [];throw e;}}
/** Deletes every grant, token and code of a user, and the clients that no other grant uses. Used by delete, reset and change. */
export async function deleteUserAgents(env,userId){
 try{
  const grants=(await env.DB.prepare('SELECT id, client_id FROM oauth_grants WHERE user_id = ?').bind(userId).all()).results;
  await run(env.DB,'DELETE FROM oauth_access WHERE user_id = ?',userId);
  await run(env.DB,'DELETE FROM oauth_codes WHERE user_id = ?',userId);
  await run(env.DB,'DELETE FROM oauth_grants WHERE user_id = ?',userId);
  for(const clientId of new Set(grants.map(g=>g.client_id))){
   if(!(await one(env.DB,'SELECT id FROM oauth_grants WHERE client_id = ?',clientId)))await run(env.DB,'DELETE FROM oauth_clients WHERE client_id = ?',clientId);
  }
 }catch(e){if(!missingTable(e))throw e;}
}
/** POST /v2/account/agents/revoke {id}: only the user's own grant; another user's id is not_found. */
export async function revokeOwnGrant({env,userId,id}){
 if(typeof id!=='string'||!/^g_[A-Za-z0-9_-]{22}$/.test(id))throw new AccountError('bad_request');
 const g=await one(env.DB,'SELECT id FROM oauth_grants WHERE id = ? AND user_id = ?',id,userId);
 if(!g)throw new AccountError('not_found');
 await dropGrant(env,id);
 return {status:200,body:{status:'revoked'}};
}

/** The hourly purge of rows that can no longer have any effect. Counts only; never throws. */
export async function purgeOAuth(env,{now=Date.now,log=l=>console.log(l)}={}){
 if(!env?.DB||typeof env.DB.prepare!=='function')return {skipped:true};
 const t=sec(now()),counts={};
 const bounded=(table,cond)=>`DELETE FROM ${table} WHERE rowid IN (SELECT rowid FROM ${table} WHERE ${cond} LIMIT ?)`;
 const jobs={oauth_codes:['expires_at <= ?',t],oauth_access:['expires_at <= ?',t],oauth_grants:['refresh_expires_at <= ?',t],oauth_clients:['last_used_at <= ?',t-CLIENT_IDLE_SECONDS]};
 for(const [table,[cond,arg]] of Object.entries(jobs)){
  try{counts[table]=Number((await env.DB.prepare(bounded(table,cond)).bind(arg,PURGE_PER_TABLE).run())?.meta?.changes)||0;}catch{counts[table]='failed';}
 }
 log(JSON.stringify({purge_oauth:counts}));
 return counts;
}

// --- The consent page (GET /v2/oauth/authorize). Text in three languages, chosen by Accept-Language. The page only
// builds DOM with textContent from the JSON the server embeds, so a client name can never become markup.
const TEXT={
 'en-US':{title:'Connect an outside agent',lead:'An agent wants access to your Cardybara wallet.',agent:'Agent name',unverified:'This name was typed by whoever made the agent. Cardybara has not verified it.',
  host:'After you answer, you go back to',scopes:'Allow it to',
  'wallet.read':'Read your cards, credits and calculations. It cannot see amounts or last digits.','wallet.propose':'Send changes for you to review in Cardybara. Nothing changes until you confirm it there.',
  email:'Email',password:'Password',allow:'Allow',deny:'Deny',none:'Pick at least one thing to allow.',invalid:'Wrong email or password.',locked:'Too many tries. Wait a few minutes.',failed:'Something went wrong. Try again.',
  bad:'This link is not valid. Go back to the agent and start again.',off:'Connecting agents is not available.'},
 'zh-CN':{title:'连接外部助手',lead:'有一个助手想使用你在卡疲扒拉里的卡包。',agent:'助手名称',unverified:'这个名称是助手的开发者自己填的，卡疲扒拉没有核实。',
  host:'你做出选择后，会回到',scopes:'允许它',
  'wallet.read':'读取你的卡、额度福利和计算结果。它看不到金额和卡号后几位。','wallet.propose':'把修改建议发给你，由你在卡疲扒拉里审核。你确认之前不会有任何改动。',
  email:'邮箱',password:'密码',allow:'允许',deny:'拒绝',none:'请至少选一项允许。',invalid:'邮箱或密码不对。',locked:'尝试次数太多，请等几分钟。',failed:'出错了，请重试。',
  bad:'这个链接无效。请回到助手那边重新开始。',off:'暂时不能连接助手。'},
 'zh-TW':{title:'連接外部助理',lead:'有一個助理想使用你在卡疲扒拉裡的卡包。',agent:'助理名稱',unverified:'這個名稱是助理的開發者自己填的，卡疲扒拉沒有核實。',
  host:'你做出選擇後，會回到',scopes:'允許它',
  'wallet.read':'讀取你的卡、額度福利和計算結果。它看不到金額和卡號後幾位。','wallet.propose':'把修改建議送給你，由你在卡疲扒拉裡審核。你確認之前不會有任何改動。',
  email:'電子郵件',password:'密碼',allow:'允許',deny:'拒絕',none:'請至少選一項允許。',invalid:'電子郵件或密碼不對。',locked:'嘗試次數太多，請等幾分鐘。',failed:'出錯了，請重試。',
  bad:'這個連結無效。請回到助理那邊重新開始。',off:'暫時不能連接助理。'},
};
export function pageLanguage(header){
 const h=String(header||'').toLowerCase();
 if(/^zh-(tw|hk|mo)|^zh-hant/.test(h))return 'zh-TW';
 if(/^zh/.test(h))return 'zh-CN';
 return 'en-US';
}
const SCRIPT=`(()=>{
const D=JSON.parse(document.getElementById('d').textContent),T=D.text,$=id=>document.getElementById(id);
document.documentElement.lang=D.lang;document.title=T.title;
$('title').textContent=T.title;$('lead').textContent=T.lead;
$('agentL').textContent=T.agent;$('agent').textContent=D.client;$('unv').textContent=T.unverified;
$('hostL').textContent=T.host;$('host').textContent=D.host;$('scopesL').textContent=T.scopes;
$('emailL').textContent=T.email;$('pwL').textContent=T.password;$('allow').textContent=T.allow;$('deny').textContent=T.deny;
const boxes=D.scopes.map(s=>{const l=document.createElement('label'),c=document.createElement('input');c.type='checkbox';c.checked=true;c.value=s;
 l.append(c,' ',T[s]);l.className='sc';$('scopes').append(l);return c;});
const send=async approve=>{
 $('msg').textContent='';
 const granted=boxes.filter(c=>c.checked).map(c=>c.value);
 if(approve&&!granted.length){$('msg').textContent=T.none;return;}
 $('allow').disabled=$('deny').disabled=true;
 try{
  const r=await fetch(location.pathname,{method:'POST',headers:{'Content-Type':'application/json'},credentials:'omit',
   body:JSON.stringify({...D.request,approve,granted,email:approve?$('email').value:'',password:approve?$('pw').value:''})});
  const j=await r.json().catch(()=>({}));
  if(r.ok&&j.redirect){location.assign(j.redirect);return;}
  const c=j.error&&j.error.code||j.error;
  $('msg').textContent=c==='invalid_credentials'?T.invalid:c==='account_locked'?T.locked:T.failed;
 }catch{$('msg').textContent=T.failed;}
 $('allow').disabled=$('deny').disabled=false;
};
$('allow').onclick=()=>send(true);$('deny').onclick=()=>send(false);
})();`;
const STYLE='body{font:16px/1.5 system-ui,sans-serif;max-width:30rem;margin:2rem auto;padding:0 1rem;color:#1f1f1f}h1{font-size:1.3rem}.k{color:#666;font-size:.85rem}.sc{display:block;margin:.4rem 0}input[type=email],input[type=password]{display:block;width:100%;padding:.5rem;margin:.2rem 0 .8rem;box-sizing:border-box}button{padding:.6rem 1.2rem;margin-right:.5rem;font-size:1rem}#msg{color:#b00020;min-height:1.5rem}';
const nonce=()=>b64u(randomBytes(16));
const pageHeaders=n=>({'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer',
 'Content-Security-Policy':`default-src 'none'; script-src 'nonce-${n}'; style-src 'nonce-${n}'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'`});
const safeJson=v=>JSON.stringify(v).replace(/</g,'\\u003c').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
const errorPage=(lang,key)=>{const n=nonce(),T=TEXT[lang];
 return {status:400,headers:pageHeaders(n),html:`<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Cardybara</title><style nonce="${n}">${STYLE}</style><p>${T[key]}</p></html>`};};
export const disabledPage=lang=>({...errorPage(lang,'off'),status:404});

/** GET /v2/oauth/authorize: validates the request and shows the consent screen. */
export async function authorizePage({env,params,origin,acceptLanguage}){
 const lang=pageLanguage(acceptLanguage);
 const p=Object.fromEntries(['response_type','client_id','redirect_uri','code_challenge','code_challenge_method','scope','state','resource'].map(k=>[k,params.get(k)??undefined]).filter(([,v])=>v!==undefined));
 let r;try{r=await checkRequest(env,origin,p);}catch(e){if(e instanceof PageError)return errorPage(lang,'bad');throw e;}
 // A request with a problem goes back to the agent's registered redirect with the OAuth error; no screen.
 if(r.error)return {status:302,headers:{Location:redirectTo(r.redirect.uri,{error:r.error,state:r.state,iss:origin}),'Cache-Control':'no-store'},html:null};
 const n=nonce(),T=TEXT[lang];
 const data={lang,text:T,client:r.client.name,host:r.redirect.host,scopes:r.scopes,request:p};
 const html=`<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Cardybara</title><style nonce="${n}">${STYLE}</style>
<h1 id="title"></h1><p id="lead"></p>
<p><span class="k" id="agentL"></span><br><strong id="agent"></strong><br><span class="k" id="unv"></span></p>
<p><span class="k" id="hostL"></span> <strong id="host"></strong></p>
<p class="k" id="scopesL"></p><div id="scopes"></div>
<label id="emailL" class="k" for="email"></label><input id="email" type="email" autocomplete="username">
<label id="pwL" class="k" for="pw"></label><input id="pw" type="password" autocomplete="current-password">
<p id="msg" role="alert"></p><button id="allow" type="button"></button><button id="deny" type="button"></button>
<script type="application/json" id="d" nonce="${n}">${safeJson(data)}</script><script nonce="${n}">${SCRIPT}</script></html>`;
 return {status:200,headers:pageHeaders(n),html};
}
