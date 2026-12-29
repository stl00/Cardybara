// add_offer over the PWA bridge (stl00/Cardybara#1237): request validation, refusals, the bank tab run, the local pause,
// results and the action log read. The service runs on a fake chrome with synthetic values; the page logic itself
// (decoys, wrong card, pace) is tested in offer-add.test.mjs. No real bank page is involved.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {APP_ORIGIN,PORT_NAME,bridgeOrigins,bridgeRequest,bridgeProblems} from '../extension-next/bridge.js';
import {request as walletRequest} from '../extension-next/protocol.js';
import {ADD_PAUSE_KEY,createAddOfferService} from '../extension-next/offer-add-service.js';
import {ADD_OFFER_ADAPTERS,addOfferAdapter} from '../extension-next/offer-add-adapters.js';
import {ACTION_LOG_KEY,addOfferInPage} from '../extension-next/offer-add.js';

const manifest=JSON.parse(readFileSync(new URL('../extension-next/manifest.json',import.meta.url),'utf8'));
const CARD={id:'amex-card-a',bank:'Amex US',tail:'0000',currency:'USD'};
const offer=(merchant,valueText='Spend $10, get $2 back')=>({merchant,valueText});
const addMsg=(over={})=>({type:'add_offer',requestId:'add-1',channel:'cardybara-dashboard',bank:'Amex US',cardId:CARD.id,offers:[offer('Shop A'),offer('Shop B')],...over});

test('a malformed add_offer or action-log request is refused; a well-formed one keeps only its fields',()=>{
 const ok=bridgeRequest(addMsg());
 assert.equal(ok.type,'add_offer');assert.equal(ok.resume,false);assert.deepEqual(ok.add.offers,[offer('Shop A'),offer('Shop B')]);
 assert.equal(bridgeRequest(addMsg({resume:true})).resume,true);
 assert.deepEqual(bridgeRequest({type:'action-log',requestId:'l1'}),{type:'action-log',requestId:'l1'});
 const bad=[
  addMsg({requestId:'bad id!'}),addMsg({requestId:undefined}),addMsg({bank:'Citi US'}),addMsg({bank:'Not A Bank'}),addMsg({cardId:''}),addMsg({offers:[]}),
  addMsg({offers:[offer('Shop A'),offer('Shop A')]}),addMsg({offers:[{merchant:'Shop A'}]}),addMsg({offers:[{...offer('Shop A'),selector:'#add'}]}),
  addMsg({offers:[offer('<b>Shop</b>')]}),addMsg({tabId:5}),addMsg({url:'https://bank.test/'}),addMsg({resume:'yes'}),addMsg({offers:Array.from({length:61},(_,i)=>offer('Shop '+i))}),
  {type:'action-log',requestId:'l',bank:'Chase'},{type:'action-log',requestId:'l',resume:true},{type:'add_offer'},{type:'add-offer',requestId:'x'},
 ];
 for(const m of bad)assert.throws(()=>bridgeRequest(m),undefined,JSON.stringify(m).slice(0,120));
});

test('the wallet page and popup request path has no add_offer or action-log',()=>{
 for(const m of [addMsg(),{type:'action-log',requestId:'l1'}])assert.throws(()=>walletRequest(m));
});

// ---- the service on a fake chrome ----
const memory=()=>{const data={};return {data,get:async k=>({[k]:data[k]}),set:async o=>{Object.assign(data,structuredClone(o));}};};
const STATE=(over={})=>({run:null,lastBankJobs:{'Amex US':{bank:'Amex US',status:'updated',cards:[CARD]}},...over});
const ADAPTER={sel:{card:'.c',row:'.r',merchant:'.m',value:'.v',add:'button',added:'.a'},addPrefix:'Add: ',cardLabel:'Synthetic Gold ...0000'};
// A fake bank tab: a check says available until the offer was clicked, then added.
function fakeTab(){
 const calls=[],clicked=new Set();
 const scripting={executeScript:async call=>{
  calls.push(call);const a=call.args[0];
  if(a.mode==='click'){clicked.add(a.merchant);return [{result:{state:'clicked',href:'https://bank.test/offers'}}];}
  return [{result:{state:clicked.has(a.merchant)?'added':'available',href:'https://bank.test/offers'}}];
 }};
 return {calls,clicked,scripting};
}
function service(over={}){
 const storage=memory(),tab=fakeTab(),enabled={on:true};let t=Date.parse('2030-06-01T12:00:00Z');
 const queried=[];
 const svc=createAddOfferService({
  recipes:{ready:Promise.resolve(),writeAllowed:(b,v)=>enabled.on&&b==='Amex US'&&v==='add_offer'},
  storage,tabs:{query:async f=>{queried.push(f);return [{id:42,url:'https://bank.test/offers'},{id:43,url:'https://other.test/'}];}},scripting:tab.scripting,
  chooseBankTab:async(bank,cards,tabs)=>({...tabs[0],verified:true}),adapter:()=>ADAPTER,state:async()=>STATE(),
  now:()=>t,sleep:async ms=>{t+=ms;},random:()=>0.5,...over});
 return {svc,storage,tab,enabled,queried};
}
const clean=m=>bridgeRequest(m).add;

