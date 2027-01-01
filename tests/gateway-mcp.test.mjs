// The MCP endpoint (stl00/Cardybara#1398, epic #1392): protocol with a small MCP client, the tool registry of #1396 served on
// the synced wallet, the parity and marked-secret checks through the endpoint, one user never reading another's wallet,
// rate limits, the size limit, and metrics that hold no argument or result. D1 and mail are the in-memory stand-ins of
// gateway/src/local.mjs with the real migrations. Synthetic data only.
//
// The client below speaks the Streamable HTTP transport by hand (initialize, notifications/initialized, tools/list,
// tools/call, ping). The last tests of this file drive the same endpoint with the official SDK client
// (@modelcontextprotocol/sdk, a devDependency: tests only, never bundled into the PWA or the gateway).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash,randomBytes} from 'node:crypto';
import {localGateway,memoryD1,memoryMail} from '../gateway/src/local.mjs';
import {ROUTES} from '../gateway/src/gateway.js';
import {toolGuideNames,PROTOCOL_VERSIONS} from '../gateway/src/mcp.js';
import {writeWalletDocument,readWalletDocument,WALLET_FORMAT_VERSION} from '../src/walletDocument.js';
import {compactWalletWire} from '../src/walletWire.js';
import {toolRegistry,READ,PROPOSE} from '../src/toolRegistry.js';
import {walletToolContext} from '../src/toolContext.js';
import {runToolForAgent} from '../src/toolContract.js';
import {evalToolCalls,extraArgs,extraToolCalls} from './helpers/eval-tool-calls.mjs';
import {Client as SdkClient} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {secrets,secretDocument} from './helpers/secret-wallet.mjs';

const MIGRATION=['0001_accounts','0002_passkeys','0003_plaid','0004_plaid_created','0005_agent_oauth'].map(f=>readFileSync(new URL(`../gateway/migrations/${f}.sql`,import.meta.url),'utf8')).join('\n');
const ORIGIN='https://gateway.test',APP='https://app.cardybara.test',REDIRECT='https://agent.example.test/callback';
const PASSWORD='synthetic-pass-0001',A='synthetic.a@example.test',B='synthetic.b@example.test';
const T0=Date.parse('2026-12-23T12:00:00Z');

