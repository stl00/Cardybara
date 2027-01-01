import {profileForCard,benefitPeriod} from './benefitRules.js';
import {creditCategoriesForRuleId} from './creditCategories.js';
import {cleanFeeDate,switchPeriod,neverApplies,switchInfo,cycleAfterSwitch} from './feeDate.js';
import {ruleRevisions,benefitView,isTrackableCredit,isListedBenefit,countQuota,facetFields} from './knowledge.js';
export const PERSONAL_SCHEMA=1;
const statuses=new Set(['unknown','unused','partial','used','skipped','dismissed','restored']);
// "Stop reminding" lasts across cycles, so it is keyed by card and rule, not by one cycle. Restoring
// appends a new event; the per-cycle marks are never touched, so they come back as they were.
const DISMISSAL=new Set(['dismissed','restored']);
export const dismissKey=(cardId,ruleId)=>JSON.stringify([cardId,ruleId]);
/** Keys of credits whose latest dismissal event is "dismissed". */
export function dismissedKeys(events){
 const latest=new Map();
 for(const e of events){if(!DISMISSAL.has(e.status))continue;const prev=latest.get(e.key);if(!prev||Date.parse(e.at)>Date.parse(prev.at)||e.at===prev.at&&e.id>prev.id)latest.set(e.key,e);}
 return new Set([...latest.values()].filter(e=>e.status==='dismissed').map(e=>e.key));
}
export const isDismissed=(task,dismissed)=>dismissed.has(dismissKey(task.cardId,task.ruleId));
/** Tasks the user still wants to hear about. */
export function activeTasks(tasks,events){const dismissed=dismissedKeys(events);return dismissed.size?tasks.filter(t=>!isDismissed(t,dismissed)):tasks;}
/** Every dismissed credit on these cards, newest first, for the list the user restores from. */
export function dismissedCredits(cards,events){
 const keys=dismissedKeys(events),rows=[];
 for(const card of cards)for(const b of profileForCard(card)?.benefits||[]){
  const key=dismissKey(card.id,b.knowledgeRuleId);if(!keys.has(key)||rows.some(r=>r.key===key))continue;
  const at=events.filter(e=>e.key===key).reduce((a,e)=>e.at>a?e.at:a,'');
  rows.push({key,cardId:card.id,ruleId:b.knowledgeRuleId,title:b.title,...(b.original?{original:structuredClone(b.original)}:{}),at});
 }
 return rows.sort((a,b)=>b.at.localeCompare(a.at)||a.key.localeCompare(b.key));
}
export const walletDayOf=at=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'}).format(at);
export const walletDay=()=>walletDayOf(new Date());
export function creditTasks(cards,asOf=walletDay()){
 const rows=[];
 for(const card of cards)for(const b of profileForCard(card)?.benefits||[]){
  if(!isTrackableCredit(b)||b.validFrom&&b.validFrom>asOf||b.validThrough&&b.validThrough<asOf||b.applicability)continue;
  const uses=countQuota(b),cycle=uses?b.facets.quota.period:b.period;
  // The key names the published cycle, so a mark survives when a fee date set later cuts the cycle short (#1183).
  const rule=uses?{...b,period:cycle}:b,span=benefitPeriod(rule,asOf,{feeDate:card.feeDate}),period=switchPeriod(rule,span,card.feeDate),limit=uses??(b.monthlyAmounts?.[Number(asOf.slice(5,7))-1]??b.amount);
  if(!period||period.end<asOf||!Number.isFinite(limit)||limit<=0)continue;
  const after=cycleAfterSwitch(rule,period,card.feeDate);
  rows.push({key:JSON.stringify([card.id,b.knowledgeRuleId,span.start,span.end]),cardId:card.id,ruleId:b.knowledgeRuleId,revisionId:b.revisionId,title:b.title,condition:b.condition,sourceIds:b.sourceIds,limit:!uses&&b.quantity?limit*b.quantity:limit,currency:b.currency||card.currency,period,cycle:cycle||null,...facetFields(b),requiresEnrollment:b.requiresEnrollment??null,...(b.anniversarySwitch?{switch:switchInfo(b,card.feeDate)}:{}),...(after?{nextCycle:after}:{}),categories:creditCategoriesForRuleId(b.knowledgeRuleId),...(b.original?{original:structuredClone(b.original)}:{}),...(b.translations?{translations:structuredClone(b.translations)}:{}),...(b.coupon?{coupon:structuredClone(b.coupon)}:{})});
 }
 return rows.sort((a,b)=>a.period.end.localeCompare(b.period.end)||a.cardId.localeCompare(b.cardId));
}
/** Periods that only a fee date the user set can place on the calendar. */
const FEE_DATE_PERIODS=new Set(['account-anniversary','fee-month-year']);
/** Credits on this card that reset on the account anniversary and are in force today. */
export function anniversaryCredits(card,asOf=walletDay()){
 return (profileForCard(card)?.benefits||[]).filter(b=>isTrackableCredit(b)&&['account-anniversary','fee-month-year'].includes(b.period)&&!b.applicability&&!(b.validFrom&&b.validFrom>asOf)&&!(b.validThrough&&b.validThrough<asOf));
}
/**
 * Card-year credits of cards with no usable fee date. Without the date there is no cycle, and none is guessed
 * (no calendar-year fallback), so they are not tasks; they stay in the list as a row that asks for the date.
 * Setting it turns each row into a normal cycle task (see creditTasks), whose key then carries the cycle.
 */
