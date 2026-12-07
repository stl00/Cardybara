// Scheduled purge of expired account rows (stl00/Cardybara#778, epic #410). Sessions, email codes and passkey
// challenges are otherwise deleted only when the same row is touched again, and sign-in / code-send counters only on a
// later successful sign-in, so an abandoned device or an unfinished sign-up would leave its rows forever.
// Runs on the hourly Cron Trigger (worker.js). It deletes only rows that can no longer have any effect, at most
// PURGE_PER_TABLE rows per table per run, and logs only counts per table: never an email, user id, key or token. Each run
// that is not skipped also writes one `purge` Analytics Engine point (metrics.js, #844): rows per table, failed tables and
// tables that hit the cap, which the alert check (`purge` signal) and the weekly report read.
// It never touches users, wallets, passkeys, push or Plaid data; unverified or inactive accounts are an owner decision.
import {SIGNIN_WINDOW_SECONDS,LOCK_SECONDS} from './accounts.js';
import {writePurgeMetrics} from './metrics.js';

// Upper bound per table per run, so one run stays well inside D1's included reads and writes.
export const PURGE_PER_TABLE=500;
// The longest counting window in auth_limits: code sends count per hour, sign-in failures per SIGNIN_WINDOW_SECONDS.
// A row is dead once its lock is over and its window started at least this long ago.
export const LIMIT_WINDOW_SECONDS=Math.max(3600,SIGNIN_WINDOW_SECONDS,LOCK_SECONDS);
// The only tables this module may delete from.
export const PURGED_TABLES=['sessions','email_codes','passkey_challenges','auth_limits'];

// SQLite in D1 has no DELETE ... LIMIT, so each statement bounds itself with a rowid subquery.
const bounded=(table,cond)=>`DELETE FROM ${table} WHERE rowid IN (SELECT rowid FROM ${table} WHERE ${cond} LIMIT ?)`;
export const PURGE_SQL={
 sessions:bounded('sessions','expires_at <= ?'),
 email_codes:bounded('email_codes','expires_at <= ?'),
 passkey_challenges:bounded('passkey_challenges','expires_at <= ?'),
 auth_limits:bounded('auth_limits','locked_until <= ? AND window_start <= ?'),
};

/** Deletes expired rows from the four account tables. Never throws; returns the counts it logged. */
export async function purgeExpired(env,{now=Date.now,log=l=>console.log(l),perTable=PURGE_PER_TABLE}={}){
 if(!env?.DB||typeof env.DB.prepare!=='function')return {skipped:true};
 const sec=Math.floor(now()/1000),counts={};
 const args={sessions:[sec],email_codes:[sec],passkey_challenges:[sec],auth_limits:[sec,sec-LIMIT_WINDOW_SECONDS]};
 for(const table of PURGED_TABLES){
  try{
   const r=await env.DB.prepare(PURGE_SQL[table]).bind(...args[table],perTable).run();
   counts[table]=Number(r?.meta?.changes)||0;
  }catch{counts[table]='failed';}
 }
 log(JSON.stringify({purge:counts}));
 writePurgeMetrics(env,counts,perTable);
 return counts;
}
