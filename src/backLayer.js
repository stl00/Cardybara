// On a phone, Back closes the drawer, sheet or dialog on top instead of leaving the page (#967). Each open layer has
// one history entry with the same URL and a depth marker, so no new hash route is involved. History is brought in line
// with the open layers one tick later: a dialog that swaps for another in one render then moves nothing.
import {useEffect,useRef} from 'react';
import {usePhone,phoneNow} from './usePhone.js';

const KEY='cardybaraLayer';

export function createBackLayers(win){
 const stack=[];
 let queued=false,moving=null,url='';
 const depth=()=>Number(win.history.state?.[KEY])||0;
 const sync=()=>{
  queued=false;
  if(moving)return;// our own history.go has not landed yet; its popstate syncs again
  const have=depth(),want=stack.length;
  if(want)url=win.location.href;
  // More entries than layers: a layer closed by its own button, or a marker left behind by a navigation or a reload.
  if(have>want){moving=setTimeout(()=>{moving=null;},1000);win.history.go(want-have);}
  else for(let d=have+1;d<=want;d++)win.history.pushState({[KEY]:d},'');
 };
 const schedule=()=>{if(!queued){queued=true;setTimeout(sync,0);}};
 win.addEventListener('popstate',()=>{
  if(moving){clearTimeout(moving);moving=null;}
  // Back from a layer keeps the URL. A changed URL is a navigation, which the router handles.
  else if(win.location.href===url)for(const layer of stack.splice(depth()).reverse())layer.close();
  schedule();
 });
 schedule();
 return {
  /** Registers the new top layer; returns the call for when it has closed by other means. */
  add(close){
   const layer={close};stack.push(layer);schedule();
   return ()=>{const i=stack.indexOf(layer);if(i>=0){stack.splice(i,1);schedule();}};
  },
 };
}

let layers=null;
/** `close` is called when Back is pressed while this is the top layer. Does nothing on a desktop-width window. */
export function useBackLayer(open,close){
 const phone=usePhone(),latest=useRef(close);
 latest.current=close;
 useEffect(()=>{
  layers??=createBackLayers(window);
  if(open&&phone)return layers.add(()=>latest.current());
 },[open,phone]);
}
/** The hook for a layer whose state is only known inside a render. */
export function BackLayer({open,onClose}){useBackLayer(open,onClose);return null;}

/** Opens `modal.confirm(options)` on `layers`: Back destroys it and counts as Cancel (onCancel runs, so a Promise waiting on it settles). */
export function confirmOnLayers(layers,modal,options){
 let release=()=>{},open=true,instance=null;
 release=layers.add(()=>{if(!open)return;open=false;instance?.destroy();options.onCancel?.();});
 instance=modal.confirm({...options,afterClose(){open=false;release();options.afterClose?.();}});
 return instance;
}
/** The imperative `modal.confirm` with a back layer on a phone (#1290); unchanged on a desktop-width window. */
export function confirmWithBack(modal,options){
 if(!phoneNow())return modal.confirm(options);
 layers??=createBackLayers(window);
 return confirmOnLayers(layers,modal,options);
}