async function setup({vars={},extra={}}={}){
 const db=memoryD1();await db.exec(MIGRATION);
 const mail=memoryMail(),logs=[],points=[];let clock=T0;
 const g=localGateway({vars:{AGENT_OAUTH:'1',ALLOWED_ORIGINS:APP,ACCOUNT_EMAIL_FROM:'Cardybara <no-reply@mail.cardybara.test>',AGENT_METRICS:{writeDataPoint:p=>points.push(structuredClone(p))},...vars},bindings:{DB:db,EMAIL:mail,...extra},log:l=>logs.push(l),now:()=>clock});
 const send=(method,path,{body,form,token,origin=APP,headers={},raw}={})=>g.handle(new Request(ORIGIN+path,{method,headers:{...(origin?{Origin:origin}:{}),...(token?{Authorization:'Bearer '+token}:{}),
  ...(body!==undefined||raw!==undefined?{'Content-Type':'application/json'}:{}),...(form?{'Content-Type':'application/x-www-form-urlencoded'}:{}),...headers},
  ...(raw!==undefined?{body:raw}:body!==undefined?{body:JSON.stringify(body)}:form?{body:new URLSearchParams(form).toString()}:{})}));
 const lastCode=to=>/\b(\d{6})\b/.exec([...mail.sent].reverse().find(x=>x.to===to)?.text||'')?.[1];
 return {g,db,mail,logs,points,send,lastCode,set:ms=>{clock=ms;},advance:s=>{clock+=s*1000;},now:()=>clock,revisions:new Map()};
}
async function account(t,email){
 await t.send('POST',ROUTES.signUp,{body:{email,password:PASSWORD}});
 return (await (await t.send('POST',ROUTES.verify,{body:{email,code:t.lastCode(email)}})).json()).token;
}
const pkce=()=>{const verifier=randomBytes(32).toString('base64url');return {verifier,challenge:createHash('sha256').update(verifier).digest('base64url')};};
/** The whole flow of an agent: register, the user allows, code for token. Returns the access token and the client id. */
async function connect(t,email,{granted=['wallet.read','wallet.propose'],name='Synthetic Agent'}={}){
 const c=await (await t.send('POST',ROUTES.oauthRegister,{origin:null,body:{client_name:name,redirect_uris:[REDIRECT]}})).json(),p=pkce();
 const a=await (await t.send('POST',ROUTES.oauthAuthorize,{origin:ORIGIN,body:{response_type:'code',client_id:c.client_id,redirect_uri:REDIRECT,code_challenge:p.challenge,code_challenge_method:'S256',state:'s',scope:granted.join(' '),approve:true,granted,email,password:PASSWORD}})).json();
 const r=await (await t.send('POST',ROUTES.oauthToken,{origin:null,form:{grant_type:'authorization_code',client_id:c.client_id,code:new URL(a.redirect).searchParams.get('code'),redirect_uri:REDIRECT,code_verifier:p.verifier}})).json();
 return {token:r.access_token,clientId:c.client_id,refresh:r.refresh_token};
}
/** Uploads a wallet document as the PWA does. */
async function sync(t,session,document){
 const rev=(await (await t.send('GET',ROUTES.wallet,{token:session})).json()).revision;
 const r=await t.send('PUT',ROUTES.wallet,{token:session,body:{baseRevision:rev,formatVersion:WALLET_FORMAT_VERSION,document}});
 assert.equal(r.status,200,'the wallet document is one the server stores: '+(r.status===200?'':JSON.stringify(await r.clone().json())));
}
/** A small MCP client over Streamable HTTP. */
class Client{
 constructor(t,token){this.t=t;this.token=token;this.id=0;}
 async post(message,{token=this.token,raw,origin=null,headers}={}){
  const r=await this.t.send('POST',ROUTES.mcp,{origin,token,...(raw!==undefined?{raw}:{body:message}),headers:{Accept:'application/json, text/event-stream',...headers}});
  const text=await r.text();return {status:r.status,headers:r.headers,body:text?JSON.parse(text):null};
 }
 async rpc(method,params,opts){
  const r=await this.post({jsonrpc:'2.0',id:++this.id,method,...(params===undefined?{}:{params})},opts);
  if(r.body&&!opts?.token&&r.body.id!==undefined)assert.equal(r.body.id,this.id);
  return r;
 }
 async handshake(){
  const init=await this.rpc('initialize',{protocolVersion:PROTOCOL_VERSIONS[0],capabilities:{},clientInfo:{name:'synthetic-client',version:'1'}});
  const done=await this.post({jsonrpc:'2.0',method:'notifications/initialized'});
  return {init,done};
 }
 async call(name,args){return (await this.rpc('tools/call',{name,...(args===undefined?{}:{arguments:args})})).body;}
}
const text=result=>JSON.parse(result.content[0].text);
const docOf=async({cards=[],...rest}={})=>{
 const m=new Map(),storage={getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v))};
 await writeWalletDocument({formatVersion:WALLET_FORMAT_VERSION,cards,rewards:[],transactions:[],offers:[],benefits:[],connections:[],...rest},{storage,importBenefitEvents:async()=>{},importCostEvents:async()=>{}});
 return JSON.parse(JSON.stringify(compactWalletWire(await readWalletDocument({storage,readBenefitEvents:async()=>[],readCostEvents:async()=>[]}))));
};
const card=(name,tail)=>({id:'c-'+tail,name,bank:name.startsWith('Sapphire')?'Chase':'Amex US',region:'US',currency:'USD',tail});

test('everything is off unless AGENT_OAUTH=1', async()=>{
 const t=await setup({vars:{AGENT_OAUTH:'0'}});
 const r=await new Client(t,'cba_'+'x'.repeat(43)).rpc('initialize',{});
 assert.equal(r.status,404);
});

