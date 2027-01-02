// A remote MCP endpoint for an outside agent (stl00/Cardybara#1398, epic #1392; docs/GATEWAY.md "MCP endpoint").
// Streamable HTTP, stateless, JSON answers only (no SSE stream, no sessions): one POST per JSON-RPC message.
// It serves the tool registry of #1396 on the user's synced wallet copy and nothing else:
// - read only: no tool here writes a wallet (a tool that proposes, #1395, is not served; toolsForScopes lists by scope);
// - no model call on our side, so no model cost;
// - the agent token of oauth.js (`cba_`), scope `wallet.read`; an account session is refused;
// - per-user and per-grant rate limits, and a size limit on what one call returns;
// - nothing is logged or measured from the arguments or the result: the caller (gateway.js) only gets `meta`
//   {method, tool, client, outcome}, all fixed words or the registered client id.
// The tool modules load the card catalogue and the knowledge, so they are imported on the first tool call only
// (docs/GATEWAY.md "Startup and plan"): `initialize`, `ping` and a refusal never load them.
import {AccountError,one,sec,sha256} from './accounts.js';
import {authenticateAgent} from './oauth.js';

export const PROTOCOL_VERSIONS=['2025-06-18','2025-03-26'];
export const SERVER_INFO={name:'cardybara-wallet',title:'Cardybara wallet (read only)',version:'1'};
export const MAX_BODY_BYTES=16384;
export const MAX_RESULT_BYTES=131072;
export const GRANT_PER_MINUTE=30;
export const USER_PER_MINUTE=60;
export const METHODS=['initialize','ping','tools/list','tools/call'];
/** What `meta.outcome` may be: `ok`, or one fixed word. Nothing free-form reaches a metrics point. */
export const OUTCOMES=['ok','no_synced_wallet','wallet_format_newer','result_too_large','invalid_arguments','unknown_tool','tool_failed','protocol_error'];

const SYNC_HELP='This account has no synced wallet yet. Ask the user to open the Cardybara app, sign in, and turn on sync in Settings (it is on by default after sign-in), then open the wallet once so it uploads. Try again afterwards.';
const WHEN={
 choose_card:'Use when the user asks which of their held cards to use for a purchase, given a category, amount, merchant or booking channel.',
 find_benefits:'Use for questions about which benefits, credits, lounge access, memberships or perks the user\'s held cards list, with official sources.',
 get_card_rules:'Use for the published annual fee, foreign transaction fee, earning rates or points-transfer relationships of the user\'s held cards.',
 convert_points:'Use for which partners the points of the user\'s held cards transfer to, at what rate, and how many partner points a stated number converts to.',
 query_credits:'Use for statement credits of the user\'s held cards: which the user marked used, which are left, and which end soon for given dates.',
 find_protections:'Use for insurance and protection benefits (rental car, trip delay, purchase protection and similar) that the user\'s held cards list.',
 plan_flight:'Use to plan paying for one flight with points, cash or both, for a route and airline the user named.',
 plan_stay:'Use to plan paying for a hotel stay with the points of a hotel programme the user named.',
 plan_trip:'Use to plan a whole trip paid with points on both sides, a flight and a hotel stay, when the user names points for the hotel.',
 points_accounts:'Use for how the points accounts of the user\'s held cards relate: one shared pool, or one account per card.',
 bilt_housing_points:'Use for Bilt Points on rent or a mortgage paid through Bilt in one billing cycle.',
 closed_cards:'Use for the cards the user closed and kept on record, and when a closed card could earn a welcome bonus again.',
 list_cards:'Use first, to see which cards the user holds before asking about one.',
};
const HOW_TO_READ='\n\nRead-only: this tool changes nothing. The answer is JSON with `data` (the answer), `evidence` (`sources`: official links with the date each was checked; `unknown`: the fields that have no recorded or stated value) and `syncedAt` (when the user\'s wallet was last synced to Cardybara: tell the user if that is old). Quote every number exactly as returned; never recompute, round or estimate one. A field listed under `unknown` is unknown: say you do not know, never treat it as zero or as no. The tool knows only the cards the user holds in Cardybara and returns no balances, card numbers or statement amounts.';
const INSTRUCTIONS='Cardybara answers questions about the user\'s own credit cards from a copy of their wallet that they sync to Cardybara, using published card terms that code looks up: which card to use, credits left, fees, points transfers, protections and trip plans. Start with list_cards. Every tool is read-only. Quote numbers exactly as returned and say so when a field is unknown. Every result says when the wallet last synced.';

