// #1114: the connector bridge. The desktop PWA talks to the extension's worker over chrome.runtime (externally_connectable).
// Only the top frame of a tab on the PWA's origin (loopback too in the dev build) gets any reply; every request passes the
// same protocol.js validation as the extension's own wallet page; nothing sent back carries a tab id, page evidence or text.
// The real worker (extension-next/background.js) runs here on a fake chrome; synthetic values only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {APP_ORIGIN as SIGN_IN_ORIGIN} from '../src/extensionSignIn.js';
import {APP_ORIGIN,PORT_NAME,MAX_REQUEST,bridgeOrigins,bridgeSender,bridgeUrl,bridgeRequest,bridgeState,bridgeProblems} from '../extension-next/bridge.js';
import {Engine} from '../extension-next/engine.js';
import {FIELDS} from '../extension-next/providers.js';

const manifest=JSON.parse(readFileSync(new URL('../extension-next/manifest.json',import.meta.url),'utf8'));
const RELEASE=bridgeOrigins(manifest);
const DEV=bridgeOrigins({externally_connectable:{matches:[...manifest.externally_connectable.matches,'http://127.0.0.1/*','http://localhost/*']}});
const page=(over={})=>({origin:APP_ORIGIN,url:APP_ORIGIN+'/#connections',frameId:0,tab:{id:7},documentLifecycle:'active',...over});
const CARD={id:'card-chase-1234',bank:'Chase',tail:'1234',currency:'USD'};

test('the bridge answers the PWA origin from src/extensionSignIn.js, and the manifest lists only that origin',()=>{
 assert.equal(APP_ORIGIN,SIGN_IN_ORIGIN);
 assert.deepEqual(manifest.externally_connectable,{matches:[APP_ORIGIN+'/*']});
 assert.deepEqual([...RELEASE],[APP_ORIGIN]);
 assert.deepEqual([...DEV].sort(),[APP_ORIGIN,'http://127.0.0.1','http://localhost'].sort());
 // A wildcard or another host in a manifest adds nothing the code would answer.
 assert.deepEqual([...bridgeOrigins({externally_connectable:{matches:['https://*/*','<all_urls>','https://*.cardybara.dev/*','https://evil.example/*','http://cardybara.dev/*','https://cardybara.dev.evil.example/*']}})],[]);
 assert.deepEqual([...bridgeOrigins({})],[]);
});

test('only the top frame of a tab on an allowed origin is a bridge sender',()=>{
 assert.equal(bridgeSender(page(),RELEASE),true);
 const refused={
  'another origin':page({origin:'https://evil.example',url:'https://evil.example/'}),
  'a look-alike host':page({origin:'https://cardybara.dev.evil.example',url:'https://cardybara.dev.evil.example/'}),
  'plain http on the PWA host':page({origin:'http://cardybara.dev',url:'http://cardybara.dev/'}),
  'a framed page':page({frameId:3}),
  'no frame id':page({frameId:undefined}),
  'no tab':page({tab:undefined}),
  'another extension':page({id:'abcdefghijklmnopabcdefghijklmnop'}),
  'a prerendered page':page({documentLifecycle:'prerender'}),
  'a cached page':page({documentLifecycle:'cached'}),
  'url and origin disagree':page({url:'https://evil.example/'}),
  'no origin':page({origin:undefined}),
  'a null origin':page({origin:'null',url:'data:text/html,x'}),
  'loopback in the release build':page({origin:'http://127.0.0.1:4173',url:'http://127.0.0.1:4173/'}),
 };
 for(const [why,sender] of Object.entries(refused))assert.equal(bridgeSender(sender,RELEASE),false,why);
 for(const bad of [null,undefined,'x',42,[]])assert.equal(bridgeSender(bad,RELEASE),false);
 // The dev build also answers loopback, on any port, and still nothing else.
 assert.equal(bridgeSender(page({origin:'http://127.0.0.1:4173',url:'http://127.0.0.1:4173/'}),DEV),true);
 assert.equal(bridgeSender(page({origin:'http://localhost:8776',url:'http://localhost:8776/'}),DEV),true);
 assert.equal(bridgeSender(page({origin:'https://127.0.0.1:4173',url:'https://127.0.0.1:4173/'}),DEV),false);
 assert.equal(bridgeSender(page({origin:'https://evil.example',url:'https://evil.example/'}),DEV),false);
 assert.equal(bridgeUrl(APP_ORIGIN+'/#wallet',RELEASE),true);
 assert.equal(bridgeUrl('http://127.0.0.1:4173/',RELEASE),false);
 assert.equal(bridgeUrl('https://evil.example/',RELEASE),false);
});

