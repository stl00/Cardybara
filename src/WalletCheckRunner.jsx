import {useEffect,useRef} from 'react';
import {GATEWAY_ORIGIN,gatewayConfigured} from '../extension-next/model-client.js';
import {runActive} from '../extension-next/protocol.js';
import {productVersion} from './version.js';
import {TICK_MS,checkDue,createWalletCheck,readWalletCheck,sendCheck} from './walletCheck.js';
import {checkWallet,sameCard} from './walletInvariants.js';
import {WALLET_CARDS_KEY,WALLET_REMOVED_KEY} from './walletRegistry.js';
import {readDeclined,readMergeState} from './cardMergeFlow.js';
import {readPlaidCache} from './plaidClient.js';
import {readPlaidDismissed} from './plaidCards.js';
import {plaidAddHeld} from './plaidAutoAdd.js';
import {readSessionToken} from './walletSync.js';
import {readPaymentMarks} from './paymentStates.js';
import {CARD_PRODUCT_KEY} from './cardProductChoice.js';
import {walletDay} from './personalBenefits.js';

// Pages whose text is only the wallet's own words and values; a chat or an offer could quote anything.
const TEXT_PAGES=['overview','wallet'];
const OWN_CHANGE_MS=10000;
// `change`: a backup file picked in the system's dialog, which gives the page no click or key.
const INPUT=['pointerdown','keydown','change'];
const pageText=p=>TEXT_PAGES.includes(p.page)&&document.querySelector('.app-content')?.innerText||'';
const rowsOf=key=>{try{const v=JSON.parse(localStorage.getItem(key));return Array.isArray(v)?v:[];}catch{return [];}};

/** Gathers what the page shows and hands it to the rules. The facts stay here; only counts per rule code leave. */
export default function WalletCheckRunner(props){
 const latest=useRef(props);latest.current=props;
 useEffect(()=>{
  if(!gatewayConfigured)return;
  let check=null,busy=false,inputAt=-Infinity,seenCards=new Map();
  const input=()=>{inputAt=Date.now();};
  const ready=()=>{
   const p=latest.current;
   if(p.collects&&(!p.collectorState||runActive(p.collectorState.run)))return false;
   // Back from Plaid Link, the new cards are still on their way.
   if(p.landing)return false;
   // On another page the text rule would have nothing to read, and unread is not healthy.
   if(!pageText(p))return false;
   if(plaidAddHeld(localStorage,p.syncSettled))return false;
   // Signed in, the Plaid list this page load asked for has arrived (an account without Plaid gets an empty one).
   return !p.hasPlaid||!readSessionToken(localStorage)||(readPlaidCache(localStorage).fetchedAt||0)>=performance.timeOrigin;
  };
  const look=()=>{
   const cards=latest.current.shown;
   for(const c of cards)seenCards.set(c.id,c);
   return {hidden:document.visibilityState==='hidden',ready:ready(),ids:cards.map(c=>c.id),
    // A card the user has just added or removed is no fault, unless it is one the wallet holds twice.
    own:(gone,added)=>Date.now()-inputAt<OWN_CHANGE_MS&&[...gone,...added].every(id=>{const c=seenCards.get(id);return c&&![...seenCards.values()].some(o=>o.id!==id&&sameCard(o,c));})};
  };
  const facts=rows=>{
   const p=latest.current,text=pageText(p);
   return {cards:p.shown,read:p.read,registry:rowsOf(WALLET_CARDS_KEY),rows,declined:readDeclined(localStorage),choices:rowsOf(CARD_PRODUCT_KEY),plaid:p.plaidCards,pairs:p.plaidPairs,
    dismissed:readPlaidDismissed(localStorage),removed:rowsOf(WALLET_REMOVED_KEY),bankPages:p.collects,jobs:p.collectorState?.run?.jobs,since:p.collectorState?.run?.startedAt,marks:readPaymentMarks(localStorage),
    folded:readMergeState(localStorage).undos.map(u=>({from:u.manualId,to:u.bankId})),texts:[text],today:walletDay()};
  };
  const timer=setInterval(async()=>{
   if(busy)return;busy=true;
   try{
    if(!check){
     // Asked every second until it is due, so a page left open checks when a day has passed.
     if(!checkDue(readWalletCheck(localStorage),productVersion,Date.now()))return;
     seenCards=new Map();
     check=createWalletCheck({version:productVersion,storage:localStorage,look,check:rows=>checkWallet(facts(rows)),send:body=>sendCheck(GATEWAY_ORIGIN,body)});
    }
    // One check per page load at most; a report that was not delivered waits for the next opening.
    if(await check.tick())clearInterval(timer);
   }catch{clearInterval(timer);}finally{busy=false;}
  },TICK_MS);
  for(const type of INPUT)window.addEventListener(type,input,true);
  return ()=>{clearInterval(timer);for(const type of INPUT)window.removeEventListener(type,input,true);};
 },[]);
 return null;
}
