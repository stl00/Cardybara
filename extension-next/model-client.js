// The one model client for the extension and the PWA: wallet chat and card-type suggestions, all through the Cardybara
// hosted gateway, which needs no credential (no invite code since 2026-11-16) and is on by default. The user's own
// provider key and model-assisted bank parsing were retired (owner decision 2026-12-13, #1115, #1130): no code path
// sends a request to a model provider's host, and bank parsing is rule-based only.
// KEY_STORE holds only the on/off setting of the hosted service. A record an older build saved with an own key in it
// is deleted (retireOwnKey) and the user is told once that the assistant now uses the hosted service.
export const KEY_STORE='cardybara-model-key';
// The hosted gateway (gateway/ in this repo, docs/GATEWAY.md). It must equal the manifest's optional host
// permission, which builds from before 2026-11-16 asked for; requests to it are plain CORS requests the gateway
// allows for extension origins, so it needs no permission. A name under .invalid marks the hosted service as not open.
export const GATEWAY_ORIGIN='https://cardybara-gateway.cardybara.workers.dev';
export const gatewayConfigured=!new URL(GATEWAY_ORIGIN).hostname.endsWith('.invalid');
export const HOSTED='cardybara';
export const PROVIDERS={
 [HOSTED]:{label:'Cardybara 托管服务',origin:GATEWAY_ORIGIN,chat:GATEWAY_ORIGIN+'/v1/chat/completions',agent:GATEWAY_ORIGIN+'/v1/chat',check:GATEWAY_ORIGIN+'/v1/invite',model:'deepseek-flash',hosted:true},
};
// Stores of the retired paths, removed on update: the developer own-key flag and the bank-parser model consent
// (extension-next/parser-client.js PARSER_SETTINGS keeps only its reading scope).
const DEV_OWN_KEY='cardybara-dev-own-key';
const PARSER_SETTINGS='cardybara-parser-settings';
/** Set when retireOwnKey deleted a stored own key; the wallet shows its notice once (takeAssistantNotice). */
export const NOTICE_KEY='cardybara-assistant-hosted-notice';
function local(){return globalThis.chrome?.storage?.local||null;}
/**
 * The update step (#1130): deletes a stored own provider key, the developer flag and the parser's model consent, and
 * leaves a one-time notice when a key was deleted. The provider hosts left the manifest, so Chrome holds no grant for
 * them. Idempotent; never reads the key's value beyond telling that one is there, and never logs or returns it.
 */
export async function retireOwnKey(){
 const store=local();if(!store)return {removed:false};
 const saved=(await store.get(KEY_STORE))?.[KEY_STORE];
 const ownKey=saved!=null&&!(typeof saved==='object'&&PROVIDERS[saved.provider]?.hosted);
 if(ownKey){
  // The hosted service keeps the user's on/off choice; a broken record turns it on, as with nothing saved.
  await store.set({[KEY_STORE]:{provider:HOSTED,enabled:saved?.enabled!==false},[NOTICE_KEY]:true});
 }
 const parser=(await store.get(PARSER_SETTINGS))?.[PARSER_SETTINGS];
 if(parser&&typeof parser==='object'&&('enabled' in parser||'cloudConsent' in parser))await store.set({[PARSER_SETTINGS]:{scope:parser.scope==='full'?'full':'mvp'}});
 await store.remove(DEV_OWN_KEY);
 return {removed:ownKey};
}
/** True once after retireOwnKey deleted a key, then false: the wallet's one notice that the assistant now uses the hosted service. */
export async function takeAssistantNotice(){
 const store=local();if(!store)return false;
 try{const pending=(await store.get(NOTICE_KEY))?.[NOTICE_KEY]===true;if(pending)await store.remove(NOTICE_KEY);return pending;}catch{return false;}
}
/**
 * The saved setting of the hosted service {provider:HOSTED,enabled}. With nothing saved the hosted service is on (when it
 * is open). A record from an older build that still holds an invite code or an own key is rewritten without it.
 */