test('a bridge request is validated exactly as the wallet page request, with a size bound',()=>{
 assert.deepEqual(bridgeRequest({type:'hello',requestId:'r1'}),{type:'hello',requestId:'r1'});
 assert.equal(bridgeRequest({type:'refresh',requestId:'r2',banks:['Chase'],cards:[CARD],channel:'cardybara-dashboard'}).type,'refresh');
 const malformed=[null,'hello',[],{},{type:'hello'},{type:'hello',requestId:'bad id!'},{type:'hello',requestId:'r',ownerTabId:3},
  {type:'refresh',requestId:'r',banks:['Not A Bank'],cards:[]},{type:'refresh',requestId:'r',banks:['Chase'],cards:[{...CARD,tail:'4111111111111111'}]},
  {type:'guide-read',requestId:'r',runId:'x',attemptId:'y'},{type:'parser-config',requestId:'r',enabled:true,cloudConsent:true},{type:'agent-run',requestId:'r'},
  {type:'connect',requestId:'r',bank:'Chase',tabId:5},{type:'export',requestId:'r',url:'https://evil.example/'}];
 for(const m of malformed)assert.throws(()=>bridgeRequest(m),undefined,JSON.stringify(m));
 assert.throws(()=>bridgeRequest({type:'hello',requestId:'r',channel:'x'.repeat(MAX_REQUEST)}));
 const cyclic={type:'hello',requestId:'r'};cyclic.channel=cyclic;assert.throws(()=>bridgeRequest(cyclic));
});

// A fake chrome with what the worker touches at start-up, and ports and senders a test drives.
function fakeChrome(initial){
 const store=initial?{'cardybara-state-v2':structuredClone(initial)}:{},on={},created=[];
 const listener=name=>({addListener:f=>(on[name]??=[]).push(f)});
 const chrome={
  runtime:{id:'connector-fixture',getURL:p=>'chrome-extension://connector-fixture/'+p,getManifest:()=>manifest,onMessage:listener('message'),onConnectExternal:listener('connect'),onMessageExternal:listener('external'),sendMessage:async()=>{}},
  permissions:{contains:async()=>false},
  storage:{local:{get:async k=>({[k]:store[k]}),set:async s=>Object.assign(store,structuredClone(s)),remove:async k=>{delete store[k];},setAccessLevel:async()=>{}},onChanged:listener('storage')},
  alarms:{onAlarm:listener('alarm'),create:async()=>{},clear:async()=>{}},
  notifications:{onClicked:listener('click'),create:async()=>{}},
  tabs:{onUpdated:listener('updated'),onRemoved:listener('removed'),query:async()=>[],get:async id=>({id,url:APP_ORIGIN+'/',status:'complete'}),update:async()=>({}),reload:async()=>{},sendMessage:async()=>{},
   // Opening the bank fails here, so a run ends at once and its state is pushed; the browser test covers a real read.
   create:async o=>{created.push(o);throw Error('no tabs in this test');}},
  scripting:{executeScript:async()=>[]},
 };
 chrome.storage.session=chrome.storage.local;
 return {chrome,on,store,created};
}
function port(sender,name=PORT_NAME){
 const sent=[],on={message:[],disconnect:[]};let disconnected=false;
 return {name,sender,sent,get disconnected(){return disconnected;},postMessage:m=>sent.push(structuredClone(m)),disconnect:()=>{disconnected=true;},
  onMessage:{addListener:f=>on.message.push(f)},onDisconnect:{addListener:f=>on.disconnect.push(f)},
  send:m=>on.message.forEach(f=>f(m)),close:()=>on.disconnect.forEach(f=>f())};
}
const settle=()=>new Promise(r=>setTimeout(r,30));
async function until(fn,what){for(let i=0;i<200;i++){if(fn())return;await settle();}assert.fail('timed out waiting for '+what);}