test('a standard handshake: initialize, initialized, ping, tools/list', async()=>{
 const t=await setup(),s=await account(t,A),{token}=await connect(t,A),c=new Client(t,token);
 const {init,done}=await c.handshake();
 assert.equal(init.status,200);assert.equal(init.body.result.protocolVersion,PROTOCOL_VERSIONS[0]);
 assert.deepEqual(init.body.result.capabilities,{tools:{listChanged:false}});assert.ok(init.body.result.serverInfo.name&&init.body.result.instructions.includes('read-only'));
 assert.equal(done.status,202);assert.equal(done.body,null);
 assert.equal((await c.rpc('initialize',{protocolVersion:'1999-01-01'})).body.result.protocolVersion,PROTOCOL_VERSIONS[0],'an unknown version is answered with the newest this server speaks');
 assert.equal((await c.rpc('initialize',{protocolVersion:PROTOCOL_VERSIONS[1]})).body.result.protocolVersion,PROTOCOL_VERSIONS[1]);
 assert.deepEqual((await c.rpc('ping')).body.result,{});
 const list=(await c.rpc('tools/list')).body.result.tools;
 assert.deepEqual(list.map(x=>x.name).sort(),toolRegistry.map(x=>x.name).sort());
 assert.deepEqual(toolGuideNames().sort(),toolRegistry.map(x=>x.name).sort(),'every tool has a line saying when to use it');
 for(const x of list){
  assert.equal(x.annotations.readOnlyHint,true,x.name);assert.equal(x.annotations.destructiveHint,false);assert.equal(x.annotations.openWorldHint,false);
  assert.equal(x.inputSchema.type,'object',x.name);
  assert.match(x.description,/^Use /,x.name+' says when to use it first');
  assert.match(x.description,/Quote every number exactly as returned/);assert.match(x.description,/unknown: say you do not know/);assert.match(x.description,/Read-only/);
 }
 assert.ok(s);
});

test('refusals: no token, an account session, a wrong method, a web page, a wrong type, a batch, bad JSON, unknown method and tool', async()=>{
 const t=await setup(),s=await account(t,A),{token}=await connect(t,A),c=new Client(t,token);
 const none=await c.rpc('ping',undefined,{token:null});
 assert.equal(none.status,401);assert.match(none.headers.get('WWW-Authenticate'),/resource_metadata="https:\/\/gateway\.test\/\.well-known\/oauth-protected-resource\/v2\/mcp"/);
 assert.equal((await c.rpc('ping',undefined,{token:s})).status,401,'an account session is refused on the MCP route');
 assert.equal((await c.rpc('ping',undefined,{token:'cba_'+'A'.repeat(43)})).status,401);
 const get=await t.send('GET',ROUTES.mcp,{origin:null,token});assert.equal(get.status,405);assert.equal(get.headers.get('Allow'),'POST');
 assert.equal((await c.rpc('ping',undefined,{origin:'https://evil.example.test'})).status,403);
 assert.equal((await t.send('POST',ROUTES.mcp,{origin:null,token,form:{a:'b'}})).status,415);
 assert.equal((await c.post([{jsonrpc:'2.0',id:1,method:'ping'}])).status,400,'no batches');
 const bad=await c.post(null,{raw:'{not json'});assert.equal(bad.status,400);assert.equal(bad.body.error.code,-32700);
 assert.equal((await c.post(null,{raw:JSON.stringify({id:1,method:'ping'})})).body.error.code,-32600);
 assert.equal((await c.rpc('resources/list')).body.error.code,-32601);
 assert.equal((await c.call('no_such_tool',{})).error.code,-32602);
 assert.equal((await c.rpc('tools/call',{arguments:{}})).body.error.code,-32602);
 const big=await t.send('POST',ROUTES.mcp,{origin:null,token,raw:JSON.stringify({jsonrpc:'2.0',id:1,method:'ping',params:{pad:'x'.repeat(20000)}})});
 assert.equal(big.status,413);
 // An agent token is still refused where the account session is the credential.
 assert.equal((await t.send('GET',ROUTES.wallet,{token})).status,401);
 // A reply the client sends to us is accepted and ignored.
 assert.equal((await c.post({jsonrpc:'2.0',id:9,result:{}})).status,202);
});

test('no synced wallet says how to turn sync on; a synced one answers and says when it synced', async()=>{
 const t=await setup(),s=await account(t,A),{token}=await connect(t,A),c=new Client(t,token);
 const none=(await c.call('list_cards',{})).result;
 assert.equal(none.isError,true);const e=text(none);assert.equal(e.error,'no_synced_wallet');assert.match(e.message,/turn on sync in Settings/);
 await sync(t,s,await docOf({cards:[card('Sapphire Reserve','1111')]}));
 const at=Math.floor(t.now()/1000);
 t.advance(120);
 const ok=(await c.call('list_cards',{})).result;
 assert.equal(ok.isError,false);
 const body=text(ok);assert.deepEqual(body.data.map(x=>x.name),['Sapphire Reserve']);assert.equal(body.syncedAt,new Date(at*1000).toISOString());assert.equal(body.day,'2026-12-23');
 assert.deepEqual(ok.structuredContent,body);
 assert.ok(body.evidence.about&&body.evidence.unknownMeans);
 for(const tool of toolRegistry){
  const r=(await c.call(tool.name,{})).result;
  assert.ok(r.isError===false||text(r).error==='invalid_arguments',tool.name);
  if(!r.isError)assert.equal(text(r).syncedAt,body.syncedAt,tool.name+' carries when the wallet synced');
 }
 const badArgs=(await c.call('list_cards',{tail:true})).result;
 assert.equal(badArgs.isError,true);assert.equal(text(badArgs).error,'invalid_arguments');
 assert.equal((await c.rpc('tools/call',{name:'list_cards',arguments:[]})).body.error.code,-32602);
});

