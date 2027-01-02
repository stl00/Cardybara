// Workers rejects a script that spends too much CPU at startup (error 10021). The agent and the public knowledge it
// bundles build their indexes when first evaluated, so the built Worker must load them on the first /v1/chat request,
// never when the script starts, and the proxy route must never load them. Checked on the real bundle in a fresh
// process: a copy of it notes when those two modules run, so the answer depends on neither the machine's speed nor on
// how long the agent takes to load (#1493 made that much shorter, and a check on the ratio of the two times failed).
// One time limit remains, on starting the script. It is CPU time (process.cpuUsage), which is also what the Workers startup limit counts. Wall time is not:
// with the full suite running in parallel (load average 100+), the same import took 40 ms of CPU and up to 860 ms of
// wall time, so a wall-time limit failed on other tests' load, not on this code (#794).
import test from 'node:test';
import assert from 'node:assert/strict';
import {appendFileSync,copyFileSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {buildGateway} from '../scripts/build-gateway.mjs';

const local=new URL('../gateway/src/local.mjs',import.meta.url).href;
// Runs in a fresh Node process: imports the bundle, serves one request on in-memory bindings with a stub provider,
// and prints the CPU milliseconds (user + system, every thread of the process) starting took, and which of the noted
// modules had run after starting and after the request.
const probe=(bundle,path)=>`
const {memoryKV,memoryDurableObject}=await import(${JSON.stringify(local)});
const cpu=c=>(c.user+c.system)/1000;
let t=process.cpuUsage();
const worker=await import(${JSON.stringify(pathToFileURL(bundle).href)});
const importMs=cpu(process.cpuUsage(t)),atStart=[...(globalThis.__ran||[])];
globalThis.fetch=async()=>Response.json({choices:[{index:0,message:{role:'assistant',content:'ok'},finish_reason:'stop'}],usage:{prompt_tokens:1,completion_tokens:1}});
const env={PROVIDER_KEY:'synthetic-provider-key-not-real',ALLOWED_ORIGINS:'chrome-extension://*',ALLOW_HTTP_PROVIDER:'1',LOCAL_DEV:'1',INVITES:memoryKV(),USAGE:memoryDurableObject(worker.UsageLedger)};
const day=new Date().toISOString().slice(0,10);
const body=${JSON.stringify(path)}==='/v1/chat'?{question:'hi',history:[],memory:{},summary:{schema:1,day,language:'en-US',cards:[],pointValues:[]}}:{messages:[{role:'user',content:'hi'}],max_tokens:10};
const r=await worker.default.fetch(new Request('https://gateway.test'+${JSON.stringify(path)},{method:'POST',headers:{Origin:'chrome-extension://'+'a'.repeat(32),'Content-Type':'application/json'},body:JSON.stringify(body)}),env,{waitUntil(){}});
await r.text();
console.log(JSON.stringify({importMs,atStart,afterRequest:[...(globalThis.__ran||[])],status:r.status}));`;
const run=(bundle,path)=>JSON.parse(execFileSync(process.execPath,['--input-type=module','-e',probe(bundle,path)],{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:60000}).trim().split('\n').at(-1));

// The modules that must not run before the first agent request, by their names in the bundle.
const HEAVY=['gateway/src/agent.js','src/knowledge.js'];

test('the built Worker starts without loading the agent, and the proxy never loads it',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'cardybara-gateway-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const {out,metafile}=await buildGateway(join(dir,'worker.mjs'));
 // Without timing: the agent reaches the Worker only through a dynamic import, the one thing a bundler keeps lazy.
 const toAgent=Object.entries(metafile.inputs).flatMap(([from,i])=>i.imports.filter(x=>x.path==='gateway/src/agent.js').map(x=>[from,x.kind]));
 assert.deepEqual(toAgent,[['gateway/src/gateway.js','dynamic-import']],'agent.js must only be imported dynamically, by gateway.js');
 const noted=join(dir,'noted.mjs');
 let source=readFileSync(out,'utf8');
 for(const name of HEAVY){
  const head=`${JSON.stringify(name)}() {`;
  assert.equal(source.split(head).length,2,`the bundle defines ${name} once, as a module that runs on first use`);
  source=source.replace(head,()=>`${head}(globalThis.__ran??=[]).push(${JSON.stringify(name)});`);
 }
 writeFileSync(noted,source);
 const proxy=run(noted,'/v1/chat/completions');assert.equal(proxy.status,200);
 assert.deepEqual(proxy.atStart,[],'starting the script loads neither the agent nor the knowledge');
 assert.deepEqual(proxy.afterRequest,[],'a proxy request loads neither the agent nor the knowledge');
 const chat=run(noted,'/v1/chat');assert.equal(chat.status,200,'the agent route still answers');
 assert.deepEqual(chat.atStart,[]);
 assert.deepEqual(chat.afterRequest.toSorted(),HEAVY.toSorted(),'the first agent request loads both, so the notes work');
 // The best of up to ten, stopping at the first under the limit. Starting takes about 80 ms of CPU on an idle machine, but CPU time
 // also grows when the whole suite runs at once on a busy runner (176 ms as the best of three on main, with the code unchanged),
 // so one quiet sample is the evidence; the limit itself stays. A real regression is slow in every sample.
 const samples=[];
 while(samples.length<10&&!(Math.min(...samples)<150))samples.push(run(out,'/v1/chat/completions').importMs);
 const startup=Math.min(...samples);
 assert.ok(startup<150,`starting the script took ${startup.toFixed(0)} ms CPU`);
 // Negative control: the same bundle with the agent loaded at the top level, the regression #227 fixed, must fail.
 const eager=join(dir,'eager.mjs');copyFileSync(noted,eager);appendFileSync(eager,'\ninit_agent();\n');
 assert.match(readFileSync(out,'utf8'),/^var init_agent = /m,'the bundle still defines init_agent, so the control below loads the agent');
 assert.deepEqual(run(eager,'/v1/chat/completions').atStart.toSorted(),HEAVY.toSorted(),'a bundle that loads the agent at startup must be caught');
});
