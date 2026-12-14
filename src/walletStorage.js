// Saving the wallet to this device (#1064). The browser can refuse a write (the origin is full, storage is blocked,
// some private modes). A refused write reports SAVE_FAILED_EVENT, which the wallet shows as one message, and answers
// false so the caller leaves the shown state as it was. The stored formats are the caller's.
export const SAVE_FAILED_EVENT='cardybara-save-failed';
const report=()=>{globalThis.window?.dispatchEvent?.(new Event(SAVE_FAILED_EVENT));return false;};

/**
 * Writes the stores of one change, `[[key,value],...]`, as JSON. All or nothing: after a refused write the keys already
 * written get their previous text back.
 */
export function writeStoredAll(entries,storage){
 const written=[];let target;
 try{
  target=storage??globalThis.localStorage;
  for(const [key,value] of entries){
   const old=target.getItem(key);
   target.setItem(key,JSON.stringify(value));
   written.push([key,old]);
  }
  return true;
 }catch{
  for(const [key,old] of written.reverse())try{if(old===null)target.removeItem(key);else target.setItem(key,old);}catch{}
  return report();
 }
}
export const writeStored=(key,value,storage)=>writeStoredAll([[key,value]],storage);
