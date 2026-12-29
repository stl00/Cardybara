// Shows the on-page reading guide (extension-next/guide.js) over a synthetic sign-in page in headless Chrome: no extension
// install, no bank. Run: node scripts/guide-layout.mjs [--shots <dir>]  (prints one JSON line per scenario)
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {mkdtemp,readFile,writeFile,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {findChrome} from './dev-collector/chrome-launcher.mjs';
import {cdpPipe} from './popup-layout.mjs';

const STATES={signin:{status:'needs_login',login:200},confirm:{status:'needs_confirmation'},reading:{status:'capturing',cards:5},done:{status:'updated',received:5,cards:5},partial:{status:'partial'},notfound:{status:'no_data'},moved:{status:'navigation_changed'},slow:{status:'timeout'}};
export const SCENARIOS=[];
for(const lang of ['zh-CN','zh-TW','en-US'])for(const [name,state] of Object.entries(STATES))for(const width of [1280,400])SCENARIOS.push({name:`${name} ${lang} ${width}`,lang,width,height:720,...state});
// A sign-in form at the very bottom, where the bar normally is: the bar goes to the top.
SCENARIOS.push({name:'signin low form',lang:'zh-CN',width:1280,height:720,status:'needs_login',login:640});
// The Log in button under the fields, and a step that asks only for a user name, matter as much as the password field.
SCENARIOS.push({name:'signin low button',lang:'zh-CN',width:1280,height:720,status:'needs_login',login:500,button:618});
SCENARIOS.push({name:'signin user name only',lang:'zh-CN',width:1280,height:720,status:'needs_login',login:500,button:618,field:'text'});
SCENARIOS.push({name:'signin after resize',lang:'zh-CN',width:1280,height:720,status:'needs_login',login:450,button:618,late:true});
// The 15-minute limit passes, then the result arrives.
SCENARIOS.push({name:'done after expiry',lang:'zh-CN',width:1280,height:720,status:'needs_login',expired:true,then:{status:'updated',received:5}});
SCENARIOS.push({name:'reading past the limit',lang:'zh-CN',width:1280,height:720,status:'capturing',expired:true});
SCENARIOS.push({name:'stop while a read starts',lang:'zh-CN',width:1280,height:720,status:'needs_confirmation',clicks:['[data-read]','[data-stop]']});
SCENARIOS.push({name:'reading reduced motion',lang:'zh-CN',width:1280,height:720,status:'capturing',cards:5,reduced:true});
SCENARIOS.push({name:'reading folded',lang:'zh-CN',width:1280,height:720,status:'capturing',cards:5,fold:true});

const page=s=>`<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;font:16px system-ui;background:#fff;color:#222}header{background:#e8ecf2;padding:22px 40px}form,.cards{position:absolute;left:50%;top:${s.login||200}px;width:320px;margin-left:-160px}input{display:block;width:100%;box-sizing:border-box;height:40px}</style></head><body><header>Synthetic bank</header>${s.login?`<form onsubmit="return false"><input type="${s.field||'password'}" aria-label="Sign in">${s.button?`<button type="button" style="position:absolute;left:0;width:100%;height:44px;top:${s.late?60:s.button-s.login}px">Log in</button>`:''}</form>`:'<div class="cards">Sample card</div>'}
<script>const real=Element.prototype.attachShadow;Element.prototype.attachShadow=function(o){return window.guideRoot=real.call(this,{...o,mode:'open'});};window.sent=[];
window.chrome={runtime:{sendMessage:async m=>{sent.push(m.type);if(m.type==='guide-read'){await new Promise(r=>setTimeout(r,120));return {ok:true,guide:{status:'navigating',attemptId:'b',runId:'r'}};}return {ok:true,guide:{status:${JSON.stringify(s.status)},received:${s.received||0},cards:${s.cards||0},attemptId:'a',runId:'r'}};}}};</script>
<script src="/guide.js"></script><script>window.config={bank:'Amex US',lang:${JSON.stringify(s.lang)},status:${JSON.stringify(s.status)},received:${s.received||0},cards:${s.cards||0},runId:'r',attemptId:'a',tails:['1234'],page:null,expiresAt:Date.now()+(${s.expired?-1:900000})};CardyGuide.mount(config);</script></body></html>`;
const wait=ms=>new Promise(r=>setTimeout(r,ms));

export async function measure({shots,only}={}){
 const work=await mkdtemp(join(tmpdir(),'cardybara-guide-layout-')),guide=await readFile(new URL('../extension-next/guide.js',import.meta.url)),list=SCENARIOS.filter(s=>!only||only(s));
 let child;const results=[],server=createServer((req,res)=>{const at=req.url.match(/^\/s(\d+)$/);if(req.url==='/guide.js')res.writeHead(200,{'content-type':'text/javascript'}).end(guide);else if(at)res.writeHead(200,{'content-type':'text/html'}).end(page(list[at[1]]));else res.writeHead(404).end();});
 try{
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port;
  child=spawn(await findChrome(),['--user-data-dir='+join(work,'profile'),'--remote-debugging-pipe','--headless=new','--no-first-run','--no-default-browser-check','--hide-scrollbars',...(process.platform==='linux'?['--no-sandbox']:[]),'about:blank'],{stdio:['ignore','ignore','ignore','pipe','pipe']});
  const send=cdpPipe(child),{targetId}=await send('Target.createTarget',{url:'about:blank'}),{sessionId}=await send('Target.attachToTarget',{targetId,flatten:true});
  await send('Page.enable',{},sessionId);await send('Runtime.enable',{},sessionId);if(shots)await mkdir(shots,{recursive:true});
  for(const [i,s] of list.entries()){
   await send('Emulation.setDeviceMetricsOverride',{width:s.width,height:s.height,deviceScaleFactor:1,mobile:false},sessionId);
   await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:s.reduced?'reduce':'no-preference'}]},sessionId);
   await send('Page.navigate',{url:`http://127.0.0.1:${port}/s${i}`},sessionId);
   const expression=`(async()=>{for(let n=0;n<200&&!(document.readyState==='complete'&&window.guideRoot&&(sent.length||${!!s.expired}));n++)await new Promise(r=>setTimeout(r,20));await new Promise(r=>setTimeout(r,150));
    const root=guideRoot,q=x=>root.querySelector(x),box=e=>{const r=e.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height};};
    for(const x of ${JSON.stringify(s.clicks||[])})root.querySelector(x).click();if(${!!s.clicks})await new Promise(r=>setTimeout(r,300));
    if(${!!s.late}){document.querySelector('form button').style.top=${(s.button||0)-(s.login||0)}+'px';dispatchEvent(new Event('resize'));await new Promise(r=>setTimeout(r,80));}
    if(${!!s.then}){CardyGuide.mount({...config,...${JSON.stringify(s.then||{})}});await new Promise(r=>setTimeout(r,80));}
    if(${!!s.fold})q('[data-fold]').click();
    const bar=box(q('.bar')),capy=box(q('.capy')),parts=[...document.querySelectorAll('input,form button')].map(box),meets=(a,b)=>!!b&&a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;
    const line=e=>e.getClientRects().length?Math.round(e.getBoundingClientRect().height/parseFloat(getComputedStyle(e).lineHeight)):0;
    const buttons=[...root.querySelectorAll('nav button')].filter(b=>b.getClientRects().length);
    return {state:q('.wrap').dataset.state,mood:q('.wrap').dataset.mood,title:q('[data-phase]').textContent,hint:q('[data-progress]').textContent,titleLines:line(q('[data-phase]')),buttons:buttons.map(b=>b.textContent),inside:[bar,capy].every(b=>b.left>=0&&b.top>=0&&b.right<=innerWidth&&b.bottom<=innerHeight),coversForm:parts.some(f=>meets(bar,f)||meets(capy,f)),sent,
     through:document.elementFromPoint(innerWidth/2,${(s.login||200)+10})?.id!=='cardybara-bank-guide',overflow:q('.bar').scrollWidth>q('.bar').clientWidth+1,moving:[...new Set(root.getAnimations().filter(a=>a.playState==='running').map(a=>a.animationName))].sort()};})()`;
   const {result,exceptionDetails}=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},sessionId);if(exceptionDetails)throw Error(s.name+': '+(exceptionDetails.exception?.description||exceptionDetails.text));
   results.push({name:s.name,...result.value});
   if(shots){await wait(700);const {data}=await send('Page.captureScreenshot',{format:'png'},sessionId);await writeFile(join(shots,s.name.replaceAll(' ','-')+'.png'),Buffer.from(data,'base64'));}
  }
 }finally{
  if(child&&child.exitCode===null&&child.signalCode===null){const exited=once(child,'exit').catch(()=>{});child.kill();await Promise.race([exited,wait(5000)]);}
  server.close();await rm(work,{recursive:true,force:true,maxRetries:5,retryDelay:200});
 }
 return results;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){const at=process.argv.indexOf('--shots');for(const r of await measure({shots:at>0?resolve(process.argv[at+1]):null}))console.log(JSON.stringify(r));}