test('a wallet from a newer build is not read, and says so', async()=>{
 const t=await setup(),s=await account(t,A),{token}=await connect(t,A),c=new Client(t,token);
 await sync(t,s,await docOf({cards:[card('Sapphire Reserve','1111')]}));
 await t.db.prepare('UPDATE wallets SET document = ? WHERE user_id = ?').bind(JSON.stringify({formatVersion:WALLET_FORMAT_VERSION+1}),(await t.db.prepare('SELECT user_id FROM wallets').first()).user_id).run();
 const r=(await c.call('list_cards',{})).result;
 assert.equal(r.isError,true);assert.equal(text(r).error,'wallet_format_newer');
});

test('a grant without wallet.read lists no tool and cannot call one', async()=>{
 const t=await setup();await account(t,A);
 const {token}=await connect(t,A,{granted:['wallet.propose']}),c=new Client(t,token);
 assert.deepEqual((await c.rpc('tools/list')).body.result.tools,[]);
 const r=await c.rpc('tools/call',{name:'list_cards',arguments:{}});
 assert.equal(r.status,403);assert.equal(r.body.error.code,'insufficient_scope');assert.match(r.headers.get('WWW-Authenticate'),/Bearer/);
 assert.equal((await c.rpc('initialize',{})).status,200,'the handshake still works');
});

test('one user\'s token never reads another user\'s wallet', async()=>{
 const t=await setup(),sa=await account(t,A),sb=await account(t,B);
 await sync(t,sa,await docOf({cards:[card('Sapphire Reserve','1111')]}));
 await sync(t,sb,await docOf({cards:[card('American Express Gold Card','2222')]}));
 const a=await connect(t,A),b=await connect(t,B),ca=new Client(t,a.token),cb=new Client(t,b.token);
 const names=async c=>text((await c.call('list_cards',{})).result).data.map(x=>x.name);
 assert.deepEqual(await names(ca),['Sapphire Reserve']);assert.deepEqual(await names(cb),['American Express Gold Card']);
 // There is no argument that names a user or a wallet.
 assert.equal(text((await ca.call('list_cards',{user:B})).result).error,'invalid_arguments');
 for(const x of toolRegistry)assert.equal(x.parameters.additionalProperties,false,x.name);
 // Revoking ends access at once.
 await t.send('POST',ROUTES.oauthRevoke,{origin:null,form:{token:a.token,client_id:a.clientId}});
 assert.equal((await ca.rpc('ping')).status,401);assert.deepEqual(await names(cb),['American Express Gold Card']);
 // An expired token is refused.
 t.advance(3601);assert.equal((await cb.rpc('ping')).status,401);
});

test('rate limits hold per grant and per user, and the window reopens', async()=>{
 const t=await setup({vars:{MCP_GRANT_PER_MINUTE:'3',MCP_USER_PER_MINUTE:'5'}});await account(t,A);
 const g1=new Client(t,(await connect(t,A)).token),g2=new Client(t,(await connect(t,A)).token);
 for(let i=0;i<3;i++)assert.equal((await g1.rpc('ping')).status,200);
 const over=await g1.rpc('ping');assert.equal(over.status,429);assert.ok(Number(over.headers.get('Retry-After'))>=1);assert.equal(over.body.error.code,'rate_limited');
 // The second grant has its own line, until the user's own line (5 in all) is used.
 assert.equal((await g2.rpc('ping')).status,200);assert.equal((await g2.rpc('ping')).status,200);assert.equal((await g2.rpc('ping')).status,429,'per user');
 t.advance(60);
 assert.equal((await g1.rpc('ping')).status,200);
});

