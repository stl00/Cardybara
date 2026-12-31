// End-to-end test of the packaged extension: the exact release ZIP, installed in a clean Chrome
// profile, against a local synthetic bank. No bank is contacted and no secret is used.
//
//   node scripts/e2e-extension.mjs <release-dir-or-zip> [--out <dir>] [--restart] [--expired-login] [--cancel] [--chat [--hosted]] [--cards] [--citi] [--upgrade-from <previous-release-dir-or-zip> [--key-transition] [--hand-over]]
//
// --restart (nightly set): after the main path, close Chrome and start it again on the same
// profile; the extension must still be installed and the records it read must still be there.
// --expired-login (nightly set): after the main path, the bank session expires and the user
// refreshes the bank; the run must ask for a sign-in again while keeping the records it read, and
// read again after the sign-in.
// --chat (nightly set): after the main path, the user saves a test-only model key in settings, which
// asks for the provider's host permission, then asks the assistant a question. A scripted model
// answers through a synthetic provider; the answer must show in the chat, and no balance read from
// the bank may ever reach the model. With --hosted, nothing is set up: the Cardybara hosted service is on out of
// the box, with no invite code and no host permission (owner decision 2026-11-16); the packaged client goes
// through the gateway's own code (gateway/src), served locally on the gateway host, which forwards to the same
// scripted provider with its own synthetic key. With --negative-controls, a client over its daily cap must fail.
// The user then hides a card: the overview and a new chat leave it
// out while the bank records stay, and unhiding brings it back (stl00/Cardybara#198).
// --upgrade-from (nightly set): the main path runs on the previous package instead; then Chrome is
// closed, the tested package replaces the previous one in the same directory, and Chrome starts again
// on the same profile. The same extension must now run the tested package with the records kept.
// Before the update the previous package's storage gets a synthetic own model key, the developer
// own-key flag and the bank-parser cloud consent, as an older build left them (stl00/Cardybara#1146, #1130).
// After the update, before any wallet page is open, the tested worker must have removed them all (the
// parser settings keep only the reading scope); the hosted-service notice must show on the first wallet
// open and not on the second; and a chat turn must answer through the hosted gateway.
// A previous package from before release.json had a connectorKey has no manifest `key`, so its unpacked id comes
// from its path, while the tested package's id comes from its key (#1136). Chrome treats those as two extensions with
// two storage origins (#1152). So the upgrade check is split. Without --key-transition the tested package's key is
// written into the extracted previous manifest, both share one id, and every assertion above holds in full; that is the
// code and storage-format upgrade. Two keyed packages with different keys fail here. With --key-transition (a previous
// package with no key, the tested one with a key) the previous manifest is left as it is: the new id must equal the one
// the key gives and the connector id in release.json, and differ from the old one. The wallet hand-over to the PWA
// the key gives and the connector id in release.json, and differ from the old one, and the previous package's wallet page
// must hand its wallet to the PWA (built from this checkout, served on its own origin) before it is replaced (#1319,
// scripts/e2e-handover.mjs): the PWA holds the same cards and amounts, the old worker records the confirmation, and the
// new install has nothing to hand over. A previous package without the hand-over fails, so the next connector tag waits
// and no tester's wallet is stranded. If the previous package already has a key there is no transition to test.
// --hand-over: the key transition from a package that has the hand-over, installed as the old keyless install was (its
// manifest key removed), so the path is tested whatever the last tag is.
// --cards: after the main path, the user adds a card by hand by picking its product from the catalogue panel
// and setting its annual fee date, sees its anniversary credit get a real cycle, edits it, corrects the
// name of a card the bank page showed and resets that correction, then removes the manual card
// (stl00/Cardybara#176). The product is chosen from the catalogue data, and every tail and date is synthetic.
// --citi: after the main path, the user connects Citi US, signs in on the synthetic Citi page (www.citi.com signs in,
// online.citi.com shows the cards) and both cards are found by their details links and read back (stl00/Cardybara#486).
// Then the Citi session lapses and Citi US is refreshed again: it must wait at needs-login with the records kept and
// read both cards again after the sign-in (stl00/Cardybara#866). The reading guide must show the needs-login phase on
// www.citi.com before the first sign-in and come back on online.citi.com after it; a last Citi refresh waits at
// needs-login and is stopped with 停止 on its guide: the job ends cancelled, the records are kept and signing in
// afterwards reads nothing (stl00/Cardybara#867).
// --cancel (nightly set): after the main path, the user stops a refresh from the wallet while the
// bank page is still loading, then stops a reading that waits at needs-login from the bank page's
// guide, then stops another such reading from the wallet header; each must end cancelled with the
// records it read kept, and nothing is read afterwards.
//
// Bank hosts reach the synthetic bank through Chrome launch options only (--host-rules and a
// certificate pin for a throwaway self-signed key); every other host fails to resolve. The tested
// package is never changed. On failure, screenshots of the wallet and the synthetic bank page and
// a log are written to --out (default .debug/e2e) for CI to upload.
import {spawn,execFileSync} from 'node:child_process';
import {createHash,createPublicKey,generateKeyPairSync} from 'node:crypto';
import {cp,mkdtemp,mkdir,readFile,readdir,rm,writeFile,stat} from 'node:fs/promises';
import {createServer} from 'node:https';
import {tmpdir} from 'node:os';
import {basename,dirname,join,normalize,isAbsolute,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {findChrome} from './dev-collector/chrome-launcher.mjs';
import {pipeCdp,pressUntil,startChrome} from './e2e-chrome.mjs';
import {readZipEntry,zipEntryNames} from './read-zip.mjs';
import {leakedValue} from './wallet-leak.mjs';
import {GATEWAY_ORIGIN} from '../extension-next/model-client.js';
import {connectorId,idFromKey} from './connector-id.mjs';
import {APP_HOST,NO_HANDOVER,NOT_CONFIRMED,OLD_INSTALL_GONE,checkAfterReplacement,handOver,hasHandover,pwaHandler} from './e2e-handover.mjs';
import {localGateway} from '../gateway/src/local.mjs';
import {providerResponse} from '../tests/helpers/agent-target.mjs';
import {CHROME_GROUP,stopChrome} from './stop-chrome.mjs';

const root=fileURLToPath(new URL('..',import.meta.url));
let STEP_MS=Number(process.env.CARDYBARA_E2E_STEP_MS||30000);
// How long one Chrome launch may take to answer over DevTools before it is killed and launched once more.
// A value that is not a positive number falls back to the default, so the start can never wait forever.
const CHROME_START_MS=Number(process.env.CARDYBARA_E2E_CHROME_START_MS)>0?Number(process.env.CARDYBARA_E2E_CHROME_START_MS):30000;
const BANK_HOST='secure.chase.com';
// Citi US: the sign-in page is on www, the cards on online (stl00/Cardybara#486). Both reach the synthetic Citi page.
export const CITI_HOSTS=['www.citi.com','online.citi.com'];
// The model provider the packaged client calls. Under --chat it resolves to a scripted synthetic provider.
const MODEL_HOST='api.deepseek.com';
// A made-up key in the provider's key shape. It is never a real key and only ever reaches the synthetic provider.
const TEST_KEY='e2e-test-only-'+'0'.repeat(24);
// The hosted gateway the packaged client calls under --chat --hosted, and the gateway's own made-up provider key.
// Neither is real.
export const GATEWAY_HOST=new URL(GATEWAY_ORIGIN).hostname;
// A web origin the harness serves over HTTPS for a caller's second browser (tests/extension-sync.test.mjs): the built PWA.
// The gateway admits only an https web origin. Nothing is served there until a caller sets `bank.page.handle`.
export const PAGE_HOST='wallet.cardybara.test';
const GATEWAY_PROVIDER_KEY='e2e-gateway-provider-key-not-real';
// The own model key an older build stored (#1146). Made up, and no synthetic provider accepts it.
export const OLD_OWN_KEY='e2e-retired-own-key-'+'0'.repeat(20);
// What an older build with its own key left in chrome.storage.local, seeded under --upgrade-from.
export const OWN_KEY_SEED={
 'cardybara-model-key':{provider:'deepseek',key:OLD_OWN_KEY},
 'cardybara-dev-own-key':true,
 'cardybara-parser-settings':{scope:'full',enabled:true,cloudConsent:true},
};
// Values the synthetic bank shows. They are read into the wallet and must never travel to the model.
const READ_VALUES=['1234.56','1,234.56','67.89'];
const READ_TAILS=['1234','5678'];
const STATE_KEY='cardybara-state-v2';
// The synthetic bank answers at once by default: an instant first load once raced the extension's
// own reload (stl00/Cardybara#123). Set a latency in ms to imitate a slower bank.
const BANK_DELAY_MS=Number(process.env.CARDYBARA_E2E_BANK_DELAY_MS??0);
let log=[],lastState=null;
const note=(...a)=>{const line=`[${new Date().toISOString()}] `+a.join(' ');log.push(line);console.log(line);};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
class StepError extends Error{}
// Which manifest `key` the previous package gets for the same-id upgrade check (#1152). Pure, so tests/ can cover it.
export function planUpgradeKey(previous,tested,{transition=false}={}){
 if(transition){
  if(!tested.key)throw new StepError('--key-transition needs a tested package with a manifest key');
  if(previous.key)return {inject:false,skip:true,why:'the previous package already has a key, so there is no key transition to test'};
  return {inject:false,skip:false};
 }
 if(!tested.key)return {inject:false,skip:false};
 if(!previous.key)return {inject:true,skip:false};
 if(previous.key!==tested.key)throw new StepError('the previous and tested packages carry different manifest keys, so the extension id changes; this is not a same-id upgrade');
 return {inject:false,skip:false};
}
async function until(what,fn,ms=STEP_MS){
 const end=Date.now()+ms;let last;
 for(;;){try{const v=await fn();if(v)return v;}catch(e){if(e instanceof StepError)throw e;last=e;}if(Date.now()>end)throw new StepError(`timed out waiting for ${what}`+(last?` (last error: ${last.message})`:''));await sleep(150);}
}

// --- package -------------------------------------------------------------------------------
export async function locateZip(input){
 const s=await stat(input);
 if(!s.isDirectory())return {zip:input,sums:join(dirname(input),'SHA256SUMS')};
 const zips=(await readdir(input)).filter(n=>n.endsWith('.zip'));
 if(zips.length!==1)throw Error(`expected exactly one ZIP in ${input}, found ${zips.length}`);
 return {zip:join(input,zips[0]),sums:join(input,'SHA256SUMS')};
}
export async function extractPackage(zipPath,sumsPath,dest){
 const bytes=await readFile(zipPath);
 const sums=await readFile(sumsPath,'utf8').catch(()=>{throw Error('no SHA256SUMS next to '+basename(zipPath));});
 const want=sums.split('\n').map(l=>l.trim().split(/\s+/)).find(([,name])=>name===basename(zipPath))?.[0];
 if(want!==createHash('sha256').update(bytes).digest('hex'))throw Error(`SHA256SUMS does not match ${basename(zipPath)}`);
 note('package checksum matches SHA256SUMS');
 for(const name of zipEntryNames(bytes)){
  if(name.endsWith('/'))continue;
  const rel=normalize(name);
  if(isAbsolute(rel)||rel.split(sep).includes('..'))throw Error('unsafe path in package: '+name);
  const out=join(dest,rel);await mkdir(dirname(out),{recursive:true});await writeFile(out,readZipEntry(bytes,name));
 }
 return dest;
}
// The entries the main path depends on. A package missing one fails here, before Chrome starts.
export async function checkManifest(dir){
 const m=JSON.parse(await readFile(join(dir,'manifest.json'),'utf8')),missing=[];
 const has=async p=>stat(join(dir,p)).then(()=>true,()=>false);
 if(m.manifest_version!==3)missing.push('manifest_version 3');
 if(!m.background?.service_worker||!await has(m.background.service_worker))missing.push('background.service_worker');
 for(const p of ['scripting','storage'])if(!m.permissions?.includes(p))missing.push('permission '+p);
 if(!m.host_permissions?.includes(`https://${BANK_HOST}/*`))missing.push(`host permission https://${BANK_HOST}/*`);
 for(const f of ['index.html','guide.js','reader.js'])if(!await has(f))missing.push(f);
 if(missing.length)throw Error('package manifest/files missing: '+missing.join(', '));
 note('manifest',m.version_name||m.version,'has the required entries');
 return m;
}

// --- upgrade: the retired own model key -----------------------------------------------------
// The tested worker's update step (#1130) must leave no stored value with the key, no developer flag and only the
// reading scope in the parser settings. The developer flag is removed last, so it is waited for too.
async function checkOwnKeyRetired({evaluate}){
 const stored=()=>evaluate('worker',`Promise.all(['local','sync','session'].map(a=>chrome.storage[a].get(null))).then(([local,sync,session])=>({local,sync,session}))`);
 const all=await until('the synthetic own key to be gone from storage after the upgrade',async()=>{const v=await stored();return !JSON.stringify(v).includes(OLD_OWN_KEY)&&!('cardybara-dev-own-key' in v.local)&&v;});
 const parser=all.local['cardybara-parser-settings'];
 if(JSON.stringify(parser)!==JSON.stringify({scope:OWN_KEY_SEED['cardybara-parser-settings'].scope}))throw new StepError('after the upgrade the parser settings are not only the reading scope: '+JSON.stringify(parser));
 note('no stored value holds the synthetic own key; the parser settings keep only the scope');
}

// Served files are not the running ones: every script the worker has loaded must be the tested package's.
async function checkRunningWorker({cdp,sessions,id,dir,main}){
 const parsed=[],prefix=`chrome-extension://${id}/`;
 cdp.on(m=>{if(m.method==='Debugger.scriptParsed'&&m.sessionId===sessions.worker&&m.params.url.startsWith(prefix))parsed.push(m.params);});
 await cdp.send('Debugger.enable',{},sessions.worker);
 await until('the worker to report its scripts',()=>parsed.some(p=>p.url===prefix+main));
 for(const {url,scriptId} of parsed){
  const file=url.slice(prefix.length),{scriptSource}=await cdp.send('Debugger.getScriptSource',{scriptId},sessions.worker);
  if(scriptSource!==await readFile(join(dir,file),'utf8').catch(()=>null))throw new StepError(`after the upgrade the worker still runs the previous package (${file} differs from the tested one)`);
 }
 await cdp.send('Debugger.disable',{},sessions.worker);
}

// --- synthetic bank ------------------------------------------------------------------------
async function syntheticBank(work){
 const key=join(work,'bank-key.pem'),cert=join(work,'bank-cert.pem');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-days','1','-subj','/CN='+BANK_HOST,'-addext',`subjectAltName=DNS:${BANK_HOST},DNS:${MODEL_HOST},DNS:${GATEWAY_HOST},DNS:${PAGE_HOST},DNS:${APP_HOST},${CITI_HOSTS.map(h=>`DNS:${h}`).join(',')}`],{stdio:'ignore'});
 const page=await readFile(join(root,'tests/fixtures/synthetic-bank.html'));
 const citiPage=await readFile(join(root,'tests/fixtures/synthetic-citi.html'));
 const requests=[];let held=null;
 const model={script:null,requests:[]};
 // The gateway starts once the extension id is known (it allows only that origin); until then it refuses.
 const gateway={handle:null,requests:[],logs:[]},pageServer={handle:null},appServer={handle:null};
 const server=createServer({key:await readFile(key),cert:await readFile(cert)},(req,res)=>{
  if((req.headers.host||'').split(':')[0]===MODEL_HOST){syntheticProvider(model,req,res);return;}
  if((req.headers.host||'').split(':')[0]===GATEWAY_HOST){serveGateway(gateway,req,res);return;}
  if((req.headers.host||'').split(':')[0]===APP_HOST){if(appServer.handle)appServer.handle(req,res);else res.writeHead(404).end();return;}
  if((req.headers.host||'').split(':')[0]===PAGE_HOST){if(pageServer.handle)pageServer.handle(req,res);else res.writeHead(404).end();return;}
  requests.push(req.headers.host+req.url);note('synthetic bank served',req.method,req.url);
  if(req.url==='/favicon.ico'){res.writeHead(404).end();return;}
  const body=CITI_HOSTS.includes((req.headers.host||'').split(':')[0])?citiPage:page;
  const answer=()=>setTimeout(()=>res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}).end(body),BANK_DELAY_MS);
  // While held, pages wait for release(): a bank page that is still loading.
  if(held){held.push(answer);note('synthetic bank holding',req.url);}else answer();
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const spki=createHash('sha256').update(createPublicKey(await readFile(cert)).export({type:'spki',format:'der'})).digest('base64');
 return {port:server.address().port,spki,requests,model,gateway,page:pageServer,app:appServer,
  async startGateway({origin,dailyRequests}){
   const g=localGateway({vars:{PROVIDER_KEY:GATEWAY_PROVIDER_KEY,ALLOWED_ORIGINS:origin,DAILY_REQUESTS_PER_CLIENT:String(dailyRequests)},log:line=>{gateway.logs.push(line);note('gateway',line);},
    // The gateway's upstream is the same scripted provider, reached in process.
    fetch:async(url,init)=>{
     const {status,value}=await providerAnswer(model,{method:init.method,path:new URL(url).pathname,authorization:init.headers.Authorization,raw:init.body,via:'gateway'});
     // The hosted agent asks the provider to stream; the scripted answer is sent as the provider's events.
     let stream=false;try{stream=JSON.parse(init.body).stream===true;}catch{}
     if(status===200&&stream){const choice=value.choices[0];return providerResponse({message:choice.message,finishReason:choice.finish_reason},{stream:true});}
     return new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
    }});
   gateway.handle=g.handle;
  },
  hold(){held=held||[];},heldCount:()=>held?.length||0,release(){const waiting=held||[];held=null;waiting.forEach(f=>f());return waiting.length;},close:()=>new Promise(r=>{server.close(r);server.closeAllConnections();})};
}

// A scripted stand-in for the provider's API: GET /models answers a key check, and each chat request takes
// the next scripted step. Every request is kept, with its Authorization header and body, for the checks.
function syntheticProvider(model,req,res){
 const chunks=[];
 req.on('data',c=>chunks.push(c));
 req.on('end',async()=>{
  const {status,value}=await providerAnswer(model,{method:req.method,path:req.url,authorization:req.headers.authorization||null,raw:Buffer.concat(chunks).toString('utf8'),via:'direct'});
  res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(value));
 });
}
// The provider accepts the test key a user pastes and the gateway's own test key, nothing else.
async function providerAnswer(model,{method,path,authorization,raw,via}){
 let body=null;try{body=raw?JSON.parse(raw):null;}catch{}
 model.requests.push({method,path,authorization:authorization||null,raw:raw||'',body,via});
 note('synthetic provider served',method,path,'via',via);
 const json=(status,value)=>({status,value});
 if(![TEST_KEY,GATEWAY_PROVIDER_KEY].some(k=>authorization==='Bearer '+k))return json(401,{error:{message:'synthetic: unknown key'}});
 if(method==='GET'&&path==='/models')return json(200,{object:'list',data:[{id:'deepseek-flash',object:'model'}]});
 if(method!=='POST'||path!=='/chat/completions'||!body)return json(404,{error:{message:'synthetic: not found'}});
 const chats=model.requests.filter(r=>r.method==='POST');
 const step=model.script?.[chats.length-1];
 if(!step)return json(500,{error:{message:'synthetic: the script has no step '+chats.length}});
 const message=await step(body);
 return json(200,{id:'synthetic-'+chats.length,object:'chat.completion',choices:[{index:0,message:{role:'assistant',...message},finish_reason:message.tool_calls?'tool_calls':'stop'}],usage:{prompt_tokens:1,completion_tokens:1}});
}
// The gateway host runs the gateway's own request handler on in-memory bindings. Every request is kept
// with its Origin and Authorization headers for the checks.
function serveGateway(gateway,req,res){
 const chunks=[];
 req.on('data',c=>chunks.push(c));
 req.on('end',async()=>{
  const raw=Buffer.concat(chunks).toString('utf8');
  // `path` without the query; `build` is the client build an assistant request names (#881).
  const [path,search='']=req.url.split('?');
  gateway.requests.push({method:req.method,path,build:new URLSearchParams(search).get('build'),origin:req.headers.origin||null,authorization:req.headers.authorization||null,raw});
  note('gateway request',req.method,req.url);
  if(!gateway.handle){res.writeHead(503).end();return;}
  const headers=Object.fromEntries(['origin','authorization','content-type','access-control-request-method','access-control-request-headers'].filter(h=>req.headers[h]).map(h=>[h,req.headers[h]]));
  const response=await gateway.handle(new Request(`https://${GATEWAY_HOST}${req.url}`,{method:req.method,headers,...(['GET','HEAD'].includes(req.method)?{}:{body:raw})}));
  // Streamed through as it arrives, so the hosted agent's events reach the extension as they would from the Worker.
  res.writeHead(response.status,Object.fromEntries(response.headers));
  if(!response.body){res.end();return;}
  const reader=response.body.getReader();
  res.on('close',()=>{reader.cancel().catch(()=>{});});
  try{for(;;){const {done,value}=await reader.read();if(done)break;res.write(Buffer.from(value));}}catch{}
  res.end();
 });
}

