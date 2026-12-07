// The Home Screen / installed app's icon badge (#791): the number of cards whose bill still needs paying. Imported by
// the page (through src/platform/web.js) and by the push worker (web/push-worker.js), so it imports nothing: the page
// works the count out with billBadgeCount() in reminders.js, the worker from the plan the page mirrored.
// Feature-detected: no Badging API, not running as an installed app, or no notification permission does nothing.
// It never asks for a permission and never throws.

/** True when the badge may be touched: the API exists, the page runs installed, and notifications are already allowed. */
export function badgeAvailable({navigator:nav,permission,standalone}={}){
 return typeof nav?.setAppBadge==='function'&&typeof nav?.clearAppBadge==='function'&&standalone===true&&permission==='granted';
}
/** Sets the badge to count, or clears it at 0. Returns whether the API was called; a rejection is swallowed. */
export async function applyBadge(count,env){
 if(!badgeAvailable(env))return false;
 const n=Number.isFinite(count)&&count>0?Math.floor(count):0;
 try{await(n?env.navigator.setAppBadge(n):env.navigator.clearAppBadge());}catch{/* the badge is a hint; the wallet carries on */}
 return true;
}
/** The page's own environment, read when called (a Home Screen install or a permission change can happen while open). */
export function pageBadgeEnv(win=globalThis){
 let standalone=false;
 try{standalone=!!win?.matchMedia?.('(display-mode: standalone)')?.matches;}catch{/* an old browser without the query */}
 let permission='default';
 try{permission=typeof win?.Notification!=='undefined'?win.Notification.permission:'default';}catch{/* no notifications */}
 return {navigator:win?.navigator,permission,standalone:standalone||win?.navigator?.standalone===true};
}
const BILL=/^(bill|overdue):/;
/**
 * The worker's count, from the mirrored plan: cards with a bill entry that is live right now (fired, not past its last
 * day). The plan was built by billReminders(), so paid marks, no-payment readings and autopay are already left out.
 */
export function scheduleBadgeCount(schedule,today,now){
 const cards=new Set();
 for(const e of schedule?.entries||[])if(e.group==='bills'&&BILL.test(e.id)&&e.fireAt<=now&&e.firstDay<=today&&today<=e.lastDay)cards.add(typeof e.cardId==='string'&&e.cardId?e.cardId:e.id);
 return cards.size;
}
