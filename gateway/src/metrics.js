// Per-request metrics for the hosted assistant (stl00/Cardybara#257): one Workers Analytics Engine data point per
// `/v1/chat` turn and per `/v1/chat/completions` request, so production quality is read with SQL, not by scrolling
// logs. The field mapping is documented in docs/GATEWAY.md ("Metrics"); keep the two in step.
//
// A data point holds only release identity, counts, durations and outcome codes. It never holds a question, an
// answer, a card, a wallet summary or anything that identifies a client: the route is the one index.
import {countsText} from '../../src/walletCheckReport.js';

/** Blob and double positions, in order. Analytics Engine addresses them as blob1.. and double1..; the names are for the docs. */
// `client_channel` and `client_build` (#881) are appended, so every older point, query and alert reads the same positions.
export const BLOBS=['route','version_id','prompt_hash','snapshot_id','model','error','tool_counts','client_channel','client_build','tool_refusals'];
export const DOUBLES=['status','model_calls','rounds_replayed','wallet_calls','prompt_tokens','completion_tokens','duration_ms','repaired','fallback','model_answered','tool_request','answered','public_tool_calls','wallet_results'];

const flag=v=>v?1:0;
const count=v=>Number.isFinite(v)&&v>=0?Math.round(v):0;
const text=v=>typeof v==='string'?v.slice(0,96):'';
/** "find_benefits:2,get_card_rules:1": tool names (never arguments or results) with how many times each ran. */
const toolCounts=counts=>Object.entries(counts||{}).filter(([k,n])=>/^[a-z_]{1,48}$/.test(k)&&n>0).sort(([a],[b])=>a<b?-1:1).map(([k,n])=>k+':'+n).join(',');

/** "find_benefits.query:missing" per refused tool request (#1642): tool, argument and rule, all fixed names from the tool definitions. */
const refusalNames=list=>(Array.isArray(list)?list:[]).slice(0,2).map(r=>(r.tool||'any')+(r.field?'.'+r.field:'')+':'+r.rule).filter(x=>/^[A-Za-z_]+(?:\.[A-Za-z]+)?:[A-Za-z-]+$/.test(x)).join(',');

/** The fixed words `client_channel` may hold: never the origin itself, an extension id or anything else. */
export const CLIENT_CHANNELS=['extension','web','other'];
/**
 * A client build the point may hold (#881): an extension release label (`0.2.0-beta.1`) or a web build's short commit.
 * Anything else, or nothing (every build released before #881), is written as `unknown`; the request is never refused.
 */
export const CLIENT_BUILD=/^[0-9][0-9A-Za-z.-]{0,31}$|^[0-9a-f]{7,12}$/;
/** Where the request comes from, as one fixed word: any chrome-extension:// origin, a listed web origin, or other. */
const clientChannel=ctx=>{
 const origin=ctx.request?.headers?.get?.('Origin')||'';
 if(origin.startsWith('chrome-extension://'))return 'extension';
 return origin&&ctx.config?.origins?.includes(origin)?'web':'other';
};
/** The build the client named in the `build` query parameter (extension-next/model-client.js), or `unknown`. */
const clientBuild=ctx=>{
 let build=null;try{build=ctx.url?.searchParams?.get('build');}catch{}
 return typeof build==='string'&&CLIENT_BUILD.test(build)?build:'unknown';
};