// --- Chrome over a debugging pipe (scripts/e2e-chrome.mjs) ---------------------------------
async function launch(profile,bank){
 const args=[
  '--user-data-dir='+profile,'--remote-debugging-pipe','--enable-unsafe-extension-debugging',
  '--headless=new','--no-first-run','--no-default-browser-check','--disable-sync','--disable-component-update','--window-size=1280,900',
  // The bank host goes to the synthetic bank, the model host to the synthetic provider and the gateway
  // host to the gateway's own code (one local server, routed by Host); nothing else resolves.
  `--host-rules=MAP ${BANK_HOST} 127.0.0.1:${bank.port}, MAP ${MODEL_HOST} 127.0.0.1:${bank.port}, MAP ${GATEWAY_HOST} 127.0.0.1:${bank.port}, MAP ${APP_HOST} 127.0.0.1:${bank.port}, ${CITI_HOSTS.map(h=>`MAP ${h} 127.0.0.1:${bank.port}`).join(', ')}, MAP * ~NOTFOUND`,
  '--ignore-certificate-errors-spki-list='+bank.spki,
  ...(process.platform==='linux'?['--no-sandbox']:[]),'about:blank'];
 const child=spawn(await findChrome(),args,{...CHROME_GROUP,stdio:['ignore','ignore','pipe','pipe','pipe']});
 child.stdio[2].on('data',d=>{for(const l of d.toString().split('\n'))if(l.trim())log.push('[chrome] '+l);});
 child.on('error',e=>note('chrome spawn error',e.message));
 return {child,cdp:pipeCdp(child,{timeoutMs:()=>STEP_MS})};
}

// Negative controls only: wraps the page's fetch so `tamper` changes the body of each request to the hosted agent,
// matched by path because the client adds a query (`?build=`, #881), and counts the bodies it really changed.
export const NEVER_TAMPERED='the negative control never changed a request to the hosted agent';
export const tamperScript=tamper=>`(()=>{const real=window.fetch;window.__e2eTampered=0;window.fetch=async(url,init)=>{if(new URL(url?.url??url,location.href).pathname==='/v1/chat'&&init?.body){const body=JSON.parse(init.body),before=JSON.stringify(body);(${tamper})(body);const after=JSON.stringify(body);if(after!==before){window.__e2eTampered++;init={...init,body:after};}}return real(url,init);};return true;})()`;

