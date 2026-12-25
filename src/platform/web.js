// The plain web app, and `npm run dev`. A capability the web lacks is absent, not faked: there is no `assistant` and no
// extension notification worker here, and `collection` exists only once the user's Cardybara extension (the connector)
// answered hello over the bridge (#1114): `connect()` asks once at startup and adds it. Reminders reach a closed wallet through Web Push (#381):
// `notifications.push` (src/webPush.js) is made on first use, so nothing touches the browser at import time.
import {createWebPush} from '../webPush.js';
import {mirrorArea} from '../pushMirror.js';
import {applyBadge,pageBadgeEnv} from '../appBadge.js';
import {speechCapability} from './speech.js';
import {findConnector,bridgeCollection} from './connector.js';
import {PLAID_SAFARI_EVENT,safariLink,wantsSafari} from '../plaidSafari.js';
import {GATEWAY_ORIGIN,gatewayConfigured} from '../../extension-next/model-client.js';
let push=null;
// User-agent client hints exist only in Chromium; a browser without them (Safari, Firefox) cannot have the connector.
// A large Android tablet reports mobile:false, so the platform must be a desktop one too.
const DESKTOP=['Windows','macOS','Linux','Chrome OS'];
export function connectorInstallable(nav=globalThis.navigator){
 try{const ua=nav?.userAgentData;return !!ua&&ua.mobile===false&&DESKTOP.includes(ua.platform)&&Array.isArray(ua.brands)&&ua.brands.some(b=>/^(?:Google Chrome|Chromium)$/.test(b?.brand));}catch{return false;}
}
// When the connector did not answer at start-up: ask again after these delays, then stop until the next page load.
const RETRY_MS=[5000,15000,45000];
export const web={
 kind:'web',
 // The short commit SHA of a `npm run build:web` build (scripts/web-build.mjs); undefined in any other build.
 get commit(){return typeof __WEB_COMMIT__==='string'&&__WEB_COMMIT__||undefined;},
 // The browser's speech recognition (#655); undefined where the browser has none.
 get speech(){return speechCapability();},
 notifications:{
  worker:false,
  // The installed app's icon badge (#791): set to the count, cleared at 0; does nothing unless installed with notifications allowed.
  badge:count=>applyBadge(count,pageBadgeEnv()),
  get push(){return push??=Object.assign(createWebPush({gateway:gatewayConfigured?GATEWAY_ORIGIN:null}),{area:()=>mirrorArea()});}
 },
 // Plaid-linked credit cards (PLAID_PLAN.md; owner 2026-11-17: the PWA too, for every signed-in user). The gateway hosts
 // Plaid Link; the wallet goes there in this same window, because a home-screen PWA has no tabs and a pop-up would
 // leave it. The Link page sends the user back to this origin when it is done (only to an origin the gateway lists):
 // to `#plaid-added` after a new link (src/plaidLanding.js), else to the settings page.
 // The iPhone Home Screen app is the exception (#1466): a sheet sends the user to Safari, where the bank's return can finish.
 plaid:{
  open:(url,{itemId=null}={})=>{
   if(wantsSafari()&&safariLink(url)){window.dispatchEvent(new CustomEvent(PLAID_SAFARI_EVENT,{detail:{url,itemId}}));return;}
   location.assign(url);
  }
 },
 // Whether this browser could have the connector (#1117): desktop Chrome or another desktop Chromium, which can install a
 // Chrome extension. A phone, Safari or Firefox cannot; there the wallet says bank reading needs the desktop connector.
 // Asked only while `collection` is absent: when the connector answered, the wallet shows the connections themselves.
 get connectorInstallable(){return connectorInstallable();},
 // The wallet hand-over (#1118): the extension install a hand-over address names, if it answers hello; else null.
 // Only for that one request: collection keeps using the connector this build knows.
 handover:id=>findConnector({id})||Promise.resolve(null),
 // Called once before the wallet renders. Nothing to try (no connector id in this build, or a browser that gives the page no
 // extension port API, as when no extension lists this origin) answers undefined at once; otherwise a promise that
 // settles after the connector's hello, or after a short timeout without it, with `collection` added only on hello.
 // Without a hello it asks again a few times in the background (a worker can start slowly); `later` is called if one
 // of those answers, after `collection` was added.
 connect(options,{later,retries=RETRY_MS,wait=(fn,ms)=>setTimeout(fn,ms)}={}){
  const found=findConnector(options);
  if(!found)return undefined;
  const add=connector=>{web.collection=bridgeCollection(connector);};
  const retry=([ms,...rest])=>{if(ms!==undefined)wait(async()=>{const connector=await findConnector(options);if(connector){add(connector);later?.();}else retry(rest);},ms);};
  return found.then(connector=>{if(connector)add(connector);else retry(retries);});
 }
};
// `npm run dev` serves the same page with a bridge script the dev server injects, so collection exists but needs no start-up here.
// It registers no service worker, so it has no Web Push.
export const dev={
 ...web,
 kind:'dev',
 // The local debugging service (the parser, connected in settings) exists only beside `npm run dev`.
 localService:true,
 connect:undefined,
 notifications:{worker:false},
 collection:{start(){}}
};
export default web;
