// The desktop PWA's side of the connector bridge (#1114): one long-lived port to the user's Cardybara Chrome extension.
// Besides src/platform/extension.js, the only file in src/ that names the browser extension API, and it uses one call,
// chrome.runtime.connect, which Chrome offers a web page only when an installed extension lists the page's origin.
// The extension decides what it answers (extension-next/bridge.js); this side never reads a bank page.
export const CONNECTOR_PORT='cardybara-connector';
export const CONNECTOR_ID=/^[a-p]{32}$/;
export const DEV_CONNECTOR_KEY='cardybara-dev-connector-id';
const MAX_MESSAGE=4000000;
const LOOPBACK=['127.0.0.1','localhost'];

// A dev override in localStorage, read on a loopback page only, so a local dist/web preview can reach an extension whose id
// comes from its folder. The PWA's origin never reads it.
function override(here,storage){
 try{if(here?.protocol==='http:'&&LOOPBACK.includes(here.hostname)){const own=storage?.getItem(DEV_CONNECTOR_KEY);if(CONNECTOR_ID.test(own||''))return own;}}catch{}
 return null;
}

// The ids this build may connect to, in the order they are tried: the release package's, then the local dev build's
// (#1165), both given by the build (scripts/connector-id.mjs). A loopback override replaces them. No other id is ever tried.
export function connectorIds({built=typeof __CONNECTOR_ID__==='string'?__CONNECTOR_ID__:'',builtDev=typeof __DEV_CONNECTOR_ID__==='string'?__DEV_CONNECTOR_ID__:'',location:here=globalThis.location,storage=globalThis.localStorage}={}){
 const own=override(here,storage);
 return own?[own]:[...new Set([built,builtDev].filter(id=>CONNECTOR_ID.test(id||'')))];
}

// The first of them: what the PWA asks first; null when the build knows none.
export const connectorId=options=>connectorIds(options)[0]??null;

const plain=m=>{if(!m||typeof m!=='object'||Array.isArray(m))return false;try{return JSON.stringify(m).length<=MAX_MESSAGE;}catch{return false;}};

// A port that reopens on the next message after the extension's worker went away. `on` receives every message the
// extension sends (answers and state pushes); `hello` resolves true only when the extension answered hello.
export function createConnector({id,runtime,uuid=()=>crypto.randomUUID(),timeoutMs=2500}){
 let port=null;const listeners=new Set(),gone=new Set();
 const open=()=>{
  const p=runtime.connect(id,{name:CONNECTOR_PORT});
  p.onMessage.addListener(m=>{if(plain(m))for(const l of [...listeners])l(m);});
  p.onDisconnect.addListener(()=>{void runtime.lastError;if(port===p)port=null;for(const l of [...gone])l();});
  return p;
 };
 const on=fn=>{listeners.add(fn);return()=>listeners.delete(fn);};
 const post=m=>{try{(port??=open()).postMessage(m);return true;}catch{port=null;return false;}};
 const hello=()=>new Promise(resolve=>{
  const requestId=uuid();let timer;
  const lost=()=>done(false);
  const done=ok=>{clearTimeout(timer);off();gone.delete(lost);resolve(ok);};
  const off=on(m=>{if(m.requestId===requestId)done(m.type==='ready'&&m.ok===true&&m.state?.schema===2);});
  gone.add(lost);
  timer=setTimeout(()=>done(false),timeoutMs);
  if(!post({type:'hello',requestId}))done(false);
 });
 return {on,post,hello,close:()=>{try{port?.disconnect();}catch{}port=null;}};
}

// The first known connector that answered hello, else null; asked one at a time, so the release package wins. A given `id`
// (the wallet hand-over) is the only one asked. Nothing is tried without an id or without chrome.runtime.connect.
export function findConnector({id,ids=id===undefined?connectorIds():[id],runtime=globalThis.chrome?.runtime,...rest}={}){
 const known=ids.filter(Boolean);
 if(!known.length||typeof runtime?.connect!=='function')return null;
 const ask=([next,...others])=>{
  if(!next)return Promise.resolve(null);
  const connector=createConnector({id:next,runtime,...rest});
  const none=()=>{connector.close();return ask(others);};
  return connector.hello().then(ok=>ok?connector:none(),none);
 };
 return ask(known);
}

// The wallet's collection relay over the bridge: the same window messages the extension's wallet page uses
// (src/platform/extension.js), so shared code needs no change. Requests out on 'cardybara-dashboard', everything the
// extension sends back in on 'cardybara-extension'.
export function bridgeCollection(connector,{window:w=globalThis.window,origin=globalThis.location?.origin}={}){
 return {
  start(){
   const emit=m=>w.postMessage({...m,channel:'cardybara-extension'},origin);
   connector.on(emit);
   w.addEventListener('message',e=>{
    if(e.source!==w||e.origin!==origin||e.data?.channel!=='cardybara-dashboard')return;
    if(!connector.post(e.data))emit({ok:false,type:'error',requestId:e.data.requestId,error:'扩展连接失败'});
   });
  }
 };
}
