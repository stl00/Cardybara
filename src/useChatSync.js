import {useEffect,useRef,useState} from 'react';
import platform from './platform';
import {GATEWAY_ORIGIN,gatewayConfigured,isModelReady} from '../extension-next/model-client.js';
import {ACCOUNT_CHANGE_EVENT,SYNC_CHANGE_EVENT} from './accountClient.js';
import {createChatSync} from './chatSync.js';
import {chatStore} from './chatStore.js';

// The chat sync of this page (#1227). Web wallet only; the extension gets no interface of its own (#1112).
let shared=null;
export const chatSync=()=>platform.kind==='web'&&gatewayConfigured?shared||=createChatSync({gateway:GATEWAY_ORIGIN,isOn:isModelReady}):null;
/** Clears the chats on this device after the assistant was turned off. */
export const clearChats=()=>chatSync()?chatSync().assistantOff():chatStore().clear();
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
  // A very long history is read in parts when the gateway asks to slow down; the next part follows by itself.
  let timer=0;
  const stop=sync.subscribe(d=>{read();if(sync.status().error==='busy'&&!timer)timer=setTimeout(()=>{timer=0;run();},61000);if(d.changed.length||d.removed.length)latest.current(d);});
  const events=['focus','online',ACCOUNT_CHANGE_EVENT,SYNC_CHANGE_EVENT];
  run();for(const e of events)window.addEventListener(e,run);document.addEventListener('visibilitychange',run);
  return()=>{stop();clearTimeout(timer);for(const e of events)window.removeEventListener(e,run);document.removeEventListener('visibilitychange',run);};
 },[enabled]);
 return status;
}