test('a batch runs in the one bank tab given and the per-offer results come back',async()=>{
 const {svc,tab,storage}=service();
 const out=await svc.add(clean(addMsg()));
 assert.deepEqual(out.results.map(r=>[r.merchant,r.result]),[['Shop A','added'],['Shop B','added']]);
 assert.equal(out.stopped,null);assert.equal(out.paused,false);
 assert.ok(tab.calls.length>=4);
 for(const c of tab.calls){assert.deepEqual(c.target,{tabId:42},'only the chosen bank tab is ever the target');assert.equal(c.func,addOfferInPage);assert.equal(c.args[0].cardLabel,ADAPTER.cardLabel);}
 assert.equal(tab.calls.filter(c=>c.args[0].mode==='click').length,2);
 // The answer is safe to cross the bridge, and the log it left is readable.
 assert.deepEqual(bridgeProblems({type:'ack',ok:true,requestId:'r',add:out}),[]);
 const read=await svc.actionLog();
 assert.deepEqual(read.log.map(e=>[e.merchant,e.result,e.clicked]),[['Shop A','added',true],['Shop B','added',true]]);
 assert.deepEqual(read.paused,{});assert.deepEqual(read.enabled,{'Amex US':true,Chase:false});
 assert.deepEqual(bridgeProblems({type:'ack',ok:true,requestId:'r',actionLog:read}),[]);
 assert.ok(storage.data[ACTION_LOG_KEY]);
});

test('refused before any page is touched: recipe switch off, unknown card, no adapter, no signed-in bank tab',async()=>{
 const refusal=async(svc,m=addMsg())=>{try{await svc.add(clean(m));}catch(e){return e.refusal;}return null;};
 let s=service();s.enabled.on=false;
 assert.equal(await refusal(s.svc),'disabled');assert.equal(s.tab.calls.length,0);
 s=service();assert.equal(await refusal(s.svc,addMsg({cardId:'someone-else'})),'unknown_card');assert.equal(s.tab.calls.length,0);
 s=service({adapter:()=>null});assert.equal(await refusal(s.svc),'not_supported');assert.equal(s.tab.calls.length,0);
 s=service({chooseBankTab:async()=>null});assert.equal(await refusal(s.svc),'no_bank_tab');assert.equal(s.tab.calls.length,0);
 s=service({chooseBankTab:async()=>{throw Error('ambiguous_tabs');}});assert.equal(await refusal(s.svc),'bank_tab_unavailable');
 // Chase has no switch in this recipe either.
 s=service();assert.equal(await refusal(s.svc,addMsg({bank:'Chase'})),'disabled');
});

test('the service never opens a tab or calls a bank endpoint',async()=>{
 const forbidden=()=>{throw Error('must not be called');};
 const {svc,tab}=service({tabs:{query:async()=>[{id:42,url:'https://bank.test/offers'}],create:forbidden,update:forbidden},fetch:forbidden});
 await svc.add(clean(addMsg()));
 assert.ok(tab.calls.length>0);
});

test('a read job pending on the bank refuses the batch; another bank\'s job does not; a second batch is refused while one runs',async()=>{
 const refusal=async(svc,m=addMsg())=>{try{await svc.add(clean(m));}catch(e){return e.refusal;}return null;};
 let s=service({state:async()=>STATE({run:{status:'running',jobs:[{bank:'Amex US',status:'navigating',cards:[CARD]}]}})});
 assert.equal(await refusal(s.svc),'read_running');assert.equal(s.tab.calls.length,0);
 s=service({state:async()=>STATE({run:{status:'running',jobs:[{bank:'Chase',status:'navigating',cards:[]}]}})});
 assert.equal(await refusal(s.svc),null);
 // One batch per bank at a time.
 let release;const gate=new Promise(r=>{release=r;});
 s=service({sleep:async()=>{await gate;}});
 const first=s.svc.add(clean(addMsg({offers:[offer('Shop A'),offer('Shop B')]})));
 await new Promise(r=>setTimeout(r,20));
 assert.equal(s.svc.busy('Amex US'),true);
 assert.equal(await refusal(s.svc,addMsg({offers:[offer('Shop C')]})),'busy');
 release();await first;assert.equal(s.svc.busy('Amex US'),false);
});

