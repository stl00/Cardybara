// #1263: the extension platform adapter never copies the account session into chrome.storage.local, and the connector
// worker removes the old copy on install and update, leaving the wallet hand-over record alone. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createAccountClient} from '../src/accountClient.js';
import {HANDOVER_KEY} from '../extension-next/bridge.js';

const SESSION_KEY='cardybara-account-session-v1';
const manifest=JSON.parse(readFileSync(new URL('../extension-next/manifest.json',import.meta.url),'utf8'));
const memory=()=>{const m=new Map();return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)};};

// A fake chrome that records every write to chrome.storage.local.
let store={};const writes=[],on={};
const listener=name=>({addListener:f=>(on[name]??=[]).push(f)});
const local={get:async k=>({[k]:structuredClone(store[k])}),set:async s=>{writes.push(['set',s]);Object.assign(store,structuredClone(s));},remove:async k=>{writes.push(['remove',k]);delete store[k];},setAccessLevel:async()=>{}};
globalThis.chrome={runtime:{id:'abcdefghijklmnopabcdefghijklmnop',getURL:p=>p,getManifest:()=>manifest,onMessage:listener('message'),onConnectExternal:listener('connect'),onMessageExternal:listener('external'),onInstalled:listener('installed'),sendMessage:async()=>{}},
 permissions:{contains:async()=>false},storage:{local,session:local,onChanged:listener('storage')},
 alarms:{onAlarm:listener('alarm'),create:async()=>{},clear:async()=>{}},notifications:{onClicked:listener('click'),create:async()=>{}},
 tabs:{onUpdated:listener('updated'),onRemoved:listener('removed'),query:async()=>[],get:async t=>({id:t}),update:async()=>({}),reload:async()=>{},sendMessage:async()=>{},create:async()=>({id:1})},
 scripting:{executeScript:async()=>[]}};
await import('../extension-next/background.js?session-leftover');
const settle=()=>new Promise(r=>setTimeout(r,20));

test('an update install event removes the leftover session and keeps the hand-over record',async()=>{
 const handover={v:1,note:'synthetic hand-over record'},other={x:1};
 store={[SESSION_KEY]:{token:'synthetic-token-0001',expiresAt:1893456000,email:'synthetic.user@example.test'},[HANDOVER_KEY]:handover,other};
 assert.ok(on.installed?.length,'the worker listens for onInstalled');
 assert.ok(store[SESSION_KEY],'seeded');
 on.installed.forEach(f=>f({reason:'update',previousVersion:'1.0.1'}));await settle();
 assert.equal(SESSION_KEY in store,false,'the session copy is gone');
 assert.deepEqual(store[HANDOVER_KEY],handover,'the hand-over record is unchanged');
 assert.deepEqual(store.other,other,'nothing else is touched');
 // Install with no leftover is harmless.
 on.installed.forEach(f=>f({reason:'install'}));await settle();
 assert.deepEqual(store[HANDOVER_KEY],handover);
});

test('signing in, renewing and signing out through the extension adapter writes nothing to chrome.storage.local',async()=>{
 const ext=await import('../src/platform/extension.js');
 const account=(ext.default??ext.platform??ext).account??ext.account;
 assert.ok(account,'the extension adapter has an account section');
 assert.equal(account.mirror,undefined,'the adapter has no mirror');
 const NOW=Date.parse('2026-12-20T00:00:00Z'),DAY=86400;
 const storage=memory();writes.length=0;store={};
 const answers=[{ok:true,token:'synthetic-token-0002',expiresAt:NOW/1000+5*DAY},{expiresAt:NOW/1000+30*DAY},{}];
 const c=createAccountClient({gateway:'https://gateway.test',storage,win:new EventTarget(),now:()=>NOW,mirror:account.mirror,
  webSignIn:async()=>({token:'synthetic-token-0002',expiresAt:NOW/1000+5*DAY,email:'synthetic.user@example.test'}),credentials:undefined,
  fetchFn:async()=>({ok:true,status:200,json:async()=>answers.shift()})});
 assert.equal((await c.signInWithPasskey()).ok,true);
 assert.ok(storage.getItem(SESSION_KEY),'the page storage holds the session');
 await c.renewIfDue();
 await c.signOut();
 assert.equal(storage.getItem(SESSION_KEY),null,'the page storage session is dropped on sign-out');
 assert.deepEqual(writes,[],'chrome.storage.local saw no write');
 assert.equal(SESSION_KEY in store,false);
});
