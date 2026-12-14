// Sends the read-health report (health-core.js) for one finished job. Best effort: it never blocks or fails a read, is
// never retried or queued, and sends nothing when the switch is off, the setting cannot be read, or this is not an
// installed extension (a real id and manifest version).
import {GATEWAY_ORIGIN,gatewayConfigured} from './model-client.js';
import {HEALTH_PATH,HEALTH_SETTING,healthReport} from './health-core.js';

const EXTENSION_ID=/^[a-p]{32}$/;

export async function healthEnabled(chromeApi=globalThis.chrome){
 try{return (await chromeApi.storage.local.get(HEALTH_SETTING))?.[HEALTH_SETTING]!==false;}catch{return false;}
}

export async function sendHealth(job,{readBefore=false,recipe,chrome:chromeApi=globalThis.chrome,fetch=(...a)=>globalThis.fetch(...a)}={}){
 try{
  const connector=chromeApi?.runtime?.getManifest?.()?.version;
  if(!gatewayConfigured||!connector||!EXTENSION_ID.test(chromeApi.runtime.id||'')||!await healthEnabled(chromeApi))return false;
  const body=healthReport(job,{connector,recipe,readBefore});
  if(!body)return false;
  await fetch(GATEWAY_ORIGIN+HEALTH_PATH,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000)});
  return true;
 }catch{return false;}
}