// Stored state with what must never cross: a tab id in a finished job, evidence and page text in the assistant's records.
const AT='2026-12-13T09:00:00.000Z';
const SEEDED={schema:2,revision:3,run:null,records:{Chase:{[CARD.id]:{balance:{value:10,currency:'USD',capturedAt:AT,source:{issuer:'Chase',region:'US',page:'account-overview'},locale:'en-US',adapterVersion:'1.1.0',status:'observed'}}}},disabled:[],
 lastBankJobs:{Chase:{bank:'Chase',status:'updated',tabId:99,attemptId:'old-attempt',owned:true,navigation:4,deadline:1,cards:[CARD],excludedTails:['9999'],finishedAt:1}},
 agentRecords:[
  {kind:'reward',bank:'Chase',cardId:CARD.id,key:'Ultimate Rewards',title:'Ultimate Rewards',value:1000,currency:'points',date:'',status:'unknown',evidence:'[C1] Ultimate Rewards 1,000 pts',method:'rules',page:'https://secure.chase.com/web/auth/dashboard',region:'US',capturedAt:AT},
  {kind:'transaction',bank:'Chase',cardId:CARD.id,key:'',title:'SYNTHETIC MERCHANT 42',value:12,currency:'USD',date:'2026-12-01',status:'posted',evidence:'SYNTHETIC MERCHANT 42 12.00',method:'ai',capturedAt:AT},
  {kind:'offer',bank:'Chase',cardId:CARD.id,key:'',title:'Synthetic offer: 5% back',value:null,currency:'USD',date:'2026-12-31',status:'available',evidence:'Synthetic offer',method:'ai',capturedAt:AT}]};