/** Account routes (accounts.js, passkeys.js, #571): the log record's route name and method to the one fixed name written as blob2. A path parameter, an unknown route or a wrong method is never written. */
const ACCOUNT_NAMES={
 'account_signup POST':'signup','account_verify POST':'code','account_session POST':'signin','account_session DELETE':'signout','account_session_renew POST':'renew',
 'account_forgot POST':'forgot','account_reset POST':'reset','account_password POST':'password',
 'account_wallet GET':'sync_pull','account_wallet PUT':'sync_push','account_export GET':'export','account DELETE':'delete',
 'passkey_status GET':'passkey','passkey_register_options POST':'passkey','passkey_register_verify POST':'passkey',
 'passkey_login_options POST':'passkey','passkey_login_verify POST':'passkey','passkey_list GET':'passkey','passkey_remove DELETE':'passkey',
 'account_chats GET':'chat_pull','account_chats PUT':'chat_push','account_chats DELETE':'chat_delete','account_chats_delete POST':'chat_delete',
 'account_chat_key GET':'chat_key','account_chat_key PUT':'chat_key','account_chat_key_passkey POST':'chat_key',
};
const OAUTH_RETURN_KEY='plaid_link_page GET oauth_return';
/** Plaid routes (plaid.js, #615): same shape as an account point under `blob1` = `plaid`; the name is one fixed word per route and method. */
const PLAID_NAMES={
 'plaid_link_start POST':'link_start','plaid_cards GET':'cards','plaid_transactions GET':'transactions','plaid_refresh POST':'refresh','plaid_item_remove DELETE':'item_remove',
 'plaid_link_page GET':'link_page','plaid_link_token POST':'link_token','plaid_link_complete POST':'link_complete','plaid_link_exit POST':'link_exit','plaid_webhook POST':'webhook',
 // The Link page loaded as the OAuth redirect (`?oauth_state_id=`, #862): `link_oauth_return` against `link_complete` shows
 // returns that were lost (e.g. landed in another browser). Only the presence of the parameter is read, never its value.
 [OAUTH_RETURN_KEY]:'link_oauth_return',
};
/** Whether a request is the Link page's OAuth return: the query names `oauth_state_id`. */
const isOAuthReturn=request=>{try{return new URL(request?.url).searchParams.has('oauth_state_id');}catch{return false;}};
/**
 * Web push subscription routes (gateway.js, #625): same shape as an account point under `blob1` = `webpush`, a family
 * apart from the sender run's `push` points so its queries are unaffected. Never an endpoint, key, device id or fire time.
 */
const WEBPUSH_NAMES={'push PUT':'subscribe','push DELETE':'unsubscribe','push_key GET':'key'};
/** Every fixed `blob2` name per family (`account`, `plaid`, `webpush`), for readers that must accept only these (the weekly report, #774). */
export const ROUTE_NAMES={account:[...new Set(Object.values(ACCOUNT_NAMES))],plaid:[...new Set(Object.values(PLAID_NAMES))],webpush:[...new Set(Object.values(WEBPUSH_NAMES))]};
/** Error codes an account point may carry (blob3); anything else is written as `other`, so a code can never be free text. */
export const ACCOUNT_ERRORS=['bad_request','origin_forbidden','not_found','method_not_allowed','too_large','unsupported_media_type','rate_limited','gateway_not_configured','gateway_busy',
 'weak_password','code_invalid','code_expired','invalid_credentials','unauthorized','email_unverified','stale_revision','invalid_document','passkey_invalid','challenge_expired','passkey_unavailable',
 'account_locked','too_many_codes','mail_failed','account_unavailable',
 'chat_key_exists','chat_key_changed','chat_full',
 // The gateway's own Plaid refusals (never Plaid's error_code, which can name an institution problem per Item).
 'plaid_unavailable','plaid_error','plaid_limit','link_expired','item_not_found','webhook_invalid',
 // The web push subscription routes' own refusals (#625).
 'push_unavailable','push_capacity','push_daily_limit'];