test('a challenge pauses the bank; a paused bank refuses until a confirmed request clears it',async()=>{
 const refusal=async(svc,m,opts)=>{try{await svc.add(clean(m),opts);}catch(e){return e.refusal;}return null;};
 const challenge={executeScript:async()=>[{result:{state:'challenge',href:'https://bank.test/offers'}}]};
 const s=service({scripting:challenge});
 const out=await s.svc.add(clean(addMsg()));
 assert.equal(out.paused,true);assert.equal(out.stopped,'challenge');
 assert.equal(s.storage.data[ADD_PAUSE_KEY]['Amex US'].reason,'challenge');
 assert.deepEqual((await s.svc.actionLog()).paused['Amex US'].reason,'challenge');
 // Without the user's confirm in the PWA, still refused; no page is touched.
 const touched=[];const watch={executeScript:async c=>{touched.push(c);return [{result:{state:'added',href:'https://bank.test/offers'}}];}};
 const again=createAddOfferService({recipes:{ready:Promise.resolve(),writeAllowed:()=>true},storage:s.storage,tabs:{query:async()=>[{id:42}]},scripting:watch,chooseBankTab:async t=>({id:42}),adapter:()=>ADAPTER,state:async()=>STATE(),sleep:async()=>{},random:()=>0.5});
 assert.equal(await refusal(again,addMsg(),{}),'paused');assert.equal(touched.length,0);
 assert.equal(await refusal(again,addMsg({offers:[offer('Shop A')]}),{resume:false}),'paused');
 // A restarted worker (a new service on the same storage) still refuses: the pause is stored, not in memory.
 // The confirmed request clears it and runs.
 const ran=await again.add(clean(addMsg({offers:[offer('Shop A')]})),{resume:true});
 assert.deepEqual(ran.results.map(r=>r.result),['already_added']);
 assert.equal(s.storage.data[ADD_PAUSE_KEY]['Amex US'],undefined);
 assert.deepEqual((await again.actionLog()).paused,{});
});

test('a recipe that switches adds off mid-batch stops it before the next click',async()=>{
 const {svc,tab,enabled}=service({sleep:async()=>{enabled.on=false;}});
 const out=await svc.add(clean(addMsg()));
 assert.equal(out.stopped,'disabled');assert.deepEqual(out.results.map(r=>r.result),['added','disabled']);
 assert.equal(tab.calls.filter(c=>c.args[0].mode==='click').length,1);
});

test('the adapter registry hands out an adapter only for a registered bank, with a card label and selectors',()=>{
 assert.equal(addOfferAdapter('Amex US',{id:'x'}),null,'Amex US needs a card tail (#1231)');
 assert.equal(addOfferAdapter('Chase',CARD),null);
 assert.equal(addOfferAdapter('__proto__',CARD),null);
 const real=ADD_OFFER_ADAPTERS['Amex US'];
 try{
  ADD_OFFER_ADAPTERS['Amex US']=()=>({cardLabel:1,sel:{}});assert.equal(addOfferAdapter('Amex US',CARD),null);
  ADD_OFFER_ADAPTERS['Amex US']=()=>ADAPTER;assert.equal(addOfferAdapter('Amex US',CARD),ADAPTER);
 }finally{ADD_OFFER_ADAPTERS['Amex US']=real;}
});

test('bridgeProblems refuses an add answer or log that carries more than the fixed fields',()=>{
 const good={type:'ack',ok:true,requestId:'r',add:{bank:'Amex US',cardId:CARD.id,stopped:null,paused:false,results:[{merchant:'Shop A',valueText:'v',result:'added'}]}};
 assert.deepEqual(bridgeProblems(good),[]);
 const extra=structuredClone(good);extra.add.results[0].note='x';assert.ok(bridgeProblems(extra).length);
 const bad=structuredClone(good);bad.add.results[0].result='clicked_maybe';assert.ok(bridgeProblems(bad).length);
 assert.ok(bridgeProblems({type:'error',ok:false,requestId:'r',error:'x',reason:'whatever'}).length);
 assert.deepEqual(bridgeProblems({type:'error',ok:false,requestId:'r',error:'x',reason:'paused'}),[]);
 assert.ok(bridgeProblems({actionLog:{log:[{bank:'Amex US',cardId:'c',merchant:'m',at:'t',result:'added',clicked:true,url:'https://x'}],paused:{},enabled:{}}}).length);
});

