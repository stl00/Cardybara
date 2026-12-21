// The packaged upgrade E2E's wallet hand-over (#1319, #1118), used by scripts/e2e-extension.mjs: the previous package's
// wallet page hands its (synthetic) wallet to the PWA, built from this checkout and served on its own origin to the same
// Chrome, and only then may the package be replaced. No real bank, account or network is involved.
import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {APP_ORIGIN,HANDOVER_KEY} from '../extension-next/bridge.js';
import {handoverUrl} from '../src/walletHandover.js';
import {staticHandler} from './web-chrome.mjs';

export const APP_HOST=new URL(APP_ORIGIN).hostname;
export const NO_HANDOVER='the previous package has no wallet hand-over (#1118), so the new extension id starts empty and its wallet would be stranded: a package with the hand-over must be installed in place of it first';
export const NOT_CONFIRMED='the old package was about to be replaced before the PWA confirmed the hand-over';
export const OLD_INSTALL_GONE='the PWA could not reach the old install to take its wallet';
const CARDS=2;
// What the synthetic bank shows: balance, statement and minimum of one card, balance of the other.
const AMOUNTS=[1234.56,321,35,67.89];

/** Whether an extracted package can hand its wallet to the PWA. */
export async function hasHandover(dir){
 const read=name=>readFile(join(dir,name),'utf8').catch(()=>'');
 const manifest=JSON.parse(await read('manifest.json')||'{}');
 return !!manifest.externally_connectable?.matches?.includes(APP_ORIGIN+'/*')&&(await read('bridge.js')).includes(HANDOVER_KEY);
}

// The PWA as `npm run build:web` builds it, once per process (the negative controls reuse it).
let built=null;
export function pwaHandler(root,dir){
 return built??=(async()=>{
  execFileSync(process.execPath,[join(root,'node_modules/vite/bin/vite.js'),'build','--mode','web','--outDir',dir,'--emptyOutDir','--bypass-lock','--logLevel','error'],{cwd:root,stdio:['ignore','ignore','inherit']});
  const handler=await staticHandler(dir);
  // Read everything from memory later: the caller's work directory is removed after each run.
  const files=new Map();
  return async(req,res)=>{
   const url=req.url;
   if(!files.has(url)){
    const kept=await new Promise(done=>{let status,headers;void handler(req,{writeHead(s,h){status=s;headers=h;return this;},end(body){done({status,headers,body});}});});
    files.set(url,kept);
   }
   const {status,headers,body}=files.get(url);res.writeHead(status,headers).end(body);
  };
 })();
}

const compact=s=>String(s).replace(/\s+/g,'');
// A click on the first button or link whose text starts with one of the wordings (antd spaces two-character labels).
// Only inside `scope`, an expression: the PWA's first-launch guide is a second dialog on top of the same page.
const click=(wantJson,scope='document')=>`(()=>{const c=s=>s.replace(/\\s+/g,''),want=${wantJson}.map(w=>c(w.split('{0}')[0]));const el=[...(${scope}?.querySelectorAll('button,a')??[])].find(e=>want.some(w=>c(e.textContent).startsWith(w))&&!e.disabled);if(!el)return false;el.click();return true;})()`;

async function pwaHolds({evaluate}){
 const {WALLET_CARDS_KEY}=await import('../src/walletRegistry.js');
 const {IMPORT_KEY}=await import('../src/walletDocument.js');
 const {LIVE_KEY}=await import('../src/live.js');
 const {readBankReadings}=await import('../src/bankReadings.js');
 const stored=await evaluate('pwa',`({...localStorage})`);
 const parse=key=>{try{return JSON.parse(stored[key]);}catch{return null;}};
 const registry=parse(WALLET_CARDS_KEY)||[],rows=parse(IMPORT_KEY)?.cards||[];
 const ids=new Set([...registry,...rows].map(c=>c.id));
 const tails=registry.map(c=>c.tail);
 const values=[];
 const visit=v=>{if(typeof v==='number')values.push(v);else if(v&&typeof v==='object')Object.values(v).forEach(visit);};
 visit(readBankReadings({getItem:key=>stored[key]??null}));
 return {cards:ids.size,duplicates:tails.length-new Set(tails).size,missing:AMOUNTS.filter(a=>!values.includes(a)),live:!!stored[LIVE_KEY]};
}

async function openPwa({cdp,attach,until,evaluate},url=APP_ORIGIN+'/'){
 const {targetId}=await cdp.send('Target.createTarget',{url});
 await attach('pwa',targetId);
 await until('the PWA to render',()=>evaluate('pwa',`location.origin===${JSON.stringify(APP_ORIGIN)}&&!!document.querySelector('.app-layout')`));
}

/** The PWA wallet holds every card once, with the synthetic amounts. */
export async function checkPwaWallet(ctx,when){
 const {until,evaluate,StepError,note}=ctx;
 const held=await pwaHolds(ctx);
 if(held.cards!==CARDS||held.duplicates||held.missing.length)throw new StepError(`${when}: the PWA wallet is not the old wallet: ${JSON.stringify(held)}`);
 await evaluate('pwa','location.hash="wallet"');
 await until(`the synthetic amounts on the PWA wallet ${when}`,async()=>{const t=await evaluate('pwa','document.body.innerText');return t.includes('1,234.56')&&t.includes('67.89');});
 note(`${when}: the PWA wallet holds ${held.cards} cards, no duplicate, with the synthetic amounts`);
}