export function feeDateNeededRows(cards,asOf=walletDay()){
 const rows=[];
 for(const card of cards){
  if(cleanFeeDate(card.feeDate))continue;
  for(const b of profileForCard(card)?.benefits||[]){
   if(!isListedBenefit(b)||!FEE_DATE_PERIODS.has(countQuota(b)?b.facets.quota.period:b.period)||b.validFrom&&b.validFrom>asOf||b.validThrough&&b.validThrough<asOf||b.applicability||neverApplies(b,card.feeDate,asOf))continue;
   const limit=b.monthlyAmounts?.[Number(asOf.slice(5,7))-1]??b.amount,known=Number.isFinite(limit)&&limit>0;
   rows.push({state:'needs-fee-date',key:JSON.stringify([card.id,b.knowledgeRuleId,'needs-fee-date']),cardId:card.id,ruleId:b.knowledgeRuleId,revisionId:b.revisionId,title:b.title,condition:b.condition,sourceIds:b.sourceIds,limit:known?(b.quantity?limit*b.quantity:limit):null,currency:b.currency||card.currency,cycle:b.period||null,...facetFields(b),...(b.anniversarySwitch?{switch:switchInfo(b,card.feeDate)}:{}),categories:creditCategoriesForRuleId(b.knowledgeRuleId),...(b.original?{original:structuredClone(b.original)}:{}),...(b.translations?{translations:structuredClone(b.translations)}:{})});
  }
 }
 return rows.sort((a,b)=>a.cardId.localeCompare(b.cardId)||a.ruleId.localeCompare(b.ruleId));
}

const isRealDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
export const OFF_CYCLE_KEYS=['four-year','one-off'];
const CYCLE_PERIODS=new Set(['calendar-year','calendar-quarter','calendar-half-year','calendar-month','account-anniversary','fee-month-year']);
// per-stay and per-trip are standing perks, not one-off rows (#1368): see benefitView.
export const ONE_OFF_PERIODS=new Set(['activation-based','fixed-date','promotion-period']);
/** Date four years after a day (same month and day; every date that can be used on Feb 29 has a Feb 29 four years on). */
export const nextFourYears=day=>{const d=new Date(day+'T00:00:00Z');d.setUTCFullYear(d.getUTCFullYear()+4);return d.toISOString().slice(0,10);};
/**
 * Credit and promo rules that are not a calendar or card-year cycle task and not a needs-fee-date row. Each is exactly one of:
 * four-year (marked with the date used; next date = +4 years), one-off (explicit row, mark used / not relevant),
 * ongoing (a perk to read, no cycle, no marks), cycle-not-stated (an amount with no period the issuer states: no reset date, no
 * reminder, no marks, not counted). A cycle rule with no positive public limit also lands in ongoing, never nowhere.
 */