export const ACCOUNT_BLOBS=['route','name','error'];
// `mails_sent` (#860, appended so older points and queries stay valid): sign-in code mails this request sent or tried to
// send (0 or 1), set by the handler that calls env.EMAIL.send. Plaid and web push points keep the first two doubles.
// `wallet_bytes` (#1066, appended the same way): the stored size in bytes of the wallet a successful PUT /v2/account/wallet
// wrote; 0 for every other request, a refused push included. A number only, never anything from the document.
export const ACCOUNT_DOUBLES=['status','duration_ms','mails_sent','wallet_bytes'];
export const PLAID_BLOBS=ACCOUNT_BLOBS;
export const PLAID_DOUBLES=['status','duration_ms'];
export const WEBPUSH_BLOBS=ACCOUNT_BLOBS;
export const WEBPUSH_DOUBLES=PLAID_DOUBLES;
/** The MCP route's point (#1398) under `blob1` = `mcp`: method, tool name, registered client id and one outcome word. Never an argument or a result. */
export const MCP_BLOBS=['route','method','tool','client','outcome'];
export const MCP_DOUBLES=['status','duration_ms'];
const MCP_OUTCOMES=['ok','no_synced_wallet','wallet_format_newer','result_too_large','invalid_arguments','unknown_tool','tool_failed','protocol_error'];
const mcpOutcome=(m,error)=>m?.outcome&&MCP_OUTCOMES.includes(m.outcome)?m.outcome:error?accountError(error):'ok';
const accountError=e=>!e?'':ACCOUNT_ERRORS.includes(e)?e:'other';

/**
 * The data point for one finished request, from the log record (route, status, tokens, counts) and the
 * agent's own summary of the turn (ctx.metrics: model, prompt hash, snapshot, repaired, fallback, tool counts).
 * Returns null for routes that are not metered.
 */
export function metricsPoint(ctx,durationMs){
 const r=ctx.record,m=ctx.metrics||{};
 const account=ACCOUNT_NAMES[r.route+' '+ctx.request?.method];
 if(account)return {indexes:['account'],blobs:['account',account,accountError(r.error)],doubles:[count(r.status),count(durationMs),count(ctx.mailsSent),count(ctx.walletBytes)]};
 let plaidName=PLAID_NAMES[r.route+' '+ctx.request?.method];
 if(plaidName==='link_page'&&isOAuthReturn(ctx.request))plaidName=PLAID_NAMES[OAUTH_RETURN_KEY];
 if(plaidName)return {indexes:['plaid'],blobs:['plaid',plaidName,accountError(r.error)],doubles:[count(r.status),count(durationMs)]};
 if(r.route==='mcp'){
  const m=ctx.metrics?.mcp;
  return {indexes:['mcp'],blobs:['mcp',text(m?.method),text(m?.tool),text(m?.client),mcpOutcome(m,r.error)],doubles:[count(r.status),count(durationMs)]};
 }
 const webpushName=WEBPUSH_NAMES[r.route+' '+ctx.request?.method];
 if(webpushName)return {indexes:['webpush'],blobs:['webpush',webpushName,accountError(r.error)],doubles:[count(r.status),count(durationMs)]};
 // A read-health report (#1132): the validated body's own fixed words, only when the route accepted it. No address,
 // client id or build: nothing that says who sent it.
 if(r.route==='connector_health'){
  const h=r.status===204?m.health:null;
  return h?{indexes:['health'],blobs:['health',h.bank,h.connector,h.outcome,h.read.join(','),h.duration],doubles:[h.recipe]}:null;
 }
 // A wallet check result (#1618): the validated body's version, fixed codes and counts, only when the route accepted it.
 // Nothing that says who sent it.
 if(r.route==='wallet_check'){
  const c=r.status===204?m.walletCheck:null;
  return c?{indexes:['wallet_check'],blobs:['wallet_check',c.version,c.finished?'yes':'no',countsText(c.counts)],doubles:[]}:null;
 }
 if(r.route!=='agent'&&r.route!=='chat')return null;
 const answered=r.route==='agent'?!!r.answered:r.status===200&&!r.error;
 return {
  indexes:[r.route],
  blobs:[r.route,text(ctx.env?.CF_VERSION_METADATA?.id),text(m.promptHash),text(m.snapshotId),text(m.model),text(r.error),toolCounts(m.tools),clientChannel(ctx),clientBuild(ctx),refusalNames(m.refusals)],
  doubles:[count(r.status),count(r.model_calls),count(r.rounds_replayed),count(r.wallet_calls),count(r.prompt_tokens),count(r.completion_tokens),count(durationMs),
   flag(m.repaired),flag(m.fallback),flag(answered&&!m.fallback),flag(m.toolRequest),flag(answered),count(m.publicToolCalls),count(r.wallet_results)],
 };
}

