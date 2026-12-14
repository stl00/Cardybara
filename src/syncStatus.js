// What the account sheet says about sync (stl00/Cardybara#580). Pure: the sheet turns the kind into words in the
// user's language. A sync that is running or failing keeps showing when the last good one finished, so "Syncing…" is
// never the only thing said for a long time.
/** `on`: sync is on for this device; `status`: the latest engine status or null; `syncedAt`: ms of the last finished sync or null. */
export function syncLine({on,status,syncedAt}){
 const at=Number.isFinite(syncedAt)?{at:syncedAt}:{};
 if(!on)return {kind:'off'};
 if(status==='synced')return {kind:'synced',...at};
 if(status==='offline'||status==='error'||status==='signed_out'||status==='newer'||status==='too_large'||status==='invalid_document')return {kind:status,...at};
 return {kind:Object.keys(at).length?'syncing_since':'syncing',...at};
}
/** "Sync now" (#977) shows only where asking again can change something: never while a run is in flight, with sync off, or after `signed_out`, `newer` and `too_large`. An `invalid_document` refusal can be fixed by a gateway deploy (#1062). */
export const canSyncNow=({kind})=>kind==='synced'||kind==='error'||kind==='offline'||kind==='invalid_document';
/** A status the panel marks as a problem rather than as progress. */
export const syncWarns=status=>['error','signed_out','too_large','invalid_document'].includes(status);
// The page's latest engine status, so a panel opened after a run ended says how it ended instead of "Syncing…".
let latest=null;
export const noteSyncStatus=status=>{latest=status;};
export const latestSyncStatus=()=>latest;