// --- the main path -------------------------------------------------------------------------
export async function run(input,{out=join(root,'.debug/e2e'),mutate,stepMs,restart=false,beforeRestart,expiredLogin=false,expire=expireBankSession,requireExpired=true,cancel=false,stop=stopFromWallet,stopGuide=stopFromGuide,stopWaiting=stopFromWallet,chat=false,chatKey=TEST_KEY,chatScript=null,hosted=false,tamper=null,clientDailyRequests=50,afterMain=null,cards=false,citi=false,citiWhileWaiting=null,citiStopGuide=stopFromGuide,cardFeeDate={month:2,day:29},cardQuery=null,upgradeFrom=null,mutatePrevious,swap=true,keyTransition=false,handOverOnly=false,handOverStep='full'}={}){
 if(handOverOnly)keyTransition=true;
 if([restart,expiredLogin,cancel,chat,cards,citi,!!upgradeFrom].filter(Boolean).length>1)throw Error('run --restart, --expired-login, --cancel, --chat, --cards, --citi and --upgrade-from separately: each starts from the end of the main path');
 if(hosted&&!chat)throw Error('--hosted is a variant of --chat');
 chatScript??=hosted?scriptedHostedChat:scriptedChat;
 if(keyTransition&&!upgradeFrom)throw new StepError('--key-transition and --hand-over need --upgrade-from');
 if(stepMs)STEP_MS=stepMs;log=[];lastState=null;
 const work=await mkdtemp(join(tmpdir(),'cardybara-e2e-'));
 const sessions={};let browser,bank;
 try{
  const {zip,sums}=await locateZip(resolve(input));
  note('testing',basename(zip));
  // With --upgrade-from the previous package is installed first, in the directory the tested package
  // later replaces; the tested package waits next to it.
  let ext,next=null,nextKey=null,handover=false;
  if(upgradeFrom){
   const previous=await locateZip(resolve(upgradeFrom));
   note('upgrading from',basename(previous.zip));
   ext=await extractPackage(previous.zip,previous.sums,join(work,'extension'));
   if(mutatePrevious){await mutatePrevious(ext);note('negative control: previous package changed after extraction');}
   if(handOverOnly){
    const f=join(ext,'manifest.json'),pm=JSON.parse(await readFile(f,'utf8'));delete pm.key;await writeFile(f,JSON.stringify(pm,null,2));
    note('the previous package is installed without a manifest key, as the old keyless install was');
   }
   await checkManifest(ext);
   next=await extractPackage(zip,sums,join(work,'next'));
   if(mutate){await mutate(next);note('negative control: package deliberately broken after extraction');}
   const nextManifest=await checkManifest(next);nextKey=nextManifest.key;
   const plan=planUpgradeKey(JSON.parse(await readFile(join(ext,'manifest.json'),'utf8')),nextManifest,{transition:keyTransition});
   if(plan.skip){note('SKIP: '+plan.why);return;}
   if(plan.inject){
    const pm=JSON.parse(await readFile(join(ext,'manifest.json'),'utf8'));pm.key=nextManifest.key;
    await writeFile(join(ext,'manifest.json'),JSON.stringify(pm,null,2));
    note('the previous package had no manifest key; the tested package\'s key was added so both share one extension id (the key transition is checked by --key-transition)');
   }
   handover=keyTransition&&await hasHandover(ext);
   if(handOverOnly&&!handover)throw new StepError(NO_HANDOVER);
   if(await sameFiles(ext,next))note('the previous package is identical to the tested one: the upgrade check only proves the records survive reinstalling it');
  }else{
   ext=await extractPackage(zip,sums,join(work,'extension'));
   if(mutate){await mutate(ext);note('negative control: package deliberately broken after extraction');}
   await checkManifest(ext);
   if(citi)await offerCiti(ext);
  }
  bank=await syntheticBank(work);
  if(handover){bank.app.handle=await pwaHandler(root,join(work,'web'));note('built the PWA; serving it on its own origin');}
  let profile=join(work,'profile'),cdp;
  // Chrome sometimes starts slowly or hangs on a cold runner (stl00/Cardybara#211), so the start waits for
  // it within a bound and launches it once more if it never answers. A first start relaunches on a fresh
  // profile, a restart on the same one. This is before the extension is installed in that browser.
  const start=async({again=false}={})=>{
   let version;
   ({browser,version}=await startChrome(async n=>{
    if(n>1&&!again)profile=join(work,'profile-'+n);
    return launch(profile,bank);
   },{budgetMs:CHROME_START_MS,note}));
   cdp=browser.cdp;
   cdp.on(msg=>{
    const who=Object.entries(sessions).find(([,id])=>id===msg.sessionId)?.[0]||msg.sessionId||'browser';
    if(msg.method==='Runtime.consoleAPICalled')log.push(`[${who} console.${msg.params.type}] `+msg.params.args.map(a=>a.value??a.description??a.type).join(' '));
    if(msg.method==='Runtime.exceptionThrown')log.push(`[${who} exception] `+(msg.params.exceptionDetails.exception?.description||msg.params.exceptionDetails.text));
   });
   note('chrome',version.product);
  };
  await start();

  // Install the unpacked package into the clean profile.
  const {id}=await cdp.send('Extensions.loadUnpacked',{path:ext}).catch(e=>{throw new StepError('extension did not load: '+e.message);});
  note('extension loaded',id);
  const attachWorker=async(extensionId=id)=>{
   const worker=await until('the extension service worker',async()=>(await cdp.send('Target.getTargets')).targetInfos.find(t=>t.type==='service_worker'&&t.url.startsWith(`chrome-extension://${extensionId}/`)));
   sessions.worker=(await cdp.send('Target.attachToTarget',{targetId:worker.targetId,flatten:true})).sessionId;
   await cdp.send('Runtime.enable',{},sessions.worker);
  };
  await attachWorker();

  const attach=async(name,targetId)=>{sessions[name]=(await cdp.send('Target.attachToTarget',{targetId,flatten:true})).sessionId;await cdp.send('Runtime.enable',{},sessions[name]);await cdp.send('Page.enable',{},sessions[name]);};
  const evaluate=async(name,expression)=>{const r=await cdp.send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},sessions[name]);if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};

  // Open the wallet page the toolbar button opens.
  const walletUrl=`chrome-extension://${id}/index.html`;
  // #942: with no saved language the wallet follows navigator.languages (headless Chrome says en-US); this run was written against zh-CN.
  const {targetId:walletTarget}=await cdp.send('Target.createTarget',{url:'about:blank'});
  await attach('wallet',walletTarget);
  await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:`{const l='zh-CN';Object.defineProperty(Navigator.prototype,'languages',{get:()=>Object.freeze([l]),configurable:true});Object.defineProperty(Navigator.prototype,'language',{get:()=>l,configurable:true});}`},sessions.wallet);
  await cdp.send('Page.navigate',{url:walletUrl},sessions.wallet);
  // A worker that throws can still show up briefly as a target; it must answer the wallet.
  await until('the service worker to answer the wallet',()=>evaluate('wallet',`chrome.tabs.getCurrent().then(t=>chrome.runtime.sendMessage({type:'hello',requestId:'e2e-hello',ownerTabId:t.id})).then(r=>!!r?.ok,()=>false)`));
  const {translations}=await import('../src/i18n/index.js');
  const words=zh=>JSON.stringify([zh,translations['en-US']?.[zh],translations['zh-TW']?.[zh]].filter(Boolean));
  // Settings also holds the account sign-in card (#456), whose password field comes first; the model key and invite code
  // fields are told apart by their placeholders. A page expression for the matching password inputs:
  const secretFields=(...zh)=>`[...document.querySelectorAll('input[type=password]')].filter(e=>[${zh.map(z=>words(z).slice(1,-1)).join(',')}].includes(e.placeholder))`;
  const clickText=(name,selector,zh)=>evaluate(name,`(()=>{const want=${words(zh)};const el=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>want.includes(e.textContent.trim()));if(!el)return false;el.click();return true;})()`);
  const pageText=name=>evaluate(name,'document.body?.innerText||""');
  // AI settings sit in the collapsed Advanced section of the settings page (#679): open it once the page is there.
  const openAdvanced=()=>until('the advanced settings',()=>evaluate('wallet',`(()=>{const head=document.querySelector('.settings-advanced .ant-collapse-header');if(head&&head.getAttribute('aria-expanded')!=='true')head.click();return !!document.querySelector('.settings-advanced .parser-settings')})()`));
  // Click with real mouse events at the element's centre, for steps that need a user gesture.
  const realClick=async(name,selector,wantJson)=>{
   const at=await evaluate(name,`(()=>{const want=${wantJson};const el=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>want.includes(e.textContent.trim())&&!e.disabled);if(!el)return null;el.scrollIntoView({block:'center'});const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
   if(!at)return false;
   await cdp.send('Page.bringToFront',{},sessions[name]);await sleep(300);
   const again=await evaluate(name,`(()=>{const want=${wantJson};const el=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>want.includes(e.textContent.trim())&&!e.disabled);if(!el)return null;el.scrollIntoView({block:'center'});const r=el.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth?{x:r.x+r.width/2,y:r.y+r.height/2}:null;})()`);
   if(!again)return false; // not in view yet; the caller tries again
   Object.assign(at,again);
   await cdp.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:at.x,y:at.y},sessions[name]);
   for(const type of ['mousePressed','mouseReleased'])await cdp.send('Input.dispatchMouseEvent',{type,x:at.x,y:at.y,button:'left',clickCount:1},sessions[name]);
   return true;
  };
  // Read through the service worker: a background wallet tab may be throttled.
  const state=async()=>(lastState=(await evaluate('worker',`chrome.storage.local.get(${JSON.stringify(STATE_KEY)})`))?.[STATE_KEY]);

  const askQuestion=async()=>{
   await until('the chat composer to accept text',()=>evaluate('wallet',`(()=>{const el=document.querySelector('.chat-compose textarea');if(!el||el.disabled)return false;el.focus();return true;})()`));
   await cdp.send('Input.insertText',{text:QUESTION},sessions.wallet);
   await cdp.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'},sessions.wallet);
   await cdp.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13},sessions.wallet);
   note('asked the assistant a question');
  };
  const answerShown=()=>until('the scripted answer in the chat',async()=>{
   const t=await pageText('wallet');
   const failed=['这次没有完成，AI 服务可能暂时不可用。可以重试；你的钱包没有被修改。','这次没有答完，是助手出了错。可以重试；你的钱包没有被修改。','聊天助手已在设置里关闭，钱包其他功能不受影响。','已达到托管服务的用量上限，请稍后再试。','今天从这个网络使用托管服务的次数已到上限，请明天再试。'].find(zh=>JSON.parse(words(zh)).some(w=>t.includes(w)));
   if(failed)throw new StepError('the chat failed instead of answering: '+failed);
   return t.includes(ANSWER_MARK);
  },STEP_MS*2);

  // 1. Empty wallet.
  const shows=async(name,zh)=>{const t=await pageText(name);return JSON.parse(words(zh)).some(w=>t.includes(w));};
  await until('the empty-wallet welcome',()=>shows('wallet','欢迎，这是你的新钱包'));
  const initial=await state();
  if(initial?.discoveredCards?.length||Object.keys(initial?.records||{}).length)throw new StepError('a clean install must start with an empty wallet');
  note('empty wallet shown');

  // 2. Connect the synthetic bank.
  await until('the first-bank button',()=>clickText('wallet','button','连接第一家银行'));
  await until('the connections page',async()=>(await evaluate('wallet','location.hash'))==='#connections');
  await until('the Chase connect button',()=>evaluate('wallet',`(()=>{const want=${words('连接银行')};const card=[...document.querySelectorAll('.account-connection')].find(c=>c.querySelector('.ant-card-head')?.textContent.includes('Chase'));const b=card&&[...card.querySelectorAll('button')].find(b=>want.includes(b.textContent.trim()));if(!b)return false;b.click();return true;})()`));
  note('asked the extension to connect Chase');

  // 3. The extension opens the bank, which asks for a sign-in; the wallet shows needs-login.
  const bankTarget=await until('the bank tab',async()=>(await cdp.send('Target.getTargets')).targetInfos.find(t=>t.type==='page'&&new URL(t.url||'about:blank').hostname===BANK_HOST));
  await attach('bank',bankTarget.targetId);
  await until('the synthetic sign-in page',()=>evaluate('bank','!!document.getElementById("sign-in")'));
  await until('needs-login in the extension state',async()=>{const j=(await state())?.run?.jobs?.find(j=>j.bank==='Chase');if(j&&!['queued','opening','navigating','capturing','needs_login'].includes(j.status))throw new StepError(`the run ended as ${j.status} before sign-in: ${JSON.stringify(j.diagnostic||null)}`);return j?.status==='needs_login';});
  await until('needs-login on the wallet page',()=>shows('wallet','需要登录银行'));
  await until('the reading guide on the bank page',()=>evaluate('bank','!!document.getElementById("cardybara-bank-guide")'));
  note('needs-login shown on the wallet and the guide on the bank page');

  // 4. Sign in on the fake page; the guide reads without another click.
  await evaluate('bank','document.getElementById("sign-in").click()');
  note('signed in on the synthetic page');
  const done=await until('the reading to finish',async()=>{const s=await state();return s?.run?.status&&s.run.status!=='running'&&s.run.jobs?.find(j=>j.bank==='Chase')?.status!=='needs_login'?s:null;},STEP_MS*2);
  const job=done.run.jobs.find(j=>j.bank==='Chase');
  note('run',done.run.status,'job',job.status);

  // 5. Fields come back; missing values stay unknown.
  const byTail=Object.fromEntries((done.discoveredCards||[]).map(c=>[c.tail,c]));
  const record=tail=>done.records?.Chase?.[byTail[tail]?.id]||{};
  const value=(tail,key)=>record(tail)[key]?.value;
  const problems=[];
  const expect=(label,got,want)=>{if(JSON.stringify(got)!==JSON.stringify(want))problems.push(`${label}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);};
  expect('job status',job.status,'updated');
  expect('discovered cards',Object.keys(byTail).sort(),['1234','5678']);
  expect('1234 balance',value('1234','balance'),1234.56);
  expect('1234 statement',value('1234','statement'),321);
  expect('1234 minimum',value('1234','minimum'),35);
  expect('5678 balance',value('5678','balance'),67.89);
  expect('5678 statement',value('5678','statement'),0);
  // The synthetic page shows no minimum for this card: it stays unknown, never zero. (Due dates are
  // billing items, not record fields, and the overview read does not cover them.)
  if(record('5678').minimum!==undefined)problems.push(`5678 minimum must stay unknown, got ${JSON.stringify(record('5678').minimum)}`);
  if(problems.length)throw new StepError('read-back mismatch:\n  '+problems.join('\n  ')+'\nrecords: '+JSON.stringify(done.records?.Chase));

  // The wallet page shows what was read.
  await evaluate('wallet','location.hash="wallet"');
  await until('the read balance on the wallet page',async()=>(await pageText('wallet')).includes('1,234.56'));
  note('fields written back; missing values left unknown');
  if(!bank.requests.length)throw new StepError('the synthetic bank was never contacted');
  note('PASS: packaged extension installs, connects a synthetic bank, signs in and reads back'+(upgradeFrom?' (previous package)':''));

  // A caller's own scenario on top of the main path (tests/extension-sync.test.mjs), with what it needs to drive the extension.
  if(afterMain)await afterMain({id,cdp,evaluate,attach,sessions,words,until,pageText,state,bank,note,StepError,walletUrl});

  if(restart||upgradeFrom){
   const across=upgradeFrom?'an upgrade':'a browser restart';
   // 6. Close Chrome and start it again on the same profile. The extension stays installed and
   // what it read is still there; nothing is re-read to get it back.
   const readBefore=JSON.stringify(done.records?.Chase);
   const served=bank.requests.length;
   if(upgradeFrom){
    // The previous package's storage as an older build with its own model key left it (#1146). Read back just
    // before closing, so the checks after the update cannot pass because nothing was there to retire.
    await evaluate('wallet',`chrome.storage.local.set(${JSON.stringify(OWN_KEY_SEED)}).then(()=>true)`);
    await sleep(500);
    const seeded=await evaluate('wallet',`chrome.storage.local.get(${JSON.stringify(Object.keys(OWN_KEY_SEED))})`);
    if(seeded?.['cardybara-model-key']?.key!==OLD_OWN_KEY||seeded['cardybara-dev-own-key']!==true||seeded['cardybara-parser-settings']?.cloudConsent!==true)throw new StepError('the synthetic own key was gone before the update');
    note('seeded the previous package with a synthetic own model key, the developer flag and the parser consent');
   }
   if(handover){
    await handOver({cdp,evaluate,attach,sessions,until,words,state,note,StepError},{id,step:handOverStep});
    await sleep(2000); // let the PWA's storage reach the disk before Chrome closes
   }
   const exited=new Promise(r=>browser.child.once('exit',r));
   await cdp.send('Browser.close').catch(()=>{});
   let timer;await Promise.race([exited,new Promise(r=>{timer=setTimeout(r,STEP_MS);})]);clearTimeout(timer);
   if(browser.child.exitCode===null&&browser.child.signalCode===null)throw new StepError('Chrome did not exit on Browser.close');
   note('chrome closed; starting it again on the same profile');
   if(beforeRestart){await beforeRestart(profile);note('negative control: profile deliberately changed while Chrome was closed');}
   // Upgrade: the tested package replaces the previous one in place, as an update of the same extension.
   if(upgradeFrom&&swap){await rm(ext,{recursive:true,force:true});await cp(next,ext,{recursive:true});note('tested package copied over the previous one');}
   // Installing the same directory again keeps the previous package's cached worker script, so the new files are
   // served but the old worker still runs (#1146). A real update registers the worker again: drop the cache. The
   // extension's storage is elsewhere in the profile and is kept.
   if(upgradeFrom)await rm(join(profile,'Default','Service Worker'),{recursive:true,force:true});
   for(const k of Object.keys(sessions))delete sessions[k];lastState=null;
   await start({again:true});
   // An extension installed over the debugging pipe lasts for that browser session only, so the
   // harness installs the same unpacked directory again. Chrome derives an unpacked extension's id
   // from its path, so this must be the same extension with the profile's storage, not a new one.
   const {id:againId}=await cdp.send('Extensions.loadUnpacked',{path:ext}).catch(e=>{throw new StepError('extension did not load after a restart: '+e.message);});
   if(keyTransition){
    // The previous package had no key, so its id came from its path; the tested package's id must come from its key.
    const wantId=idFromKey(nextKey),releaseId=connectorId({});
    if(againId!==wantId)throw new StepError(`the tested package came back as ${againId}, not the id its manifest key gives (${wantId})`);
    if(againId!==releaseId)throw new StepError(`the tested package's id ${againId} is not the connector id in release.json (${releaseId}) that the PWA talks to`);
    if(againId===id)throw new StepError('the extension id did not change, so this was not a key transition');
    note(`PASS: the id changed from ${id} to ${againId}, the one the manifest key and release.json give`);
    if(!handover)throw new StepError(NO_HANDOVER);
    await until('the new install\'s service worker',async()=>{await attachWorker(againId);return evaluate('worker','!!globalThis.chrome?.storage?.local');});
    await checkAfterReplacement({cdp,evaluate,attach,sessions,until,words,state,note,StepError});
    note('PASS: the wallet was handed to the PWA before the replacement, and the PWA still holds it under the new extension id');
    return;
   }
   if(againId!==id)throw new StepError(`the extension came back as ${againId}, not ${id}`);
   const recordsKept=async()=>{
    const kept=await state();
    if(JSON.stringify(kept?.records?.Chase)!==readBefore)throw new StepError(`records changed across ${across}: `+JSON.stringify(kept?.records?.Chase));
    const keptTails=(kept?.discoveredCards||[]).map(c=>c.tail).sort();
    if(JSON.stringify(keptTails)!==JSON.stringify(['1234','5678']))throw new StepError(`discovered cards changed across ${across}: `+JSON.stringify(keptTails));
   };
   const openWallet=async()=>{
    const {targetId}=await cdp.send('Target.createTarget',{url:walletUrl});
    await attach('wallet',targetId).catch(e=>{throw new StepError('the extension is gone after a restart: '+e.message);});
    await until('the wallet page after a restart',async()=>(await evaluate('wallet','location.protocol'))==='chrome-extension:'&&!!(await pageText('wallet')).trim()).catch(async e=>{
     note('targets after restart:',JSON.stringify((await cdp.send('Target.getTargets')).targetInfos.map(t=>[t.type,t.url])));
     note('wallet page:',await evaluate('wallet','location.href+" | "+document.body?.innerText.slice(0,200)').catch(x=>x.message));
     throw e;});
    return targetId;
   };
   if(upgradeFrom){
    // Everything the update itself must do is checked from the service worker, with no wallet page open: a wallet
    // that reads the model setting would retire an own key too, and hide a worker that does not.
    // A worker target can show up before its script has the extension APIs, so wait for them.
    await until('the service worker after the upgrade',async()=>{await attachWorker();return evaluate('worker','!!globalThis.chrome?.storage?.local');});
    // The extension must now serve the tested package's files, not the previous ones.
    const m=JSON.parse(await readFile(join(next,'manifest.json'),'utf8'));
    for(const file of ['manifest.json','index.html',m.background.service_worker]){
     const want=createHash('sha256').update(await readFile(join(next,file))).digest('hex');
     const got=await evaluate('worker',`fetch(chrome.runtime.getURL(${JSON.stringify(file)})).then(r=>r.arrayBuffer()).then(b=>crypto.subtle.digest('SHA-256',b)).then(d=>[...new Uint8Array(d)].map(x=>x.toString(16).padStart(2,'0')).join(''))`);
     if(got!==want)throw new StepError(`after the upgrade the extension still runs the previous package (${file} differs from the tested one)`);
    }
    await checkRunningWorker({cdp,sessions,id,dir:next,main:m.background.service_worker});
    note('the extension now serves and runs the tested package',m.version_name||m.version);
    await recordsKept();
    await checkOwnKeyRetired({evaluate});
    // The chat turn below goes to the gateway; it must be up before a wallet page asks whether the service is ready.
    await bank.startGateway({origin:`chrome-extension://${id}`,dailyRequests:clientDailyRequests});
    const first=await openWallet();
    const notices=()=>evaluate('wallet',`document.querySelectorAll('.assistant-hosted-notice').length`);
    await until('the hosted-service notice on the first wallet open after the upgrade',async()=>await notices()>0);
    await cdp.send('Target.closeTarget',{targetId:first});delete sessions.wallet;
    await openWallet();
    await until('the app on the second wallet open',()=>evaluate('wallet',`!!document.querySelector('.app-layout')`));
    await sleep(2000); // the notice is taken from storage after the app mounts
    if(await notices())throw new StepError('the hosted-service notice showed again on the second wallet open');
    note('the hosted-service notice showed on the first wallet open and not on the second');
   }else{
    // The service worker may sleep until something wakes it; the wallet page does.
    await openWallet();
    await attachWorker();
   }
   await recordsKept();
   await evaluate('wallet','location.hash="wallet"');
   await until(`the read balance on the wallet page after ${across}`,async()=>(await pageText('wallet')).includes('1,234.56'));
   if(await shows('wallet','欢迎，这是你的新钱包'))throw new StepError(`the wallet shows the empty-wallet welcome after ${across}`);
   await sleep(1500); // give a delayed start-up refresh time to show itself
   if(bank.requests.length!==served)throw new StepError(`the bank was contacted again just to show records after ${across}`);
   note(upgradeFrom?'PASS: after an upgrade the same extension runs the tested package with its records kept':'PASS: after a browser restart the same extension comes back with its records kept');
   if(upgradeFrom){
    bank.model.script=scriptedHostedChat;
    await evaluate('wallet','location.hash="advisor"');
    await askQuestion();
    await answerShown();
    const turns=bank.gateway.requests.filter(r=>r.path==='/v1/chat'&&r.method==='POST');
    if(!turns.length)throw new StepError('the chat after the upgrade did not go through the hosted gateway');
    if(turns.some(r=>r.authorization))throw new StepError('a gateway request carried an Authorization header after the upgrade');
    if(bank.model.requests.some(r=>r.via!=='gateway'))throw new StepError('after the upgrade the extension reached the provider directly');
    if([...bank.gateway.requests,...bank.model.requests].some(r=>(r.raw+r.authorization).includes(OLD_OWN_KEY)))throw new StepError('the retired own key was sent after the upgrade');
    if(leakedValue(turns.map(r=>r.raw),READ_VALUES))throw new StepError('a value read from the bank reached the gateway after the upgrade');
    await checkOwnKeyRetired({evaluate});
    note('PASS: after the upgrade the synthetic own key is gone and the chat answers through the hosted gateway');
   }
  }
  // The bank session expires (open bank pages show the sign-in page again) and the user refreshes
  // Chase from the wallet. Returns the state once the new run waits at needs-login with the earlier
  // records unchanged, the wallet shows needs-login and a bank tab shows the sign-in and the guide.
  const refreshExpired=async(readBefore,{requireExpired:mustExpire=requireExpired}={})=>{
   const expired=await expire({cdp,targets:async()=>(await cdp.send('Target.getTargets')).targetInfos.filter(t=>t.type==='page'&&new URL(t.url||'about:blank').hostname===BANK_HOST)});
   note('bank session expired on',String(expired),'open bank page(s)');
   // A new bank tab starts signed out anyway, so without an open page to expire this would not test
   // an expired session at all.
   if(mustExpire&&!expired)throw new StepError('no open bank page to expire; the expired-login check would not test an expired session');
   const runBefore=(await state())?.run?.id??null;
   await evaluate('wallet','location.hash="connections"');
   await until('the Chase refresh button',()=>evaluate('wallet',`(()=>{const want=${words('刷新银行')};const card=[...document.querySelectorAll('.account-connection')].find(c=>c.querySelector('.ant-card-head')?.textContent.includes('Chase'));const b=card&&[...card.querySelectorAll('button')].find(b=>want.includes(b.textContent.trim()));if(!b)return false;b.click();return true;})()`));
   note('asked the extension to refresh Chase');
   // Twice the step time, like the first reading: a session that did not expire is read in full (Chase Offers included, #1479), which takes longer than the 12 s the negative controls use per step, so it must end as updated here, not time out.
   const waiting=await until('needs-login again after the session expired',async()=>{const s=await state();if(!s?.run||(runBefore!==null&&s.run.id===runBefore))return null;const j=s.run.jobs?.find(j=>j.bank==='Chase');if(j&&!['queued','opening','navigating','capturing','needs_login'].includes(j.status))throw new StepError(`the run ended as ${j.status} instead of asking for a sign-in again: ${JSON.stringify(j.diagnostic||null)}`);return j?.status==='needs_login'?s:null;},STEP_MS*2);
   if(JSON.stringify(waiting.records?.Chase)!==readBefore)throw new StepError('records changed while waiting for a sign-in after the session expired: '+JSON.stringify(waiting.records?.Chase));
   await until('needs-login on the wallet page again',()=>shows('wallet','需要登录银行'));
   const signIn=await until('the sign-in page on a bank tab',async()=>{for(const t of (await cdp.send('Target.getTargets')).targetInfos.filter(t=>t.type==='page'&&new URL(t.url||'about:blank').hostname===BANK_HOST)){await attach('bank',t.targetId);if(await evaluate('bank','!!document.getElementById("sign-in")'))return t;}return null;});
   await until('the reading guide on the bank page again',()=>evaluate('bank','!!document.getElementById("cardybara-bank-guide")'));
   return {waiting,signIn};
  };
  if(expiredLogin){
   // 7. The bank session expires and the user refreshes the bank from the wallet. The run must stop
   // at needs-login, keep what it read before (never cleared or zeroed while waiting), and read
   // again once the user signs in.
   const readBefore=JSON.stringify((await state())?.records?.Chase);
   const {waiting,signIn}=await refreshExpired(readBefore);
   // Still kept just before the sign-in, and still shown on the wallet.
   if(JSON.stringify((await state())?.records?.Chase)!==readBefore)throw new StepError('records changed while waiting for a sign-in after the session expired: '+JSON.stringify(lastState?.records?.Chase));
   await evaluate('wallet','location.hash="wallet"');
   await until('the earlier balance on the wallet page while waiting for a sign-in',async()=>(await pageText('wallet')).includes('1,234.56'));
   note('needs-login shown again with the earlier records kept; signing in on',signIn.targetId);
   await evaluate('bank','document.getElementById("sign-in").click()');
   const again=await until('the second reading to finish',async()=>{const s=await state();return s?.run?.status&&s.run.status!=='running'&&s.run.jobs?.find(j=>j.bank==='Chase')?.status!=='needs_login'?s:null;},STEP_MS*2);
   if(again.run.id!==waiting.run.id)throw new StepError('a different run finished after signing in again');
   // The synthetic page gives the same values again, so a fresh capture time is what shows the
   // fields were read again rather than left over.
   const capturedAt=r=>Math.max(...Object.values(r||{}).flatMap(f=>Object.values(f||{}).map(v=>Date.parse(v?.capturedAt)||0)));
   if(!(capturedAt(again.records?.Chase)>capturedAt(JSON.parse(readBefore))))throw new StepError('the fields were not read again after signing in');
   const job2=again.run.jobs.find(j=>j.bank==='Chase');
   if(job2.status!=='updated')throw new StepError(`the read after signing in again ended as ${job2.status}: ${JSON.stringify(job2.diagnostic||null)}`);
   const values=r=>JSON.stringify(Object.fromEntries(Object.entries(r||{}).map(([id,f])=>[id,Object.fromEntries(Object.entries(f||{}).map(([k,v])=>[k,v?.value]))])));
   if(values(again.records?.Chase)!==values(JSON.parse(readBefore)))throw new StepError('values differ after signing in again: '+JSON.stringify(again.records?.Chase));
   await evaluate('wallet','location.hash="wallet"');
   await until('the read balance on the wallet page after signing in again',async()=>(await pageText('wallet')).includes('1,234.56'));
   note('PASS: an expired bank session asks for a sign-in again, keeps the records and reads again');
  }
  if(cancel){
   // 8a. Stop from the wallet while the bank page is still loading. The run and its job must end
   // cancelled with the earlier records kept and shown, and the page finishing its load afterwards
   // must not be read.
   const readBefore=JSON.stringify((await state())?.records?.Chase);
   const runBefore=(await state())?.run?.id??null;
   // Close the signed-in bank tab: an open bank page is read in place, with nothing left to load.
   for(const t of (await cdp.send('Target.getTargets')).targetInfos.filter(t=>t.type==='page'&&new URL(t.url||'about:blank').hostname===BANK_HOST))await cdp.send('Target.closeTarget',{targetId:t.targetId});
   delete sessions.bank;
   bank.hold();
   await evaluate('wallet','location.hash="wallet"');
   await until('the refresh-all button',()=>clickText('wallet','button','刷新全部银行'));
   note('asked the extension to refresh all banks; the synthetic bank holds its pages');
   const loading=await until('the refresh to be under way',async()=>{const s=await state();if(!s?.run||s.run.id===runBefore)return null;const j=s.run.jobs?.find(j=>j.bank==='Chase');if(j&&!['queued','opening','navigating'].includes(j.status))throw new StepError(`the job reached ${j.status} while the bank page was still loading`);return s.run.status==='running'&&j?s:null;});
   // Stop only once the bank page is really loading: stopping before the page is requested would test
   // a different moment, and a page requested only after the stop would go unnoticed.
   await until('a bank page held while loading',()=>bank.heldCount()>0);
   await stop({clickText:()=>clickText('wallet','button','停止本轮刷新'),until});
   note('asked the extension to stop this refresh');
   const cancelled=async(runId,what)=>until(what,async()=>{const s=await state();if(s?.run?.id!==runId)throw new StepError('a different run replaced the one being stopped: '+JSON.stringify(s?.run?.id));const j=s.run.jobs?.find(j=>j.bank==='Chase');if(j&&!['queued','opening','navigating','capturing','needs_login','cancelled'].includes(j.status))throw new StepError(`the job ended as ${j.status} instead of cancelled: ${JSON.stringify(j.diagnostic||null)}`);return j?.status==='cancelled'&&s.run.status!=='running'?s:null;});
   const stopped=await cancelled(loading.run.id,'the run to be cancelled');
   if(stopped.run.status!=='cancelled')throw new StepError(`the stopped run ended as ${stopped.run.status}, not cancelled`);
   if(JSON.stringify(stopped.records?.Chase)!==readBefore)throw new StepError('records changed when the refresh was stopped: '+JSON.stringify(stopped.records?.Chase));
   await until('the stop button to turn back into refresh',()=>shows('wallet','刷新全部银行'));
   await until('the earlier balance on the wallet page after stopping',async()=>(await pageText('wallet')).includes('1,234.56'));
   const released=bank.release();
   note('run and job cancelled with the records kept; released',String(released),'held bank page(s)');
   // The released page is a new tab and shows the synthetic sign-in, so nothing could be read from it;
   // what this checks is that the stopped job does not come back to life once its page loads.
   await sleep(Math.min(5000,STEP_MS/2));
   const settled=await state();
   if(settled?.run?.id!==loading.run.id||settled.run.status!=='cancelled'||settled.run.jobs.find(j=>j.bank==='Chase')?.status!=='cancelled')throw new StepError('the stopped refresh did not stay cancelled after the bank page loaded: '+JSON.stringify({id:settled?.run?.id,status:settled?.run?.status,jobs:settled?.run?.jobs?.map(j=>[j.bank,j.status])}));
   if(JSON.stringify(settled.records?.Chase)!==readBefore)throw new StepError('fields were read after the refresh was stopped: '+JSON.stringify(settled.records?.Chase));
   note('PASS: a refresh stopped from the wallet ends cancelled and keeps the records');

   // 8b. A refresh waits at needs-login (the run itself is done; only the bank page's guide can
   // still read). The open bank tab from 8a never signed in, so this needs-login does not depend on
   // an expired session. and the user presses 停止 on the guide. The job must end cancelled with the records
   // kept, and signing in afterwards must not read anything.
   const {waiting,signIn}=await refreshExpired(readBefore,{requireExpired:false});
   await stopGuide({cdp,session:sessions.bank,until});
   note('pressed stop on the reading guide');
   const guideStopped=await cancelled(waiting.run.id,'the job to be cancelled from the guide');
   if(JSON.stringify(guideStopped.records?.Chase)!==readBefore)throw new StepError('records changed when the guide was stopped: '+JSON.stringify(guideStopped.records?.Chase));
   await until('cancelled on the wallet page',()=>shows('wallet','已取消'));
   const served=bank.requests.length;
   note('job cancelled from the guide; signing in on',signIn.targetId,'after the stop');
   await evaluate('bank','document.getElementById("sign-in").click()');
   await sleep(Math.min(5000,STEP_MS/2));
   const after=await state();
   if(after?.run?.id!==waiting.run.id||after.run.jobs.find(j=>j.bank==='Chase')?.status!=='cancelled')throw new StepError('signing in after the stop started or resumed a reading: '+JSON.stringify({id:after?.run?.id,status:after?.run?.status,jobs:after?.run?.jobs?.map(j=>[j.bank,j.status])}));
   if(JSON.stringify(after.records?.Chase)!==readBefore)throw new StepError('fields were read after the guide was stopped: '+JSON.stringify(after.records?.Chase));
   // Signing in re-renders the synthetic page in place, so a stopped reading makes no request at all.
   if(bank.requests.length!==served)throw new StepError(`the bank was contacted ${bank.requests.length-served} times after the stop`);
   note('PASS: a reading stopped on the guide stays cancelled and does not read after a sign-in');

   // 8c. Another refresh waits at needs-login, and this time the user stops it from the wallet header
   // instead of the guide (stl00/Cardybara#166). The header must offer 停止本轮刷新 while the run waits,
   // and the job must end cancelled as the guide's stop leaves it, with nothing read after a sign-in.
   const {waiting:waiting2,signIn:signIn2}=await refreshExpired(readBefore);
   await stopWaiting({clickText:()=>clickText('wallet','button','停止本轮刷新'),until});
   note('asked the extension to stop the refresh waiting at needs-login from the wallet');
   const walletStopped=await cancelled(waiting2.run.id,'the job to be cancelled from the wallet');
   if(walletStopped.run.status!=='cancelled')throw new StepError(`the run stopped from the wallet ended as ${walletStopped.run.status}, not cancelled`);
   if(JSON.stringify(walletStopped.records?.Chase)!==readBefore)throw new StepError('records changed when the waiting refresh was stopped: '+JSON.stringify(walletStopped.records?.Chase));
   await until('the stop button to turn back into refresh after a waiting stop',()=>shows('wallet','刷新全部银行'));
   const served2=bank.requests.length;
   await evaluate('bank','document.getElementById("sign-in").click()');
   note('signed in on',signIn2.targetId,'after the wallet stop');
   await sleep(Math.min(5000,STEP_MS/2));
   const after2=await state();
   if(after2?.run?.id!==waiting2.run.id||after2.run.status!=='cancelled'||after2.run.jobs.find(j=>j.bank==='Chase')?.status!=='cancelled')throw new StepError('signing in after the wallet stop started or resumed a reading: '+JSON.stringify({id:after2?.run?.id,status:after2?.run?.status,jobs:after2?.run?.jobs?.map(j=>[j.bank,j.status])}));
   if(JSON.stringify(after2.records?.Chase)!==readBefore)throw new StepError('fields were read after the wallet stop: '+JSON.stringify(after2.records?.Chase));
   if(bank.requests.length!==served2)throw new StepError(`the bank was contacted ${bank.requests.length-served2} times after the wallet stop`);
   note('PASS: a refresh waiting at needs-login stops from the wallet header and does not read after a sign-in');
  }
  if(chat){
   // 9. The assistant chat UI on the packaged extension with a scripted model, through the hosted gateway (the own
   // key was retired, #1130). Nothing to set up; settings show the hosted service ready with no code field, and the extension holds
   // no permission for the gateway host (plain CORS requests). Then the user asks a question; the answer comes from
   // the scripted provider through the packaged client, and with --hosted through the gateway.
   bank.model.script=chatScript;
   const host=hosted?GATEWAY_HOST:MODEL_HOST;
   if(hosted)await bank.startGateway({origin:`chrome-extension://${id}`,dailyRequests:clientDailyRequests});
   const access={cdp,id,attach,evaluate,sessions};
   if(hosted){
    await evaluate('wallet','location.hash="wallet"');await sleep(200);
    await evaluate('wallet','location.hash="settings"');
    await openAdvanced();
    await until('the hosted service to show ready',async()=>{const t=await pageText('wallet');return JSON.parse(words('已就绪')).some(w=>t.includes(w));});
    const t=await pageText('wallet');
    if(await evaluate('wallet',`${secretFields('粘贴你的 API 密钥','粘贴邀请码')}.length>0`))throw new StepError('the settings page asks for a code or key in hosted mode');
    for(const zh of ['粘贴邀请码','保存邀请码','使用自己的 key','粘贴你的 API 密钥','保存密钥','自动补全银行数据'])if(JSON.parse(words(zh)).some(w=>t.includes(w)))throw new StepError('the beta settings page offers a code or own key: '+zh);
    const stored=await evaluate('worker',`chrome.storage.local.get('cardybara-model-key').then(r=>r['cardybara-model-key']||null)`);
    if(stored?.key)throw new StepError('a credential is stored in hosted mode');
    if(await evaluate('worker',`chrome.permissions.contains({origins:['https://${host}/*']})`))throw new StepError('the extension holds the gateway host permission; hosted mode must work without it');
    note('settings: the hosted service is ready out of the box, no code field, no stored credential, no gateway permission');
   }else{
    // The own-key mode was retired (owner decision 2026-12-13, #1115, #1130): --chat always runs on the hosted gateway.
    throw new StepError('--chat without the hosted gateway is no longer a mode');
   }

   await evaluate('wallet','location.hash="advisor"');
   // Negative controls only: the page's requests to the hosted agent are changed before they leave it.
   if(tamper)await evaluate('wallet',tamperScript(tamper));
   await askQuestion();
   await answerShown()
   // A control that changed nothing proves nothing, whatever the chat then did (stl00/Cardybara#888 added a query).
   .finally(async()=>{if(tamper&&!await evaluate('wallet','window.__e2eTampered||0'))throw new StepError(NEVER_TAMPERED);});
   const chats=bank.model.requests.filter(r=>r.method==='POST');
   if(chats.length!==chatScript.length)throw new StepError(`the chat asked the model ${chats.length} times, the script has ${chatScript.length} steps`);
   for(const r of bank.model.requests){
    if(r.authorization!=='Bearer '+(hosted?GATEWAY_PROVIDER_KEY:chatKey))throw new StepError(`a provider request did not carry the ${hosted?'gateway\'s own key':'saved key'}`);
    if(hosted&&r.via!=='gateway')throw new StepError('in hosted mode the extension reached the provider directly');
    for(const v of READ_VALUES)if(r.raw.includes(v))throw new StepError(`a value read from the bank (${v}) reached the model`);
   }
   if(hosted){
    // The chat runs on the hosted agent, which calls the provider itself; nothing goes to the single-completion proxy.
    if(bank.gateway.requests.some(r=>r.path==='/v1/chat/completions'))throw new StepError('the hosted chat used the completion proxy instead of the agent');
    if(chats.some(r=>r.body?.stream!==true))throw new StepError('the hosted agent did not stream its model calls');
    for(const r of bank.gateway.requests.filter(r=>r.method==='POST')){
     if(r.authorization)throw new StepError('a gateway request carried an Authorization header; the hosted service needs no credential');
     if(r.origin!==`chrome-extension://${id}`)throw new StepError('a gateway request came without the extension origin: '+r.origin);
     const value=leakedValue([r.raw],READ_VALUES),tail=leakedValue([r.raw],READ_TAILS);
     if(value)throw new StepError(`a value read from the bank (${value}) reached the gateway`);
     if(tail)throw new StepError(`a card tail read from the bank (${tail}) reached the gateway`);
    }
    // The hosted agent (stl00/Cardybara#210): the question, then one continuation carrying only the result of the
    // wallet tool the agent asked for. Nothing else from the wallet travels: no other result, field or round.
    const turns=bank.gateway.requests.filter(r=>r.path==='/v1/chat'&&r.method==='POST').map(r=>JSON.parse(r.raw));
    if(turns.length!==2)throw new StepError(`the chat made ${turns.length} requests to the hosted agent, expected the question and one tool continuation`);
    const allowed=['question','history','memory','summary'];
    if(Object.keys(turns[0]).sort().join()!==allowed.sort().join())throw new StepError('the first hosted request carries more than the question, history, memory and summary: '+Object.keys(turns[0]).join());
    if(Object.keys(turns[1]).sort().join()!==[...allowed,'rounds','turn'].sort().join())throw new StepError('the continuation carries more than the turn and its rounds: '+Object.keys(turns[1]).join());
    const results=turns[1].rounds.flatMap(r=>Object.keys(r.results));
    if(results.join()!==HOSTED_WALLET_CALL)throw new StepError('the continuation carries tool results beyond the one requested: '+results.join());
    if(turns[0].summary.cards.some(c=>Object.keys(c).sort().join()!=='bank,currency,feeDate,name,productId,region'))throw new StepError('the wallet summary carries a field beyond the held product');
    note('hosted agent: question, then one continuation with only the requested wallet tool result; the summary names products only');
    const logs=bank.gateway.logs.join('\n');
    for(const secret of [GATEWAY_PROVIDER_KEY,QUESTION,ANSWER_MARK])if(logs.includes(secret))throw new StepError('the gateway log carries a body or key');
    if(logs.split('\n').some(l=>{try{const j=JSON.parse(l);return 'code' in j||'client' in j;}catch{return false;}}))throw new StepError('the gateway log carries a client or code id');
    const everything=await evaluate('worker',`chrome.storage.local.get(null).then(r=>JSON.stringify(r))`);
    if(everything.includes(GATEWAY_PROVIDER_KEY))throw new StepError('the gateway\'s provider key reached the extension');
   }
   if(!chats[0].body.messages?.some(m=>m.role==='user'&&m.content.includes(QUESTION)))throw new StepError('the question did not reach the model');
   const listed=chats[1].body.messages.filter(m=>m.role==='tool').map(m=>JSON.parse(m.content)).find(Array.isArray);
   if(!listed?.length)throw new StepError('the list_cards tool result did not reach the model');
   // Card tails are read from the bank too; the projected inventory the model sees must not carry them.
   const inventory=JSON.stringify(listed);
   for(const tail of READ_TAILS)if(inventory.includes(tail))throw new StepError(`a card tail read from the bank (${tail}) reached the model`);
   note('scripted answer shown;',String(chats.length),'model requests,',hosted?'all through the gateway with its own key, no credential from the extension,':'the saved key only,','no read value sent');
   note(`PASS: the assistant chat on the packaged extension answers through a scripted model${hosted?' via the hosted gateway':''}`);

   // 9b. Hide a card (stl00/Cardybara#198): the bank keeps it, but the overview and the assistant act as if it is not held.
   const HIDE_TAIL='1234',walletCardJs=`[...document.querySelectorAll('.wallet-card')].find(c=>c.innerText.includes(${JSON.stringify(HIDE_TAIL)}))`;
   const hiddenEdit=async()=>(JSON.parse(await evaluate('wallet',`localStorage.getItem('cardybara-card-edits-v1')||'[]'`))).find(e=>e.hidden);
   // Hide and unhide sit in the tile's ⋯ menu (#684).
   const toggleHide=async label=>{
    if(!await until(`the menu on the card ending ${HIDE_TAIL}`,()=>evaluate('wallet',`(()=>{const b=${walletCardJs}?.querySelector('.more-menu-trigger');if(!b)return false;b.click();return true;})()`)))throw new StepError('no menu for '+label);
    if(!await until(`the ${label} item on the card ending ${HIDE_TAIL}`,()=>evaluate('wallet',`(()=>{const i=document.querySelector('.ant-dropdown:not(.ant-dropdown-hidden) .ant-dropdown-menu-item[data-menu-id$="-hide"]');if(!i)return false;i.click();return true;})()`)))throw new StepError('no '+label+' item');
   };
   await evaluate('wallet','location.hash="wallet"');
   const hideName=await until('the name of the card ending '+HIDE_TAIL,()=>evaluate('wallet',`${walletCardJs}?.querySelector('.card-title')?.innerText?.trim()||''`));
   await evaluate('wallet','location.hash="overview"');
   await until('the overview to name the card before it is hidden',async()=>(await pageText('wallet')).includes(hideName));
   await evaluate('wallet','location.hash="wallet"');
   await toggleHide('hide');
   const edit=await until('the hidden flag to be stored',hiddenEdit);
   if(!edit?.cardId)throw new StepError('hiding stored no flag');
   await until('the hidden-cards group',async()=>{const t=await pageText('wallet');return JSON.parse(words('已隐藏的卡')).some(w=>t.includes(w));});
   const cardsLeft=await state();
   if(!Object.values(cardsLeft?.records?.Chase||{}).length)throw new StepError('hiding a card cleared what the bank read');
   await evaluate('wallet','location.hash="overview"');
   await until('the overview to leave out the hidden card',async()=>{const t=await pageText('wallet');return JSON.parse(words('信用卡总览')).some(w=>t.includes(w))&&!t.includes(hideName);});
   note('hid',hideName,': the overview leaves it out, the bank records stay');
   // A new chat, so the earlier answer naming every card is not in the history the model sees.
   bank.model.script=[...chatScript,...chatScript];
   const before=bank.model.requests.filter(r=>r.method==='POST').length;
   await evaluate('wallet','location.hash="advisor"');
   await until('the new-chat button',()=>evaluate('wallet',`(()=>{const want=['新对话','New chat','新對話'].map(v=>v.replace(/\\s+/g,''));const b=[...document.querySelectorAll('button')].find(b=>want.includes(b.textContent.replace(/\\s+/g,''))&&!b.disabled);if(!b)return false;b.click();return true;})()`));
   await until('the chat composer to accept text again',()=>evaluate('wallet',`(()=>{const el=document.querySelector('.chat-compose textarea');if(!el||el.disabled)return false;el.focus();return true;})()`));
   await cdp.send('Input.insertText',{text:QUESTION},sessions.wallet);
   await cdp.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'},sessions.wallet);
   await cdp.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13},sessions.wallet);
   await until('the answer after hiding',async()=>bank.model.requests.filter(r=>r.method==='POST').length>=before+scriptedChat.length&&(await pageText('wallet')).includes(ANSWER_MARK),STEP_MS*2);
   if((await pageText('wallet')).includes(hideName))throw new StepError('the chat names the hidden card');
   const afterHide=bank.model.requests.filter(r=>r.method==='POST').slice(before);
   for(const r of afterHide)if(r.raw.includes(hideName))throw new StepError('the hidden card reached the model: '+hideName);
   const heldList=afterHide[1].body.messages.filter(m=>m.role==='tool').map(m=>JSON.parse(m.content)).find(Array.isArray);
   if(!heldList?.length||heldList.length!==listed.length-1)throw new StepError('list_cards after hiding did not drop exactly the hidden card: '+JSON.stringify(heldList));
   note('PASS: the assistant does not see the hidden card');
   // 9c. Unhide: the card comes back everywhere at once.
   await evaluate('wallet','location.hash="wallet"');
   await until('the hidden-cards group to open',()=>evaluate('wallet',`(()=>{if(${walletCardJs})return true;const h=document.querySelector('.hidden-cards .ant-collapse-header');if(h)h.click();return false;})()`));
   await toggleHide('unhide');
   await until('the hidden flag to be cleared',async()=>!(await hiddenEdit()));
   await evaluate('wallet','location.hash="overview"');
   await until('the overview to name the card again',async()=>(await pageText('wallet')).includes(hideName));
   note('PASS: a hidden card is left out of the overview and the assistant, and comes back when unhidden');
  }
  if(citi)await readCiti({cdp,evaluate,attach,sessions,until,pageText,state,bank,note,StepError,words,whileWaiting:citiWhileWaiting,stopGuide:citiStopGuide});
  if(cards)await manageCards({cdp,evaluate,sessions,until,words,pageText,feeDate:cardFeeDate,query:cardQuery});
  return {ok:true};
 }catch(error){
  note('FAIL:',error.message);
  if(lastState)log.push('[state] '+JSON.stringify(lastState));
  if(browser&&sessions.worker)try{const r=await browser.cdp.send('Runtime.evaluate',{expression:`chrome.storage.local.get('cardybara:last-capture-error')`,awaitPromise:true,returnByValue:true},sessions.worker);log.push('[capture-error] '+JSON.stringify(r.result.value));}catch{}
  await mkdir(out,{recursive:true});
  if(browser)for(const [name,session] of Object.entries(sessions)){
   if(name==='worker')continue;
   try{const {data}=await browser.cdp.send('Page.captureScreenshot',{format:'png'},session);await writeFile(join(out,name+'.png'),Buffer.from(data,'base64'));note('screenshot',name+'.png');}catch(e){note('no screenshot for',name,e.message);}
  }
  throw error;
 }finally{
  await mkdir(out,{recursive:true}).catch(()=>{});
  await writeFile(join(out,'e2e.log'),log.join('\n')+'\n').catch(()=>{});
  if(browser){await browser.cdp.send('Browser.close').catch(()=>{});await sleep(300);await stopChrome(browser.child);}
  await bank?.close();
  await rm(work,{recursive:true,force:true,maxRetries:5,retryDelay:200}).catch(()=>{});
 }
}

