// Asks whoever reads the bank pages (the extension's worker, or the connector over the bridge, #1117) for the report: it
// holds the page structure, the wallet page does not. The request goes out on the same window channel as every other
// collection request; the answer is the one with its requestId. Null when none comes (the dev page bridge has no report).
export function askReport(send,bank,{window:w=globalThis.window,origin=globalThis.location?.origin,uuid=()=>crypto.randomUUID(),timeoutMs=5000}={}){
 return new Promise(resolve=>{
  const requestId=uuid();let timer;
  const done=r=>{clearTimeout(timer);w.removeEventListener('message',on);resolve(r);};
  const on=e=>{if(e.source!==w||e.origin!==origin||e.data?.channel!=='cardybara-extension'||e.data.requestId!==requestId)return;const r=e.data.report;done(e.data.ok!==false&&r&&typeof r==='object'&&!Array.isArray(r)?r:null);};
  w.addEventListener('message',on);timer=setTimeout(()=>done(null),timeoutMs);
  send('problem-report',bank,{requestId});
 });
}
