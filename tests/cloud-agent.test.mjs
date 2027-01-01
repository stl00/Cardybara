// The hosted agent route `/v1/chat` (stl00/Cardybara#210) on in-memory bindings with a scripted streaming provider,
// driven by the extension's own client (src/cloudChat.js). Synthetic wallet and synthetic keys only.
import {readStream} from '../gateway/src/agent.js';
import {acceptReply} from '../src/chatProtocol.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {cloudGateway,ORIGIN} from './helpers/agent-target.mjs';
// What an extension build from before 2026-11-16 still sends; the gateway ignores it.
const OLD_CODE='cdy_'+'old-client-test-only-'.padEnd(43,'0');
import {runCloudTurn} from '../src/cloudChat.js';
import {buildWalletSummary} from '../src/walletSummary.js';
import {sseEvents} from '../src/cloudProtocol.js';
import {BLOBS,DOUBLES} from '../gateway/src/metrics.js';
import manifest from '../src/data/knowledge/manifest.json' with {type:'json'};

const DAY='2026-10-28',NOW=()=>Date.parse(DAY+'T12:00:00Z');
const products=JSON.parse(readFileSync(new URL('./fixtures/wallet-products.json',import.meta.url))).cards;
const PRIVATE={balance:4321.98,available:8765.43,statement:2468.13,minimum:87.65,creditLimit:13579.11,due:'2026-11-23',paymentStatus:'No payment due sentinel',tail:'7319',fieldSources:{balance:{page:'/sentinel/overview-page'}}};
const SENTINELS=['4321.98','8765.43','2468.13','87.65','13579.11','2026-11-23','No payment due sentinel','7319','/sentinel/overview-page','acct-sentinel'];
const cards=products.map((c,i)=>({...c,...PRIVATE,id:'acct-sentinel-'+i}));
const context={cards,events:[],day:DAY,language:'zh-CN'};
const call=(name,args={},id='c1')=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
const tools=(...calls)=>({message:{role:'assistant',content:'',tool_calls:calls}});
const say=content=>({message:{role:'assistant',content}});
const toolResults=payload=>payload.messages.filter(m=>m.role==='tool').map(m=>JSON.parse(m.content));
async function gateway(steps,{vars,logs=[]}={}){
 let n=0;const payloads=[];
 const g=await cloudGateway({vars,now:NOW,log:l=>logs.push(l),request:async(payload,signal,opts)=>{payloads.push({payload,opts});const step=steps[n++];assert.ok(step,'the agent asked the model more often than scripted');return typeof step==='function'?step(payload,signal,opts):step;}});
 // A failed assertion inside the scripted model surfaces as itself, not as the Worker's provider error.
 return {...g,payloads,logs,calls:()=>n,turn:args=>runCloudTurn({...args,post:args.post||g.post}).catch(e=>{throw g.thrown()||e;})};
}
const post=(g,body,{code=null}={})=>g.handle(new Request('https://gateway.test/v1/chat',{method:'POST',headers:{Origin:ORIGIN,...(code?{Authorization:'Bearer '+code}:{}),'Content-Type':'application/json'},body:JSON.stringify(body)}));
async function events(response){const out=[];for await(const e of sseEvents(response.body))out.push(e);return out;}
const summary=()=>buildWalletSummary({cards,day:DAY,language:'zh-CN'});
const settle=()=>new Promise(r=>setTimeout(r,20));