// Headless Chrome has no way to answer the extension's permission prompt. So the provider host is first
// allowed the way a user can on the extension's details page (Site access: on specific sites, add a site);
// with the host already allowed, the save button's permission request resolves without a prompt. Afterwards
// site access goes back to all sites. The package is unchanged.
async function siteAccess({cdp,id,attach,evaluate,sessions},change){
 const {targetId}=await cdp.send('Target.createTarget',{url:'chrome://extensions/?id='+id});
 try{
  await attach('extensions',targetId);
  await until('the extensions page API',()=>evaluate('extensions','!!globalThis.chrome?.developerPrivate?.addHostPermission'));
  await evaluate('extensions',`(async()=>{const id=${JSON.stringify(id)};${change}})().then(()=>true)`);
  return await evaluate('extensions',`chrome.developerPrivate.getExtensionInfo(${JSON.stringify(id)}).then(i=>i.permissions.runtimeHostPermissions)`);
 }finally{await cdp.send('Target.closeTarget',{targetId}).catch(()=>{});delete sessions.extensions;}
}
async function allowModelHost(ctx,host=MODEL_HOST){
 const access=await siteAccess(ctx,`await chrome.developerPrivate.updateExtensionConfiguration({extensionId:id,hostAccess:'ON_SPECIFIC_SITES'});await chrome.developerPrivate.addHostPermission(id,'https://${host}/*');`);
 if(!access?.hosts?.some(h=>h.granted&&h.host===`https://${host}/*`))throw new StepError('could not allow the model host on the extension details page: '+JSON.stringify(access));
 note('site access: on specific sites, with',host,'added');
}
async function restoreSiteAccess(ctx){
 const access=await siteAccess(ctx,`await chrome.developerPrivate.updateExtensionConfiguration({extensionId:id,hostAccess:'ON_ALL_SITES'});`);
 if(access?.hostAccess!=='ON_ALL_SITES')throw new StepError('site access did not go back to all sites: '+JSON.stringify(access));
 note('site access back to all sites');
}

