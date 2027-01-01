// Client channel and build on assistant data points (#881): which channel (a fixed word) and which client build sent
// each /v1/chat and /v1/chat/completions request, and their mix in the weekly report. Synthetic values only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {cloudGateway,ORIGIN} from './helpers/agent-target.mjs';
import {BLOBS,CLIENT_BUILD} from '../gateway/src/metrics.js';
import {queries,previousWeek,clientMix,clientsLine,reportBody} from '../gateway/src/weekly.js';
import {buildWalletSummary} from '../src/walletSummary.js';
import {sseEvents} from '../src/cloudProtocol.js';
import {PROVIDERS,HOSTED,GATEWAY_ORIGIN,clientBuild,withBuild,postAgent,completeBody} from '../extension-next/model-client.js';

const DAY='2026-10-28',NOW=()=>Date.parse(DAY+'T12:00:00Z');
const WEB='https://wallet.synthetic.test';
const IP='203.0.113.77';
const QUESTION='Synthetic-question-4417 which card for hotels';
const say=content=>({message:{role:'assistant',content}});
const field=(p,name)=>p.blobs[BLOBS.indexOf(name)];
const settle=()=>new Promise(r=>setTimeout(r,20));
const agentBody=()=>({question:QUESTION,history:[],memory:{},summary:buildWalletSummary({cards:[],day:DAY,language:'en-US'})});

