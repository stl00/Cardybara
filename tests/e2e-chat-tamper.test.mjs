// The hosted-chat negative controls must really change the request the client sends: since #881 its URL carries
// ?build=, and a match on the end of the URL left both controls escaping the nightly E2E.
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {GATEWAY_ORIGIN,withBuild} from '../extension-next/model-client.js';
import {BROKEN_HOSTED_CHAT,tamperScript} from '../scripts/e2e-extension.mjs';

// The URL the packaged extension posts to: the agent route plus the build its manifest names.
function agentUrl(){
 const before=globalThis.chrome;
 globalThis.chrome={runtime:{getManifest:()=>({version:'1.2.3'})}};
 try{return withBuild(GATEWAY_ORIGIN+'/v1/chat');}finally{globalThis.chrome=before;}
}
// The wallet page with the control installed; `send` posts a body and returns what left the page.
function page(tamper){
 let sent;
 const window={fetch:async(url,init)=>{sent=init.body;}};
 vm.runInNewContext(tamperScript(tamper),{window,URL,location:{href:'chrome-extension://synthetic/index.html'}});
 return {window,send:async(url,body)=>{await window.fetch(url,{method:'POST',body:JSON.stringify(body)});return JSON.parse(sent);}};
}
const QUESTION={question:'synthetic'};
const CONTINUATION={question:'synthetic',rounds:[{results:{call:{}}}]};

test('each hosted-chat tamper control changes the request the client really sends',async()=>{
 const url=agentUrl();
 assert.equal(new URL(url).search,'?build=1.2.3');
 const controls=Object.entries(BROKEN_HOSTED_CHAT).filter(([,[,o]])=>o.tamper);
 assert.equal(controls.length,2);
 for(const [name,[,{tamper}]] of controls){
  const p=page(tamper),sent=await p.send(url,CONTINUATION);
  assert.notDeepEqual(sent,CONTINUATION,name);
  assert.equal(p.window.__e2eTampered,1,name);
 }
});

test('other routes are left alone and a request left unchanged is not counted',async()=>{
 const p=page("b=>{for(const r of b.rounds||[])r.results.call.leak='x';}");
 for(const path of ['/v1/chat/completions?build=1.2.3','/v1/invite','/v1/other?next=/v1/chat'])
  assert.deepEqual(await p.send(GATEWAY_ORIGIN+path,CONTINUATION),CONTINUATION,path);
 assert.deepEqual(await p.send(agentUrl(),QUESTION),QUESTION);
 assert.equal(p.window.__e2eTampered,0);
});
