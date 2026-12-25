import test from 'node:test';
import assert from 'node:assert/strict';
import {PARSER_SETTINGS} from '../extension-next/parser-client.js';
import {STATE_KEY} from '../extension-next/engine.js';

// #1123: in the default (MVP) scope a Chase card's offers are opened once per card in a second pass, read and kept; benefits
// stay out of scope and are never opened. Synthetic page states only; the page functions are replaced by this script.
test('Chase in the default MVP scope opens and reads Chase Offers once per card, keeps the offers, and never opens benefits',async()=>{
 let receive,href='https://secure.chase.com/web/auth/dashboard#/dashboard/overview',doc=1;const store={[PARSER_SETTINGS]:{scope:'mvp'}},listeners={},opened=[];
 const listener=name=>({addListener:f=>listeners[name]=f});
 const own='chrome-extension://worker-chase-offers-mvp/index.html';
 const offer=(title,status)=>({kind:'offer',cardId:'C1',key:'dom-offer|FIGG:'+title.length+title,title,value:null,currency:'USD',date:'',status,evidence:`[C1]\n${title}\n5% back\n${status==='added'?'Success Added':'Add Offer'}`});
 const balance={kind:'card',cardId:'C1',key:'balance',title:'Current balance',value:12.5,currency:'USD',date:'',status:'unknown',evidence:'[C1]\nCurrent balance 12.50'};
 globalThis.chrome={runtime:{id:'worker-chase-offers-mvp',getURL:p=>'chrome-extension://worker-chase-offers-mvp/'+p,onMessage:{addListener:f=>receive=f},sendMessage:async()=>{}},permissions:{contains:async()=>true},storage:{local:{get:async k=>({[k]:store[k]}),set:async s=>Object.assign(store,structuredClone(s)),remove:async k=>{delete store[k]},setAccessLevel:async()=>{}}},alarms:{onAlarm:listener('alarm'),create:async()=>{}},tabs:{onUpdated:listener('updated'),onRemoved:listener('removed'),query:async()=>[{id:2,url:href}],get:async id=>({id,url:id===1?own:href,status:'complete'}),update:async(id,options)=>{if(options.url){href=options.url;doc++;listeners.updated?.(2,{status:'loading'},{id:2,url:href});listeners.updated?.(2,{status:'complete'},{id:2,url:href});}return {id,url:href};},sendMessage:async()=>{}},scripting:{executeScript:async o=>{
  if(o.files)return [{documentId:'doc'+doc}];
  const name=o.func?.name;
  if(name==='renderedBankPage')return [{result:{href,ready:true}}];
  if(name==='chaseCards'){
   if(o.args[0]==='list')return [{documentId:'doc'+doc,result:['5678']}];
   if(o.args[0]==='select'){href='https://secure.chase.com/web/auth/dashboard#/dashboard/summary/200/CARD/BAC';doc++;return [{documentId:'doc'+doc,result:['5678']}];}
   return [{documentId:'doc'+doc,result:[]}];
  }
  if(name==='chaseOpenSection'){opened.push(o.args[0]);if(o.args[0]==='offers'&&/summary/.test(href)){href='https://secure.chase.com/web/auth/dashboard#/dashboard/merchantOffers/200';doc++;return [{result:true}];}return [{result:false}];}
  if(name==='capturePage'){
   const route=new URL(href).hash,observations=/merchantOffers/.test(route)?[offer('Shop A','available'),offer('Shop B','added')]:/summary/.test(route)?[balance]:[];
   return [{documentId:'doc'+doc,result:{pageHref:href,observations,coverage:/merchantOffers/.test(route)?[{kind:'offer',cardId:'fixture',view:'all',expected:2,confirmedEmpty:false}]:[],aliases:/overview/.test(route)?[]:[{id:'C1',cardId:'fixture',currency:'USD'}],blocks:observations.length?observations.map((i,n)=>({id:'B'+n,text:i.evidence})):[{id:'B0',text:'Synthetic accounts'}],links:[],capturedAt:new Date().toISOString()}}];
  }
  if(o.args?.length===4&&Array.isArray(o.args[1]))return [{documentId:'doc'+doc,result:{status:'updated',patches:[{id:'fixture',fields:{balance:123},locale:'en-US',capturedAt:new Date().toISOString()}]}}];
  return [{documentId:'doc'+doc,result:true}];
 }}};chrome.storage.session=chrome.storage.local;
 const sent=[];globalThis.fetch=async url=>{sent.push(String(url));return {ok:false,status:599,json:async()=>({})};};
 await import('../extension-next/background.js?chase-offers-mvp');
 const reply=await new Promise(resolve=>receive({type:'refresh',requestId:'unified-worker',ownerTabId:1,banks:['Chase'],cards:[{id:'fixture',bank:'Chase',tail:'5678',currency:'USD'}]},{id:'worker-chase-offers-mvp',url:own},resolve));assert.equal(reply.ok,true);
 const deadline=Date.now()+5000;while(Date.now()<deadline&&store[STATE_KEY]?.run?.status==='running')await new Promise(r=>setTimeout(r,20));
 assert.equal(store[STATE_KEY]?.run?.status,'complete');
 assert.deepEqual(opened,['offers'],'the offers section is opened once and benefits never');
 assert.deepEqual(store[STATE_KEY].agentRecords.filter(i=>i.kind==='offer').map(i=>i.title).sort(),['Shop A','Shop B']);
 assert.equal(store[STATE_KEY].run.jobs[0].sections.offer.status,'updated');assert.equal(store[STATE_KEY].run.jobs[0].sections.offer.expected,2);
 assert.ok(!sent.some(u=>/deepseek|googleapis/.test(u)),'no bank page text goes to a model provider');
});
