import {parseMonthDay,readDayOf} from './dueYear.js';
export const LIVE_KEY='cardybara-bank-live-v1';
const numeric=['balance','available','statement','statementClosing','minimum','creditLimit','bankRawBalance','offers'];
// The bank statements that nothing needs paying, the only text a no-payment reading may hold.
export const NO_PAYMENT=/^(?:暫時毋須付款|暂时毋须付款|No payment (?:is )?(?:required|due)|Payment not required at this time|You (?:don['’]t|do not) have a payment due right now)(?:[。.!！])?$/i;
// The non-numeric readings (#721), each with the one format it may take; anything else is not a reading.
const TEXT_READINGS={
 due:v=>/^\d{4}-\d{2}-\d{2}$/.test(v)&&readDayOf(v)===v,
 // Month and day as printed: no year is added here, the wallet infers it from the read day (cardDue).
 duePartial:v=>v.length<=20&&v===v.trim()&&!/[\r\n]/.test(v)&&parseMonthDay(v)!==null,
 autopay:v=>v==='on'||v==='off',
 paymentStatus:v=>NO_PAYMENT.test(v),
 // The statement closing date a bank prints with its year (Citi, #788).
 statementDate:v=>/^\d{4}-\d{2}-\d{2}$/.test(v)&&readDayOf(v)===v,
};
export const TEXT_READING_FIELDS=Object.keys(TEXT_READINGS);
// Readings kept on this device only, not in the synced wallet (#788): a build on wallet format 4 would drop them when
// it merges, and one field is not worth stopping older builds from syncing. #852 moved the wallet to format 5 and missed
// them, so format 5 builds still drop them. Move them into READING_FIELDS with the next format bump (a test enforces it).
export const LOCAL_ONLY_READINGS=['statementDate'];
export const validReading=(key,v)=>numeric.includes(key)?typeof v==='number'&&Number.isFinite(v):Object.hasOwn(TEXT_READINGS,key)&&typeof v==='string'&&TEXT_READINGS[key](v);
export function mergeBankResult(previous,result){
 const map=new Map((previous?.patches||[]).map(p=>[p.id,p]));
 for(const patch of result.patches||[]){
  const old=map.get(patch.id),fields={...old?.fields},fieldCapturedAt={...Object.fromEntries(Object.keys(old?.fields||{}).map(k=>[k,old.fieldCapturedAt?.[k]||old.capturedAt]))},fieldSources={...old?.fieldSources};
  for(const [key,value]of Object.entries(patch.fields||{})){const time=patch.fieldCapturedAt?.[key]||patch.capturedAt;if(!Number.isFinite(Date.parse(time))||(fieldCapturedAt[key]&&Date.parse(time)<Date.parse(fieldCapturedAt[key])))continue;fields[key]=value;fieldCapturedAt[key]=time;if(patch.fieldSources?.[key])fieldSources[key]=patch.fieldSources[key];else delete fieldSources[key];}
  map.set(patch.id,{...patch,fields,fieldCapturedAt,fieldSources});
 }
 return {...result,receivedCount:result.patches?.length||0,patches:[...map.values()]};
}
export function applyLive(base,live={}){
 const cards=base.cards.map(card=>{
  const entry=live[card.bank],patch=entry?.patches?.find(p=>p.id===card.id);
  if(!patch||!Number.isFinite(Date.parse(patch.capturedAt)))return card;
  const next={...card,fieldDates:{...Object.fromEntries(['balance','available','statement','statementClosing','minimum','creditLimit','due','autopay','offers','statementDate'].filter(k=>card[k]!=null).map(k=>[k,card.updated+'T00:00:00Z'])),...card.fieldDates}};
  for(const [k,v]of Object.entries(patch.fields||{})){
   if(!validReading(k,v))continue;
   // A card the bank page found has no seed date (`updated`), so any reading is newer than what it holds. For a date,
   // autopay or payment status only a value the card holds can be newer: `updated` moves with the balance (#585, #626).
   const held=numeric.includes(k)||card[k]!=null,oldDate=held?card.fieldDates?.[k]||(card.updated?card.updated+'T00:00:00Z':''):'',fieldTime=patch.fieldCapturedAt?.[k]||patch.capturedAt;
   if(!Number.isFinite(Date.parse(fieldTime))||(oldDate&&Date.parse(fieldTime)<Date.parse(oldDate)))continue;
   next[k]=v;next.fieldDates[k]=fieldTime;
   if(patch.fieldSources?.[k])next.fieldSources={...next.fieldSources,[k]:patch.fieldSources[k]};
  }
  if(next.fieldDates.balance)next.updated=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(next.fieldDates.balance));
  return next;
 });
 return {...base,asOf:[base.asOf,...cards.map(c=>c.updated)].filter(Boolean).sort().at(-1),cards,connections:base.connections.map(c=>{
  const entry=live[c.bank];if(!entry?.attemptedAt||entry.attemptedAt<(c.lastAttemptAt||''))return c;
  const received=entry.receivedCount??entry.patches?.length??0,updated=received>0&&['updated','partial'].includes(entry.status);
  return {...c,lastAttemptAt:entry.attemptedAt,liveStatus:entry.status,liveTabId:entry.tabId,liveCount:received,
   ...(updated?{status:'partial',outcome:'live_partial',note:`本机 Chrome 已读取 ${received} 张卡的可见字段；其他金额、积分与账单保留各自原采集日期。`}:{outcome:'live_failed',note:'本次未读取新数据；保留此前成功读取的字段和原采集日期。'} )};
 })};
}