test('the worker answers an allowed PWA tab over a port and a one-shot message, and nothing else at all',async()=>{
 const fake=fakeChrome(SEEDED);globalThis.chrome=fake.chrome;
 await import('../extension-next/background.js?bridge');
 const connect=p=>fake.on.connect.forEach(f=>f(p));
 const external=(m,sender)=>{let replies=[],kept=false;for(const f of fake.on.external)kept=f(m,sender,r=>replies.push(r))||kept;return {kept,replies};};

 // The PWA: a hello gets the engine state back in the shape the wallet page's relay emits.
 const pwa=port(page());connect(pwa);assert.equal(pwa.disconnected,false);
 pwa.send({type:'hello',requestId:'hello-1',channel:'cardybara-dashboard'});
 await until(()=>pwa.sent.length,'the hello answer');
 assert.equal(pwa.sent[0].type,'ready');assert.equal(pwa.sent[0].ok,true);assert.equal(pwa.sent[0].requestId,'hello-1');
 assert.equal(pwa.sent[0].version,'1.1.0');assert.equal(pwa.sent[0].state.schema,2);
 // The stored tab id, evidence, page address and page text did not cross; the reading and the points balance did.
 const first=pwa.sent[0].state,text=JSON.stringify(first);
 for(const never of ['"tabId"','evidence','secure.chase.com','SYNTHETIC MERCHANT','Synthetic offer','old-attempt','excludedTails'])assert.ok(!text.includes(never),never);
 assert.equal(first.records.Chase[CARD.id].balance.value,10);
 assert.deepEqual(first.agentRecords.map(r=>[r.kind,r.value]),[['reward',1000]]);
 assert.deepEqual(first.lastBankJobs.Chase,{bank:'Chase',status:'updated',finishedAt:1,hasTab:true},'only whether a bank tab exists (#1117)');

 // Every hostile or wrong sender: disconnected at once, never a message, whatever it sends.
 const hostile={
  'another origin':port(page({origin:'https://evil.example',url:'https://evil.example/'})),
  'a framed page':port(page({frameId:1})),
  'another extension':port(page({id:'abcdefghijklmnopabcdefghijklmnop'})),
  'loopback in the release build':port(page({origin:'http://127.0.0.1:4173',url:'http://127.0.0.1:4173/'})),
  'another port name':port(page(),'other'),
 };
 for(const p of Object.values(hostile)){connect(p);p.send({type:'hello',requestId:'h'});p.send({type:'refresh',requestId:'r',banks:['Chase'],cards:[CARD]});}
 await settle();
 for(const [why,p] of Object.entries(hostile)){assert.equal(p.disconnected,true,why);assert.deepEqual(p.sent,[],why);}

 // The allowed tab, sending something malformed or too large: no reply.
 const before=pwa.sent.length;
 for(const m of [null,'hello',{type:'hello'},{type:'guide-read',requestId:'g',runId:'x',attemptId:'y'},{type:'agent-run',requestId:'a'},{type:'parser-state',requestId:'p'},
  {type:'hello',requestId:'big',channel:'x'.repeat(MAX_REQUEST)},{type:'refresh',requestId:'r',banks:['Chase'],cards:[{...CARD,tail:'4111111111111111'}]},{type:'focus-bank',requestId:'f',bank:'Chase',tabId:3}])pwa.send(m);
 await settle();await settle();
 assert.equal(pwa.sent.length,before,'a malformed or oversized request gets no reply');

 // One-shot messages: the same checks; a refused sender or request is not kept open and gets nothing.
 const ok=external({type:'hello',requestId:'once'},page());assert.equal(ok.kept,true);
 await until(()=>ok.replies.length,'the one-shot answer');assert.equal(ok.replies[0].type,'ready');
 for(const [m,sender] of [[{type:'hello',requestId:'x'},page({origin:'https://evil.example',url:'https://evil.example/'})],[{type:'hello',requestId:'x'},page({frameId:2})],[{type:'hello'},page()],[{type:'hello',requestId:'x',channel:'y'.repeat(MAX_REQUEST)},page()]]){
  const r=external(m,sender);assert.equal(r.kept,false);await settle();assert.deepEqual(r.replies,[]);
 }

 // A read started over the bridge: the run belongs to the PWA tab and its state is pushed back over the port.
 pwa.send({type:'refresh',requestId:'run-1',banks:['Chase'],cards:[CARD],channel:'cardybara-dashboard'});
 await until(()=>pwa.sent.some(m=>m.type==='ack'&&m.requestId==='run-1'),'the refresh answer');
 await until(()=>pwa.sent.some(m=>m.type==='state'&&m.state.run?.jobs?.[0]?.status==='load_error'),'the pushed end state');
 assert.equal(fake.created.length,1,'the worker tried to open the bank itself');
 const ended=pwa.sent.findLast(m=>m.type==='state').state;
 assert.equal(ended.run.id,'run-1');assert.equal(ended.run.status,'complete');
 // A second tab of the PWA sees the same pushes; a closed port gets none.
 const other=port(page({tab:{id:8}}));connect(other);pwa.close();const closedAt=pwa.sent.length;
 other.send({type:'cancel',requestId:'cancel-1'});
 await until(()=>other.sent.some(m=>m.requestId==='cancel-1'),'the cancel answer');
 other.send({type:'refresh',requestId:'run-2',banks:['Chase'],cards:[CARD]});
 await until(()=>other.sent.some(m=>m.type==='state'&&m.state.run?.id==='run-2'&&m.state.run.status==='complete'),'a push to the second tab');
 assert.equal(pwa.sent.length,closedAt,'a closed port receives nothing');

 // Every message the worker sent over the bridge validates against the allow-list.
 for(const m of [...pwa.sent,...other.sent,...ok.replies])assert.deepEqual(bridgeProblems(m),[],JSON.stringify(m).slice(0,200));
 assert.ok(!JSON.stringify([...pwa.sent,...other.sent]).includes('"tabId"'));
});

