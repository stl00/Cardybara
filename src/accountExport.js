// "Download what the server holds" (stl00/Cardybara#802): the account export the gateway answers at GET /v2/account/export,
// saved as a local JSON file. The file name carries the date only, never the email. A plain download link works in both
// channels (the web app and the extension page), so no platform API is needed.

const pad=n=>String(n).padStart(2,'0');
/** The account export file name, ending in the local date (year-month-day) and `.json`. */
export const accountExportFileName=(d=new Date())=>`cardybara-account-export-${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}.json`;

/** Saves `value` as pretty-printed JSON under `name` through a temporary download link. */
export function saveJsonFile(name,value,{doc=globalThis.document,urls=globalThis.URL,revokeMs=60000}={}){
 const url=urls.createObjectURL(new Blob([JSON.stringify(value,null,2)+'\n'],{type:'application/json'}));
 const a=doc.createElement('a');a.href=url;a.download=name;a.rel='noopener';
 doc.body.appendChild(a);a.click();a.remove();
 // Revoked a minute later, not at once: a slow or busy browser may still be starting the download from this URL.
 setTimeout(()=>urls.revokeObjectURL(url),revokeMs);
}