export function offCycleRows(cards,asOf=walletDay()){
 const rows=[];
 for(const card of cards)for(const b of profileForCard(card)?.benefits||[]){
  if(!isListedBenefit(b)||b.validFrom&&b.validFrom>asOf||b.validThrough&&b.validThrough<asOf||b.applicability||neverApplies(b,card.feeDate,asOf))continue;
  const limit=b.monthlyAmounts?.[Number(asOf.slice(5,7))-1]??b.amount,hasLimit=Number.isFinite(limit)&&limit>0;
  const uses=countQuota(b),cycle=uses?b.facets.quota.period:b.period;
  if(CYCLE_PERIODS.has(cycle)){
   if(FEE_DATE_PERIODS.has(cycle)&&!cleanFeeDate(card.feeDate))continue; // needs-fee-date row
   if(isTrackableCredit(b)&&(hasLimit||uses)&&benefitPeriod(uses?{...b,period:cycle}:b,asOf,{feeDate:card.feeDate}))continue; // cycle task
  }
  const kind=b.period==='rolling-four-years'?'four-year':benefitView(b)==='perk'?'ongoing':ONE_OFF_PERIODS.has(b.period)?'one-off':!b.period&&hasLimit?'cycle-not-stated':'ongoing';
  rows.push({state:kind,key:kind==='ongoing'||kind==='cycle-not-stated'?dismissKey(card.id,b.knowledgeRuleId):JSON.stringify([card.id,b.knowledgeRuleId,kind]),cardId:card.id,ruleId:b.knowledgeRuleId,revisionId:b.revisionId,title:b.title,condition:b.condition,sourceIds:b.sourceIds,limit:hasLimit?(b.quantity?limit*b.quantity:limit):null,currency:b.currency||card.currency,period:b.period||null,...facetFields(b),categories:creditCategoriesForRuleId(b.knowledgeRuleId),...(b.original?{original:structuredClone(b.original)}:{}),...(b.translations?{translations:structuredClone(b.translations)}:{})});
 }
 return rows.sort((a,b)=>a.cardId.localeCompare(b.cardId)||a.ruleId.localeCompare(b.ruleId));
}
/** A spend-unlocked credit counts once the user marked it unlocked, or marked it used. */
export const isUnlockedMark=mark=>!!mark&&(mark.unlocked===true||mark.status==='used'||mark.status==='partial');
/** True while a spend-unlocked row is still behind its threshold: shown as locked, never as money to use. */
export function isLocked(row,events){return !!row.spendUnlock&&!isUnlockedMark(latestOf(events,row.key));}
export const latestOf=(events,key)=>events.filter(e=>e.key===key).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)||String(b.id).localeCompare(String(a.id)))[0];
// The terms that decide what a mark means. Wording, evidence and sources can change without touching what the user recorded.
const MARK_TERMS=['amount','monthlyAmounts','currency','quantity','period'];
const termsCache=new Map();
function revisionTerms(ruleId,revisionId){
 if(!termsCache.has(revisionId)){const r=ruleRevisions(ruleId).find(r=>r.revisionId===revisionId);termsCache.set(revisionId,r?Object.fromEntries(MARK_TERMS.map(f=>[f,r.terms?.[f]??null])):null);}
 return termsCache.get(revisionId);
}
/**
 * How a mark reads under the rule revision a row uses now (#771): 'current' (same revision), 'carried' (an older revision
 * of the same rule with the same amount, currency, quantity and period), 'changed' (one of those changed since) or
 * 'missing' (another rule, or a revision the knowledge data no longer has). Null without a mark.
 * `terms(ruleId,revisionId)` is the revision lookup; tests may pass their own.
 */
