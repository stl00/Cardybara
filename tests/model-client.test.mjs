import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync,statSync} from 'node:fs';
import {join} from 'node:path';
import * as client from '../extension-next/model-client.js';
import {KEY_STORE,NOTICE_KEY,PROVIDERS,GATEWAY_ORIGIN,HOSTED,keyStatus,setModelEnabled,isModelReady,testKey,completeChat,completeJSON,retireOwnKey,takeAssistantNotice} from '../extension-next/model-client.js';
import * as parser from '../extension-next/parser-client.js';
import {suggestInExtension} from '../src/productSuggestion.js';
import {suggestionMessages,validateSuggestRequest} from '../src/productSuggestProtocol.js';
// The own model key and the model parser fallback were retired (owner decision 2026-12-13, #1115, #1130): everything
// here runs on the hosted gateway, and a key an older build stored is deleted. Made-up values only.
const OLD_KEY='test-only-0123456789abcdef';
function fakeChrome(){
 const local=new Map(),calls={sync:0,permissionRequests:[]};
 globalThis.chrome={
  storage:{local:{get:async k=>local.has(k)?{[k]:structuredClone(local.get(k))}:{},set:async o=>{for(const [k,v] of Object.entries(o))local.set(k,structuredClone(v));},remove:async k=>{local.delete(k);}},sync:new Proxy({},{get:()=>{calls.sync++;throw Error('sync must not be used');}})},
  permissions:{contains:async()=>false,request:async o=>{calls.permissionRequests.push(o.origins);return false;},remove:async()=>true}
 };
 return {local,calls};
}
// A made-up invite code in the shape builds from before 2026-11-16 stored.
const INVITE='cdy_'+'test-only-'.padEnd(43,'a');
function fakeGateway(answer){
 const requests=[];
 globalThis.fetch=async(url,options)=>{requests.push({url:String(url),options});const [status,body]=answer(String(url),options);return {ok:status>=200&&status<300,status,json:async()=>{if(body instanceof Error)throw body;return body;}};};
 return requests;
}
const files=dir=>readdirSync(dir).flatMap(name=>{const path=join(dir,name);return statSync(path).isDirectory()?files(path):[path];});
const PROVIDER_HOSTS=/api\.deepseek\.com|generativelanguage\.googleapis\.com|api\.openai\.com|api\.anthropic\.com/;
test('#1130: the own key, its permission requests and the model parser are gone from the client',()=>{
 for(const name of ['saveKey','deleteKey','validKey','maskKey','requestPermission','hasPermission','ownKeyAllowed','DEV_OWN_KEY'])assert.equal(client[name],undefined,name);
 for(const name of ['parserStatus','modelParse','snapshotBatches'])assert.equal(parser[name],undefined,name);
 assert.deepEqual(Object.keys(PROVIDERS),[HOSTED]);assert.equal(PROVIDERS[HOSTED].origin,GATEWAY_ORIGIN);
});
test('#1130: no extension or PWA code names a model provider host, and the packaged manifest lists none',()=>{
 const sources=[...files('extension-next'),...files('src')].filter(f=>/\.(js|jsx|mjs|json|html)$/.test(f));
 for(const file of sources)assert.doesNotMatch(readFileSync(file,'utf8'),PROVIDER_HOSTS,file+' names a model provider host');
 const m=JSON.parse(readFileSync('extension-next/manifest.json','utf8'));
 for(const host of [...(m.host_permissions||[]),...(m.optional_host_permissions||[])])assert.doesNotMatch(host,PROVIDER_HOSTS,host);
 assert.ok(m.optional_host_permissions.includes(GATEWAY_ORIGIN+'/*'),'the gateway host stays');assert.ok(!m.host_permissions.includes(GATEWAY_ORIGIN+'/*'));
 assert.match(GATEWAY_ORIGIN,/^https:\/\/[a-z0-9.-]+$/);
});
test('#1130 upgrade: a stored own key is deleted, chat then runs through the gateway, and the notice shows once',async()=>{
 const {local}=fakeChrome();
 // What the previous package stored: an own key, the developer flag and the parser's model consent.
 local.set(KEY_STORE,{provider:'deepseek',key:OLD_KEY,savedAt:'2026-11-05T00:00:00.000Z',enabled:true});
 local.set('cardybara-dev-own-key',true);local.set('cardybara-parser-settings',{enabled:true,cloudConsent:true,scope:'mvp'});
 assert.deepEqual(await retireOwnKey(),{removed:true});
 assert.ok(!JSON.stringify([...local]).includes(OLD_KEY),'the key is gone from storage');
 assert.deepEqual(local.get(KEY_STORE),{provider:HOSTED,enabled:true});assert.equal(local.has('cardybara-dev-own-key'),false);
 assert.deepEqual(local.get('cardybara-parser-settings'),{scope:'mvp'},'only the reading scope stays');
 assert.deepEqual(await retireOwnKey(),{removed:false},'idempotent');
 const requests=fakeGateway(()=>[200,{choices:[{message:{role:'assistant',content:'hosted hello'},finish_reason:'stop'}]}]);
 assert.equal((await completeChat({messages:[{role:'user',content:'hi'}]})).message.content,'hosted hello');
 assert.equal(requests.length,1);assert.equal(requests[0].url.split('?')[0],PROVIDERS[HOSTED].chat);assert.equal(requests[0].options.headers.Authorization,undefined);
 assert.ok(!JSON.stringify(requests).includes(OLD_KEY));
 assert.equal(await takeAssistantNotice(),true,'the notice is owed once');assert.equal(await takeAssistantNotice(),false,'and only once');assert.equal(local.has(NOTICE_KEY),false);
});
test('#1130 upgrade: a turned-off own key keeps the assistant off; a damaged record turns it on; a fresh install owes no notice',async()=>{
 let {local}=fakeChrome();local.set(KEY_STORE,{provider:'deepseek',key:OLD_KEY,enabled:false});
 // Read before the worker's update step ran: the key is retired on the spot and never used.
 const requests=fakeGateway(()=>[200,{}]);
 assert.equal(await isModelReady(),false);assert.deepEqual(local.get(KEY_STORE),{provider:HOSTED,enabled:false});assert.equal(await takeAssistantNotice(),true);
 await assert.rejects(()=>completeChat({messages:[]}),/model_not_ready/);assert.equal(requests.length,0);
 ({local}=fakeChrome());local.set(KEY_STORE,'garbage');assert.equal((await retireOwnKey()).removed,true);assert.deepEqual(local.get(KEY_STORE),{provider:HOSTED,enabled:true});
 ({local}=fakeChrome());assert.deepEqual(await retireOwnKey(),{removed:false});assert.equal(await takeAssistantNotice(),false);assert.equal(local.size,0,'nothing written on a fresh install');
 assert.equal((await keyStatus()).ready,true);
});
test('the worker runs the update step at start, and the wallet shows the notice from shared code',()=>{
 assert.match(readFileSync('extension-next/background.js','utf8'),/void retireOwnKey\(\)/);
 assert.match(readFileSync('src/main.jsx','utf8'),/<AssistantNotice\/>/);
 assert.match(readFileSync('src/AssistantSettings.jsx','utf8'),/takeAssistantNotice\(\)/);
});
test('completeJSON returns an object or a code, for the card-type suggestion, through the gateway',async()=>{
 fakeChrome();
 const requests=fakeGateway(()=>[200,{choices:[{message:{content:'{"id":"x"}'},finish_reason:'stop'}]}]);
 assert.deepEqual(await completeJSON({system:'s',user:'u'}),{id:'x'});assert.deepEqual(JSON.parse(requests[0].options.body).response_format,{type:'json_object'});
 assert.equal(requests[0].url.split('?')[0],PROVIDERS[HOSTED].chat);
 for(const content of ['not json','[1]','null'])fakeGateway(()=>[200,{choices:[{message:{content}}]}])&&await assert.rejects(()=>completeJSON({system:'s',user:'u'}),/invalid_json/,content);
 fakeGateway(()=>[200,{choices:[{message:{content:'{"a'},finish_reason:'length'}]}]);await assert.rejects(()=>completeJSON({system:'s',user:'u'}),/answer_truncated/);
});
test('review: card-type suggestion goes to the gateway with the server\'s prompt and scoping',async()=>{
 fakeChrome();
 const card={id:'c',name:'Synthetic Red Plus •••• 4321',bank:'HSBC HK',region:'HK',currency:'HKD'};
 const requests=fakeGateway(()=>[200,{choices:[{message:{content:'{"productId":"hsbc-hk-hk-red-credit-card"}'}}]}]);
 assert.equal(await suggestInExtension(card,{completeJSON}),'hsbc-hk-hk-red-credit-card');
 assert.equal(requests[0].url.split('?')[0],PROVIDERS[HOSTED].chat);const sent=JSON.parse(requests[0].options.body);
 assert.deepEqual(sent.messages,suggestionMessages(validateSuggestRequest({bank:'HSBC HK',region:'HK',name:'Synthetic Red Plus'})).map(m=>({role:m.role,content:m.content})));
 assert.ok(!requests[0].options.body.includes('4321'),'no tail digits leave the wallet');
 for(const content of ['{"productId":"chase-us-sapphire-reserve"}','{"productId":null}','nonsense'])fakeGateway(()=>[200,{choices:[{message:{content}}]}])&&assert.equal(await suggestInExtension(card,{completeJSON}),null,content);
 fakeGateway(()=>[429,{error:{code:'monthly_budget'}}]);await assert.rejects(()=>suggestInExtension(card,{completeJSON}),/hosted_over_cap/);
 assert.equal(await suggestInExtension({...card,bank:'Nowhere'},{completeJSON:()=>assert.fail()}),null);
});
test('the key store is named only in the client, nothing reaches the old localhost model path, and nothing logs',()=>{
 const sources=[...files('extension-next'),...files('extension-dev'),...files('src')].filter(f=>/\.(js|jsx|mjs)$/.test(f));
 for(const file of sources){const text=readFileSync(file,'utf8');if(file.endsWith('model-client.js'))continue;assert.ok(!text.includes("'cardybara-model-key'"),file+' reads the key store directly');}
 for(const file of ['extension-next/parser-client.js','extension-next/background.js','src/ChatAdvisor.jsx'])assert.ok(!/127\.0\.0\.1:8776\/api\/(?:parser|advisor)/.test(readFileSync(file,'utf8')),file);
 for(const file of ['extension-dev/background-dev.js','extension-dev/read-core.js'])assert.ok(!readFileSync(file,'utf8').includes('model-client'),file+': diagnostics never touch the key store');
 assert.ok(!readFileSync('extension-next/model-client.js','utf8').match(/console\./),'the client never logs');
});
test('review: the settings page keeps the separate consent switch for automatic card recognition',()=>{
 const page=readFileSync('src/ReferenceSettings.jsx','utf8');assert.match(page,/checked=\{auto\}/);assert.match(page,/setAutoSuggest\(on\)/);
 const picker=readFileSync('src/CardProductPicker.jsx','utf8');assert.ok(!picker.includes('127.0.0.1'),'the extension never sends card names to localhost');
});
test('hosted mode: on out of the box, with no code, no Authorization header and no host permission',async()=>{
 const {local,calls}=fakeChrome();
 const status=await keyStatus();
 assert.equal(status.ready,true);assert.equal(status.hosted,true);assert.equal(status.label,'Cardybara 托管服务');assert.equal(local.has(KEY_STORE),false,'nothing is stored');
 const requests=fakeGateway(url=>url.endsWith('/v1/invite')?[200,{status:'active'}]:[200,{choices:[{message:{role:'assistant',content:'hosted hello'},finish_reason:'stop'}],usage:{prompt_tokens:2,completion_tokens:1}}]);
 assert.equal(await testKey(),true);assert.equal(requests[0].url,GATEWAY_ORIGIN+'/v1/invite');assert.equal(requests[0].options.method,'POST');
 const reply=await completeChat({messages:[{role:'user',content:'hi'}]});assert.equal(reply.message.content,'hosted hello');
 for(const r of requests){assert.ok(r.url.startsWith(GATEWAY_ORIGIN+'/'));assert.equal(r.options.headers.Authorization,undefined);assert.equal(r.options.credentials,'omit');assert.equal(r.options.redirect,'error');}
 assert.equal(requests[1].url,PROVIDERS[HOSTED].chat);assert.equal(JSON.parse(requests[1].options.body).model,'deepseek-flash');
 assert.deepEqual(calls.permissionRequests,[],'no permission prompt');assert.equal(calls.sync,0);
 // Turning AI off stores only that choice, and sends nothing.
 await setModelEnabled(false);assert.deepEqual(local.get(KEY_STORE),{provider:HOSTED,enabled:false});
 await assert.rejects(()=>completeChat({messages:[]}),/model_not_ready/);assert.equal(requests.length,2);
 await setModelEnabled(true);assert.equal(await isModelReady(),true);
});
test('hosted mode: an invite code saved by an older build is dropped from storage and never sent',async()=>{
 const {local}=fakeChrome();
 local.set(KEY_STORE,{provider:HOSTED,key:INVITE,savedAt:'2026-11-10T00:00:00.000Z',enabled:true});
 const requests=fakeGateway(()=>[200,{choices:[{message:{content:'ok'}}]}]);
 await completeChat({messages:[]});
 assert.deepEqual(local.get(KEY_STORE),{provider:HOSTED,enabled:true,savedAt:'2026-11-10T00:00:00.000Z'},'the code is gone');
 assert.ok(!JSON.stringify(requests).includes(INVITE),'the code is not sent');
 // A turned-off choice is kept through the rewrite.
 local.set(KEY_STORE,{provider:HOSTED,key:INVITE,enabled:false});assert.equal(await isModelReady(),false);assert.deepEqual(local.get(KEY_STORE),{provider:HOSTED,enabled:false});
});
test('hosted mode: gateway errors become a fixed set of codes, never gateway or provider text',async()=>{
 fakeChrome();
 for(const [status,body,code] of [[429,{error:{code:'daily_requests'}},'hosted_client_cap'],[429,{error:{code:'daily_tokens'}},'hosted_client_cap'],[429,{error:{code:'monthly_budget'}},'hosted_over_cap'],[429,{error:{code:'provider_rate_limited'}},'model_rate_limited'],[502,{error:{code:'provider_error'}},'model_failed'],[401,Error('not json'),'model_failed'],[401,{error:{code:'invite_invalid'}},'model_failed'],[500,{error:{code:'<script>'+INVITE}},'model_failed'],[403,{error:{code:'origin_forbidden'}},'model_failed']]){
  fakeGateway(()=>[status,body]);const error=await completeChat({messages:[]}).catch(e=>e);
  assert.equal(error.message,code,JSON.stringify([status,String(body)]));assert.ok(!String(error.stack).includes(INVITE));
 }
});
test('the hosted assistant route: no credential, an event stream back, errors as codes',async()=>{
 const {postAgent,hostedReady,hostedError}=await import('../extension-next/model-client.js');
 const {local}=fakeChrome();
 // Turned off: there is no hosted agent to reach.
 local.set(KEY_STORE,{provider:HOSTED,enabled:false});
 assert.equal(await hostedReady(),false);await assert.rejects(()=>postAgent({question:'hi'}),/model_not_ready/);
 local.delete(KEY_STORE);assert.equal(await hostedReady(),true,'on with nothing saved');
 const seen=[];
 globalThis.fetch=async(url,options)=>{seen.push({url:String(url),options});return new Response('data: {"type":"done"}\n\n',{status:200,headers:{'Content-Type':'text/event-stream'}});};
 const body=await postAgent({question:'hi'});assert.ok(body.getReader);
 // Read to the end, so the stream's idle timer is cleared and the test process can exit.
 const reader=body.getReader();while(!(await reader.read()).done);
 assert.equal(seen[0].url,GATEWAY_ORIGIN+'/v1/chat');assert.equal(seen[0].options.headers.Authorization,undefined);assert.equal(seen[0].options.credentials,'omit');assert.equal(seen[0].options.redirect,'error');
 globalThis.fetch=async()=>new Response('{}',{status:200,headers:{'Content-Type':'application/json'}});
 await assert.rejects(()=>postAgent({question:'hi'}),/model_failed/,'only an event stream is read');
 for(const [code,status,want] of [['daily_requests',429,'hosted_client_cap'],['monthly_budget',429,'hosted_over_cap'],['turn_invalid',400,'model_failed']]){
  globalThis.fetch=async()=>Response.json({error:{code}},{status});
  await assert.rejects(()=>postAgent({question:'hi'}),new RegExp(want));
 }
 globalThis.fetch=async()=>{throw TypeError('network down');};
 await assert.rejects(()=>postAgent({question:'hi'}),/model_failed/);
 assert.equal(hostedError('answer_not_grounded'),'answer_not_grounded');assert.equal(hostedError('monthly_budget'),'hosted_over_cap');assert.equal(hostedError('anything else'),'model_failed');
});
test('#1584: a signed-in wallet sends its session with model requests only, so use is counted by account',async()=>{
 const {postAgent,SESSION_STORE}=await import('../extension-next/model-client.js');
 assert.equal(SESSION_STORE,(await import('../src/walletSync.js')).ACCOUNT_SESSION_KEY);
 fakeChrome();const saved=Object.getOwnPropertyDescriptor(globalThis,'localStorage'),token='cbs_'+'A'.repeat(43);let stored=null;
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:k=>k===SESSION_STORE?stored:null}});
 try{
  const auth=async()=>{
   const requests=fakeGateway(url=>url.endsWith('/v1/invite')?[200,{status:'active'}]:[200,{choices:[{message:{content:'ok'}}]}]);
   await completeChat({messages:[]});await testKey();
   globalThis.fetch=async(url,options)=>{requests.push({url:String(url),options});return Response.json({error:{code:'daily_tokens',limit:'client_day'}},{status:429});};
   await assert.rejects(()=>postAgent({question:'hi'}),/hosted_client_cap/);
   return requests.map(r=>r.options.headers.Authorization);
  };
  stored=JSON.stringify({token,expiresAt:Date.now()/1000+3600,email:'synthetic.user@example.test'});
  assert.deepEqual(await auth(),['Bearer '+token,undefined,'Bearer '+token]);
  for(const v of [null,'not json',JSON.stringify({token,expiresAt:1}),JSON.stringify({token:'cbs_short'}),JSON.stringify({token:token+'\r\nX: 1'})]){stored=v;assert.deepEqual(await auth(),[undefined,undefined,undefined],String(v));}
 }finally{if(saved)Object.defineProperty(globalThis,'localStorage',saved);else delete globalThis.localStorage;}
});