test('the platform limiter is asked with hashed keys and can refuse', async()=>{
 const keys=[];let allow=true;
 const t=await setup({extra:{RATE_LIMITER:{limit:async({key})=>{keys.push(key);return {success:allow};}}}});await account(t,A);
 const {token}=await connect(t,A),c=new Client(t,token);keys.length=0;
 assert.equal((await c.rpc('ping')).status,200);
 const mcpKeys=keys.filter(k=>k.startsWith('mcp-'));assert.equal(mcpKeys.length,2);
 assert.ok(mcpKeys.every(k=>!k.includes(A)&&!/[@]/.test(k)));
 allow=false;assert.equal((await c.rpc('ping')).status,429);
});

test('a result over the size limit is refused with advice, not cut', async()=>{
 const t=await setup({vars:{MCP_RESULT_BYTES:'300'}}),s=await account(t,A),{token}=await connect(t,A),c=new Client(t,token);
 await sync(t,s,await docOf({cards:[card('Sapphire Reserve','1111'),card('American Express Gold Card','2222')]}));
 const r=(await c.call('find_benefits',{query:'benefits'})).result;
 assert.equal(r.isError,true);assert.equal(text(r).error,'result_too_large');assert.ok(!r.content[0].text.includes('"data"'));
});

test('metrics and the log hold the tool, the status, the duration and the client id, and never an argument or a result', async()=>{
 const t=await setup(),s=await account(t,A),a=await connect(t,A),c=new Client(t,a.token);
 await sync(t,s,await docOf({cards:[card('Sapphire Reserve','1111')]}));
 t.points.length=0;t.logs.length=0;
 const MARK='SECRET-ARGUMENT-MARK-4711';
 await c.call('find_benefits',{query:MARK});
 await c.call('list_cards',{});
 await c.rpc('tools/list');
 await c.call('list_cards',{sneak:MARK});
 await c.rpc('ping',undefined,{token:null});
 const points=t.points.filter(p=>p.blobs[0]==='mcp');
 assert.equal(points.length,5);
 assert.deepEqual(points.map(p=>p.blobs.slice(1,3)),[['tools/call','find_benefits'],['tools/call','list_cards'],['tools/list',''],['tools/call','list_cards'],['','']]);
 assert.equal(points[0].blobs[3],a.clientId);assert.equal(points[1].blobs[4],'ok');assert.equal(points[3].blobs[4],'invalid_arguments');assert.equal(points[4].blobs[4],'unauthorized');
 assert.ok(points.every(p=>p.indexes[0]==='mcp'&&p.doubles.length===2&&p.doubles.every(Number.isFinite)));
 assert.deepEqual(points.map(p=>p.doubles[0]),[200,200,200,200,401]);
 const everything=JSON.stringify([t.points,t.logs]);
 for(const leak of [MARK,'Sapphire','1111',a.token,s])assert.ok(!everything.includes(leak),'kept: '+leak);
 assert.ok(t.logs.some(l=>JSON.parse(l).route==='mcp'));
});

test('no marked secret reaches an agent through the endpoint', async()=>{
 const t=await setup({vars:{MCP_GRANT_PER_MINUTE:'100000',MCP_USER_PER_MINUTE:'100000'}}),s=await account(t,A),{token}=await connect(t,A),c=new Client(t,token);
 const doc=JSON.parse(JSON.stringify(compactWalletWire(secretDocument())));
 await sync(t,s,doc);
 const markers=[...new Set(Object.values(secrets).map(String)),'secret-','American Express Explorer Credit Card'];
 let calls=0;
 for(const [name,list] of Object.entries(extraArgs))for(const args of list){
  const r=await c.call(name,args);calls++;
  const out=JSON.stringify(r);
  for(const m of markers)assert.ok(!out.includes(m),`${name} ${JSON.stringify(args)} sends ${m}`);
 }
 assert.ok(calls>30);
 // The markers are in the synced copy, so the check above can fail.
 const stored=JSON.stringify(JSON.parse((await t.db.prepare('SELECT document FROM wallets').first()).document));
 assert.ok(stored.includes(secrets.tail)&&stored.includes(String(secrets.typedPoints)));
});

