// The one way the wallet hands a file to the user (#1111): account export, wallet snapshot, credit calendar and problem
// report. A Home Screen / installed app has no download bar, so a failed link download is silent there: it offers the
// file to the system share sheet when the browser can share files, and uses the download link everywhere else.

const isStandalone=(win,nav)=>{
 try{return !!win?.matchMedia?.('(display-mode: standalone)')?.matches||nav?.standalone===true;}catch{return nav?.standalone===true;}
};

/**
 * Saves `blob` under `name`. Resolves to 'shared' (share sheet), 'cancelled' (the user closed the share sheet: nothing
 * else happens) or 'link' (download link). Call it straight from a click: nothing is awaited before share or click.
 */
export async function saveFile(name,blob,{doc=globalThis.document,urls=globalThis.URL,navigator:nav=globalThis.navigator,win=globalThis,revokeMs=60000}={}){
 if(isStandalone(win,nav)){
  try{
   const files=[new File([blob],name,{type:blob.type})];
   if(nav?.canShare?.({files})){await nav.share({files});return 'shared';}
  }catch(e){
   if(e?.name==='AbortError')return 'cancelled';
   // Any other refusal (for example the click is too long ago) falls back to the link.
  }
 }
 const url=urls.createObjectURL(blob);
 const a=doc.createElement('a');a.href=url;a.download=name;a.rel='noopener';
 doc.body.appendChild(a);a.click();a.remove();
 // Revoked a minute later, not at once: a slow or busy browser may still be starting the download from this URL.
 setTimeout(()=>urls.revokeObjectURL(url),revokeMs);
 return 'link';
}
