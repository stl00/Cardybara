import {PROVIDERS,FIELDS} from '../extension-next/providers.js';
import {applyAgentRecords} from './agentData.js';
import {TEXT_READING_FIELDS,validReading} from './live.js';
import {setAsideOffSite} from './offSiteCard.js';
const statuses=['queued','opening','navigating','capturing','updated','partial','no_data','needs_login','needs_confirmation','load_error','ambiguous','interrupted','cancelled','timeout','navigation_changed','tab_closed','cleared','disconnected'];
// The due date, autopay and no-payment status are kept as billing records, not as amounts; they join the live store too,
// so account sync carries them (#721). Only the value, its read time and whether rules or the model read it: never the evidence.
function addBilling(live,s,cards){
 const records=(Array.isArray(s.agentRecords)?s.agentRecords:[]).filter(i=>i?.kind==='billing'&&Object.hasOwn(PROVIDERS,i.bank));
 if(!records.length)return;
 for(const c of applyAgentRecords({cards:cards.map(({id,bank,currency})=>({id,bank,currency}))},records).cards){
  const keys=TEXT_READING_FIELDS.filter(k=>validReading(k,c[k])&&Number.isFinite(Date.parse(c.fieldDates?.[k])));
  if(!keys.length)continue;
  const entry=live[c.bank]??={patches:[],status:'partial'};
  let patch=entry.patches.find(p=>p.id===c.id);
  if(!patch)entry.patches.push(patch={id:c.id,fields:{},fieldCapturedAt:{},fieldSources:{}});
  for(const k of keys){patch.fields[k]=c[k];patch.fieldCapturedAt[k]=c.fieldDates[k];patch.fieldSources[k]=c.fieldSources[k].method==='rules-evidence-validated'?'rules':'ai';}
  patch.capturedAt=Object.values(patch.fieldCapturedAt).sort().at(-1);
  entry.attemptedAt??=patch.capturedAt;
 }
}
// Whether a job still has a bank tab the wallet can bring forward (focus-bank). The extension's state carries the tab id;
// the connector bridge carries only `hasTab` (#1117). The live store keeps the boolean, never a tab id.
const hasTab=job=>Number.isInteger(job?.tabId)||job?.hasTab===true||undefined;
export function collectorSnapshot(s,cards){
 if(!s||s.schema!==2||!Number.isSafeInteger(s.revision)||s.revision<0||!s.records||Array.isArray(s.records)||JSON.stringify(s).length>3000000||!Array.isArray(s.disabled)||s.disabled.some(b=>!Object.hasOwn(PROVIDERS,b)))throw Error('invalid_snapshot');
 if(s.run&&(!/^[a-zA-Z0-9-]{1,64}$/.test(s.run.id)||!['running','complete','interrupted','cancelled'].includes(s.run.status)||!Array.isArray(s.run.jobs)||s.run.jobs.length>7||s.run.jobs.some(j=>!Object.hasOwn(PROVIDERS,j.bank)||!statuses.includes(j.status))))throw Error('invalid_run');
 const live={};
 for(const [bank,records]of Object.entries(s.records)){
  if(!Object.hasOwn(PROVIDERS,bank)||!records||typeof records!=='object'||Array.isArray(records)||Object.keys(records).length>40)throw Error('invalid_bank');
  const patches=[];
  for(const [id,fields]of Object.entries(records)){
   const c=cards.find(c=>c.id===id&&c.bank===bank);if(!c)continue;
   if(!fields||typeof fields!=='object'||Array.isArray(fields)||Object.keys(fields).some(k=>!FIELDS.includes(k)))throw Error('invalid_field');
   const values={},dates={},sources={};
   for(const [k,f]of Object.entries(fields)){
    if(!f||!Number.isFinite(f.value)||Math.abs(f.value)>1e9||(!['balance','statementClosing'].includes(k)&&f.value<0)||f.currency!==c.currency||f.status!=='observed'||!Number.isFinite(Date.parse(f.capturedAt))||Date.parse(f.capturedAt)>Date.now()+60000||f.source?.region!==PROVIDERS[bank].region||f.source?.issuer!==PROVIDERS[bank].issuer||!PROVIDERS[bank].locales.includes(f.locale)||f.adapterVersion!=='1.1.0')throw Error('invalid_observation');
    values[k]=f.value;dates[k]=f.capturedAt;sources[k]={...f.source,locale:f.locale,adapterVersion:f.adapterVersion,currency:f.currency};
   }
   if(Object.keys(values).length)patches.push({id,fields:values,fieldCapturedAt:dates,fieldSources:sources,capturedAt:Object.values(dates).sort().at(-1)});
  }
  const job=s.run?.jobs.find(j=>j.bank===bank),settled=job&&setAsideOffSite(job,cards,Object.keys(records)).job;live[bank]={patches,hasTab:hasTab(job),status:settled?.status||'partial',receivedCount:job?.received??patches.length,attemptedAt:job?.finishedAt?new Date(job.finishedAt).toISOString():patches.map(p=>p.capturedAt).sort().at(-1)};
 }
 addBilling(live,s,cards);
 for(const job of s.run?.jobs||[])if(!live[job.bank])live[job.bank]={patches:[],hasTab:hasTab(job),receivedCount:0,status:job.status,attemptedAt:job.finishedAt?new Date(job.finishedAt).toISOString():undefined};
 return live;
}