async function readKey(){
 const store=local();
 // The web wallet (#389) has no extension storage: the hosted service is always on.
 if(!store)return gatewayConfigured?{provider:HOSTED,enabled:true,default:true}:null;
 let saved=(await store.get(KEY_STORE))[KEY_STORE];
 if(saved!=null&&!PROVIDERS[saved?.provider]?.hosted){await retireOwnKey();saved=(await store.get(KEY_STORE))[KEY_STORE];}
 if(saved&&PROVIDERS[saved.provider]?.hosted){
  const hosted={provider:HOSTED,enabled:saved.enabled!==false,...(saved.savedAt?{savedAt:saved.savedAt}:{})};
  if('key' in saved)await store.set({[KEY_STORE]:hosted});
  return gatewayConfigured?hosted:null;
 }
 return gatewayConfigured?{provider:HOSTED,enabled:true,default:true}:null;
}
/**
 * This build, named on every request to the hosted service (#881) so the gateway's metrics can tell which builds still
 * call it before a tool schema changes: the web build's short commit (Vite defines __WEB_COMMIT__ there,
 * src/platform/web.js), else the extension manifest's version_name (packages before #1137, e.g.
 * 0.2.0-beta.1) or version (the product version, e.g. 1.0.569).
 * Only a value of the gateway's shape (gateway/src/metrics.js CLIENT_BUILD) is sent; anything else sends nothing.
 */
const BUILD=/^[0-9][0-9A-Za-z.-]{0,31}$|^[0-9a-f]{7,12}$/;
export function clientBuild(){
 let build=null;
 if(typeof __WEB_COMMIT__==='string'&&__WEB_COMMIT__)build=__WEB_COMMIT__;
 else try{const m=globalThis.chrome?.runtime?.getManifest?.();build=m?.version_name||m?.version||null;}catch{}
 return typeof build==='string'&&BUILD.test(build)?build:null;
}
// A query parameter, not a header or body field: a gateway from before #881 ignores it, while a new header would fail
// its CORS preflight and a new body field its strict /v1/chat body check.
export function withBuild(url){
 const build=clientBuild();if(!build)return url;
 const u=new URL(url);u.searchParams.set('build',build);return u.href;
}
export async function keyStatus(){
 const saved=await readKey();if(!saved)return {saved:false,enabled:false,permission:false,ready:false};
 const target=PROVIDERS[HOSTED],enabled=saved.enabled!==false;
 // The hosted service needs no key and no host permission; `saved` stays false, as nothing secret is stored.
 return {saved:false,provider:HOSTED,hosted:true,label:target.label,model:target.model,enabled,permission:true,ready:enabled};
}
export async function isModelReady(){return (await keyStatus()).ready;}
export async function setModelEnabled(enabled){
 const saved=await readKey();if(!saved||!local())throw Error('model_not_ready');
 const {default:_,...record}=saved;
 await local().set({[KEY_STORE]:{...record,enabled:!!enabled}});return keyStatus();
}
// The wallet's own account session (src/walletSync.js ACCOUNT_SESSION_KEY, in the page's localStorage; the extension's
// background has none). A model request carries it only so the gateway counts a signed-in user's use by account instead of
// by network (#1584): the service needs no credential, and answers the same without it. A session that has run out is not sent.
export const SESSION_STORE='cardybara-account-session-v1';
function accountHeader(){
 try{
  const s=JSON.parse(globalThis.localStorage.getItem(SESSION_STORE));
  if(!/^cbs_[A-Za-z0-9_-]{43}$/.test(s?.token)||(Number.isFinite(s.expiresAt)&&s.expiresAt*1000<=Date.now()))return {};
  return {Authorization:'Bearer '+s.token};
 }catch{return {};}
}
async function send(url,{method='POST',body,signal,timeout=45000}){
 if(new URL(url).origin!==GATEWAY_ORIGIN)throw Error('unexpected_model_destination');
 const signals=[AbortSignal.timeout(timeout),signal].filter(Boolean);
 let response;
 try{response=await fetch(withBuild(url),{method,headers:body?{'Content-Type':'application/json',...accountHeader()}:{},...(body?{body:JSON.stringify(body)}:{}),credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.any(signals)});}
 catch(error){if(signal?.aborted)throw error;throw Error('model_failed');}
 // Error codes only. The gateway's own error codes are a fixed list and are read from its body; anything else
 // becomes model_failed, so gateway or provider text never travels further.
 if(!response.ok)throw Error(await gatewayError(response));
 try{return await response.json();}catch{throw Error('model_failed');}
}
// daily_requests / daily_tokens: this account, or this network when signed out, reached its own line for the day.
// monthly_budget: the account's month, or the service's daily or monthly budget, is used up. The answer's `limit` says which.
const GATEWAY_ERRORS={daily_requests:'hosted_client_cap',daily_tokens:'hosted_client_cap',monthly_budget:'hosted_over_cap',provider_rate_limited:'model_rate_limited',rate_limited:'model_rate_limited'};
// The model answered but the assistant could not use it (gateway/src/agent.js AGENT_ERRORS, #1642): not an outage of the AI service.
const ASSISTANT_ERRORS=['agent_failed','answer_truncated','invalid_model_output','empty_answer','invalid_response','invalid_repair','invalid_tools','duplicate_tools','invalid_tool','invalid_arguments','invalid_tool_results','invalid_round'];
/** The code the wallet shows for a gateway error code, from a response or a streamed error event. */
export const hostedError=code=>code==='too_large'?'tool_limit':['answer_not_grounded','tool_limit'].includes(code)?code:Object.hasOwn(GATEWAY_ERRORS,code)?GATEWAY_ERRORS[code]:ASSISTANT_ERRORS.includes(code)?'assistant_failed':'model_failed';
async function gatewayError(response){
 let code=null;try{code=(await response.json())?.error?.code;}catch{}
 return Object.hasOwn(GATEWAY_ERRORS,code)?GATEWAY_ERRORS[code]:'model_failed';
}
async function ready(){const saved=await readKey();if(!saved||saved.enabled===false)throw Error('model_not_ready');return saved;}
/** Checks the hosted service with a request that costs nothing. */
export async function testKey(){
 await ready();
 await send(PROVIDERS[HOSTED].check,{method:'POST',timeout:10000});
 return true;
}
/** A provider request body as built by agent-core or the chat protocol, sent to the hosted gateway. */
export async function completeBody(body,{signal,timeout}={}){
 await ready();const target=PROVIDERS[HOSTED];
 return send(target.chat,{body:{...body,model:target.model},signal,timeout});
}
export async function completeChat({messages,tools,toolChoice='auto',maxTokens=1800,temperature=0.2,signal}){
 const response=await completeBody({messages,...(tools?{tools,tool_choice:toolChoice}:{}),max_tokens:maxTokens,temperature,thinking:{type:'disabled'}},{signal});
 const choice=response.choices?.[0];
 return {message:choice?.message||null,finishReason:choice?.finish_reason||null,usage:response.usage||null};
}
export async function completeJSON({system,user,maxTokens=600,signal}){
 const response=await completeBody({messages:[{role:'system',content:system},{role:'user',content:user}],response_format:{type:'json_object'},max_tokens:maxTokens,temperature:0,thinking:{type:'disabled'}},{signal});
 const message=response.choices?.[0]?.message,finishReason=response.choices?.[0]?.finish_reason;
 if(finishReason==='length')throw Error('answer_truncated');
 try{const parsed=JSON.parse(message?.content||'');if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw Error();return parsed;}catch{throw Error('invalid_json');}
}
/**
 * The hosted assistant (stl00/Cardybara#210): posts one /v1/chat request (no credential needed) and returns the
 * response body, a stream of server-sent events (src/cloudProtocol.js). Only the hosted service has this route.
 * Gateway errors become the same codes as for completions; a connection that fails becomes model_failed.
 */