let loaded=null;
/** The tool modules, loaded on the first tool call. */
const modules=()=>loaded||=Promise.all([import('../../src/toolContract.js'),import('../../src/toolRegistry.js'),import('../../src/toolContext.js')]).then(([contract,registry,context])=>({contract,registry,context}),e=>{loaded=null;throw e;});

/** The tool list an agent with these scopes gets: the registry's description, led by when to use it. */
export function listTools(scopes,{contract,registry}){
 return contract.toolsForScopes(scopes,registry.toolRegistry).map(t=>({
  name:t.name,title:t.name.replaceAll('_',' '),description:(WHEN[t.name]?WHEN[t.name]+'\n\n':'')+t.description+HOW_TO_READ,inputSchema:t.inputSchema,
  annotations:{title:t.name.replaceAll('_',' '),readOnlyHint:t.annotations.readOnlyHint,destructiveHint:false,idempotentHint:true,openWorldHint:false},
 }));
}
/** Every registry tool has a line saying when to use it (tests/gateway-mcp.test.mjs). */
export const toolGuideNames=()=>Object.keys(WHEN);

// --- Rate limits. The platform limiter (RATE_LIMITER, keyed by a hash, never an id or an address) is the shared line;
// a fixed one-minute window per isolate backs it, so the line also holds where the binding is missing (a local run).
const windows=new WeakMap();
function within(env,key,limit,nowMs){
 const store=windows.get(env.DB)||windows.set(env.DB,new Map()).get(env.DB),w=Math.floor(nowMs/60000);
 if(store.size>4000)for(const [k,v] of store)if(v.w<w)store.delete(k);
 const e=store.get(key);
 if(!e||e.w!==w){store.set(key,{w,n:1});return true;}
 return ++e.n<=limit;
}
const limitFrom=(value,fallback)=>{const n=Number(value);return Number.isInteger(n)&&n>0?n:fallback;};
async function rateLimit(env,a,nowMs){
 const userKey=(await sha256('mcp|'+a.userId)).slice(0,24),retryAfter=Math.max(1,60-Math.floor((nowMs%60000)/1000));
 const refuse=()=>{throw new AccountError('rate_limited',{retryAfter});};
 if(!within(env,'g:'+a.grantId,limitFrom(env.MCP_GRANT_PER_MINUTE,GRANT_PER_MINUTE),nowMs)||!within(env,'u:'+a.userId,limitFrom(env.MCP_USER_PER_MINUTE,USER_PER_MINUTE),nowMs))refuse();
 if(env.RATE_LIMITER){
  for(const key of ['mcp-grant-'+a.grantId,'mcp-user-'+userKey]){
   let ok=true;try{ok=(await env.RATE_LIMITER.limit({key})).success;}catch{}
   if(!ok)refuse();
  }
 }
}

// --- JSON-RPC.
const rpcResult=(id,result)=>({jsonrpc:'2.0',id,result});
const rpcError=(id,code,message)=>({jsonrpc:'2.0',id,error:{code,message}});
const isId=v=>typeof v==='string'||(typeof v==='number'&&Number.isFinite(v));
const plain=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const toolError=(outcome,message)=>({outcome,result:{isError:true,content:[{type:'text',text:JSON.stringify({error:outcome,message})}],structuredContent:{error:outcome,message}}});
const bytes=text=>new TextEncoder().encode(text).byteLength;

const TOOL_ERRORS={
 invalid_arguments:'The arguments do not match the tool\'s inputSchema. Check the schema and call again.',
 invalid_tool:'Unknown tool.',
 tool_failed:'The tool could not answer this call. Try again, or ask with different arguments.',
};

async function walletOf(env,userId){
 const row=await one(env.DB,'SELECT document, updated_at FROM wallets WHERE user_id = ?',userId);
 return row?{document:JSON.parse(row.document),updatedAt:row.updated_at}:null;
}

