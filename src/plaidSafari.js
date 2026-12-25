// #1466: Plaid from the iPhone Home Screen app. A bank's app sends the user back to Safari, whose storage is not the Home
// Screen app's, so a Link session started inside the app can never finish there. The whole flow therefore runs in Safari from
// the start, and the app picks the new card up when it is shown again. iOS gives a page no way to open a Home Screen app, so
// the last step back is the user's tap on the icon. Pure functions over plain values; the sheet is PlaidSafariSheet.jsx.
import {browserPlatform,isStandalone} from './webFirstLaunch.js';

export const PLAID_SAFARI_EVENT='cardybara-plaid-safari';
export const PLAID_SAFARI_KEY='cardybara-plaid-safari-v1';
// As long as the gateway's link session lives (LINK_SESSION_TTL_SECONDS).
export const PLAID_SAFARI_MS=60*60*1000;

/** iPhone or iPad Home Screen app on iOS 17+, the first with `x-safari-https:`. An iPad that calls itself a Mac names no version. */
export function wantsSafari({platform=browserPlatform(),standalone=isStandalone(),userAgent=globalThis.navigator?.userAgent||''}={}){
 if(platform!=='ios'||!standalone)return false;
 const os=/\bOS (\d+)[_ ]/.exec(userAgent);
 return !os||Number(os[1])>=17;
}
/**
 * The Link page's address for Safari: told it came from the Home Screen app (`app=1`), and without the wallet's origin to
 * go back to, which in Safari would open a second, signed-out wallet. Null for anything but an https address.
 */
export function safariLink(url){
 if(typeof url!=='string'||!url.startsWith('https://'))return null;
 return 'x-safari-'+url.replace(/&r=[^&]*/,'')+'&app=1';
}

/**
 * What was known when Safari was opened, kept because iOS may drop the app meanwhile. `cache` is readPlaidCache's answer; one
 * that was never filled (`fetchedAt` null) knows nothing, so no card can be called new. `itemId`: the connection being repaired.
 */
export function savePending(storage,cache,{itemId=null,now=Date.now()}={}){
 const known=cache?.fetchedAt==null?null:cache.cards.map(c=>c.accountId),items=known&&cache.items.map(i=>i.itemId);
 try{storage.setItem(PLAID_SAFARI_KEY,JSON.stringify({at:now,known,items,itemId}));}catch{/* the new card still appears, only without the landing */}
}
export function clearPending(storage){try{storage.removeItem(PLAID_SAFARI_KEY);}catch{/* it expires */}}
export function readPending(storage,now=Date.now()){
 try{const v=JSON.parse(storage.getItem(PLAID_SAFARI_KEY));return v&&now-v.at>=0&&now-v.at<PLAID_SAFARI_MS?v:null;}catch{return null}
}
/**
 * 'repaired' (the connection being repaired works again), 'linked' (a card or a connection not known before: the gateway can
 * hold a new connection a while before its cards), or null (nothing changed yet, or nothing was known to compare with).
 */
export function pendingResult(pending,{cards=[],items=[]}={}){
 if(!pending)return null;
 if(pending.itemId)return items.some(i=>i.itemId===pending.itemId&&i.status==='ok')?'repaired':null;
 if(!Array.isArray(pending.known)||!Array.isArray(pending.items))return null;
 return cards.some(c=>!pending.known.includes(c.accountId))||items.some(i=>!pending.items.includes(i.itemId))?'linked':null;
}
