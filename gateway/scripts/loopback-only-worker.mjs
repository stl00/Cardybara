// Main module of the token run in scripts/gateway-scheduled-smoke.mjs (#991): the gateway's own Worker, with outgoing
// fetch limited to this machine. If a base-URL override were ever ignored, the request is refused and logged here
// instead of reaching GitHub or Cloudflare. Never deployed: wrangler.jsonc's main is src/worker.js.
import worker from '../src/worker.js';
export {UsageLedger} from '../src/worker.js';

const send=globalThis.fetch.bind(globalThis);
globalThis.fetch=(input,init)=>{
 const url=new URL(input instanceof Request?input.url:input);
 if(url.protocol==='http:'&&(url.hostname==='127.0.0.1'||url.hostname==='localhost'))return send(input,{...init,redirect:'manual'});
 console.log(JSON.stringify({egress_blocked:url.hostname}));
 return Promise.reject(Error('egress_blocked'));
};
export default worker;
