import test from 'node:test';
import assert from 'node:assert/strict';
import {PARSER_SETTINGS} from '../extension-next/parser-client.js';
import {STATE_KEY} from '../extension-next/engine.js';

test('Amex US in the default MVP scope reads both offer views and keeps the offers; other banks and card-bound transactions stay out',async()=>{
 let receive,href='https://global.americanexpress.com/dashboard',doc=1;const store={[PARSER_SETTINGS]:{scope:'mvp'}},listeners={},visits=[];
 const listener=name=>({addListener:f=>listeners[name]=f});
 const own='chrome-extension://worker-offers-mvp/index.html';
 const reward={kind:'reward',cardId:'C1',key:'Membership Rewards',title:'Membership Rewards',value:20,currency:'points',date:'',status:'unknown',evidence:'[C1] Membership Rewards 20'};
 // #1130: the transaction is a rule observation of the activity page; the model parser that read it before was retired.
 const transaction={kind:'transaction',cardId:'C1',key:'',title:'Merchant',value:10,currency:'USD',date:'2026-10-03',status:'posted',evidence:'Merchant 2026-10-03 USD 10.00 posted'};
 const offer=title=>({kind:'offer',cardId:'C1',key:'',title,value:null,currency:'USD',date:'2026-12-31',status:'available',evidence:`[C1] ${title} Available Expires 2026-12-31`});
 globalThis.chrome={runtime:{id:'worker-offers-mvp',getURL:p=>'chrome-extension://worker-offers-mvp/'+p,onMessage:{addListener:f=>receive=f},sendMessage:async()=>{}},permissions:{contains:async()=>true},storage:{local:{get:async k=>({[k]:store[k]}),set:async s=>Object.assign(store,structuredClone(s)),remove:async k=>{delete store[k]},setAccessLevel:async()=>{}}},alarms:{onAlarm:listener('alarm'),create:async()=>{}},tabs:{onUpdated:listener('updated'),onRemoved:listener('removed'),query:async()=>[{id:2,url:href}],get:async id=>({id,url:id===1?own:href,status:'complete'}),update:async(id,options)=>{if(options.url){href=options.url;doc++;visits.push(new URL(href).pathname);listeners.updated?.(2,{status:'loading'},{id:2,url:href});listeners.updated?.(2,{status:'complete'},{id:2,url:href});}return {id,url:href};},sendMessage:async()=>{}},scripting:{executeScript:async o=>{
  if(o.files)return [{documentId:'doc'+doc}];
  if(o.func?.name==='amexClickReadLink')return [{result:false}];
  if(o.func?.name==='renderedBankPage')return [{result:{href,ready:true}}];
  const name=o.func?.name;
  if(name==='amexReadMenu')return [{result:[]}];
  if(name==='amexCards')return [{documentId:'doc'+doc,result:o.args[0]==='list'?['12345']:[]}];
  if(name==='amexSavedOffers'){if(new URL(href).pathname==='/offers'){href='https://global.americanexpress.com/offers/enrolled';visits.push('/offers/enrolled');return [{result:true}];}return [{result:false}];}
  if(name==='capturePage'){
   const path=new URL(href).pathname,observations=path==='/dashboard'?[reward]:path==='/offers'?[offer('Shop A')]:path==='/offers/enrolled'?[{...offer('Shop B'),status:'added',evidence:'[C1] Shop B Added to Card Expires 2026-12-31'}]:path==='/activity'?[transaction]:[];
   const links=path==='/dashboard'?[{label:'Offers',href:'https://global.americanexpress.com/offers'},{label:'View Transactions',href:'https://global.americanexpress.com/activity?cycleIndex=0'}]:[];
   return [{documentId:'doc'+doc,result:{pageHref:href,observations,coverage:path==='/offers'?[{kind:'offer',cardId:'fixture',view:'available',expected:1}]:path==='/offers/enrolled'?[{kind:'offer',cardId:'fixture',view:'added',expected:1}]:[],aliases:[{id:'C1',cardId:'fixture',currency:'USD'}],blocks:observations.length?observations.map((i,n)=>({id:'B'+n,text:i.evidence})):[{id:'B0',text:'Merchant 2026-10-03 USD 10.00 posted'}],links,capturedAt:new Date().toISOString()}}];
  }
  if(o.args?.length===4&&Array.isArray(o.args[1]))return [{documentId:'doc'+doc,result:{status:'updated',patches:[{id:'fixture',fields:{balance:123},locale:'en-US',capturedAt:new Date().toISOString()}]}}];
  if(o.target.documentIds)return [{documentId:'doc'+doc,result:true}];
  return [{documentId:'doc'+doc,result:true}];
 }}};chrome.storage.session=chrome.storage.local;
 const sent=[];globalThis.fetch=async url=>{sent.push(String(url));return {ok:false,status:599,json:async()=>({})};};
 await import('../extension-next/background.js?amex-us-offers-mvp');
 const reply=await new Promise(resolve=>receive({type:'refresh',requestId:'unified-worker',ownerTabId:1,banks:['Amex US'],cards:[{id:'fixture',bank:'Amex US',tail:'12345',currency:'USD'}]},{id:'worker-offers-mvp',url:own},resolve));assert.equal(reply.ok,true);
 const deadline=Date.now()+5000;while(Date.now()<deadline&&store[STATE_KEY]?.run?.status==='running')await new Promise(r=>setTimeout(r,20));
 assert.equal(store[STATE_KEY]?.run?.status,'complete');
 assert.ok(visits.includes('/offers/enrolled'));
 assert.equal(store[STATE_KEY].agentRecords.filter(i=>i.kind==='offer').length,2,'both views are read in the default scope');
 assert.deepEqual(store[STATE_KEY].agentRecords.filter(i=>i.kind==='offer').map(i=>i.title).sort(),['Shop A','Shop B']);
 assert.equal(store[STATE_KEY].agentRecords.filter(i=>i.kind==='transaction').length,0,'transactions stay outside the default scope');
 assert.ok(!sent.some(u=>/deepseek|googleapis/.test(u)),'no bank page text goes to a model provider');
 assert.equal(store[STATE_KEY].run.jobs[0].sections.offer.status,'updated');assert.equal(store[STATE_KEY].run.jobs[0].sections.offer.expected,2);
});