test('the parity test of the tool contract also passes through the endpoint', async()=>{
 const t=await setup({vars:{MCP_GRANT_PER_MINUTE:'100000',MCP_USER_PER_MINUTE:'100000'}});await account(t,A);
 const calls=[...evalToolCalls,...extraToolCalls],days=[...new Set(calls.map(c=>c.wallet.day))].sort(),docs=new Map(),seen=new Set();
 for(const day of days){
  // The server works out date-dependent results for its own UTC day, so the clock is that wallet's day.
  t.set(Date.parse(day+'T12:00:00Z'));
  const signIn=await (await t.send('POST',ROUTES.session,{body:{email:A,password:PASSWORD}})).json(),session=signIn.token;
  const {token}=await connect(t,A),c=new Client(t,token);
  let current=null;
  for(const k of calls.filter(x=>x.wallet.day===day)){
   const {cards,events,marketDefaults}=k.wallet,key=JSON.stringify([cards,events]);
   if(!docs.has(key)){
    const edits=cards.filter(x=>x.feeDate).map(x=>({cardId:x.id,feeDate:x.feeDate}));
    docs.set(key,await docOf({cards:cards.map(({feeDate,...x})=>x),cardEdits:{schema:1,edits},personalBenefits:{schema:1,events}}));
   }
   if(current!==key){await sync(t,session,docs.get(key));current=key;}
   const extra=marketDefaults===undefined?{}:{marketDefaults};
   const local=runToolForAgent({name:k.tool,args:k.args},{...walletToolContext(docs.get(key),{day,language:'en-US'}),...extra},{scopes:[READ]});
   const remote=text((await c.call(k.tool,k.args)).result);
   // marketDefaults is a test-only context switch the endpoint never gets; the eval cases that set it are compared without it.
   if(marketDefaults===undefined){assert.deepEqual(remote.data,local.data,k.id);assert.deepEqual(remote.evidence,local.evidence,k.id);}
   else assert.ok(remote.data!==undefined,k.id);
   seen.add(k.tool);
  }
 }
 assert.deepEqual([...seen].sort(),toolRegistry.map(x=>x.name).sort(),'every tool is compared');
});

test('what the endpoint does not serve', async()=>{
 const t=await setup();await account(t,A);
 const {token}=await connect(t,A),c=new Client(t,token);
 assert.ok(!(await c.rpc('tools/list')).body.result.tools.some(x=>x.annotations.readOnlyHint===false));
 assert.equal((await c.call('propose_changes',{})).error.code,-32602);
 for(const m of ['resources/list','prompts/list','resources/read','completion/complete','logging/setLevel'])assert.equal((await c.rpc(m)).body.error.code,-32601,m);
 assert.ok(PROPOSE);
});

// The standard client: the official SDK over Streamable HTTP, with its fetch pointed at the in-process gateway.
function sdkClient(t,token){
 const transport=new StreamableHTTPClientTransport(new URL(ORIGIN+ROUTES.mcp),{
  fetch:(url,init)=>t.g.handle(new Request(url,init)),
  ...(token?{requestInit:{headers:{Authorization:'Bearer '+token}}}:{})});
 return {client:new SdkClient({name:'sdk-synthetic-client',version:'1'}),transport};
}

test('the official MCP SDK client: connect, list, call every tool, and the errors', async()=>{
 const t=await setup({vars:{MCP_GRANT_PER_MINUTE:'100000',MCP_USER_PER_MINUTE:'100000'}}),s=await account(t,A),{token}=await connect(t,A);
 await sync(t,s,await docOf({cards:[card('Sapphire Reserve','1111'),card('American Express Gold Card','2222')]}));
 const {client,transport}=sdkClient(t,token);
 await client.connect(transport);
 assert.ok(client.getServerVersion().name.length>0);
 assert.deepEqual(client.getServerCapabilities().tools,{listChanged:false});
 assert.match(client.getInstructions(),/read-only/);
 await client.ping();
 const {tools}=await client.listTools();
 assert.deepEqual(tools.map(x=>x.name).sort(),toolRegistry.map(x=>x.name).sort());
 assert.ok(tools.every(x=>x.annotations.readOnlyHint===true&&x.inputSchema.type==='object'));
 // Every tool, with no argument: an answer or a structured invalid_arguments, never a protocol failure.
 for(const x of tools){
  const r=await client.callTool({name:x.name,arguments:{}});
  assert.ok(r.isError===false||text(r).error==='invalid_arguments',x.name);
  assert.equal(r.content[0].type,'text');
  if(!r.isError)assert.ok(r.structuredContent.syncedAt&&r.structuredContent.evidence,x.name);
 }
 const cards=await client.callTool({name:'list_cards',arguments:{}});
 assert.deepEqual(cards.structuredContent.data.map(x=>x.name).sort(),['American Express Gold Card','Sapphire Reserve']);
 // A tool-level error is a result with isError, not a thrown error.
 const bad=await client.callTool({name:'list_cards',arguments:{tail:true}});
 assert.equal(bad.isError,true);assert.equal(text(bad).error,'invalid_arguments');
 // A protocol-level error is thrown by the SDK with the JSON-RPC code.
 await assert.rejects(client.callTool({name:'no_such_tool',arguments:{}}),e=>e.code===-32602);
 await assert.rejects(client.listResources(),e=>e.code===-32601||/not support|resources/i.test(e.message));
 await client.close();
});