async function metered(){
 const points=[];
 const g=await cloudGateway({now:NOW,request:async()=>say('Synthetic answer.'),vars:{ALLOWED_ORIGINS:ORIGIN+','+WEB,AGENT_METRICS:{writeDataPoint:p=>points.push(structuredClone(p))},CF_VERSION_METADATA:{id:'ver-test-1'}}});
 const send=async(path,{origin=ORIGIN,query='',body=agentBody()}={})=>{
  const r=await g.handle(new Request('https://gateway.test'+path+query,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','CF-Connecting-IP':IP},body:JSON.stringify(body)}));
  if(r.headers.get('Content-Type')?.startsWith('text/event-stream'))for await(const _ of sseEvents(r.body));else await r.body?.cancel();
  await settle();
  return r;
 };
 return {g,points,send};
}

test('the two blobs are appended after tool_counts: every older position is unchanged',()=>{
 assert.deepEqual(BLOBS,['route','version_id','prompt_hash','snapshot_id','model','error','tool_counts','client_channel','client_build','tool_refusals']);
});

test('an old-style request (no build) still succeeds and records extension / unknown',async()=>{
 const {points,send}=await metered();
 const r=await send('/v1/chat');
 assert.equal(r.status,200);
 const p=points.at(-1);
 assert.equal(p.blobs.length,BLOBS.length);
 assert.deepEqual([field(p,'route'),field(p,'client_channel'),field(p,'client_build')],['agent','extension','unknown']);
});

test('a release label and a short commit are recorded; the channel follows the origin',async()=>{
 const {points,send}=await metered();
 await send('/v1/chat',{query:'?build=0.2.0-beta.1'});
 assert.deepEqual([field(points.at(-1),'client_channel'),field(points.at(-1),'client_build')],['extension','0.2.0-beta.1']);
 await send('/v1/chat',{origin:WEB,query:'?build=1b73d31'});
 assert.deepEqual([field(points.at(-1),'client_channel'),field(points.at(-1),'client_build')],['web','1b73d31']);
 const chat=await send('/v1/chat/completions',{query:'?build=1b73d31',origin:WEB,body:{messages:[{role:'user',content:QUESTION}],max_tokens:10}});
 assert.equal(chat.status,200);
 assert.deepEqual([field(points.at(-1),'route'),field(points.at(-1),'client_channel'),field(points.at(-1),'client_build')],['chat','web','1b73d31']);
 // Any other extension id is still the one word `extension`; a refused origin is `other`.
 const forbidden=await send('/v1/chat',{origin:'https://evil.synthetic.test',query:'?build=0.2.0'});
 assert.equal(forbidden.status,403);
 assert.deepEqual([field(points.at(-1),'client_channel'),field(points.at(-1),'client_build')],['other','0.2.0']);
});

test('a malformed build is recorded as unknown and the request is not refused',async()=>{
 const {points,send}=await metered();
 for(const bad of ['beta','<script>','0.2.0 beta','1'.repeat(33),'chrome-extension://'+'c'.repeat(32),'ABCDEF1','v0.2.0',''])
 {
  const r=await send('/v1/chat',{query:'?build='+encodeURIComponent(bad)});
  assert.equal(r.status,200,bad);
  assert.equal(field(points.at(-1),'client_build'),'unknown',bad);
 }
 for(const ok of ['0.2.0','0.2.0-beta.1','1.1.0','abc1234','0123456789ab'])assert.ok(CLIENT_BUILD.test(ok),ok);
});

test('privacy: no point holds the origin, an extension id, a client address or request text',async()=>{
 const {points,send}=await metered();
 await send('/v1/chat',{query:'?build=0.2.0-beta.1'});
 await send('/v1/chat',{origin:WEB,query:'?build=1b73d31'});
 await send('/v1/chat/completions',{body:{messages:[{role:'user',content:QUESTION}],max_tokens:10}});
 const all=JSON.stringify(points);
 for(const t of [ORIGIN,'c'.repeat(32),'chrome-extension',WEB,'synthetic.test',IP,QUESTION,'Synthetic-question','Synthetic answer'])assert.ok(!all.includes(t),'a point holds '+t);
 for(const p of points)assert.ok(['extension','web','other'].includes(field(p,'client_channel')));
});

// --- The clients: each channel names its build on every assistant request.
function fakeFetch(){
 const seen=[];
 globalThis.fetch=async(url,options)=>{seen.push(String(url));
  if(String(url).includes('/v1/chat/completions'))return {ok:true,status:200,json:async()=>({choices:[{message:{role:'assistant',content:'ok'},finish_reason:'stop'}]})};
  return new Response('data: {"type":"done"}\n\n',{status:200,headers:{'Content-Type':'text/event-stream'}});
 };
 return seen;
}
const storage=()=>{const m=new Map();return {get:async k=>m.has(k)?{[k]:m.get(k)}:{},set:async o=>{for(const [k,v] of Object.entries(o))m.set(k,v);},remove:async k=>{m.delete(k);}};};
// Read the answer to its end, as the wallet does: postAgent keeps a 200 s idle timer until then, and an unread answer
// kept this file's process alive that long after its last test (#1514).
const drain=async body=>{for await(const _ of sseEvents(body));};
const buildOf=url=>new URL(url).searchParams.get('build');

test('the extension sends its release.json label (the packaged manifest version_name) on every assistant request',async()=>{
 const saved={chrome:globalThis.chrome,fetch:globalThis.fetch};
 try{
  globalThis.chrome={storage:{local:storage()},runtime:{getManifest:()=>({version:'0.2.0',version_name:'0.2.0-beta.1'})}};
  const seen=fakeFetch();
  assert.equal(clientBuild(),'0.2.0-beta.1');
  await drain(await postAgent(agentBody()));
  await completeBody({messages:[{role:'user',content:'q'}],max_tokens:10});
  assert.equal(seen.length,2);
  assert.equal(new URL(seen[0]).origin+new URL(seen[0]).pathname,PROVIDERS[HOSTED].agent);
  assert.equal(new URL(seen[1]).origin+new URL(seen[1]).pathname,PROVIDERS[HOSTED].chat);
  for(const url of seen)assert.equal(buildOf(url),'0.2.0-beta.1');
  // An unpacked source build has only `version`; a label of the wrong shape sends nothing.
  globalThis.chrome.runtime.getManifest=()=>({version:'1.1.0'});assert.equal(clientBuild(),'1.1.0');
  // A package from #1137 on has only the product version, MAJOR.MINOR.BUILD.
  globalThis.chrome.runtime.getManifest=()=>({version:'1.0.569'});assert.equal(clientBuild(),'1.0.569');
  globalThis.chrome.runtime.getManifest=()=>({version:'x',version_name:'Beta <1>'});
  assert.equal(clientBuild(),null);assert.equal(withBuild(GATEWAY_ORIGIN+'/v1/chat'),GATEWAY_ORIGIN+'/v1/chat');
  globalThis.chrome.runtime.getManifest=()=>{throw Error('no runtime');};assert.equal(clientBuild(),null);
 }finally{globalThis.chrome=saved.chrome;globalThis.fetch=saved.fetch;}
});

test('the web wallet sends its build commit (the one its About page shows) on every assistant request',async()=>{
 const saved={chrome:globalThis.chrome,fetch:globalThis.fetch};
 try{
  delete globalThis.chrome;
  globalThis.__WEB_COMMIT__='1b73d31';
  const seen=fakeFetch();
  assert.equal(clientBuild(),'1b73d31');
  await drain(await postAgent(agentBody()));
  await completeBody({messages:[{role:'user',content:'q'}],max_tokens:10});
  assert.deepEqual(seen.map(buildOf),['1b73d31','1b73d31']);
  // An empty commit (a build outside git) sends nothing.
  globalThis.__WEB_COMMIT__='';
  assert.equal(clientBuild(),null);
 }finally{delete globalThis.__WEB_COMMIT__;globalThis.chrome=saved.chrome;globalThis.fetch=saved.fetch;}
});

// --- Weekly report (#881): one line of agent turns per channel and build.
test('the weekly query groups agent turns by blob8 and blob9',()=>{
 const NOWMS=Date.parse('2026-12-02T10:07:00Z'),q=queries(previousWeek(NOWMS),NOWMS).clients;
 assert.match(q,/SELECT blob8 AS channel, blob9 AS build, SUM\(_sample_interval\) AS turns/);
 assert.match(q,/blob1 = 'agent' AND double11 = 0/);
 assert.match(q,/GROUP BY channel, build/);
});

test('the clients line: top builds per channel, then other and unknown; only fixed shapes reach it',()=>{
 const rows=[
  {channel:'extension',build:'0.9.3',turns:12},{channel:'extension',build:'0.9.2',turns:3},{channel:'extension',build:'unknown',turns:4},
  {channel:'web',build:'1b73d31',turns:9},
  // Points from before #881: no channel, no build.
  {channel:'',build:'',turns:2},
  // Anything that is not of the fixed shapes is counted, never shown.
  {channel:'chrome-extension://'+'c'.repeat(32),build:'0.9.3',turns:1},{channel:'web',build:'Synthetic free text',turns:1},{channel:'https://wallet.synthetic.test',build:'Synthetic-text',turns:1},
 ];
 const line=clientsLine(clientMix(rows));
 assert.equal(line,'Clients: extension 0.9.3 12, 0.9.2 3, unknown 4; web 1b73d31 9, unknown 1; other 0.9.3 1, unknown 3');
 for(const t of ['chrome-extension','c'.repeat(32),'Synthetic','synthetic.test','203.0.113.77'])assert.ok(!line.includes(t),t);
 // More than five builds in a channel: the rest are `other`.
 const many=['0.9.1','0.9.2','0.9.3','0.9.4','0.9.5','0.9.6','0.9.7'].map((build,i)=>({channel:'extension',build,turns:10-i}));
 assert.equal(clientsLine(clientMix(many)),'Clients: extension 0.9.1 10, 0.9.2 9, 0.9.3 8, 0.9.4 7, 0.9.5 6, other 9');
 assert.equal(clientsLine(clientMix([])),'Clients: none');
});

test('the report body carries the clients line',()=>{
 const week=previousWeek(Date.parse('2026-12-02T10:07:00Z'));
 const f={turns:3,errors:0,repaired:0,fallbacks:0,modelCalls:3,errorCodes:[],push:{runs:0,sent:0,failed:0,expired:0},routes:[],versions:[],cumulative:3,monthTurns:3,clients:clientMix([{channel:'extension',build:'0.2.0-beta.1',turns:2},{channel:'web',build:'1b73d31',turns:1}])};
 const body=reportBody(week,f,{micros:0,budgetMicros:0,month:'2026-12',monthTurns:3},null);
 assert.ok(body.includes('Clients: extension 0.2.0-beta.1 2; web 1b73d31 1'),body);
 assert.ok(reportBody(week,{...f,clients:undefined},{micros:0,budgetMicros:0,month:'2026-12',monthTurns:3},null).includes('Clients: none'));
});