async function callTool({env,agent,params,nowMs,meta}){
 if(!plain(params)||typeof params.name!=='string'||(params.arguments!==undefined&&!plain(params.arguments))){meta.outcome='protocol_error';return {rpc:[-32602,'tools/call needs a tool name and an object of arguments.']};}
 const {contract,registry,context}=await modules(),tool=registry.toolByName(params.name);
 if(!tool||tool.access!=='read'){meta.outcome='unknown_tool';return {rpc:[-32602,'Unknown tool. Call tools/list for the tools this grant may use.']};}
 meta.tool=tool.name;
 if(!agent.scopes.includes(tool.scope))throw new AccountError('insufficient_scope');
 const wallet=await walletOf(env,agent.userId);
 let answer;
 if(!wallet)answer=toolError('no_synced_wallet',SYNC_HELP);
 else{
  // The user's own calendar day is not known here, so the day is the server's UTC day, and the answer says so.
  const day=new Date(nowMs).toISOString().slice(0,10),syncedAt=new Date(wallet.updatedAt*1000).toISOString();
  try{
   const ctx=context.walletToolContext(wallet.document,{day,language:'en-US'}),out=contract.runToolForAgent({name:tool.name,args:params.arguments||{}},ctx,{scopes:agent.scopes});
   const payload={...out,syncedAt,day,dayMeans:'The date, in UTC, that date-dependent results were worked out for.'},text=JSON.stringify(payload);
   answer=bytes(text)>limitFrom(env.MCP_RESULT_BYTES,MAX_RESULT_BYTES)
    ?toolError('result_too_large','This answer is larger than one call may return. Ask about one card, one category or one programme at a time.')
    :{outcome:'ok',result:{content:[{type:'text',text}],structuredContent:payload,isError:false}};
  }catch(e){
   const code=e?.message;
   answer=code==='wallet_format_newer'?toolError('wallet_format_newer','The synced wallet was saved by a newer version of Cardybara than this service reads. Ask the user to try again later.')
    :code==='invalid_arguments'?toolError('invalid_arguments',TOOL_ERRORS.invalid_arguments)
    :toolError('tool_failed',TOOL_ERRORS.tool_failed);
   if(code==='insufficient_scope')throw new AccountError('insufficient_scope');
  }
 }
 meta.outcome=answer.outcome;
 return {result:answer.result};
}

/**
 * One POST to the MCP route. `text` is the raw body. Returns {status, body|null, meta}; throws AccountError for a refused
 * token (`unauthorized`), a tool the grant does not cover (`insufficient_scope`) and a rate limit (`rate_limited`), which the
 * caller turns into the gateway's own error answers.
 */
export async function mcpCall({env,text,token,now,audit={}}){
 const nowMs=now,meta={method:'',tool:'',client:'',outcome:'ok'};
 const agent=await authenticateAgent(env,token,sec(nowMs),null);
 audit.userId=agent.userId;meta.client=/^[A-Za-z0-9_-]{1,64}$/.test(agent.clientId||'')?agent.clientId:'';
 await rateLimit(env,agent,nowMs);
 let msg;
 try{msg=JSON.parse(text);}catch{meta.outcome='protocol_error';return {status:400,body:rpcError(null,-32700,'Parse error'),meta};}
 if(!plain(msg)||msg.jsonrpc!=='2.0'){meta.outcome='protocol_error';return {status:400,body:rpcError(null,-32600,'Invalid request: one JSON-RPC 2.0 message per POST (no batches).'),meta};}
 // A notification, or an answer to something we never asked: accepted, nothing comes back.
 if(typeof msg.method!=='string'||!('id' in msg)){
  if(typeof msg.method==='string'&&METHODS.includes(msg.method))meta.method=msg.method;
  return {status:202,body:null,meta};
 }
 if(!isId(msg.id)){meta.outcome='protocol_error';return {status:400,body:rpcError(null,-32600,'Invalid request id'),meta};}
 meta.method=METHODS.includes(msg.method)?msg.method:'other';
 const id=msg.id;
 switch(msg.method){
  case 'initialize':{
   const asked=plain(msg.params)?msg.params.protocolVersion:null;
   return {status:200,body:rpcResult(id,{protocolVersion:PROTOCOL_VERSIONS.includes(asked)?asked:PROTOCOL_VERSIONS[0],capabilities:{tools:{listChanged:false}},serverInfo:SERVER_INFO,instructions:INSTRUCTIONS}),meta};
  }
  case 'ping':return {status:200,body:rpcResult(id,{}),meta};
  case 'tools/list':return {status:200,body:rpcResult(id,{tools:listTools(agent.scopes,await modules())}),meta};
  case 'tools/call':{
   const r=await callTool({env,agent,params:msg.params,nowMs,meta});
   return {status:200,body:r.rpc?rpcError(id,r.rpc[0],r.rpc[1]):rpcResult(id,r.result),meta};
  }
  default:meta.outcome='protocol_error';return {status:200,body:rpcError(id,-32601,'Method not found'),meta};
 }
}
