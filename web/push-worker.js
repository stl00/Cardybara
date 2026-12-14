// Web Push handler for the web wallet's service worker (stl00/Cardybara#381). Bundled by scripts/web-build.mjs into
// dist/web/push-worker.js and loaded by sw.js with importScripts. A push carries no payload: this reads the plan the
// page keeps in IndexedDB (src/pushMirror.js) and writes the same texts the extension's worker would, in the language
// the page last saved. With nothing in the plan it shows one generic line, because a push must always show something.
import {dueNotifications,pruneSent,readLog,readSchedule,reminderDay} from '../extension-next/reminder-core.js';
import {PUSH_GENERIC_KEY,PUSH_RENEW_KEY,REMINDER_LOG_KEY,REMINDER_SCHEDULE_KEY,mirrorArea} from '../src/pushMirror.js';
import {cardHash} from '../src/cardRoute.js';
import {applyBadge,scheduleBadgeCount} from '../src/appBadge.js';
export const WALLET_URL='/#overview';
/** A single reminder opens its card; a summary, a generic push or an entry without a card opens the overview. */
export const clickUrl=(schedule,item)=>{const ids=item?.ids||[],e=ids.length===1?schedule?.entries?.find(x=>x.id===ids[0]):null;return typeof e?.cardId==='string'&&e.cardId?'/'+cardHash(e.cardId):WALLET_URL;};
const FALLBACK={title:'Cardybara',body:'Open the wallet to see what is due.'};
const generic=v=>typeof v?.title==='string'&&typeof v?.body==='string'?{title:v.title.slice(0,80),body:v.body.slice(0,200)}:FALLBACK;

/**
 * area: get/set like chrome.storage.local; show(title, body, tag) puts up one notification. Returns what was shown.
 * badge(count), when given, sets the app icon's badge to the cards with a bill live in the plan (#791); a generic line,
 * or reminders that name no bill, leave the badge as it was.
 */
export async function handlePush({area,show,badge,now=Date.now()}){
 let stored={};
 try{stored=await area.get([REMINDER_SCHEDULE_KEY,REMINDER_LOG_KEY,PUSH_GENERIC_KEY]);}catch{/* an unreadable store still shows the generic line */}
 const schedule=readSchedule(stored[REMINDER_SCHEDULE_KEY]),log=readLog(stored[REMINDER_LOG_KEY]);
 const items=schedule?dueNotifications(schedule,log,now):[];
 if(!items.length){const g=generic(stored[PUSH_GENERIC_KEY]);await show(g.title,g.body,'cardybara-push',WALLET_URL);return [];}
 const day=reminderDay(now),shown=[];
 try{for(const item of items){await show(item.title,item.message,item.id,clickUrl(schedule,item));shown.push(...item.ids.map(id=>({id,day})));}}
 finally{if(shown.length)try{await area.set({[REMINDER_LOG_KEY]:pruneSent([...log,...shown],day)});}catch{/* the page's log still stops most repeats */}}
 const count=badge?scheduleBadgeCount(schedule,day,now):0;
 if(count)try{await badge(count);}catch{/* the badge is a hint */}
 return items;
}

/** Where a click goes: a wallet window that is already open, otherwise a new one. */
export async function handleClick({clients,origin,url:asked}){
 const url=typeof asked==='string'&&asked.startsWith('/#')?asked:WALLET_URL;
 const open=await clients.matchAll({type:'window',includeUncontrolled:true});
 const mine=open.find(c=>c.url.startsWith(origin+'/'));
 if(mine){await mine.focus?.();if('navigate' in mine)try{await mine.navigate(origin+url);}catch{}return mine;}
 return clients.openWindow(origin+url);
}

/**
 * The browser replaced or dropped the subscription (#768). The worker makes no request of its own: it notes the change,
 * and the page, on its next open, re-reads the subscription (subscribing again if it is gone) and sends its list.
 */
export async function noteSubscriptionChange({area,now=Date.now()}){
 try{await area.set({[PUSH_RENEW_KEY]:now});return true;}catch{return false;}
}

if(typeof ServiceWorkerGlobalScope!=='undefined'&&self instanceof ServiceWorkerGlobalScope){
 self.addEventListener('push',event=>{
  // A worker only gets a push once notifications are allowed, and only an installed app has a Home Screen icon to badge.
  const badge=count=>applyBadge(count,{navigator:self.navigator,permission:'granted',standalone:true});
  event.waitUntil(handlePush({area:mirrorArea(),badge,show:(title,body,tag,url)=>self.registration.showNotification(title,{body,tag,icon:'/cardybara.svg',badge:'/cardybara.svg',data:{url}})}));
 });
 self.addEventListener('notificationclick',event=>{
  event.notification.close();
  event.waitUntil(handleClick({clients:self.clients,origin:self.location.origin,url:event.notification.data?.url}));
 });
 self.addEventListener('pushsubscriptionchange',event=>{event.waitUntil(noteSubscriptionChange({area:mirrorArea()}));});
}