// The scripted model for --chat: it looks up the held cards, then answers naming them. Each step gets the
// request body the packaged client sent.
const QUESTION='E2E: which cards do I hold?';
const ANSWER_MARK='Synthetic scripted answer';
const toolCall=(id,name,args={})=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
// The hosted agent's script: a public tool (run in the Worker) and a wallet tool (run in the extension) in one round,
// so the turn makes one round trip through the extension, then the answer.
const HOSTED_WALLET_CALL='e2e-2';
export const scriptedHostedChat=[
 ()=>({content:'',tool_calls:[toolCall('e2e-1','list_cards'),toolCall(HOSTED_WALLET_CALL,'query_credits')]}),
 body=>{const cards=body.messages.filter(m=>m.role==='tool').map(m=>JSON.parse(m.content)).find(Array.isArray)||[];return {content:`${ANSWER_MARK}: you hold ${cards.map(c=>c.name).join(' and ')||'no cards'}.`};},
];
export const scriptedChat=[
 ()=>({content:'',tool_calls:[toolCall('e2e-1','list_cards')]}),
 body=>{const cards=body.messages.filter(m=>m.role==='tool').map(m=>JSON.parse(m.content)).find(Array.isArray)||[];return {content:`${ANSWER_MARK}: you hold ${cards.map(c=>c.name).join(' and ')||'no cards'}.`};},
];

// The synthetic bank keeps its sign-in in the tab's sessionStorage. Expiring it signs every open
// bank page out and reloads it, as a bank shows its sign-in page when a session times out. A new
// bank tab starts signed out anyway. Returns how many open bank pages were signed out.
export async function expireBankSession({cdp,targets}){
 let n=0;
 for(const t of await targets()){
  const {sessionId}=await cdp.send('Target.attachToTarget',{targetId:t.targetId,flatten:true});
  await cdp.send('Runtime.evaluate',{expression:'sessionStorage.removeItem("synthetic-signed-in");location.reload();true'},sessionId).catch(()=>{});
  await cdp.send('Target.detachFromTarget',{sessionId}).catch(()=>{});
  n++;
 }
 await sleep(500);
 return n;
}

// The wallet's header button reads 停止本轮刷新 while a refresh is queued or running.
async function stopFromWallet({clickText,until}){await until('the stop-refresh button',clickText);}
// The guide lives in a closed shadow root; the debugging protocol can still reach its stop button.
async function stopFromGuide({cdp,session,until}){
 await until('the stop button on the reading guide',async()=>{
  const {root}=await cdp.send('DOM.getDocument',{depth:-1,pierce:true},session);
  const find=n=>{if((n.attributes||[]).some((a,i)=>i%2===0&&a==='data-stop'))return n;for(const c of [...(n.children||[]),...(n.shadowRoots||[])]){const f=find(c);if(f)return f;}return null;};
  const button=find(root);if(!button)return false;
  const {object}=await cdp.send('DOM.resolveNode',{backendNodeId:button.backendNodeId},session);
  await cdp.send('Runtime.callFunctionOn',{objectId:object.objectId,functionDeclaration:'function(){this.click()}'},session);
  return true;
 });
}

