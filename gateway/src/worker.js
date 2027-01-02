// The Worker's main module. Workers allows only handlers and Durable Object classes as its exports, so the
// gateway's logic and its helpers live in gateway.js.
import {handle} from './gateway.js';
import {runAlerts} from './alerts.js';
import {runWeeklyReport} from './weekly.js';
import {sendDuePushes,CRON as PUSH_CRON} from './push.js';
import {purgeExpired} from './purge.js';
import {runWalletCheck} from './walletCheck.js';
import {purgeOAuth} from './oauth.js';
import {purgeChats} from './chats.js';
const ALERT_CRON='7 * * * *';
export {UsageLedger} from './gateway.js';
// `scheduled` runs the hourly alert check (alerts.js), the weekly report that posts once per ISO week (weekly.js) and the purge of expired account rows (purge.js), and sends due Web
// Push reminders (push.js); the Cron Triggers are in wrangler.jsonc.
export default {fetch:(request,env,ctx)=>handle(request,env,{waitUntil:p=>ctx.waitUntil(p)}),scheduled:(event,env,ctx)=>{
 // Two Cron Triggers (wrangler.jsonc): the hourly alert check and purge, and the push sender every 15 minutes. Without a
 // cron string (tests), all of them.
 const cron=event?.cron;
 if(!cron||cron===ALERT_CRON){ctx.waitUntil(runAlerts(env));ctx.waitUntil(runWeeklyReport(env));ctx.waitUntil(purgeExpired(env));ctx.waitUntil(purgeOAuth(env));ctx.waitUntil(purgeChats(env));ctx.waitUntil(runWalletCheck(env));}
 if(!cron||cron===PUSH_CRON)ctx.waitUntil(sendDuePushes(env));
}};
