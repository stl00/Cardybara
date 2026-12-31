// Read-health reports (#1132, owner 2026-12-13, #1126): the one line the connector sends after a bank read, so a bank page
// change is noticed within a day. Content-free: no card, amount, offer, page text, account or user id, session token or
// device id. Pure functions, no chrome.* and no network: the connector, the gateway and the tests share them, and both
// sides hold a body to the same allow-list (healthProblems; an unknown key rejects it).
import {PROVIDERS} from './providers.js';
import {sectionDone} from './completeness.js';

export const HEALTH_PATH='/v1/connector/health';
// The connector's stored switch. Absent is on; only `false` is off.
export const HEALTH_SETTING='cardybara:health-reports';
export const HEALTH_KEYS=['bank','connector','recipe','outcome','read','duration'];
export const HEALTH_OUTCOMES=['ok','partial','structure_changed','needs_login','cancelled','no_data'];
export const HEALTH_READS=['statement','points','offers'];
export const HEALTH_DURATIONS=['lt10s','10_30s','30_60s','1_3m','gte3m'];
export const MAX_HEALTH_BYTES=512;
const CONNECTOR_VERSION=/^\d{1,5}(?:\.\d{1,5}){0,3}$/;

/** Reasons a report breaks the allow-list; empty when it may be sent (connector) or counted (gateway). */
export function healthProblems(body){
 if(!body||typeof body!=='object'||Array.isArray(body))return ['not_an_object'];
 const problems=[];
 if(Object.keys(body).some(k=>!HEALTH_KEYS.includes(k)))problems.push('unknown_key');
 if(typeof body.bank!=='string'||!Object.hasOwn(PROVIDERS,body.bank))problems.push('bank');
 if(typeof body.connector!=='string'||!CONNECTOR_VERSION.test(body.connector))problems.push('connector');
 if(!Number.isSafeInteger(body.recipe)||body.recipe<1||body.recipe>1e9)problems.push('recipe');
 if(!HEALTH_OUTCOMES.includes(body.outcome))problems.push('outcome');
 if(!Array.isArray(body.read)||body.read.length>HEALTH_READS.length||new Set(body.read).size!==body.read.length||!body.read.every(r=>HEALTH_READS.includes(r)))problems.push('read');
 if(!HEALTH_DURATIONS.includes(body.duration))problems.push('duration');
 return problems;
}

export const durationBucket=ms=>!(ms>=10000)?'lt10s':ms<30000?'10_30s':ms<60000?'30_60s':ms<180000?'1_3m':'gte3m';

/**
 * The outcome code of a finished job, or null when nothing was read (the bank is paused by its recipe). readBefore: the
 * connector holds readings of this bank from an earlier read. A signed-in page that gave nothing is structure_changed
 * when something says it should have: it showed a card (job.identified) or this bank was read before; else no_data.
 */
export function outcomeOf(job,readBefore=false){
 const status=job?.status;
 if(job?.diagnostic?.code==='reading_paused')return null;
 // An offer list that was not read to its end does not lower the bank's own status (#1617), but the report still says so.
 if(status==='updated')return job.sections?.offer?.status&&!sectionDone(job.sections.offer)?'partial':'ok';
 if(status==='partial')return 'partial';
 if(status==='needs_login'||status==='needs_confirmation')return 'needs_login';
 if(['cancelled','interrupted','tab_closed','disconnected','cleared'].includes(status))return 'cancelled';
 if(status==='no_data'||status==='ambiguous')return job.identified>0||readBefore?'structure_changed':'no_data';
 return 'no_data';
}

/** Which kinds of content the job read; names only, never how many or what. */
export function readOf(job){
 const s=job?.sections||{};
 return HEALTH_READS.filter(kind=>kind==='statement'?job?.received>0:kind==='points'?s.reward?.count>0:s.offer?.count>0);
}

/** The report for one finished job, or null when there is none to send (or it would not pass the allow-list). */
export function healthReport(job,{connector,recipe,readBefore=false,now=Date.now()}={}){
 const outcome=outcomeOf(job,readBefore);
 if(!outcome)return null;
 const body={bank:job.bank,connector,recipe,outcome,read:readOf(job),duration:durationBucket((job.finishedAt||now)-job.startedAt)};
 return healthProblems(body).length?null:body;
}
