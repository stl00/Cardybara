// Where the assistant opens (stl00/Cardybara#1582). Within RESUME_WINDOW_MS of the last activity it shows what was on
// screen, including an empty new chat and a question whose send failed; after that, or after a reload that is later than
// that, it opens a new chat (older ones stay in History). Kept on this device only and cleared with the chat history.
export const RESUME_KEY='cardybara-chat-resume';
export const RESUME_WINDOW_MS=30*60*1000;
const MAX_FAILED=4000;
/** The remembered state: `id` of the conversation on screen (null for an empty new chat), `failed` the unsent question, `at` last activity. */
export function readResume(storage=globalThis.localStorage){
 try{
  const raw=JSON.parse(storage.getItem(RESUME_KEY)||'null');
  if(!raw||!Number.isFinite(raw.at)||(raw.id!==null&&typeof raw.id!=='string')||(raw.failed!==undefined&&typeof raw.failed!=='string'))return null;
  return {at:raw.at,id:raw.id,failed:raw.failed?raw.failed.slice(0,MAX_FAILED):''};
 }catch{return null;}
}
export function writeResume({id=null,failed=''},storage=globalThis.localStorage,now=Date.now()){
 try{storage.setItem(RESUME_KEY,JSON.stringify({at:now,id,failed:String(failed||'').slice(0,MAX_FAILED)}));}catch{/* private mode or full: opening a new chat is the safe fallback */}
}
export function clearResume(storage=globalThis.localStorage){try{storage.removeItem(RESUME_KEY);}catch{/* nothing to clear */}}
/** True while coming back counts as continuing: 30 minutes or less since the last activity (a clock that went backwards does not). */
export const withinWindow=(record,now=Date.now())=>!!record&&now>=record.at&&now-record.at<=RESUME_WINDOW_MS;