// ---- through the real worker on a fake chrome ----
function fakeChrome(){
 const store={},on={};
 const listener=name=>({addListener:f=>(on[name]??=[]).push(f)});
 const chrome={
  runtime:{id:'connector-fixture',getURL:p=>'chrome-extension://connector-fixture/'+p,getManifest:()=>manifest,onMessage:listener('message'),onConnectExternal:listener('connect'),onMessageExternal:listener('external'),onInstalled:listener('installed')},
  permissions:{contains:async()=>false},
  storage:{local:{get:async k=>({[k]:store[k]}),set:async s=>Object.assign(store,structuredClone(s)),remove:async k=>{delete store[k];},setAccessLevel:async()=>{}},onChanged:listener('storage')},
  alarms:{onAlarm:listener('alarm'),create:async()=>{},clear:async()=>{}},notifications:{onClicked:listener('click'),create:async()=>{}},
  tabs:{onUpdated:listener('updated'),onRemoved:listener('removed'),query:async()=>[],get:async id=>({id,url:APP_ORIGIN+'/',status:'complete'}),update:async()=>({}),create:async()=>{throw Error('no tabs');},sendMessage:async()=>{}},
  scripting:{executeScript:async()=>[]},
 };
 chrome.storage.session=chrome.storage.local;
 return {chrome,on,store};
}
const pwa=(over={})=>({origin:APP_ORIGIN,url:APP_ORIGIN+'/#offers',frameId:0,tab:{id:7},documentLifecycle:'active',...over});
const settle=()=>new Promise(r=>setTimeout(r,30));

test('the worker answers add_offer and action-log only to the PWA, and refuses an add while the recipe has it off',async()=>{
 const fake=fakeChrome();globalThis.chrome=fake.chrome;
 await import('../extension-next/background.js?offer-add');
 const external=(m,sender)=>{const replies=[];let kept=false;for(const f of fake.on.external)kept=f(m,sender,r=>replies.push(r))||kept;return {kept,replies};};
 const wait=async x=>{for(let i=0;i<100&&!x.replies.length;i++)await settle();return x.replies[0];};
 // The PWA: the packaged recipe switches no write on, so the add is refused with its reason and nothing was clicked.
 const a=external(addMsg(),pwa());assert.equal(a.kept,true);
 const answer=await wait(a);
 assert.equal(answer.ok,false);assert.equal(answer.requestId,'add-1');assert.equal(answer.reason,'disabled');
 // The log read works, is empty, and shows no bank enabled.
 const l=external({type:'action-log',requestId:'log-1'},pwa());const read=await wait(l);
 assert.equal(read.ok,true);assert.deepEqual(read.actionLog,{log:[],paused:{},enabled:{'Amex US':false,Chase:false}});
 // Anything but the PWA's top frame gets no reply at all, and a malformed request none either.
 const hostile=[pwa({origin:'https://evil.example',url:'https://evil.example/'}),pwa({frameId:2}),pwa({id:'abcdefghijklmnopabcdefghijklmnop'}),pwa({tab:undefined}),pwa({documentLifecycle:'cached'})];
 for(const sender of hostile){for(const m of [addMsg(),{type:'action-log',requestId:'x'}]){const r=external(m,sender);assert.equal(r.kept,false);assert.deepEqual(r.replies,[]);}}
 for(const m of [addMsg({offers:[]}),addMsg({bank:'Citi US'}),addMsg({tabId:1})]){const r=external(m,pwa());assert.equal(r.kept,false);assert.deepEqual(r.replies,[]);}
 // The extension's own wallet page and popup path cannot add either: that listener has no add_offer.
 const own=[];for(const f of fake.on.message)f(addMsg(),{id:'connector-fixture',url:'chrome-extension://connector-fixture/index.html',tab:{id:9},frameId:0},r=>own.push(r));
 await settle();await settle();
 assert.ok(own.every(r=>r?.ok!==true),'the wallet page path never adds');
 assert.equal(PORT_NAME,'cardybara-connector');
});