export function markRevision(mark,ruleId,revisionId,{terms=revisionTerms}={}){
 if(!mark)return null;
 if((mark.revisionId??null)===(revisionId??null))return 'current';
 if(!mark.revisionId||!revisionId||!ruleId||!mark.revisionId.startsWith(ruleId+'@'))return 'missing';
 const then=terms(ruleId,mark.revisionId),now=terms(ruleId,revisionId);
 if(!then||!now)return 'missing';
 return MARK_TERMS.every(f=>JSON.stringify(then[f]??null)===JSON.stringify(now[f]??null))?'carried':'changed';
}
const ruleOfKey=key=>{try{return JSON.parse(key)[1]}catch{return null}};
/** Status of an off-cycle row: four-year -> {status:'available'|'used', usedOn, nextEligible}; one-off -> unknown|used|skipped; ongoing -> null.
 * `changed` with `mark`: the latest mark was made before the amount, currency, quantity or period changed, so it needs confirming. */
export function offCycleStatus(row,events,options){
 if(row.state==='ongoing'||row.state==='cycle-not-stated')return null;
 const latest=latestOf(events,row.key),rev=latest&&latest.revisionId?markRevision(latest,row.ruleId||ruleOfKey(row.key),row.revisionId,options):latest?'current':null;
 if(rev==='changed'&&(row.state==='four-year'?latest.status==='used':latest.status!=='unknown'))return row.state==='four-year'?{status:'available',usedOn:null,nextEligible:null,changed:true,mark:latest}:{status:'unknown',changed:true,mark:latest};
 // A four-year date never depended on the revision; a revision the data no longer has keeps that.
 if(row.state==='four-year'){const used=latest?.status==='used'&&latest.usedOn;return used?{status:'used',usedOn:latest.usedOn,nextEligible:nextFourYears(latest.usedOn)}:{status:'available',usedOn:null,nextEligible:null};}
 return {status:rev&&rev!=='missing'?latest.status:'unknown'};
}
/**
 * The latest mark of a cycle task and what it counts as (#771). A cycle that ended before asOf keeps a mark made under an
 * older revision of the same rule: it is history, not a claim about today's terms. A current cycle keeps it while the
 * amount, currency, quantity and period are unchanged; otherwise it is unknown with `changed` and the earlier `mark`.
 */