/** Writes the point. Never throws and never waits: a missing binding, a throwing binding or a bad record costs nothing. */
export function writeMetrics(ctx,durationMs){
 try{
  const dataset=ctx.env?.AGENT_METRICS;
  if(!dataset||typeof dataset.writeDataPoint!=='function')return;
  const point=metricsPoint(ctx,durationMs);
  if(point)dataset.writeDataPoint(point);
 }catch{}
}

/** First 8 hex digits of a SHA-256: enough to tell one prompt from another, nothing to read back. */
export async function shortHash(value){
 const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)));
 return [...bytes.slice(0,4)].map(b=>b.toString(16).padStart(2,'0')).join('');
}

/** A `health` data point (#1132; blob1 = 'health'): one per accepted read-health report of the connector. */
export const HEALTH_BLOBS=['route','bank','connector','outcome','read','duration'];
export const HEALTH_DOUBLES=['recipe'];
/** A `wallet_check` data point (#1618; blob1 = 'wallet_check'): one per accepted check result. `counts`: `<rule>=<n>` joined by commas. */
export const WALLET_CHECK_BLOBS=['route','version','finished','counts'];

/** Doubles of a `push` data point (route `push` is the only blob): one point per push sender run that was not skipped. */
export const PUSH_DOUBLES=['due','sent','gone','failed','expired','devices','oldest_due_age_s'];

/** The data point for one push sender run: counts and an age in seconds. Never a device, endpoint, subscription or text. */
export function pushPoint(counts,devices,oldestAgeSeconds){
 const c=counts||{};
 return {indexes:['push'],blobs:['push'],doubles:[count(c.due),count(c.sent),count(c.gone),count(c.failed),count(c.expired),count(devices),count(oldestAgeSeconds)]};
}

/** Writes the push point. Never throws and never waits: a missing or throwing binding costs nothing. */
export function writePushMetrics(env,counts,devices,oldestAgeSeconds){
 try{
  const dataset=env?.AGENT_METRICS;
  if(!dataset||typeof dataset.writeDataPoint!=='function')return;
  dataset.writeDataPoint(pushPoint(counts,devices,oldestAgeSeconds));
 }catch{}
}

/**
 * Doubles of a `purge` data point (#844; route `purge` is the only blob): one point per hourly purge run that was not
 * skipped (gateway/src/purge.js). The first four are the rows deleted per table, in the order of PURGED_TABLES; then the
 * number of tables whose statement failed, and the number of tables that hit the per-run cap (backlog).
 */
export const PURGE_DOUBLES=['sessions','email_codes','passkey_challenges','auth_limits','failed','capped'];
const PURGE_TABLE_DOUBLES=PURGE_DOUBLES.slice(0,4);

/** The data point for one purge run: counts only, never an email, user id, token or row content. A failed table counts 0 rows. */
export function purgePoint(counts,cap){
 const c=counts||{},rows=PURGE_TABLE_DOUBLES.map(t=>count(c[t]));
 const failed=PURGE_TABLE_DOUBLES.filter(t=>c[t]==='failed').length;
 const capped=cap>0?rows.filter(n=>n>=cap).length:0;
 return {indexes:['purge'],blobs:['purge'],doubles:[...rows,failed,capped]};
}

/** Writes the purge point. Never throws and never waits: a missing or throwing binding costs nothing. */
export function writePurgeMetrics(env,counts,cap){
 try{
  const dataset=env?.AGENT_METRICS;
  if(!dataset||typeof dataset.writeDataPoint!=='function')return;
  dataset.writeDataPoint(purgePoint(counts,cap));
 }catch{}
}
