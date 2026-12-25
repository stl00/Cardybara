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

const brokenItems=items=>(items||[]).filter(i=>i.status!=='ok').map(i=>i.itemId);
/** What was known when Safari was opened (accounts, and connections that need repair), kept because iOS may drop the app meanwhile. */
export function savePending(storage,{cards,items}={},now=Date.now()){try{storage.setItem(PLAID_SAFARI_KEY,JSON.stringify({at:now,known:(cards||[]).map(c=>c.accountId),broken:brokenItems(items)}));}catch{/* the new card still appears, only without the landing */}}
export function clearPending(storage){try{storage.removeItem(PLAID_SAFARI_KEY);}catch{/* it expires */}}
export function readPending(storage,now=Date.now()){
 try{const v=JSON.parse(storage.getItem(PLAID_SAFARI_KEY));return v&&Array.isArray(v.known)&&now-v.at>=0&&now-v.at<PLAID_SAFARI_MS?v:null;}catch{return null}
}
/** 'linked' (a card not known before), 'repaired' (a broken connection works again) or null (nothing changed yet). */
export function pendingResult(pending,{cards,items}={}){
 if(!pending)return null;
 if((cards||[]).some(c=>!pending.known.includes(c.accountId)))return 'linked';
 return (items||[]).some(i=>i.status==='ok'&&pending.broken?.includes(i.itemId))?'repaired':null;
}