export function taskMark(task,events,asOf=walletDay(),options){
 const latest=latestOf(events,task.key),rev=markRevision(latest,task.ruleId||ruleOfKey(task.key),task.revisionId,options);
 if(!latest||rev==='missing')return {status:'unknown',mark:null,changed:false};
 if(rev==='changed'&&!(task.period&&task.period.end<asOf))return {status:'unknown',mark:latest,changed:latest.status!=='unknown'};
 return {status:latest.status||'unknown',mark:latest,changed:false};
}
/** The mark a credit had before it was marked used, so undoing that gives back what the user recorded: {status, details}. */
export function beforeUsed(task,events,asOf=walletDay()){
 let rest=events;for(let last=latestOf(rest,task.key);last?.status==='used';last=latestOf(rest,task.key)){const id=last.id;rest=rest.filter(e=>e.id!==id);}
 const {status,mark,changed}=taskMark(task,rest,asOf);
 return {status,details:changed||!mark?{}:{...(mark.usage?{usage:mark.usage}:{}),...(mark.uses!=null&&['unused','partial'].includes(status)?{uses:mark.uses}:{}),...(mark.unlocked?{unlocked:true}:{})}};
}
export function taskStatus(task,events,asOf,options){return taskMark(task,events,asOf,options).status;}
// Optional fields of a mark (#1246). Older cached builds drop them and keep the mark.
const unlockedOf=e=>e.unlocked===true?{unlocked:true}:{};
/** `today` is the last day a use may be dated; a server, whose own day can be behind the user's, passes it. */
export function validatePersonalEvent(e,{today=walletDay()}={}){
 if(!e||e.schema!==1||typeof e.id!=='string'||e.id.length>100||typeof e.key!=='string'||e.key.length>600||!statuses.has(e.status)||typeof e.at!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(e.at)||!Number.isFinite(Date.parse(e.at))||Date.parse(e.at)>Date.now()+300000)throw Error('invalid_personal_event');
 const key=JSON.parse(e.key);
 if(DISMISSAL.has(e.status)){if(!Array.isArray(key)||key.length!==2||key.some(x=>typeof x!=='string'||!x)||!key[1].startsWith('rule.')||e.usage!=null||e.revisionId!=null)throw Error('invalid_personal_dismissal');return {schema:1,id:e.id,key:e.key,status:e.status,at:e.at,revisionId:null};}
 if(Array.isArray(key)&&key.length===3){
  const [card,rule,kind]=key,ok=[card,rule,kind].every(x=>typeof x==='string'&&x)&&rule.startsWith('rule.')&&OFF_CYCLE_KEYS.includes(kind);
  if(!ok||e.usage!=null||(e.revisionId!=null&&(typeof e.revisionId!=='string'||!e.revisionId.startsWith(rule+'@'))))throw Error('invalid_personal_key');
  const allowed=kind==='four-year'?['used','unknown','unused']:['used','skipped','unknown'];
  if(!allowed.includes(e.status))throw Error('invalid_personal_key');
  if(kind==='four-year'&&e.status==='used'){if(!isRealDate(e.usedOn)||e.usedOn>today)throw Error('invalid_used_on');}else if(e.usedOn!=null)throw Error('invalid_used_on');
  return {schema:1,id:e.id,key:e.key,status:e.status,at:e.at,...(e.usedOn?{usedOn:e.usedOn}:{}),...unlockedOf(e),revisionId:typeof e.revisionId==='string'&&e.revisionId.length<300?e.revisionId:null};
 }
 if(!Array.isArray(key)||key.length!==4||key.some(x=>typeof x!=='string')||!key[1].startsWith('rule.')||!/^\d{4}-\d{2}-\d{2}$/.test(key[2])||!/^\d{4}-\d{2}-\d{2}$/.test(key[3])||key[2]>key[3])throw Error('invalid_personal_key');
 if(e.revisionId!=null&&(typeof e.revisionId!=='string'||!e.revisionId.startsWith(key[1]+'@')))throw Error('invalid_personal_revision');
 let usage;if(e.usage!=null){const u=e.usage;if(!['used','partial'].includes(e.status)||!u||!Number.isFinite(u.amount)||u.amount<0||!Number.isFinite(u.limit)||u.limit<=0||u.amount>u.limit||!(u.value===null||Number.isFinite(u.value)&&u.value>=0&&u.value<=u.amount)||!['USD','HKD','CAD','CNY','GBP'].includes(u.currency)||typeof u.title!=='string'||u.title.length>200||typeof u.date!=='string'||u.date<key[2]||u.date>key[3]||!/^\d{4}-\d{2}-\d{2}$/.test(u.date)||new Date(u.date+'T00:00:00Z').toISOString().slice(0,10)!==u.date||u.date>today)throw Error('invalid_credit_usage');usage={amount:u.amount,value:u.value,limit:u.limit,currency:u.currency,title:u.title,date:u.date};}
 if(e.uses!=null&&!(Number.isInteger(e.uses)&&e.uses>=0&&e.uses<=100&&['unused','partial','used'].includes(e.status)))throw Error('invalid_quota_uses');
 return {schema:1,id:e.id,key:e.key,status:e.status,at:e.at,...(usage?{usage}:{}),...(e.uses!=null?{uses:e.uses}:{}),...unlockedOf(e),revisionId:typeof e.revisionId==='string'&&e.revisionId.length<300?e.revisionId:null};
}
export function reminderTasks(tasks,events,asOf=walletDay(),days=3){const now=Date.parse(asOf+'T00:00:00Z');return activeTasks(tasks,events).filter(t=>!isLocked(t,events)&&['unknown','unused','partial'].includes(taskStatus(t,events,asOf))&&(Date.parse(t.period.end+'T00:00:00Z')-now)/86400000<=days);}
/**
 * Four-year credits the user marked used with a date and still wants to hear about, each with the day it can be
 * used again. An unmarked row has no next date and never appears (it is not guessed). Rows come from offCycleRows,
 * so a card the user does not hold has none; "stop reminding" is honoured like for cycle credits.
 */
export function fourYearReuse(rows,events){
 return activeTasks(rows.filter(r=>r.state==='four-year'),events).map(row=>({row,status:offCycleStatus(row,events)})).filter(({status})=>status?.status==='used'&&status.nextEligible).map(({row,status})=>({row,usedOn:status.usedOn,nextEligible:status.nextEligible}));
}