// --- --cards -------------------------------------------------------------------------------
// A catalogue product at the synthetic bank with a credit that resets on the account anniversary, whose
// English name no other product there contains, so typing it in the panel's search puts that product first.
async function anniversaryProduct(){
 const [{benefitProfiles},{cardProducts}]=await Promise.all([import('../src/benefitRules.js'),import('../src/productCatalog.js')]);
 const scoped=cardProducts.filter(p=>p.bank==='Chase'&&p.region==='US'),search=p=>[p.name,...p.aliases].join(' ').toLowerCase();
 for(const product of scoped){
  const profile=benefitProfiles.find(x=>x.productId===product.id);
  if(!profile||profile.coverage==='variant-unconfirmed'||!profile.benefits.some(b=>b.period==='account-anniversary'&&['credit','promo'].includes(b.category)&&b.amount>0&&!b.applicability&&!b.validFrom&&!b.validThrough))continue;
  if(scoped.some(p=>p!==product&&search(p).includes(product.name.toLowerCase())))continue;
  return product;
 }
 throw new StepError('the catalogue has no Chase product with an anniversary credit to test with');
}
// The beta package offers only the banks in release.json ("banks": Chase and Amex US), and its worker refuses to
// connect any other. For --citi the extracted copy's bank list gets Citi US added, the one change; manifest, host
// permissions and code are the package's own. The wallet bundle carries the same list (scripts/build-scope.mjs,
// next to its "cardybara-scope:" marker), so it gets the same addition there; without it the wallet's connections
// page would leave the Citi US connection out (stl00/Cardybara#827). Once release.json offers Citi US this does nothing.
export async function offerCiti(dir){
 const file=join(dir,'build-scope.js'),text=await readFile(file,'utf8');
 const m=/BUILD_BANKS=(null|\[[^\]]*\]);/.exec(text);
 if(!m)throw Error('build-scope.js has no bank list');
 const banks=JSON.parse(m[1]);
 if(banks===null||banks.includes('Citi US')){note('the package already offers Citi US');return;}
 const offered=JSON.stringify([...banks,'Citi US']);
 await writeFile(file,text.replace(m[0],`BUILD_BANKS=${offered};`));
 // The minifier may quote the names with ", ' or ` (it writes [`Chase`,`Amex US`]).
 const marker='cardybara-scope:'+banks.join(','),lists=['"',"'",'`'].map(q=>[banks,[...banks,'Citi US']].map(l=>`[${l.map(b=>q+b+q).join(',')}]`));
 let wallet=0;
 for(const name of (await readdir(dir,{recursive:true})).filter(n=>n.endsWith('.js')&&n!=='build-scope.js')){
  const f=join(dir,name),t=await readFile(f,'utf8');
  if(!t.includes(marker)||!lists.some(([l])=>t.includes(l)))continue;
  await writeFile(f,lists.reduce((t,[l,o])=>t.split(l).join(o),t));wallet++;
 }
 note('the package offers',banks.join(', '),`only: Citi US added to its bank list in the extracted copy${wallet?' and its wallet bundle':' (no wallet bundle carries the list)'} (not run on the shipped scope)`);
}
// --citi: Citi US on the packaged extension (stl00/Cardybara#486). The sign-in page is on www.citi.com and the cards
// are on online.citi.com, both served by the synthetic Citi page. After the Chase main path the user connects Citi US,
// signs in on the synthetic page, and both cards must be found by their account details links and read back.
async function readCiti({cdp,evaluate,attach,sessions,until,pageText,state,bank,note,StepError,words,whileWaiting=null,stopGuide=stopFromGuide}){
 const fail=m=>{throw new StepError('Citi US: '+m);};
 // The manifest the browser loaded, not only the file: both Citi hosts must be granted to the installed extension.
 const hosts=await evaluate('worker','chrome.runtime.getManifest().host_permissions');
 for(const h of CITI_HOSTS)if(!hosts.includes(`https://${h}/*`))fail(`no host permission for https://${h}/* in the installed package`);
 const citiJob=s=>s?.run?.jobs?.find(j=>j.bank==='Citi US');
 // The beta package's wallet does not list Citi US (release.json "banks"), so there is no button to press: the
 // wallet page sends the same message its connect button sends, which the packaged worker validates as usual.
 await evaluate('wallet',`window.postMessage({channel:'cardybara-dashboard',type:'refresh',requestId:crypto.randomUUID(),banks:['Citi US'],cards:[]},location.origin),true`);
 note('asked the extension to connect Citi US');
 const tab=await until('the Citi tab',async()=>(await cdp.send('Target.getTargets')).targetInfos.find(t=>t.type==='page'&&CITI_HOSTS.includes(new URL(t.url||'about:blank').hostname)));
 await attach('citi',tab.targetId);
 await until('the synthetic Citi sign-in page',()=>evaluate('citi','!!document.getElementById("sign-in")'));
 await until('needs-login for Citi US in the extension state',async()=>{const j=citiJob(await state());if(j&&!['queued','opening','navigating','capturing','needs_login'].includes(j.status))fail(`the run ended as ${j.status} before sign-in: ${JSON.stringify(j.diagnostic||null)}`);return j?.status==='needs_login';});
 note('Citi US asks for a sign-in');
 // stl00/Cardybara#867: the guide is on the www.citi.com sign-in page and shows the needs-login phase.
 const host=await evaluate('citi','location.hostname');
 if(host!=='www.citi.com')fail('the sign-in page opened on '+host+', not www.citi.com');
 const signInGuide=await until('the reading guide on www.citi.com',async()=>{const g=await readGuide({cdp,session:sessions.citi});return g&&CITI_LOGIN_PHASES.includes(g.phase)?g:null;});
 note('the reading guide shows',signInGuide.phase,'on www.citi.com');
 await evaluate('citi','document.getElementById("sign-in").click()');
 note('signed in on the synthetic Citi page');
 // The sign-in moves the tab to online.citi.com; the guide must come back there while the cards are read.
 const onlineGuide=await until('the reading guide on online.citi.com',async()=>{
  for(const t of (await citiTabs(cdp)).filter(t=>new URL(t.url).hostname==='online.citi.com')){
   const {sessionId}=await cdp.send('Target.attachToTarget',{targetId:t.targetId,flatten:true});
   try{const g=await readGuide({cdp,session:sessionId});if(g)return g;}finally{await cdp.send('Target.detachFromTarget',{sessionId}).catch(()=>{});}
  }
  return null;
 });
 note('the reading guide is back on online.citi.com, showing',onlineGuide.phase);
 const done=await until('the Citi US reading to finish',async()=>{const s=await state();const j=citiJob(s);return s?.run?.status&&s.run.status!=='running'&&j&&j.status!=='needs_login'?s:null;},STEP_MS*3);
 const job=citiJob(done);
 note('run',done.run.status,'job',job.status);
 // The guide on the same page says so once the read ends (#1596).
 if(['updated','partial'].includes(job.status)){
  const doneGuide=await until('the reading guide to say the read is done',async()=>{
   for(const t of (await citiTabs(cdp)).filter(t=>new URL(t.url).hostname==='online.citi.com')){
    const {sessionId}=await cdp.send('Target.attachToTarget',{targetId:t.targetId,flatten:true});
    try{const g=await readGuide({cdp,session:sessionId});if(g&&/^(?:读完|讀完|All done|Done)/.test(g.phase))return g;}finally{await cdp.send('Target.detachFromTarget',{sessionId}).catch(()=>{});}
   }
   return null;
  });
  note('the reading guide shows',doneGuide.phase);
 }
 const cards=(done.discoveredCards||[]).filter(c=>c.bank==='Citi US'),byTail=Object.fromEntries(cards.map(c=>[c.tail,c]));
 const agent=(done.agentRecords||[]).filter(i=>i.bank==='Citi US');
 const value=(tail,key)=>agent.find(i=>i.cardId===byTail[tail]?.id&&i.kind==='card'&&i.key===key)?.value;
 const billing=(tail,key)=>agent.find(i=>i.cardId===byTail[tail]?.id&&i.kind==='billing'&&i.key===key)?.date;
 const problems=[],expect=(label,got,want)=>{if(JSON.stringify(got)!==JSON.stringify(want))problems.push(`${label}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);};
 expect('job status',job.status,'updated');
 expect('cards found by their details links',Object.keys(byTail).sort(),['2345','6789']);
 // The page cuts long names off ("Name...-tail"); each card is still matched to its own details link.
 expect('2345 name starts',byTail['2345']?.name?.startsWith('Wallaby T'),true);
 expect('6789 name starts',byTail['6789']?.name?.startsWith('Dingo Car'),true);
 for(const [tail,want,day] of [['2345',{balance:1234.56,available:8765.44,creditLimit:10000,statement:321,minimum:35},'2030-12-19'],['6789',{balance:-7.2,available:4932.11,creditLimit:5000,statement:0,minimum:0},'2030-12-20']]){
  for(const [key,v] of Object.entries(want))expect(`${tail} ${key}`,value(tail,key),v);
  expect(`${tail} due date`,billing(tail,'due'),day);
 }
 // The page prints "Statement closing <date>" for each card (stl00/Cardybara#788); a build that drops it must fail.
 for(const [tail,day] of [['2345','2030-11-25'],['6789','2030-11-26']])expect(`${tail} statementDate`,billing(tail,'statementDate'),day);
 // The 6789 card owes nothing: its minimum is the zero the page printed. Rewards are not read for Citi US.
 expect('reward section',job.sections?.reward?.status,'not_collected');
 if(agent.some(i=>i.kind==='reward'))problems.push('no rewards may be recorded for Citi US, got '+JSON.stringify(agent.filter(i=>i.kind==='reward')));
 if(problems.length)fail('read-back mismatch:\n  '+problems.join('\n  ')+'\nrecords: '+JSON.stringify(agent));
 await evaluate('wallet','location.hash="wallet"');
 await until('the Citi US balance on the wallet page',async()=>(await pageText('wallet')).includes('1,234.56'));
 if(!bank.requests.some(r=>r.startsWith('online.citi.com/')))fail('the synthetic Citi page on online.citi.com was never contacted');
 // The 2345 card's details show the statement date row (账单日 · <read date>) with the date the page printed,
 // in whichever of the three languages the wallet is in (stl00/Cardybara#827).
 await until('the Citi card 2345',()=>evaluate('wallet',`(()=>{const el=[...document.querySelectorAll('.wallet-card')].find(c=>c.innerText.includes('2345'));if(!el)return false;el.click();return true;})()`));
 await until('the data source section of the 2345 card details',()=>evaluate('wallet',`(()=>{const d=[...document.querySelectorAll('.ant-drawer-open')].find(d=>d.innerText.includes('2345'));const s=d?.querySelector('.card-section-source');if(!s)return false;if(s.classList.contains('ant-collapse-item-active'))return !!s.querySelector('.ant-collapse-body .ant-descriptions-item');s.querySelector('.ant-collapse-header').click();return false;})()`));
 const rows=await evaluate('wallet',`[...document.querySelectorAll('.ant-drawer-open .card-section-source .ant-descriptions-item')].map(i=>({label:i.querySelector('.ant-descriptions-item-label')?.innerText.trim()||'',value:i.querySelector('.ant-descriptions-item-content')?.innerText.trim()||''}))`);
 const row=citiStatementRow(rows,JSON.parse(words('账单日')).map(w=>w+' · '));
 if(!row)fail('the 2345 card details show no statement date row: '+JSON.stringify(rows.map(r=>r.label)));
 if(row.value!=='2030-11-25')fail(`the 2345 statement date row shows ${JSON.stringify(row.value)}, expected "2030-11-25"`);
 note('the 2345 card details show the statement date row');
 // The Citi connection shows rewards as not collected in this version, for the bank and for each card, rather
 // than leaving them out or showing them as read (stl00/Cardybara#17).
 await evaluate('wallet','location.hash="connections"');
 const tags=await until('the Citi US connection',()=>evaluate('wallet',`(()=>{const c=[...document.querySelectorAll('.account-connection')].find(c=>c.querySelector('.ant-card-head')?.textContent.includes('Citi'));if(!c||!c.querySelector('.bank-card-coverage'))return null;const text=s=>[...c.querySelectorAll(s)].map(t=>t.innerText.trim());return {bank:text('.bank-section-progress .ant-tag'),cards:text('.bank-card-coverage .ant-tag')};})()`));
 const rewardProblem=citiRewardsProblem(tags,{reward:JSON.parse(words('积分')),notCollected:JSON.parse(words('此版本不采集'))});
 if(rewardProblem)fail(rewardProblem);
 note('the Citi US connection shows rewards as not collected in this version');
 note('PASS: packaged extension connects Citi US, signs in on the synthetic page and reads both cards back (balance, statement, statement date, minimum, due date; rewards not collected), shown on the card details and the connection');
 await refreshExpiredCiti({cdp,evaluate,attach,until,state,note,fail,citiJob,firstRun:done.run.id,whileWaiting});
 await stopCitiFromGuide({cdp,evaluate,attach,sessions,until,state,note,fail,citiJob,stopGuide});
}
// The open Citi pages, on either Citi host.
const citiTabs=async cdp=>(await cdp.send('Target.getTargets')).targetInfos.filter(t=>t.type==='page'&&CITI_HOSTS.includes(new URL(t.url||'about:blank').hostname));
// The guide's phase while a Citi job waits for a sign-in: the login form is visible, or the job is at needs-login.
export const CITI_LOGIN_PHASES=['请在这里登录 Citi','請在這裡登入 Citi','Sign in to Citi here'];
// The reading guide's stop button and phase line in a DOM tree read with pierce (the guide's shadow root is closed).
export function findGuide(root){
 const find=(n,attr)=>{if((n.attributes||[]).some((a,i)=>i%2===0&&a===attr))return n;for(const c of [...(n.children||[]),...(n.shadowRoots||[])]){const f=find(c,attr);if(f)return f;}return null;};
 const stop=find(root,'data-stop'),phase=find(root,'data-phase');
 return stop&&phase?{stop,phase}:null;
}
// The reading guide on a page: its phase text, or null when the guide or its stop button is missing.
async function readGuide({cdp,session}){
 const found=findGuide((await cdp.send('DOM.getDocument',{depth:-1,pierce:true},session)).root);
 if(!found)return null;
 const {object}=await cdp.send('DOM.resolveNode',{backendNodeId:found.phase.backendNodeId},session);
 const r=await cdp.send('Runtime.callFunctionOn',{objectId:object.objectId,functionDeclaration:'function(){return this.textContent}',returnByValue:true},session);
 return {phase:r.result.value||''};
}
// stl00/Cardybara#867: a last Citi refresh waits at needs-login after the session lapses again, and the user presses
// 停止 on the Citi guide. The Citi job must end cancelled with every record kept, and signing in afterwards reads nothing.
async function stopCitiFromGuide({cdp,evaluate,attach,sessions,until,state,note,fail,citiJob,stopGuide=stopFromGuide}){
 const first=await state(),kept=citiKept(first),readAt=citiCapturedAt(first);
 const expired=await expireBankSession({cdp,targets:()=>citiTabs(cdp)});
 if(!expired)fail('no open Citi page to expire before the guide stop');
 await evaluate('wallet',`window.postMessage({channel:'cardybara-dashboard',type:'refresh',requestId:crypto.randomUUID(),banks:['Citi US'],cards:[]},location.origin),true`);
 note('asked the extension to refresh Citi US once more, to stop it from the guide');
 const waiting=await until('needs-login for Citi US before the guide stop',async()=>{const s=await state();if(!s?.run||s.run.id===first.run?.id)return null;const j=citiJob(s);if(j&&!['queued','opening','navigating','capturing','needs_login'].includes(j.status))fail(`the run ended as ${j.status} instead of asking for a sign-in: ${JSON.stringify(j.diagnostic||null)}`);return j?.status==='needs_login'?s:null;});
 const tab=await until('the reading guide on a Citi sign-in page',async()=>{for(const t of await citiTabs(cdp)){await attach('citi',t.targetId);if(!await evaluate('citi','!!document.getElementById("sign-in")'))continue;const g=await readGuide({cdp,session:sessions.citi});if(g&&CITI_LOGIN_PHASES.includes(g.phase))return t;}return null;});
 note('the reading guide waits for a sign-in on',new URL(tab.url).hostname);
 await stopGuide({cdp,session:sessions.citi,until});
 note('pressed stop on the Citi reading guide');
 const stopped=await until('the Citi job to be cancelled from the guide',async()=>{const s=await state();if(s?.run?.id!==waiting.run.id)fail('a different run replaced the one being stopped: '+JSON.stringify(s?.run?.id));const j=citiJob(s);if(j&&!['queued','opening','navigating','capturing','needs_login','cancelled'].includes(j.status))fail(`the job ended as ${j.status} instead of cancelled: ${JSON.stringify(j.diagnostic||null)}`);return j?.status==='cancelled'?s:null;});
 if(citiKept(stopped)!==kept)fail('records changed when the Citi guide was stopped:\n  before '+kept+'\n  after  '+citiKept(stopped));
 await evaluate('citi','document.getElementById("sign-in").click()');
 note('signed in on the Citi page after the stop');
 await sleep(Math.min(5000,STEP_MS/2));
 const after=await state();
 if(after?.run?.id!==waiting.run.id||citiJob(after)?.status!=='cancelled')fail('signing in after the guide stop started or resumed a reading: '+JSON.stringify({id:after?.run?.id,status:after?.run?.status,jobs:after?.run?.jobs?.map(j=>[j.bank,j.status])}));
 if(citiKept(after)!==kept||citiCapturedAt(after)!==readAt)fail('Citi fields were read after the guide was stopped:\n  before '+kept+'\n  after  '+citiKept(after));
 note('PASS: the Citi reading guide shows on www.citi.com and online.citi.com, and 停止 on it cancels the Citi job with the records kept and nothing read after a sign-in');
}
// The Citi session lapses after the first read (stl00/Cardybara#866). Every open Citi page, on whichever Citi host it is
// (www or online), is signed out and reloaded, as expireBankSession does for Chase; no redirect between the hosts is
// made up. A second Citi refresh must wait at needs-login with the Citi and Chase records kept byte for byte, and read
// both cards again with the same values once the user signs in on the synthetic page.
async function refreshExpiredCiti({cdp,evaluate,attach,until,state,note,fail,citiJob,firstRun,whileWaiting}){
 const citiPages=async()=>(await cdp.send('Target.getTargets')).targetInfos.filter(t=>t.type==='page'&&CITI_HOSTS.includes(new URL(t.url||'about:blank').hostname));
 const first=await state(),kept=citiKept(first);
 const expired=await expireBankSession({cdp,targets:citiPages});
 note('Citi session expired on',String(expired),'open Citi page(s)');
 // A new Citi tab starts signed out anyway, so without an open page to expire this would not test a lapsed session.
 if(!expired)fail('no open Citi page to expire; the expired-session check would not test a lapsed Citi session');
 await evaluate('wallet',`window.postMessage({channel:'cardybara-dashboard',type:'refresh',requestId:crypto.randomUUID(),banks:['Citi US'],cards:[]},location.origin),true`);
 note('asked the extension to refresh Citi US again');
 const waiting=await until('needs-login for Citi US again after the session expired',async()=>{const s=await state();if(!s?.run||s.run.id===firstRun)return null;const j=citiJob(s);if(j&&!['queued','opening','navigating','capturing','needs_login'].includes(j.status))fail(`the run ended as ${j.status} instead of asking for a sign-in again: ${JSON.stringify(j.diagnostic||null)}`);return j?.status==='needs_login'?s:null;});
 if(whileWaiting){await whileWaiting({evaluate});note('negative control: the stored records were changed while waiting for a sign-in');}
 for(const s of [waiting,await state()]){const now=citiKept(s);if(now!==kept)fail('records changed while waiting for a sign-in after the session expired:\n  before '+kept+'\n  after  '+now);}
 note('Citi US asks for a sign-in again with the Citi and Chase records kept');
 const signIn=await until('the sign-in page on a Citi tab',async()=>{for(const t of await citiPages()){await attach('citi',t.targetId);if(await evaluate('citi','!!document.getElementById("sign-in")'))return t;}return null;});
 note('signing in again on',new URL(signIn.url).hostname);
 await evaluate('citi','document.getElementById("sign-in").click()');
 const again=await until('the second Citi US reading to finish',async()=>{const s=await state();const j=citiJob(s);return s?.run?.status&&s.run.status!=='running'&&j&&j.status!=='needs_login'?s:null;},STEP_MS*3);
 if(again.run.id!==waiting.run.id)fail('a different run finished after signing in again');
 const job=citiJob(again);
 if(job.status!=='updated')fail(`the read after signing in again ended as ${job.status}: ${JSON.stringify(job.diagnostic||null)}`);
 // The synthetic page gives the same values again, so a fresh capture time shows they were read again, not left over.
 if(!(citiCapturedAt(again)>citiCapturedAt(first)))fail('the Citi cards were not read again after signing in');
 const before=citiValues(first),after=citiValues(again);
 if(after!==before)fail('values differ after signing in again:\n  before '+before+'\n  after  '+after);
 note('PASS: a lapsed Citi US session asks for a sign-in again, keeps the Citi and Chase records and reads both cards again with the same values');
}
// What must not change while a Citi refresh waits for a sign-in: the discovered Citi cards, every stored Citi record
// (card fields, due date and statementDate, with their capture times) and the Chase records.
export function citiKept(s){
 const citi=x=>x?.bank==='Citi US';
 return JSON.stringify({cards:(s?.discoveredCards||[]).filter(citi),agent:(s?.agentRecords||[]).filter(citi),records:s?.records?.['Citi US']??null,chase:s?.records?.Chase??null});
}
// The values read for each Citi card, by tail, without capture times: a second read must give these again.
export function citiValues(s){
 const cards=(s?.discoveredCards||[]).filter(c=>c.bank==='Citi US'),tail=Object.fromEntries(cards.map(c=>[c.id,c.tail]));
 const rows=(s?.agentRecords||[]).filter(i=>i.bank==='Citi US').map(i=>[tail[i.cardId]??null,i.kind,i.key,i.value??null,i.date??null]);
 return JSON.stringify({cards:cards.map(c=>[c.tail,c.name]).sort(),values:rows.sort((a,b)=>JSON.stringify(a)<JSON.stringify(b)?-1:1)});
}
// The latest capture time among the stored Citi records.
export const citiCapturedAt=s=>Math.max(0,...(s?.agentRecords||[]).filter(i=>i.bank==='Citi US').map(i=>Date.parse(i.capturedAt)||0));
// The negative control's change to the stored state while a Citi refresh waits for a sign-in: the first Citi card
// record's value is changed. Runs in the extension's worker, so it must not use anything from this module.
export function changeCitiRecord(s){
 const r=(s?.agentRecords||[]).find(i=>i.bank==='Citi US'&&i.kind==='card'&&typeof i.value==='number');
 if(!r)throw Error('no Citi card record to change');
 r.value+=1;
 return s;
}
// The statement date row among a card's readings: its label starts with "账单日 · " in one of the languages.
export const citiStatementRow=(rows,labels)=>rows.find(r=>labels.some(l=>r.label.startsWith(l)))||null;
// The Citi connection's reward tags: the bank's reward section and each of its two cards must say "not collected
// in this version"; a reward tag that is missing, read (✓) or waiting is a problem. Returns the problem or null.
export function citiRewardsProblem({bank=[],cards=[]},{reward,notCollected}){
 const rewardTags=list=>list.filter(t=>reward.some(r=>t.startsWith(r)));
 const notRead=t=>notCollected.some(n=>t.includes(n))&&!t.includes('✓');
 const own=rewardTags(bank),each=rewardTags(cards);
 if(own.length!==1||!notRead(own[0]))return 'the Citi US connection does not show its rewards as not collected: '+JSON.stringify(bank);
 if(each.length!==2||!each.every(notRead))return 'the Citi US cards do not both show rewards as not collected: '+JSON.stringify(cards);
 return null;
}
async function manageCards({cdp,evaluate,sessions,until,words,pageText,feeDate,query}){
 const [{anniversaryPeriod},{walletDay}]=await Promise.all([import('../src/feeDate.js'),import('../src/personalBenefits.js')]);
 const product=await anniversaryProduct(),TAIL='9081';
 const local=key=>evaluate('wallet',`JSON.parse(localStorage.getItem(${JSON.stringify(key)})||'null')`);
 const key=async(key,code,vk)=>{for(const type of ['keyDown','keyUp'])await cdp.send('Input.dispatchKeyEvent',{type,key,code,windowsVirtualKeyCode:vk,...(type==='keyDown'&&key==='Enter'?{text:'\r'}:{})},sessions.wallet);};
 // A closed dialog can linger in a background tab until its animation ends, so the newest match is the live one.
 // Focus a field by selector, select what it holds, and type over it as a user would.
 const type=async(selector,text)=>{
  if(!await until('the field '+selector,()=>evaluate('wallet',`(()=>{const el=[...document.querySelectorAll(${JSON.stringify(selector)})].at(-1);if(!el||el.disabled)return false;el.focus();el.select?.();return document.activeElement===el;})()`)))throw new StepError('no field '+selector);
  await cdp.send('Input.insertText',{text},sessions.wallet);
 };
 const drawerText=()=>evaluate('wallet',`[...document.querySelectorAll('.ant-drawer-open .ant-drawer-body')].map(e=>e.innerText).join(' | ')`);
 const openCard=async tail=>{
  await evaluate('wallet','location.hash="wallet"');
  await until('the card ending '+tail,()=>evaluate('wallet',`(()=>{const el=[...document.querySelectorAll('.wallet-card')].find(c=>c.innerText.includes(${JSON.stringify(tail)}));if(!el)return false;el.click();return true;})()`));
  await until('the details of the card ending '+tail,async()=>(await drawerText()).includes(tail));
 };
 const closeDrawer=async()=>{await until('the back-to-cards button',()=>press('.ant-drawer-open button','返回卡片列表'));await until('the card details to close',async()=>!(await evaluate('wallet',`!!document.querySelector('.ant-drawer-open')`)));};
 // Ant Design spaces out a two-character Chinese button label, so labels are compared without spaces.
 const press=(selector,zh)=>evaluate('wallet',`(()=>{const flat=v=>v.replace(/\\s+/g,'');const want=${words(zh)}.map(flat);const b=[...document.querySelectorAll(${JSON.stringify(selector)})].reverse().find(b=>want.includes(flat(b.textContent))&&!b.disabled&&b.offsetParent);if(!b)return false;b.click();return true;})()`);
 // The drawer keeps everything below the key numbers in collapsed sections (#687); open one before using it.
 const openSection=key=>until('the '+key+' section of the card details',()=>evaluate('wallet',`(()=>{const s=document.querySelector('.ant-drawer-open .card-section-${key}');if(!s)return false;if(s.classList.contains('ant-collapse-item-active'))return !!s.querySelector('.ant-collapse-body');s.querySelector('.ant-collapse-header').click();return false;})()`));
 const modalOk=async zh=>{if(!await until('the '+zh+' button',()=>press('.ant-modal-footer button',zh)))throw new StepError('no '+zh+' button');};
 // The product panel: type in its search box, wait until the wanted tile is the highlighted first match, press Enter.
 const SEARCH='.product-picker-modal .product-picker-search input, .product-picker-modal input.product-picker-search';
 const pick=async(text,id)=>{
  await type(SEARCH,text);
  await until('the product tile for '+id,()=>evaluate('wallet',`(()=>{const tiles=[...document.querySelectorAll('.product-picker-modal .product-tile')];return tiles[0]?.dataset.productId===${JSON.stringify(id)}&&tiles[0].classList.contains('active');})()`));
  await key('Enter','Enter',13);
  await until('the product panel to close',async()=>!(await evaluate('wallet',`[...document.querySelectorAll('.product-picker-modal')].some(m=>m.offsetParent&&!m.closest('.ant-zoom-leave'))`)));
 };

 const day=walletDay();
 // The wallet tab in front, as the user would have it, so dialogs finish opening and closing.
 await cdp.send('Page.bringToFront',{},sessions.wallet);

 // 10a. Add a card by hand: the product from the catalogue panel (with its art), last digits and fee date.
 await evaluate('wallet','location.hash="wallet"');
 await until('the add-card button',()=>press('button','添加卡片'));
 // The panel opens on the bank groups, Chase first.
 await until('the product panel grouped by bank, Chase first',()=>evaluate('wallet',`document.querySelector('.product-picker-modal .product-picker-group')?.dataset.bank==='Chase'`));
 await pick(query??product.name,product.id);
 await until('the chosen product with its art',()=>evaluate('wallet',`(()=>{const c=document.querySelector('.add-card-form .chosen-product');return !!c?.querySelector('img')&&c.innerText.includes(${JSON.stringify(product.name)});})()`));
 await type('.add-card-tail',TAIL);
 await type('.add-card-form .fee-month input',String(feeDate.month));
 await type('.add-card-form .fee-day input',String(feeDate.day));
 await modalOk('保存卡片');
 const added=await until('the manual card to be stored',async()=>(await local('cardybara-wallet-cards-v1'))?.find(c=>c.tail===TAIL));
 if(added.bank!=='Chase'||added.identitySource!=='manual')throw new StepError('the manual card was stored wrongly: '+JSON.stringify(added));
 const choice=(await local('cardybara-card-products-v1'))?.find(c=>c.cardId===added.id);
 if(choice?.productId!==product.id)throw new StepError(`the picked product was not stored for the manual card: ${JSON.stringify(choice)}`);
 const edits=async()=>(await local('cardybara-card-edits-v1'))||[];
 const stored=(await edits()).find(e=>e.cardId===added.id);
 if(JSON.stringify(stored?.feeDate)!==JSON.stringify(feeDate))throw new StepError('the fee date was not stored as entered: '+JSON.stringify(stored));
 note('added a manual card by picking a catalogue product, with a fee date');

 // 10b. Its anniversary credit now has a real cycle from that date, and no fee-date prompt shows.
 const expect=anniversaryPeriod(feeDate,day);
 await openCard(TAIL);
 await openSection('edit');
 await openSection('fee');
 if(await evaluate('wallet',`!!document.querySelector('.ant-drawer-open .fee-date-prompt')`))throw new StepError('the card still asks for its fee date after one was set');
 await until('the card year from the fee date',async()=>{const text=await drawerText();return text.includes(expect.start)&&text.includes(expect.end);});
 await press('.ant-drawer-open button','查看本卡全部');
 await until('an anniversary credit running to the end of the card year',()=>evaluate('wallet',`[...document.querySelectorAll('.ant-drawer-open .credit-row-facts')].some(e=>e.innerText.includes(${JSON.stringify(expect.end)}))`));
 note('the anniversary credit runs',expect.start,'to',expect.end);

 // 10c. Edit it: a new name and another fee date.
 const editCard=async(fill,expected)=>{
  await until('the edit-card button',()=>press('.ant-drawer-open button','编辑卡片信息'));
  await until('the edit-card form',()=>evaluate('wallet',`!!document.querySelector('.card-edit-modal .ant-form')`));
  // Save only once the form shows what was typed. The form can still be initialising when the first keys land and
  // drop them, so type again (bounded) until every field holds its value, then press save.
  const shows=()=>evaluate('wallet',`(()=>{const want=${JSON.stringify(expected)};return Object.entries(want).every(([sel,v])=>{const el=[...document.querySelectorAll(sel)].at(-1);return !!el&&el.value===v;});})()`);
  let typed=false;
  for(let attempt=1;attempt<=3&&!typed;attempt++){
   await fill();
   const until3=Date.now()+3000;
   while(!(typed=await shows())&&Date.now()<until3)await new Promise(r=>setTimeout(r,100));
   if(!typed)note('the edit-card form did not show what was typed, attempt',attempt);
  }
  if(!typed)throw new StepError('the edit-card form never showed what was typed: '+JSON.stringify(expected));
  const closed=async()=>!(await evaluate('wallet',`[...document.querySelectorAll('.card-edit-modal')].some(m=>m.offsetParent&&!m.closest('.ant-zoom-leave'))`));
  if(!await pressUntil({press:()=>press('.ant-modal-footer button','保存'),done:closed,budgetMs:STEP_MS}))throw new StepError('timed out waiting for the edit-card dialog to close after saving');
 };
 const renamed='E2E Synthetic Card',next={month:1,day:31};
 await editCard(async()=>{await type('.card-edit-modal #name',renamed);await type('.card-edit-modal .fee-month input',String(next.month));await type('.card-edit-modal .fee-day input',String(next.day));},{'.card-edit-modal #name':renamed,'.card-edit-modal .fee-month input':String(next.month),'.card-edit-modal .fee-day input':String(next.day)});
 const after=anniversaryPeriod(next,day);
 await until('the edited name and card year',async()=>{const text=await drawerText();return text.includes(renamed)&&text.includes(after.start)&&text.includes(after.end);});
 // A manual card's name is edited in the registry the collector reads; its fee date is the user's overlay.
 const edited=(await edits()).find(e=>e.cardId===added.id),row=(await local('cardybara-wallet-cards-v1'))?.find(c=>c.id===added.id);
 if(row?.name!==renamed||edited?.name||JSON.stringify(edited?.feeDate)!==JSON.stringify(next))throw new StepError('the edit was not stored: '+JSON.stringify({row,edited}));
 note('edited the manual card: name and fee date');
 await closeDrawer();

 // 10d. Correct the name of a card the bank page showed, then reset it to what the bank showed. Its card type is
 // corrected from the same panel, scoped to its bank, and set back to automatic recognition.
 await openCard('1234');
 await openSection('type');
 await openSection('edit');
 const before=new Set(((await local('cardybara-card-products-v1'))||[]).map(c=>c.cardId));
 await until('the change-card-type button',()=>evaluate('wallet',`(()=>{const b=document.querySelector('.ant-drawer-open .card-product-choose');if(!b)return false;b.click();return true;})()`));
 if(!await until('a product panel holding only the card\'s bank',()=>evaluate('wallet',`(()=>{const g=[...document.querySelectorAll('.product-picker-modal .product-picker-group')];return g.length===1&&g[0].dataset.bank==='Chase';})()`)))throw new StepError('no scoped product panel');
 await pick(product.name,product.id);
 const corrected=await until('the corrected card type to be stored',async()=>((await local('cardybara-card-products-v1'))||[]).find(c=>!before.has(c.cardId)));
 if(corrected.productId!==product.id)throw new StepError('the corrected card type was stored wrongly: '+JSON.stringify(corrected));
 await until('the back-to-automatic link',()=>press('.ant-drawer-open button','改回自动识别'));
 await until('the card type choice to be cleared',async()=>!((await local('cardybara-card-products-v1'))||[]).some(c=>c.cardId===corrected.cardId));
 note('corrected a detected card\'s type from the panel and set it back to automatic');
 const bankName=(await evaluate('wallet',`document.querySelector('.ant-drawer-open .card-edit-section .ant-descriptions-item-content')?.innerText||''`)).trim();
 if(!bankName)throw new StepError('the detected card shows no name');
 await editCard(async()=>{await type('.card-edit-modal #name','E2E Corrected Name');},{'.card-edit-modal #name':'E2E Corrected Name'});
 await until('the corrected name labelled as set by the user',async()=>{const text=await drawerText();return text.includes('E2E Corrected Name')&&JSON.parse(words('你设置的')).some(w=>text.includes(w));});
 const detectedId=(await edits()).find(e=>e.name==='E2E Corrected Name')?.cardId;
 if(!detectedId)throw new StepError('the correction on the detected card was not stored');
 await until('the reset link',()=>press('.ant-drawer-open button','恢复银行显示的值'));
 await until('the bank name back after the reset',async()=>{const text=await drawerText();return text.includes(bankName)&&!text.includes('E2E Corrected Name');});
 if((await edits()).some(e=>e.cardId===detectedId))throw new StepError('the reset left the correction stored');
 note('corrected a detected card and reset it to the bank value');
 await closeDrawer();

 // 10e. Remove the manual card: it leaves the wallet with its product choice and edits.
 await openCard(TAIL);
 await until('the card menu',()=>evaluate('wallet',`(()=>{const b=document.querySelector('.ant-drawer-open .ant-drawer-header .more-menu-trigger');if(!b)return false;b.click();return true;})()`));
 await until('the remove menu item',()=>evaluate('wallet',`(()=>{const i=[...document.querySelectorAll('.ant-dropdown-menu-item-danger')].find(i=>i.offsetParent);if(!i)return false;i.click();return true;})()`));
 await until('the closed-card question',()=>press('.remove-card-modal button','仍要移除'));
 await until('the remove confirmation',()=>press('.ant-modal-confirm button','移除'));
 await until('the manual card to leave the wallet',async()=>!(await pageText('wallet')).includes(renamed)&&!(await local('cardybara-wallet-cards-v1'))?.some(c=>c.tail===TAIL));
 if((await edits()).some(e=>e.cardId===added.id))throw new StepError('the removed card left its edits behind');
 if((await local('cardybara-card-products-v1'))?.some(c=>c.cardId===added.id))throw new StepError('the removed card left its product choice behind');
 const removed=await local('cardybara-wallet-removed-v1');
 if(!removed?.some(r=>r.id===added.id))throw new StepError('the removed card was not recorded as removed');
 note('PASS: a manual card is added from the catalogue panel with a fee date, gets an anniversary cycle, is edited and removed; a detected card is corrected and reset, its type from the panel');
}
// Negative controls: each deliberately broken copy of the same package must fail the run, and for
// the expected reason, so a broken environment cannot pass them.
export const BROKEN={
 'no service worker in the manifest':[/missing: background\.service_worker/,async dir=>{const p=join(dir,'manifest.json'),m=JSON.parse(await readFile(p,'utf8'));delete m.background;await writeFile(p,JSON.stringify(m));}],
 'no bank host permission':[/missing: host permission/,async dir=>{const p=join(dir,'manifest.json'),m=JSON.parse(await readFile(p,'utf8'));m.host_permissions=m.host_permissions.filter(h=>!h.includes(BANK_HOST));await writeFile(p,JSON.stringify(m));}],
 'a service worker that does not start':[/service worker|Runtime\.enable: (no answer|Chrome exited)/,async dir=>{const p=join(dir,'manifest.json'),m=JSON.parse(await readFile(p,'utf8'));await writeFile(join(dir,m.background.service_worker),'throw Error("deliberately broken");\n');}],
 'no reading guide on the bank page':[/reading guide/,async dir=>{await writeFile(join(dir,'guide.js'),'');}],
 'a page reader that does nothing':[/run ended as|needs-login|reading to finish|read-back mismatch/,async dir=>{await writeFile(join(dir,'reader.js'),'');}],
};
// With --restart: the profile is changed while Chrome is closed, and the restart check must notice.
export const BROKEN_RESTART={
 'extension storage lost across a restart':[/records changed across a browser restart/,async profile=>{await rm(join(profile,'Default','Local Extension Settings'),{recursive:true,force:true});}],
};
// With --expired-login: the session is not really expired, so no sign-in is asked for; the check
// must notice instead of passing on a run that never met an expired session.
export const BROKEN_EXPIRED_LOGIN={
 'a bank session that did not expire':[/the run ended as updated instead of asking for a sign-in again/,async()=>0],
};
// With --cancel: one stop is never sent, so the refresh carries on; the check must notice instead of
// passing a refresh that was never stopped.
export const BROKEN_CANCEL={
 'a wallet stop that is never sent':[/timed out waiting for the run to be cancelled/,{stop:async()=>{}}],
 'a guide stop that is never sent':[/timed out waiting for the job to be cancelled from the guide/,{stopGuide:async()=>{}}],
 'a wallet stop at needs-login that is never sent':[/timed out waiting for the job to be cancelled from the wallet/,{stopWaiting:async()=>{}}],
};
// With --chat (always through the hosted gateway since #1130): a model that never answers leaves no answer; the check
// must notice.
export const BROKEN_CHAT={
 'a model that never gives the answer':[/the chat failed instead of answering|timed out waiting for the scripted answer/,{chatScript:[()=>({content:'',tool_calls:[toolCall('e2e-1','list_cards')]})]}],
};
// With --chat --hosted: a client over its daily cap cannot finish a chat; the check must notice.
export const BROKEN_HOSTED_CHAT={
 'a client over its daily cap':[/the chat failed instead of answering: 今天从这个网络使用托管服务的次数已到上限/,{clientDailyRequests:1}],
 // Wallet data beyond the requested tool result: the Worker refuses a request with an extra field, and a read value
 // smuggled into a requested result is still caught by the check of every request to the gateway.
 'a wallet field sent beside the question':[/the chat failed instead of answering/,{tamper:"b=>{b.balance='1234.56';}"}],
 'a read value inside a requested tool result':[/a value read from the bank \(1234\.56\) reached the (model|gateway)/,{tamper:"b=>{for(const r of b.rounds||[])for(const id of Object.keys(r.results))r.results[id].leak='1234.56';}"}],
};
// With --cards: a card with a fee date that does not exist is never saved, and a search that finds nothing
// leaves no tile to choose; the check must notice either.
export const BROKEN_CARDS={
 'a fee date that does not exist':[/timed out waiting for the manual card to be stored/,{cardFeeDate:{month:2,day:30}}],
 'a product search that matches nothing':[/timed out waiting for the product tile for /,{cardQuery:'zz no such card zz'}],
};
// The packaged Citi recipe with its "Statement closing" label (page data since #1192) made to match nothing, as if the rule were dropped.
export const CITI_CLOSING_RULE='"closing":"Statement closing"';
export async function dropCitiClosing(dir){
 const hits=[];
 for(const name of (await readdir(dir,{recursive:true})).filter(n=>n.endsWith('.js'))){
  const file=join(dir,name),text=await readFile(file,'utf8');
  if(text.includes(CITI_CLOSING_RULE))hits.push([file,text]);
 }
 if(hits.length!==1)throw Error(`expected the Citi statement closing label in one packaged file, found ${hits.length}`);
 const [file,text]=hits[0];
 await writeFile(file,text.split(CITI_CLOSING_RULE).join('"closing":"Statement closing dropped by the negative control"'));
}
// With --citi: the package has no host permission for the page the cards are on, or its reader drops the
// statement closing date; the check must notice instead of passing on a package that cannot read Citi.
export const BROKEN_CITI={
 // stl00/Cardybara#867: the guide is never shown on online.citi.com, where the cards are read.
 'no reading guide on online.citi.com':[/timed out waiting for the reading guide on online\.citi\.com/,{mutate:dir=>stubGuideOn(dir,'online.citi.com')}],
 // stl00/Cardybara#867: 停止 on the Citi guide is never sent, so the job keeps waiting for a sign-in.
 'a Citi guide stop that is never sent':[/timed out waiting for the Citi job to be cancelled from the guide/,{citiStopGuide:async()=>{}}],
 // stl00/Cardybara#866: a stored Citi record changed while the refresh after a lapsed session waits for a sign-in.
 'a Citi record changed while waiting for a sign-in':[/Citi US: records changed while waiting for a sign-in after the session expired/,{citiWhileWaiting:async({evaluate})=>evaluate('worker',`chrome.storage.local.get(${JSON.stringify(STATE_KEY)}).then(o=>chrome.storage.local.set({${JSON.stringify(STATE_KEY)}:(${changeCitiRecord})(o[${JSON.stringify(STATE_KEY)}])})).then(()=>true)`)}],
 'a reader that drops the Citi statement closing date':[/Citi US: read-back mismatch:\n {2}2345 statementDate: expected "2030-11-25", got undefined\n {2}6789 statementDate: expected "2030-11-26", got undefined\nrecords:/,{mutate:dropCitiClosing}],
 'no online.citi.com host permission':[/Citi US: no host permission for https:\/\/online\.citi\.com/,{mutate:async dir=>{const p=join(dir,'manifest.json'),m=JSON.parse(await readFile(p,'utf8'));m.host_permissions=m.host_permissions.filter(h=>!h.includes('online.citi.com'));await writeFile(p,JSON.stringify(m));}}],
};
// The extracted copy's guide does nothing on one host: it claims the guide is already loaded there, so mount is a no-op.
export const GUIDE_STUB=host=>`if(location.hostname===${JSON.stringify(host)})self.CardyGuide={mount(){},build:'new-user-2'};\n`;
export async function stubGuideOn(dir,host){
 const file=join(dir,'guide.js'),text=await readFile(file,'utf8');
 if(!text.includes("self.CardyGuide?.build==='new-user-2'"))throw Error('the packaged guide no longer checks its build marker; update the stub');
 await writeFile(file,GUIDE_STUB(host)+text);
}
// The extracted copy's worker no longer retires an own key when it starts.
export const RETIRE_CALL='void retireOwnKey().catch(()=>{});';
export async function skipOwnKeyRetirement(dir){
 const m=JSON.parse(await readFile(join(dir,'manifest.json'),'utf8')),file=join(dir,m.background.service_worker),text=await readFile(file,'utf8');
 if(!text.includes(RETIRE_CALL))throw Error('the packaged worker no longer calls retireOwnKey this way; update the control');
 await writeFile(file,text.replace(RETIRE_CALL,''));
}
// With --upgrade-from: the records are lost during the upgrade, the tested package never replaces the
// previous one (made to differ from it so the check can tell), or its worker keeps the own key; the upgrade
// check must notice each.
export const BROKEN_UPGRADE={
 'extension storage lost across an upgrade':[/records changed across an upgrade/,{beforeRestart:async profile=>{await rm(join(profile,'Default','Local Extension Settings'),{recursive:true,force:true});}}],
 'a tested package that never replaces the previous one':[/still runs the previous package/,{swap:false,mutatePrevious:async dir=>{const m=JSON.parse(await readFile(join(dir,'manifest.json'),'utf8')),f=join(dir,m.background.service_worker);await writeFile(f,await readFile(f,'utf8')+'\n// previous package\n');}}],
 'a worker that skips retiring the own key':[/timed out waiting for the synthetic own key to be gone from storage/,{mutate:skipOwnKeyRetirement}],
};
// With --upgrade-from --key-transition: the tested package's key is not the one release.json names (so the id the PWA
// talks to would be wrong). The previous package is made keyless first so the check applies whatever it really was.
const otherKey=()=>generateKeyPairSync('rsa',{modulusLength:2048}).publicKey.export({type:'spki',format:'der'}).toString('base64');
export const BROKEN_TRANSITION={
 'a tested package whose key is not the connector key in release.json':[/is not the connector id in release\.json/,{mutatePrevious:async dir=>{const f=join(dir,'manifest.json'),m=JSON.parse(await readFile(f,'utf8'));delete m.key;await writeFile(f,JSON.stringify(m,null,2));},mutate:async dir=>{const f=join(dir,'manifest.json'),m=JSON.parse(await readFile(f,'utf8'));m.key=otherKey();await writeFile(f,JSON.stringify(m,null,2));}}],
};
async function sameFiles(a,b){
 const list=async(dir,base=dir)=>(await Promise.all((await readdir(dir,{withFileTypes:true})).map(e=>e.isDirectory()?list(join(dir,e.name),base):[join(dir,e.name).slice(base.length+1)]))).flat().sort();
 const [x,y]=[await list(a),await list(b)];
 if(JSON.stringify(x)!==JSON.stringify(y))return false;
 for(const f of x)if(!(await readFile(join(a,f))).equals(await readFile(join(b,f))))return false;
 return true;
}
// With --hand-over: the package is replaced, or the old install removed, without the PWA holding the wallet.
export const BROKEN_HANDOVER={
 'a package replaced without the hand-over':[new RegExp(NOT_CONFIRMED+' \\(PWA cards 0 of 2, confirmed none\\)'),{handOverStep:'skip'}],
 'a PWA that never imports the offered wallet':[new RegExp(NOT_CONFIRMED+' \\(PWA cards 0 of 2, confirmed none\\)'),{handOverStep:'no-import'}],
 'a confirmation with an empty PWA wallet':[new RegExp(NOT_CONFIRMED+' \\(PWA cards 0 of 2, confirmed 2\\)'),{handOverStep:'forged'}],
 'the old install removed before the PWA confirmed':[new RegExp(OLD_INSTALL_GONE),{handOverStep:'remove-first'}],
};
export async function negativeControls(input,{out,restart=false,expiredLogin=false,cancel=false,chat=false,hosted=false,cards=false,citi=false,upgradeFrom=null,keyTransition=false,handOverOnly=false}){
 const escaped=[];
 // With --restart, --expired-login or --cancel only that scenario's controls run; the package controls run
 // in their own step.
 const extended=restart||expiredLogin||cancel||chat||cards||citi||!!upgradeFrom;
 const controls=[...(extended?[]:Object.entries(BROKEN).map(([name,[reason,mutate]])=>[name,reason,{mutate}])),...(restart?Object.entries(BROKEN_RESTART).map(([name,[reason,beforeRestart]])=>[name,reason,{restart:true,beforeRestart}]):[]),...(expiredLogin?Object.entries(BROKEN_EXPIRED_LOGIN).map(([name,[reason,expire]])=>[name,reason,{expiredLogin:true,expire,requireExpired:false}]):[]),...(cancel?Object.entries(BROKEN_CANCEL).map(([name,[reason,broken]])=>[name,reason,{cancel:true,...broken}]):[]),...(chat?Object.entries(hosted?BROKEN_HOSTED_CHAT:BROKEN_CHAT).map(([name,[reason,broken]])=>[name,reason,{chat:true,hosted,...broken}]):[]),...(cards?Object.entries(BROKEN_CARDS).map(([name,[reason,broken]])=>[name,reason,{cards:true,...broken}]):[]),...(citi?Object.entries(BROKEN_CITI).map(([name,[reason,broken]])=>[name,reason,{citi:true,...broken}]):[]),...(upgradeFrom&&handOverOnly?Object.entries(BROKEN_HANDOVER).map(([name,[reason,broken]])=>[name,reason,{upgradeFrom,handOverOnly,...broken}]):[]),...(upgradeFrom&&!handOverOnly&&!keyTransition?Object.entries(BROKEN_UPGRADE).map(([name,[reason,broken]])=>[name,reason,{upgradeFrom,...broken}]):[]),...(upgradeFrom&&!handOverOnly&&keyTransition?Object.entries(BROKEN_TRANSITION).map(([name,[reason,broken]])=>[name,reason,{upgradeFrom,keyTransition,...broken}]):[])];
 for(const [name,reason,options] of controls){
  console.log(`--- negative control: ${name}`);
  const error=await run(input,{out:join(out,name.replace(/\W+/g,'-')),...options,stepMs:12000}).then(()=>null,e=>e);
  const ok=error&&reason.test(error.message);
  if(!ok)escaped.push(name+(error?` (failed for another reason: ${error.message})`:' (passed)'));
  console.log(ok?`ok: the broken package (${name}) failed as expected`:`ESCAPED: ${name}`);
 }
 if(escaped.length)throw Error('E2E did not catch: '+escaped.join(', '));
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const valued=['--out','--upgrade-from'];
 const args=process.argv.slice(2),take=flag=>{const i=args.indexOf(flag);if(i<0)return undefined;if(valued.includes(flag)&&!args[i+1]){console.error(flag+' needs a path');process.exit(2);}return args.splice(i,valued.includes(flag)?2:1).at(-1);};
 const outArg=take('--out'),upgradeFrom=take('--upgrade-from')||null,controls=take('--negative-controls'),restart=!!take('--restart'),expiredLogin=!!take('--expired-login'),cancel=!!take('--cancel'),chat=!!take('--chat'),hosted=!!take('--hosted')||chat,cards=!!take('--cards'),citi=!!take('--citi'),keyTransition=!!take('--key-transition'),handOverOnly=!!take('--hand-over');
 if(!args[0]){console.error('usage: node scripts/e2e-extension.mjs <release-dir-or-zip> [--out <dir>] [--negative-controls] [--restart] [--expired-login] [--cancel] [--chat [--hosted]] [--cards] [--citi] [--upgrade-from <previous-release-dir-or-zip> [--key-transition] [--hand-over]]');process.exit(2);}
 const out=resolve(outArg||join(root,'.debug/e2e'));
 (controls?negativeControls(args[0],{out,restart,expiredLogin,cancel,chat,hosted,cards,citi,upgradeFrom,keyTransition,handOverOnly}):run(args[0],{out,restart,expiredLogin,cancel,chat,hosted,cards,citi,upgradeFrom,keyTransition,handOverOnly})).then(()=>process.exit(0),e=>{console.error(e.message);process.exit(1);});
}
