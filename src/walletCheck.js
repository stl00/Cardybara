// When and how the wallet check runs on this device (stl00/Cardybara#1618, docs/WALLET_CHECK.md). It is off unless this browser's
// own storage says it is on: there is no setting, and no link or synced data can turn it on. Off, nothing here runs and
// nothing is sent. The rules are walletInvariants.js; what may leave the device is walletCheckReport.js.
import {CHECK_PATH,checkReport} from './walletCheckReport.js';

export const WALLET_CHECK_KEY='cardybara-wallet-check-v1';
export const HOLD_MS=60000,QUIET_MS=3000,GIVE_UP_MS=15*60000,TICK_MS=1000;
// Ticks further apart than this mean that the page slept or the clock moved: what happened in between was not watched.
const GAP_MS=10000;
const DAY_MS=86400000;

/** This browser's switch with its last result, or null when it is off. Anything but `on: true` is off. */
export function readWalletCheck(storage){
 try{const v=JSON.parse(storage.getItem(WALLET_CHECK_KEY));return v&&typeof v==='object'&&v.on===true?v:null;}catch{return null;}
}
/** The first time a version is opened, then at most once a day. A check that did not finish does not count. */
export function checkDue(state,version,now){
 if(!state)return false;
 const age=now-Date.parse(state.at);
 return state.version!==version||state.finished!==true||!(age>=0&&age<DAY_MS);
}

/** Sends one report without cookies, credentials, account or referrer. True only when the gateway took it. */
export async function sendCheck(gateway,body,fetchFn=(...a)=>globalThis.fetch(...a)){
 try{return (await fetchFn(gateway+CHECK_PATH,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer'})).status===204;}
 catch{return false;}
}

/**
 * One check of one page. `look()` answers {hidden, ready, ids, own} now: hidden while nobody sees the page (its timers and reads
 * rest, so that time counts for nothing); ready when the connector, Plaid and the first sync have
 * settled and no bank read is running; ids the shown rows; own(gone, added) whether the user just changed those rows.
 * `check(rows)` answers the counts. tick() is called every second; it answers true once there is nothing left to do.
 */
export function createWalletCheck({version,storage,look,check,send,now=()=>Date.now()}){
 let awake=0,last=now(),quietFrom=null,settledAt=null,first=[],rows=[],done=false;
 const restart=()=>{quietFrom=settledAt=null;rows=[];};
 async function finish(counts){
  done=true;
  // Switched off, or already done in another tab, since this check began.
  const state=readWalletCheck(storage);
  if(!checkDue(state,version,now()))return;
  const body=checkReport(version,counts);
  // A report that did not arrive leaves no record, so the next opening of the wallet checks again.
  if(!body||!await send(body)||!readWalletCheck(storage))return;
  try{storage.setItem(WALLET_CHECK_KEY,JSON.stringify({on:true,at:new Date(now()).toISOString(),...body}));}catch{}
 }
 return {
  async tick(){
   if(done)return true;
   const t=now(),seen=look();
   const passed=t-last;last=t;
   if(seen?.hidden||passed<0||passed>GAP_MS){restart();return false;}
   awake+=passed;
   if(awake>=GIVE_UP_MS&&settledAt===null){await finish(null);return true;}
   if(!seen?.ready){restart();return false;}
   if(settledAt===null){
    quietFrom??=t;
    if(t-quietFrom>=QUIET_MS){settledAt=t;first=seen.ids;rows=[first.length];}
    return false;
   }
   if(seen.ids.length!==rows.at(-1)){
    const gone=first.filter(id=>!seen.ids.includes(id)),added=seen.ids.filter(id=>!first.includes(id));
    if(seen.own?.(gone,added)){restart();return false;}
   }
   rows.push(seen.ids.length);
   if(t-settledAt<HOLD_MS)return false;
   let counts=null;try{counts=check(rows);}catch{/* A rule that cannot run is a check that did not finish. */}
   await finish(counts);
   return true;
  },
 };
}