export async function postAgent(body,{signal,timeout=30000,idle=200000,enteredPoints=false}={}){
 await ready();const target=PROVIDERS[HOSTED];
 // A turn may hold several model calls, so the whole stream has no limit: it fails when the response does not start
 // within timeout, or when nothing arrives for idle (longer than a provider call takes to start streaming).
 const stall=new AbortController();let timer=setTimeout(()=>stall.abort(),timeout);
 // #1034: asks the gateway to have the points tools run here. A query parameter for the same reason as `build`.
 const agent=new URL(target.agent);if(enteredPoints)agent.searchParams.set('points','entered');
 let response;
 try{response=await fetch(withBuild(agent.href),{method:'POST',headers:{'Content-Type':'application/json',...accountHeader()},body:JSON.stringify(body),credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.any([stall.signal,signal].filter(Boolean))});}
 catch(error){clearTimeout(timer);if(signal?.aborted)throw error;throw Error('model_failed');}
 clearTimeout(timer);
 if(!response.ok)throw Error(await gatewayError(response));
 if(!/^text\/event-stream/i.test(response.headers.get('Content-Type')||'')||!response.body)throw Error('model_failed');
 const watch=()=>{clearTimeout(timer);timer=setTimeout(()=>stall.abort(),idle);};watch();
 return response.body.pipeThrough(new TransformStream({transform(chunk,c){watch();c.enqueue(chunk);},flush(){clearTimeout(timer);}}));
}
/** Whether the hosted service is the one in use (the assistant then runs in the cloud). */
export async function hostedReady(){const saved=await readKey();return !!saved&&saved.enabled!==false&&!!PROVIDERS[saved.provider]?.hosted;}