test('the official MCP SDK client is refused without a valid token, and after a revoke', async()=>{
 const t=await setup();await account(t,A);
 const refused=e=>e.code===401||/401|unauthori[sz]ed/i.test(e.message);
 const none=sdkClient(t);
 await assert.rejects(none.client.connect(none.transport),refused);
 const wrong=sdkClient(t,'cba_'+'A'.repeat(43));
 await assert.rejects(wrong.client.connect(wrong.transport),refused);
 const a=await connect(t,A),ok=sdkClient(t,a.token);
 await ok.client.connect(ok.transport);await ok.client.ping();
 await t.send('POST',ROUTES.oauthRevoke,{origin:null,form:{token:a.token,client_id:a.clientId}});
 await assert.rejects(ok.client.ping(),refused);
 await ok.client.close().catch(()=>{});
});

test('the official MCP SDK client signs itself in over OAuth: discovery, registration, consent, code for token, then a tool call', async()=>{
 const t=await setup(),s=await account(t,A);
 await sync(t,s,await docOf({cards:[card('Sapphire Reserve','1111')]}));
 let info,tokens,verifier,code,authUrl;
 // The consent page is a screen for a person; the test stands in for the person by posting the same answer the page posts.
 const provider={
  redirectUrl:REDIRECT,
  clientMetadata:{client_name:'SDK Synthetic Agent',redirect_uris:[REDIRECT],grant_types:['authorization_code','refresh_token'],response_types:['code'],token_endpoint_auth_method:'none',scope:'wallet.read'},
  clientInformation:()=>info,saveClientInformation:i=>{info=i;},tokens:()=>tokens,saveTokens:x=>{tokens=x;},
  saveCodeVerifier:v=>{verifier=v;},codeVerifier:()=>verifier,
  async redirectToAuthorization(url){
   authUrl=url;const q=url.searchParams;
   const a=await (await t.send('POST',ROUTES.oauthAuthorize,{origin:ORIGIN,body:{response_type:'code',client_id:q.get('client_id'),redirect_uri:q.get('redirect_uri'),code_challenge:q.get('code_challenge'),code_challenge_method:q.get('code_challenge_method'),state:q.get('state')||'',scope:'wallet.read',approve:true,granted:['wallet.read'],email:A,password:PASSWORD}})).json();
   code=new URL(a.redirect).searchParams.get('code');
  }};
 const transport=new StreamableHTTPClientTransport(new URL(ORIGIN+ROUTES.mcp),{authProvider:provider,fetch:(url,init)=>t.g.handle(new Request(url,init))});
 const client=new SdkClient({name:'sdk-oauth-client',version:'1'});
 await assert.rejects(client.connect(transport),e=>e.name==='UnauthorizedError'||/unauthori[sz]ed/i.test(e.message),'the first try is sent to sign in');
 assert.ok(authUrl&&code,'the client discovered the server, registered and asked for consent');
 assert.equal(authUrl.searchParams.get('code_challenge_method'),'S256');
 await transport.finishAuth(code);
 assert.ok(tokens?.access_token,'the code was exchanged for a token');
 const c2=new SdkClient({name:'sdk-oauth-client',version:'1'}),t2=new StreamableHTTPClientTransport(new URL(ORIGIN+ROUTES.mcp),{authProvider:provider,fetch:(url,init)=>t.g.handle(new Request(url,init))});
 await c2.connect(t2);
 const r=await c2.callTool({name:'list_cards',arguments:{}});
 assert.deepEqual(r.structuredContent.data.map(x=>x.name),['Sapphire Reserve']);
 assert.ok(!(await c2.listTools()).tools.some(x=>x.annotations.readOnlyHint===false));
 await c2.close();
});