test('a public-knowledge question runs in the Worker and streams its answer; the extension sends no wallet data',async()=>{
 const g=await gateway([tools(call('list_cards')),payload=>say('你持有 '+toolResults(payload)[0].map(c=>c.name).join('、')+'。')]);
 const deltas=[];const r=await runCloudTurn({question:'我有哪些卡？',context,onDelta:t=>deltas.push(t),post:g.post});
 assert.match(r.answer,/^你持有 American Express Gold Card/);
 assert.equal(deltas.filter(t=>t!==null).join(''),r.answer,'the answer streamed before it was final');
 assert.ok(deltas.includes(null),'each model call starts a fresh draft');
 assert.deepEqual(r.tools,['list_cards']);
 assert.equal(g.agentRequests.length,1,'no tool round-trip for a public tool');
 const sent=JSON.stringify(g.agentRequests)+JSON.stringify(g.providerRequests);
 for(const v of SENTINELS)assert.ok(!sent.includes(v),'reached the gateway or the model: '+v);
 // The summary sits in the system message, so "my Platinum" needs no tool call.
 assert.match(g.providerRequests[0].messages[0].content,/Held cards, from the user's wallet.*Sapphire Reserve/);
 assert.ok(r.messages.every(m=>m.role!=='tool'),'no tool result comes back into the history');
 // Two model calls, each reserved and counted.
 const day=[...g.env.USAGE.instances.get('global').storage.data.entries()].find(([k])=>k.startsWith('d:'))[1];
 assert.equal(day.requests,2);
});

test('a wallet tool runs in the extension: only its result is posted back, then the turn continues',async()=>{
 const g=await gateway([
  tools(call('find_benefits',{query:'hotel 酒店',category:'credit'},'pub'),call('query_credits',{use:'hotel'},'wal')),
  payload=>{const [found,credits]=toolResults(payload);assert.equal(found.coverage.slice(0,6),'Public');assert.equal(credits.tool,'query_credits');return say('本期酒店 credit 都没有手动标记，不确定是否用过。');},
  // The checker may ask for one repair; the answer is the same.
  say('本期酒店 credit 都没有手动标记，不确定是否用过。'),
 ]);
 const progress=[];const r=await g.turn({question:'本期酒店 credit 用了吗？',context,onProgress:p=>progress.push(p.name||p.phase)});
 assert.ok(r.answer);
 assert.deepEqual(r.tools,['find_benefits','query_credits']);
 assert.equal(g.agentRequests.length,2);
 // The replayed round is not sent to the model again: the continuation's first model call already holds both results.
 assert.equal(g.providerRequests[0].messages.filter(m=>m.role==='tool').length,0);
 assert.equal(g.providerRequests[1].messages.filter(m=>m.role==='tool').length,2);
 const [first,second]=g.agentRequests;
 assert.ok(!('rounds' in first));
 assert.deepEqual(Object.keys(second.rounds[0].results),['wal'],'only the requested wallet tool\'s result');
 assert.ok(progress.includes('query_credits'));
 for(const v of SENTINELS)assert.ok(!JSON.stringify(g.agentRequests).includes(v),v);
});

test('plan_stay is handed to the extension like plan_flight, so hotel credits use the user\'s own marks',async()=>{
 const g=await gateway([
  tools(call('plan_stay',{programme:'Hyatt',nights:3},'stay')),
  say('住宿的 credit 状态以你的手动标记为准。'),
  say('住宿的 credit 状态以你的手动标记为准。'),
 ]);
 await g.turn({question:'用凯悦积分住 3 晚',context});
 const [first,second]=g.agentRequests;
 assert.ok(!('rounds' in first));
 assert.deepEqual(Object.keys(second.rounds[0].results),['stay'],'plan_stay ran in the extension, not the cloud');
 assert.equal(second.rounds[0].message.tool_calls[0].function.name,'plan_stay');
});

test('the Worker refuses a continuation that adds wallet data or answers calls it never made',async()=>{
 const g=await gateway([tools(call('query_credits',{use:'hotel'},'wal'))]);
 const base={question:'本期酒店 credit 用了吗？',history:[],memory:{},summary:summary()};
 const ask=await events(await post(g,base));
 const req=ask.find(e=>e.type==='tool_request');
 assert.ok(req);assert.deepEqual(req.calls.map(c=>c.id),['wal']);
 const round=(results,message=req.rounds[0])=>({...base,rounds:[{message,results}],turn:req.turn});
 const refuse=async(body,code)=>{const r=await post(g,body);assert.equal(r.status,code==='turn_expired'?409:400,code);assert.equal((await r.json()).error.code,code);};
 await refuse(round({wal:{ok:1},extra:{balance:4321.98}}),'bad_request');
 await refuse(round({}),'bad_request');
 await refuse({...round({wal:{ok:1}}),balance:4321.98},'bad_request');
 await refuse({...round({wal:{ok:1}}),summary:{...summary(),cards:[{...summary().cards[0],name:'Gold 4321.98'}]}},'bad_request');
 await refuse({...round({wal:{ok:1}}),history:[{role:'user',content:'hi'},{role:'tool',tool_call_id:'x',content:'{"balance":4321.98}'}]},'bad_request');
 // A forged round (a wallet call the agent did not make) fails the signature.
 await refuse(round({forged:{ok:1}},{...req.rounds[0],tool_calls:[call('query_credits',{use:'dining'},'forged')]}),'turn_invalid');
 await refuse({...round({wal:{ok:1}}),turn:{...req.turn,sig:'0'.repeat(64)}},'turn_invalid');
 // The signature binds the question too.
 await refuse({...round({wal:{ok:1}}),question:'另一个问题'},'turn_invalid');
 const late=await cloudGateway({now:()=>NOW()+11*60000,request:async()=>assert.fail()});
 const r=await post(late,round({wal:{ok:1}}));assert.equal(r.status,409);assert.equal((await r.json()).error.code,'turn_expired');
});

test('the extension refuses a tool request for anything but a wallet tool of the newest round',async()=>{
 const g=await gateway([tools(call('query_credits',{use:'hotel'},'wal'))]);
 const forged=async(body,opts)=>{
  const stream=await g.post(body,opts);const all=await events({body:stream});
  const req=all.find(e=>e.type==='tool_request');req.calls=[call('list_cards',{},'x')];
  return new Response('data: '+JSON.stringify(req)+'\n\n').body;
 };
 await assert.rejects(()=>runCloudTurn({question:'本期酒店 credit 用了吗？',context,post:forged}),/model_failed/);
});

test('caps and errors: an old client\'s code is ignored, a client over its cap mid-turn, and a cut stream',async()=>{
 const g=await gateway([say('ok'),tools(call('list_cards')),say('ok')],{vars:{DAILY_REQUESTS_PER_CLIENT:'2'}});
 // An extension build from before 2026-11-16 still sends its invite code: the turn is answered as without one.
 const old=await post(g,{question:'hi',history:[],memory:{},summary:summary()},{code:OLD_CODE});
 assert.equal(old.status,200);await old.text();
 // The second model call of the next turn is over the client's daily cap: the stream ends with that error.
 await assert.rejects(()=>runCloudTurn({question:'我有哪些卡？',context,post:g.post}),/hosted_client_cap/);
 assert.equal(g.calls(),2);
 const cut=async()=>new Response('data: {"type":"model"}\n\ndata: {"type":"delta","text":"部分"}\n\n').body;
 await assert.rejects(()=>runCloudTurn({question:'hi',context,post:cut}),/model_failed/);
 await assert.rejects(()=>runCloudTurn({question:'hi',context,post:async()=>{throw Error('model_failed');}}),/model_failed/);
});

test('stop cancels the turn in the Worker: the provider call is aborted and its worst case stays charged',async()=>{
 const logs=[];let aborted=false,asked;const waiting=new Promise(r=>{asked=r;});
 const g=await gateway([(payload,signal)=>{signal.addEventListener('abort',()=>{aborted=true;});asked();return 'hang';}],{logs});
 const ctrl=new AbortController();
 const turn=runCloudTurn({question:'hi',context,signal:ctrl.signal,post:g.post});
 await waiting;ctrl.abort();
 await assert.rejects(turn,{name:'AbortError'});
 await settle();
 assert.ok(aborted,'the provider request was aborted');
 const line=JSON.parse(logs.at(-1));assert.equal(line.route,'agent');assert.equal(line.error,'cancelled');
 const ledger=g.env.USAGE.instances.get('global').storage.data;
 assert.ok(![...ledger.keys()].some(k=>k.startsWith('r:')),'no reservation left open');
 assert.ok([...ledger.entries()].find(([k])=>k.startsWith('d:'))[1].tokens>0,'the worst case stays charged');
});

test('a failed grounding check is repaired without streaming, and the log line carries no content',async()=>{
 const logs=[];
 const g=await gateway([tools(call('get_card_rules',{kind:'fee',cardName:'Sapphire Reserve'})),say('年费是 999 美元。'),say('Sapphire Reserve 的公开年费见上面的规则。')],{logs});
 const r=await runCloudTurn({question:'CSR 年费多少？',context,post:g.post});
 assert.equal(r.answer,'Sapphire Reserve 的公开年费见上面的规则。');
 assert.deepEqual(g.payloads.map(p=>p.opts.repair),[false,false,true]);
 assert.equal(g.providerRequests.at(-1).stream,false,'a repair is checked before anyone sees it');
 assert.deepEqual(r.trace.filter(t=>['grounding','repair'].includes(t.type)).map(t=>[t.type,t.passed]),[['grounding',false],['repair',true]]);
 await settle();
 const line=JSON.parse(logs.at(-1));
 assert.deepEqual(Object.keys(line).sort(),['answered','at','completion_tokens','counted','model_calls','prompt_tokens','rounds_replayed','route','status','wallet_results']);
 for(const text of ['CSR','年费','Sapphire'])assert.ok(!logs.join('\n').includes(text),'the log carries '+text);
});

test('the agent route takes the same origin and size limits as the model proxy',async()=>{
 const g=await gateway([]);
 const evil=await g.handle(new Request('https://gateway.test/v1/chat',{method:'POST',headers:{Origin:'https://evil.example','Content-Type':'application/json'},body:'{}'}));
 assert.equal(evil.status,403);
 const big=await post(g,{question:'x'.repeat(300000),history:[],memory:{},summary:summary()});
 assert.equal(big.status,413);
 const old=await post(g,{question:'hi',history:[],memory:{},summary:{...summary(),day:'2026-01-01'}});
 assert.equal(old.status,400,'a wallet day far from the Worker\'s clock');
 assert.equal(g.calls(),0);
});

test('a turn too big for the gateway ends as a too-long conversation before it is sent',async()=>{
 const g=await gateway([]);
 const history=Array.from({length:30},(_,i)=>[{role:'user',content:'q'+i},{role:'assistant',content:'a'.repeat(19000)}]).flat();
 await assert.rejects(()=>runCloudTurn({question:'hi',history,context,post:g.post}),/tool_limit/);
 assert.equal(g.agentRequests.length,0);
});

// --- Metrics (#257): one Analytics Engine data point per turn, with release identity, shape and outcome, and no content.
function metered(steps,{binding,logs}={}){
 const points=[];
 const dataset=binding||{writeDataPoint:p=>points.push(structuredClone(p))};
 return gateway(steps,{vars:{AGENT_METRICS:dataset,CF_VERSION_METADATA:{id:'ver-test-1'}},logs}).then(g=>({g,points}));
}
const field=(point,name)=>{
 const i=DOUBLES.indexOf(name);if(i>=0)return point.doubles[i];
 return point.blobs[BLOBS.indexOf(name)];
};
const SECRET_QUESTION='Synthetic-question-7731 about my cards';

test('metrics: a normal turn writes release identity, shape and outcome, and no text',async()=>{
 const {g,points}=await metered([tools(call('find_benefits',{query:'hotel 酒店',category:'credit'},'a'),call('list_cards',{},'b')),say('已核对。')]);
 const r=await runCloudTurn({question:SECRET_QUESTION,context,post:g.post});
 await settle();
 assert.equal(points.length,1);
 const p=points[0];
 assert.deepEqual(p.indexes,['agent'],'the index is the route, never a client');
 assert.equal(p.blobs.length,BLOBS.length);assert.equal(p.doubles.length,DOUBLES.length);
 assert.deepEqual([field(p,'route'),field(p,'version_id'),field(p,'model'),field(p,'error')],['agent','ver-test-1','deepseek-flash','']);
 assert.match(field(p,'prompt_hash'),/^[0-9a-f]{8}$/);
 assert.equal(field(p,'snapshot_id'),manifest.snapshotId);
 assert.equal(field(p,'tool_counts'),'find_benefits:1,list_cards:1');
 assert.deepEqual(['status','model_calls','rounds_replayed','wallet_calls','repaired','fallback','model_answered','tool_request','answered','public_tool_calls'].map(n=>field(p,n)),[200,2,0,0,0,0,1,0,1,2]);
 assert.ok(field(p,'prompt_tokens')>=0&&field(p,'duration_ms')>=0);
 // Nothing a user or the model wrote reaches the data point.
 const all=JSON.stringify(p);
 for(const t of [SECRET_QUESTION,'Synthetic-question','已核对','酒店','acct-sentinel'])assert.ok(!all.includes(t),'the data point carries '+t);
 assert.ok(r.answer);
});

test('metrics: a repaired turn, a fallback turn and a provider error',async()=>{
 const rules=()=>tools(call('get_card_rules',{kind:'fee',cardName:'Sapphire Reserve'}));
 const repaired=await metered([rules(),say('年费是 999 美元。'),say('Sapphire Reserve 的公开年费见上面的规则。')]);
 await runCloudTurn({question:'CSR 年费多少？',context,post:repaired.g.post});await settle();
 let p=repaired.points.at(-1);
 assert.deepEqual(['model_calls','repaired','fallback','model_answered','answered'].map(n=>field(p,n)),[3,1,0,1,1]);

 // The fallback needs a wallet tool's result (credits), so this turn spans a tool_request and its continuation.
 const bad='你的酒店 credit 还剩 987654 美元，见 [详情](https://made-up.example/credits)。';
 const fell=await metered([tools(call('query_credits',{use:'hotel'},'wal')),say(bad),say(bad)]);
 await fell.g.turn({question:'本期酒店 credit 用了吗？',context});await settle();
 p=fell.points.at(-1);
 assert.deepEqual(['model_calls','repaired','fallback','model_answered','answered','tool_request'].map(n=>field(p,n)),[2,1,1,0,1,0]);
 assert.ok(!JSON.stringify(p).includes('made-up.example')&&!JSON.stringify(p).includes('987654'));

 const failed=await metered([{status:503}]);
 await assert.rejects(()=>runCloudTurn({question:SECRET_QUESTION,context,post:failed.g.post}));await settle();
 p=failed.points.at(-1);
 assert.equal(field(p,'error'),'provider_error');
 assert.deepEqual(['answered','model_answered','fallback'].map(n=>field(p,n)),[0,0,0]);
});

test('metrics: a tool_request turn and its continuation',async()=>{
 const {g,points}=await metered([tools(call('query_credits',{use:'hotel'},'wal')),say('本期酒店 credit 都没有手动标记，不确定是否用过。'),say('本期酒店 credit 都没有手动标记，不确定是否用过。')]);
 const base={question:'本期酒店 credit 用了吗？',history:[],memory:{},summary:summary()};
 const ask=await events(await post(g,base));await settle();
 assert.ok(ask.some(e=>e.type==='tool_request'));
 const p=points[0];
 assert.deepEqual(['tool_request','answered','model_answered','wallet_calls','model_calls'].map(n=>field(p,n)),[1,0,0,1,1]);
 assert.equal(field(p,'tool_counts'),'query_credits:1');
 // The continuation carries the extension's result; the data point counts it and nothing it holds.
 const req=ask.find(e=>e.type==='tool_request');
 await events(await post(g,{...base,rounds:[{message:req.rounds[0],results:{wal:{tool:'query_credits',items:[{name:'synthetic-credit-name-5521'}]}}}],turn:req.turn}));await settle();
 const q=points[1];
 assert.deepEqual(['rounds_replayed','wallet_results','tool_request'].map(n=>field(q,n)),[1,1,0]);
 assert.ok(!JSON.stringify(points).includes('synthetic-credit-name-5521'));
});

test('metrics: a throwing or missing binding never changes a turn',async()=>{
 const broken=await metered([tools(call('list_cards')),say('ok')],{binding:{writeDataPoint(){throw Error('binding exploded');}}});
 const r=await runCloudTurn({question:'我有哪些卡？',context,post:broken.g.post});
 assert.ok(r.answer);
 const absent=await gateway([tools(call('list_cards')),say('ok')]);
 assert.ok((await runCloudTurn({question:'我有哪些卡？',context,post:absent.post})).answer);
});

test('a refused tool call is corrected inside the Worker: nothing of it reaches the client, and the metrics name the rule (#1642)',async()=>{
 const secret='sentinel-region';
 const {g,points}=await metered([tools(call('query_credits',{region:secret},'bad')),tools(call('query_credits',{use:'hotel'},'wal')),say('本期酒店 credit 都没有手动标记，不确定是否用过。'),say('本期酒店 credit 都没有手动标记，不确定是否用过。')]);
 const r=await g.turn({question:'本期酒店 credit 用了吗？',context});await settle();
 assert.ok(r.answer);assert.equal(g.agentRequests.length,2);
 assert.ok(!JSON.stringify(g.agentRequests).includes(secret));assert.deepEqual(g.agentRequests[1].rounds.map(x=>x.message.tool_calls.map(c=>c.id)),[['wal']]);
 const all=JSON.stringify(points);assert.ok(!all.includes(secret));
 const first=points.find(p=>field(p,'tool_refusals'));assert.equal(field(first,'tool_refusals'),'query_credits.region:not-in-list');assert.equal(field(first,'error'),'');
});

test('a turn the assistant could not finish is not called an outage of the AI service (#1642)',async()=>{
 const five=()=>tools(...[1,2,3,4,5].map(i=>call('list_cards',{},'x'+i)));
 const {g,points}=await metered([five(),five()]);
 await assert.rejects(()=>runCloudTurn({question:'我有哪些卡？',context,post:g.post}),/assistant_failed/);await settle();
 assert.equal(field(points.at(-1),'error'),'invalid_tools');assert.equal(field(points.at(-1),'tool_refusals'),'any:too-many,any:too-many');
 const down=await metered([{status:503}]);
 await assert.rejects(()=>runCloudTurn({question:'我有哪些卡？',context,post:down.g.post}),/model_failed/);
});

test('nine or more calls, or arguments past the limit, are corrected too, not reported as a provider error (#1642)',async()=>{
 const many=n=>tools(...Array.from({length:n},(_,i)=>call('get_card_rules',{kind:'fee'},'x'+i))),long=tools(call('find_benefits',{query:'y'.repeat(5000)}));
 for(const [bad,name] of [[many(9),'any:too-many'],[many(12),'any:too-many'],[long,'find_benefits:malformed']]){
  const {g,points}=await metered([bad,tools(call('list_cards')),payload=>say('你持有 '+toolResults(payload)[0][0].name+'。')]);
  const r=await runCloudTurn({question:'我有哪些卡？',context,post:g.post});await settle();
  assert.match(r.answer,/^你持有 /);assert.deepEqual(r.tools,['list_cards']);assert.equal(field(points.at(-1),'tool_refusals'),name);
 }
 // A provider that skips numbers: nothing of the message runs, rather than the first call alone.
 const delta=(...calls)=>new Response('data: '+JSON.stringify({choices:[{delta:{tool_calls:calls.map(([index,name])=>({index,id:'c'+index,function:{name,arguments:'{}'}}))},finish_reason:'tool_calls'}]})+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
 const {message}=await readStream(delta([0,'list_cards'],[9,'list_cards']),{max_tokens:1000},()=>{});
 assert.throws(()=>acceptReply(message,{messages:[],final:false},'tool_calls'),e=>e.refusal?.rule==='unknown-tool');
});
