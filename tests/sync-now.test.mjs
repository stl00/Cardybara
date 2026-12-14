// #977: "Sync now" in the account panel. Where it shows (server-rendered sheet and Settings row) and what its event does to
// startWalletSync. Synthetic account and an in-memory wallet route; the phone flow is in tests/account-header.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {readWalletDocument,replaceWalletDocument} from '../src/walletDocument.js';
import {startWalletSync,setSyncOn,ACCOUNT_SESSION_KEY} from '../src/walletSync.js';
import {SYNC_NOW_EVENT} from '../src/accountClient.js';

const memory=()=>{const m=new Map();return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)};};
const TOKEN='cbs_'+'A'.repeat(43);
const session=()=>JSON.stringify({token:TOKEN,email:'synthetic.user@example.test',expiresAt:Math.floor(Date.now()/1000)+86400});

const root=new URL('..',import.meta.url).pathname;
const {outputFiles:[bundle]}=await build({stdin:{contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';
import AccountSettings from './src/AccountSettings.jsx';import {noteSyncStatus} from './src/syncStatus.js';import {activateLanguage} from './src/i18n-core.js';
export const render=(variant,status,lang)=>{activateLanguage(lang);noteSyncStatus(status);return renderToStaticMarkup(<AccountSettings gateway="https://gateway.test" variant={variant}/>);};`,resolveDir:root,loader:'jsx'},bundle:true,write:false,format:'cjs',platform:'node',jsx:'automatic',loader:{'.js':'jsx','.json':'json'},logLevel:'silent'});
const module_={exports:{}};
new Function('module','exports','require',bundle.text)(module_,module_.exports,createRequire(new URL('../package.json',import.meta.url)));
const {render}=module_.exports;

function panel({variant,status,signedIn=true,on=true,lang='en-US'}){
 const storage=memory();
 if(signedIn)storage.setItem(ACCOUNT_SESSION_KEY,session());
 if(on)setSyncOn(storage,true);
 const before=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:storage});
 try{return render(variant,status,lang);}
 finally{if(before)Object.defineProperty(globalThis,'localStorage',before);else delete globalThis.localStorage;}
}
const button=html=>/account-sync-now/.test(html);

for(const variant of ['sheet','row']){
 test(`${variant}: the button shows after a finished or failed sync, and only then`,()=>{
  for(const status of ['error','offline','synced'])assert.equal(button(panel({variant,status})),true,status);
  for(const status of ['syncing',null,'signed_out','newer'])assert.equal(button(panel({variant,status})),false,String(status));
  assert.equal(button(panel({variant,status:'error',on:false})),false,'sync off');
  assert.equal(button(panel({variant,status:'error',signedIn:false})),false,'signed out');
 });
}
test('three languages, never disabled, and not nested inside the Settings row button',()=>{
 for(const [lang,label] of [['zh-CN','立即同步'],['zh-TW','立即同步'],['en-US','Sync now']])assert.match(panel({variant:'sheet',status:'error',lang}),new RegExp(label),lang);
 const html=panel({variant:'row',status:'offline'});
 assert.doesNotMatch(html,/disabled/);
 assert.ok(html.indexOf('</button>')<html.indexOf('account-sync-now'),'the row button is closed first');
});

function device({on=true,signedIn=true}={}){
 const storage=memory(),win=new EventTarget(),requests=[],statuses=[];
 if(on)setSyncOn(storage,true);
 if(signedIn)storage.setItem(ACCOUNT_SESSION_KEY,session());
 let revision=0,document=null;
 const fetchFn=async(url,init)=>{
  requests.push(init.method);
  const reply=body=>({ok:true,status:200,json:async()=>body});
  if(init.method==='GET')return reply({revision,formatVersion:document?1:null,document,updatedAt:null});
  document=JSON.parse(init.body).document;return reply({revision:++revision});
 };
 const ledgers={readBenefitEvents:async()=>[],readCostEvents:async()=>[],importBenefitEvents:async()=>{},importCostEvents:async()=>{}};
 const stop=startWalletSync({gateway:'https://gateway.test',storage,win,doc:null,fetchFn,onStatus:s=>statuses.push(s),
  readLocal:()=>readWalletDocument({storage,...ledgers}),applyLocal:doc=>replaceWalletDocument(doc,{storage,...ledgers}),
  interval:{set:()=>0,clear:()=>{}},timers:{set:()=>0,clear:()=>{}}});
 const runs=()=>statuses.filter(s=>s==='syncing').length;
 return {storage,requests,statuses,stop,runs,ask:()=>win.dispatchEvent(new Event(SYNC_NOW_EVENT))};
}
const quiet=()=>new Promise(r=>setTimeout(r,100));
const settled=async(d,n)=>{const end=Date.now()+10000;while(d.statuses.filter(s=>s==='synced').length<n&&Date.now()<end)await new Promise(r=>setTimeout(r,5));await quiet();};

test('the event makes exactly one sync run while sync is on, none after stop()',async()=>{
 const d=device();await settled(d,1);
 assert.equal(d.runs(),1,'the run at start');
 const before=d.requests.length;
 d.ask();await settled(d,2);
 assert.equal(d.runs(),2);
 assert.deepEqual(d.requests.slice(before),['GET'],'the existing wallet route, nothing new');
 d.stop();d.ask();await quiet();
 assert.equal(d.requests.length,before+1);
});
test('no request with sync off or signed out, also when sync is switched off under a running page',async()=>{
 for(const options of [{on:false},{signedIn:false}]){
  const d=device(options);d.ask();await quiet();
  assert.deepEqual(d.requests,[],JSON.stringify(options));d.stop();
 }
 const d=device();await settled(d,1);
 const before=d.requests.length;
 setSyncOn(d.storage,false);d.ask();await quiet();
 assert.equal(d.requests.length,before);d.stop();
});
