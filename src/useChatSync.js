import {useEffect,useRef,useState} from 'react';
import platform from './platform';
import {GATEWAY_ORIGIN,gatewayConfigured} from '../extension-next/model-client.js';
import {ACCOUNT_CHANGE_EVENT,SYNC_CHANGE_EVENT} from './accountClient.js';
import {createChatSync} from './chatSync.js';

// The chat sync of this page (#1227). Web wallet only; the extension gets no interface of its own (#1112).
let shared=null;
export const chatSync=()=>platform.kind==='web'&&gatewayConfigured?shared||=createChatSync({gateway:GATEWAY_ORIGIN}):null;
const OFF={on:false,error:null};
/**
 * {on, error}, kept up to date. While the assistant is on (`enabled`) it syncs when the chat opens, comes back to the front or
 * online, and when the account or its sync switch changes. `onChange` gets other devices' changes.
 */
export function useChatSync(enabled,onChange){
 const [status,setStatus]=useState(()=>chatSync()?.status()||OFF),latest=useRef(onChange);latest.current=onChange;
 useEffect(()=>{
  const sync=chatSync();if(!sync||!enabled)return;
  const read=()=>setStatus(old=>{const s=sync.status();return s.on===old.on&&s.error===old.error?old:s;});
  const run=()=>{if(document.visibilityState!=='hidden')void sync.sync();read();};
  const stop=sync.subscribe(d=>{read();if(d.changed.length||d.removed.length)latest.current(d);});
  const events=['focus','online',ACCOUNT_CHANGE_EVENT,SYNC_CHANGE_EVENT];
  run();for(const e of events)window.addEventListener(e,run);document.addEventListener('visibilitychange',run);
  return()=>{stop();for(const e of events)window.removeEventListener(e,run);document.removeEventListener('visibilitychange',run);};
 },[enabled]);
 return status;
}