test('the bridge state drops tab ids and page evidence and keeps the readings',async()=>{
 let s=null,t=Date.parse('2026-12-13T10:00:00Z');
 const engine=new Engine({load:async()=>s,save:async x=>{s=structuredClone(x);},uuid:()=>'u'+(t++),now:()=>t});
 await engine.start({type:'refresh',requestId:'run-a',banks:['Chase'],cards:[CARD,{id:'card-chase-5678',bank:'Chase',tail:'5678',currency:'USD'}]},7);
 const ctx=await engine.claim();const bound=await engine.bind(ctx,42,true);
 const job={...ctx,...bound.run.jobs[0]};await engine.loading(job);
 const capturing=await engine.capture({...job,loadStarted:true});
 const live={...job,...capturing.run.jobs[0]};
 await engine.checkpointRead(live,{status:'updated',patches:[{id:CARD.id,fields:{balance:1234.56,statement:321,minimum:35},capturedAt:new Date(t).toISOString(),locale:'en-US'}]});
 await engine.approve([{kind:'reward',bank:'Chase',cardId:CARD.id,key:'Ultimate Rewards',title:'Ultimate Rewards',value:1000,currency:'points',date:'',status:'unknown',evidence:'[C1] Ultimate Rewards 1,000 pts',method:'rules',capturedAt:new Date(t).toISOString()}]);
 const state={schema:2,...structuredClone(s),lastBankJobs:{Chase:structuredClone(s.run.jobs[0])},lastCaptureError:{bank:'Chase',stage:'read_page',code:'reader_exception',name:'Error',at:new Date(t).toISOString()}};
 assert.ok(JSON.stringify(state).includes('"tabId":42')&&JSON.stringify(state).includes('evidence'),'the fixture has what must be dropped');
 const out=bridgeState(state);
 assert.deepEqual(bridgeProblems({channel:'cardybara-extension',type:'state',version:'1.1.0',state:out}),[]);
 assert.ok(!('tabId' in out.run.jobs[0])&&!('tabId' in out.lastBankJobs.Chase));
 assert.ok(out.agentRecords.every(r=>!('evidence' in r)));
 assert.equal(out.records.Chase[CARD.id].balance.value,1234.56);
 assert.equal(out.agentRecords[0].value,1000);
 assert.deepEqual(Object.keys(out.records.Chase[CARD.id]).filter(k=>!FIELDS.includes(k)),[]);
 // The check itself refuses what must never go out.
 for(const bad of [{state:{run:{jobs:[{bank:'Chase',attemptId:'a'}]}}},{state:{lastBankJobs:{Chase:{bank:'Chase',cards:[]}}}},{state:{agentRecords:[{kind:'transaction'}]}},{state:{agentRecords:[{kind:'reward',title:'x'}]}},{tabId:1},{state:{run:{jobs:[{tabId:2}]}}},{evidence:'x'},{cookies:[]},{html:'<p>'},{pageText:'x'},{password:'x'},{url:'https://bank.example/'},{state:{records:{Chase:{c:{balance:{value:'1,234'}}}}}},{state:{records:{Chase:{c:{rawPage:{value:1}}}}}}])
  assert.notDeepEqual(bridgeProblems(bad),[],JSON.stringify(bad));
 assert.notDeepEqual(bridgeProblems({channel:'x'.repeat(4000001)}),[]);
});

test('a state the bridge check refuses is replaced by a bare error, never sent as it is',async()=>{
 // A stored reading under a key the protocol does not list (an older build's, say): the check refuses the whole state.
 const fake=fakeChrome({...SEEDED,records:{Chase:{[CARD.id]:{rewardsText:{value:'1,000 pts'}}}}});globalThis.chrome=fake.chrome;
 await import('../extension-next/background.js?bridge-refused');
 const pwa=port(page());fake.on.connect.forEach(f=>f(pwa));
 pwa.send({type:'hello',requestId:'hello-r'});
 await until(()=>pwa.sent.length,'an answer');
 assert.deepEqual(Object.keys(pwa.sent[0]).sort(),['error','ok','requestId','type']);
 assert.equal(pwa.sent[0].type,'error');assert.equal(pwa.sent[0].requestId,'hello-r');
 assert.ok(!JSON.stringify(pwa.sent).includes('1,000 pts'));
});