/**
 * Runs on the previous package, before it is replaced. `step` is the negative controls' way to leave the path:
 * `skip` never presses the button, `no-import` never imports in the PWA, `forged` marks the hand-over confirmed with no
 * PWA import, `remove-first` removes the old install before the PWA asks. Throws unless the PWA holds the whole wallet
 * and the old worker has its confirmation.
 */
export async function handOver(ctx,{id,step='full'}){
 const {cdp,evaluate,sessions,until,words,state,note,StepError}=ctx;
 const tails=((await state())?.discoveredCards||[]).map(c=>c.tail).sort();
 if(tails.length!==CARDS)throw new StepError('the old wallet does not hold the synthetic cards: '+JSON.stringify(tails));
 await evaluate('wallet','location.hash="overview"');
 const notice=JSON.parse(words('把这个钱包交给 Cardybara 应用')).map(compact);
 await until('the hand-over notice on the old wallet page',async()=>{const t=compact(await evaluate('wallet','document.body.innerText'));return notice.some(w=>t.includes(w));});
 note('the old wallet page shows the hand-over notice');
 const dialog=`[...document.querySelectorAll('.ant-modal')].find(m=>${words('从扩展搬入钱包')}.includes(m.querySelector('.ant-modal-title')?.textContent))`;
 const stored=()=>evaluate('worker',`chrome.storage.local.get(${JSON.stringify(HANDOVER_KEY)}).then(o=>o[${JSON.stringify(HANDOVER_KEY)}]??null)`);
 if(step==='full'||step==='no-import'){
  await until('the hand-over button',()=>evaluate('wallet',click(words('交给应用（{0} 张卡）'))));
  const target=await until('the PWA tab the old wallet page opens',async()=>(await cdp.send('Target.getTargets')).targetInfos.find(t=>t.type==='page'&&t.url.startsWith(handoverUrl(APP_ORIGIN,id))));
  await ctx.attach('pwa',target.targetId);
  await until('the PWA to offer the import',()=>evaluate('pwa',`!!${dialog}?.querySelector('.ant-btn-primary')&&${dialog}.innerText.includes('2')`));
  if(step==='full'){
   await until('the import button in the PWA',()=>evaluate('pwa',click(words('搬入'),dialog)));
   await until('the old worker to record the confirmation',async()=>(await stored())?.confirmedCards===CARDS);
   await until('the import to be acknowledged in the PWA',()=>evaluate('pwa',`!!${dialog}?.querySelector('.ant-result-success')`));
   await evaluate('pwa',click(words('知道了'),dialog));
   await until('the PWA without the hand-over address',()=>evaluate('pwa',`location.hash.indexOf('wallet-handover')<0&&!!document.querySelector('.app-layout')&&!${dialog}`));
  }else await openPwa(ctx);
 }else if(step==='remove-first'){
  await evaluate('worker','void chrome.management.uninstallSelf(),true');
  await until('the old install to be gone',async()=>!(await cdp.send('Target.getTargets')).targetInfos.some(t=>t.url.startsWith(`chrome-extension://${id}/`)));
  await openPwa(ctx,handoverUrl(APP_ORIGIN,id));
  await until('the PWA to report the unreachable old install',()=>evaluate('pwa',`!!${dialog}?.querySelector('.ant-result-warning')`),20000);
  throw new StepError(OLD_INSTALL_GONE);
 }else{
  if(step==='forged')await evaluate('worker',`chrome.storage.local.set({${JSON.stringify(HANDOVER_KEY)}:{schema:1,document:{},cards:${CARDS},confirmedAt:new Date().toISOString(),confirmedCards:${CARDS}}}).then(()=>true)`);
  await openPwa(ctx);
 }
 const held=await pwaHolds(ctx),kept=await stored();
 if(held.cards!==CARDS||kept?.confirmedCards!==CARDS)throw new StepError(`${NOT_CONFIRMED} (PWA cards ${held.cards} of ${CARDS}, confirmed ${kept?.confirmedCards??'none'})`);
 await checkPwaWallet(ctx,'before the replacement');
 delete sessions.pwa;
}

/** Runs on the tested package under its new id: its storage is empty, and the PWA still holds the wallet. */
export async function checkAfterReplacement(ctx){
 const {evaluate,until,StepError,note}=ctx;
 const all=await until('the new install\'s storage',()=>evaluate('worker','chrome.storage.local.get(null)'));
 const leftover=all[HANDOVER_KEY]||all['cardybara-state-v2']?.discoveredCards?.length||Object.keys(all['cardybara-state-v2']?.records||{}).length;
 if(leftover)throw new StepError('the new install already has a wallet, so it is not a new extension id with empty storage');
 note('the new install has no wallet to hand over');
 await openPwa(ctx);
 await checkPwaWallet(ctx,'after the replacement');
}
