// The add_offer service behind the PWA bridge (#1237, epic #1226). Pure wiring: every browser API comes in through `io`,
// so the service worker and the tests (fake chrome, synthetic pages) run the same code. Over the bridge only: the wallet
// page's own request() (protocol.js) has no add_offer, so nothing else can reach it.
//
// A batch is accepted when, in this order: the recipe in use switches add_offer on for the bank, no add batch runs on
// the bank, no read job is pending on it, the bank is not locally paused (only a request the PWA marks `resume`, after
// the user's confirm there, clears a pause), the connector knows the card, the bank has an adapter, and the user already
// has a signed-in bank tab for that card. The service never opens a tab and never calls a bank endpoint: the batch runs
// addOfferInPage in that one tab with chrome.scripting.executeScript (offer-add.js).
import {ADD_OFFER_VERB,addOfferInPage,createActionLog,runAddOffers,validateAddOffer} from './offer-add.js';
import {ADD_OFFER_BANKS} from './offer-add.js';

export const ADD_PAUSE_KEY='cardybara:addPause';
// Why a request was refused before any click. The PWA shows its own wording per code.
export const ADD_REFUSALS=['disabled','busy','read_running','paused','unknown_card','not_supported','no_bank_tab','bank_tab_unavailable'];
const PENDING=['queued','opening','navigating','capturing'];
const refuse=code=>{throw Object.assign(Error(code),{refusal:code});};

/**
 * io: {recipes:{ready, writeAllowed(bank,verb)}, storage (chrome.storage.local-like), tabs:{query}, scripting:{executeScript},
 *      chooseBankTab(bank,cards,tabs,scripting), state():engine state, adapter(bank,card), now, sleep, random, pace, verify}.
 */
export function createAddOfferService(io){
 const log=createActionLog(io.storage),busy=new Set();
 const now=io.now||Date.now;
 const readPauses=async()=>{try{const v=(await io.storage.get(ADD_PAUSE_KEY))?.[ADD_PAUSE_KEY];return v&&typeof v==='object'&&!Array.isArray(v)?v:{};}catch{return {};}};
 const writePauses=p=>io.storage.set({[ADD_PAUSE_KEY]:p});
 const pausedView=p=>Object.fromEntries(Object.entries(p).filter(([b,v])=>ADD_OFFER_BANKS.includes(b)&&typeof v?.reason==='string').map(([b,v])=>[b,{reason:v.reason,at:v.at}]));

 async function add(request,{resume=false}={}){
  const req=validateAddOffer(request);
  await io.recipes.ready;
  if(!io.recipes.writeAllowed(req.bank,ADD_OFFER_VERB))refuse('disabled');
  if(busy.has(req.bank))refuse('busy');
  const state=await io.state();
  const readPending=(state?.run?.jobs||[]).some(j=>j.bank===req.bank&&PENDING.includes(j.status));
  if(readPending)refuse('read_running');
  // One batch per bank from here on: claim it before the first await that could let another request in.
  busy.add(req.bank);
  try{
   let pauses=await readPauses();
   if(pauses[req.bank]){
    if(!resume)refuse('paused');
    delete pauses[req.bank];await writePauses(pauses);
   }
   const card=[...(state?.run?.jobs||[]),state?.lastBankJobs?.[req.bank]].filter(j=>j?.bank===req.bank).flatMap(j=>j.cards||[]).find(c=>c.id===req.cardId);
   if(!card)refuse('unknown_card');
   const adapter=io.adapter(req.bank,card);
   if(!adapter)refuse('not_supported');
   let tab;
   try{tab=await io.chooseBankTab(req.bank,[card],await io.tabs.query({}),io.scripting);}catch{refuse('bank_tab_unavailable');}
   if(!Number.isInteger(tab?.id))refuse('no_bank_tab');
   const tabId=tab.id;
   const page={run:async args=>{const r=await io.scripting.executeScript({target:{tabId},func:addOfferInPage,args:[args]});return r?.[0]?.result;}};
   pauses=await readPauses();
   const result=await runAddOffers(req,{
    page,sel:adapter.sel,addPrefix:adapter.addPrefix,cardLabel:adapter.cardLabel,log,
    // The recipe switch and the bank's local pause together; asked before every click.
    writeAllowed:(bank,verb)=>io.recipes.writeAllowed(bank,verb)&&!pauses[bank],
    pause:async(bank,reason)=>{pauses=await readPauses();pauses[bank]={reason,at:new Date(now()).toISOString()};await writePauses(pauses);},
    now:io.now,sleep:io.sleep,random:io.random,pace:io.pace,verify:io.verify});
   return result;
  }finally{busy.delete(req.bank);}
 }

 // What the PWA may read (#1233): the local action log, the banks paused locally, and which banks the recipe switches on.
 async function actionLog(){
  await io.recipes.ready;
  return {log:await log.get(),paused:pausedView(await readPauses()),enabled:Object.fromEntries(ADD_OFFER_BANKS.map(b=>[b,!!io.recipes.writeAllowed(b,ADD_OFFER_VERB)]))};
 }
 return {add,actionLog,busy:bank=>busy.has(bank)};
}
