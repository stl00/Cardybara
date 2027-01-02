// Problem reports a beta tester saves and sends by hand after a failed or partial read (#196).
// Page structure comes from problem-structure.js (the shared redaction in structure-report.js): ids, roles,
// vocabulary words and value shapes only. Card values are reported as read or missing, never as values.
// Nothing here sends anything anywhere.
import {redactStructureText} from './structure-report.js';
import {BILL_FIELDS,REASON_CODES,billState} from './completeness.js';

export const BILLING=BILL_FIELDS;
export const STRUCTURE_KEY='cardybara:problem-structure';
const BAD=['partial','failed','no_data','load_error','timeout','interrupted','ambiguous','navigation_changed','tab_closed'];
const REGION={'Amex US':'US','Amex HK':'HK','Amex CA':'CA','Amex UK':'UK','Chase':'US','BOA':'US','Citi US':'US','HSBC HK':'HK','SC HK':'HK'};

// Which billing fields each card has, in record order. Card ids hold tails, so they become card-1, card-2.
// A card whose page says no payment is due has no minimum or due date to read.
// A bank's readings sit in two places: `records` (the first page's amounts) and the assistant's records, `items`, which
// hold what each card's own page gave. Both keep earlier runs' readings, so a card in the run's own `coverage` is reported
// from there, with the reason a field is missing (#1617).
export function cardFields(records,items=[],coverage=[]){
 const ids=[...new Set([...Object.keys(records||{}),...items.map(i=>i.cardId),...coverage.map(c=>c?.cardId).filter(Boolean)])];
 return ids.map((id,i)=>{
  const fields=records?.[id]||{},own=items.filter(x=>x.cardId===id),keys=new Set([...Object.keys(fields),...own.map(x=>x.key)]);
  const minimum=[fields.minimum?.value??fields.minimum,...own.filter(x=>x.key==='minimum').map(x=>x.value)];
  const run=coverage.find(c=>c?.cardId===id&&Array.isArray(c.missing)),why=run?.reasons||{};
  const unprinted=Array.isArray(run?.notPrinted)?run.notPrinted:[];
  const {missing,notApplicable}=run?{missing:run.missing,notApplicable:run.notApplicable||[]}:billState(keys,{minimum,noPayment:keys.has('paymentStatus')});
  const reasons=Object.fromEntries(missing.filter(k=>BILLING.includes(k)&&REASON_CODES.includes(why[k])).map(k=>[k,why[k]]));
  return {card:'card-'+(i+1),fields:Object.fromEntries(BILLING.map(k=>[k,missing.includes(k)?'missing':notApplicable.includes(k)?'not_due':unprinted.includes(k)?'not_shown':'read'])),
   other:[...keys].filter(k=>!BILLING.includes(k)&&/^[A-Za-z]{1,40}$/.test(k)).sort(),...(Object.keys(reasons).length?{reasons}:{})};
 });
}
export const bankItems=(state,bank)=>(state?.agentRecords||[]).filter(i=>i?.bank===bank&&['card','billing'].includes(i.kind));

// Offer a report when the bank's job did not read everything, or a card misses a billing field.
export function needsReport(job,records,items=[]){
 if(!job||['queued','opening','navigating','capturing','cancelled'].includes(job.status))return false;
 if(BAD.includes(job.status)||job.readError)return true;
 return cardFields(records,items,job.sections?.card?.coverage).some(c=>Object.values(c.fields).includes('missing'));
}

// Fail closed: page text goes through the redaction again, and every other string has its digits masked, so a
// digit from the page can't survive even if a stored structure came from an older build. Run codes are ours.
const clean=v=>typeof v==='string'?redactStructureText(v).replace(/\p{N}/gu,'#'):Array.isArray(v)?v.map(clean):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[clean(k),clean(x)])):v;
// Ids, paths and hashes keep only vocabulary and generic page words; tags, roles, input types and language codes
// keep only a short code. Both again, so a structure stored by an older build cannot carry a name through.
const ident=v=>redactStructureText(String(v||''),true).replace(/\p{N}/gu,'#');
const code=v=>String(v??'').replace(/[^A-Za-z0-9-]/g,'').slice(0,20);
const tagLike=v=>String(v??'').replace(/[^A-Za-z-]/g,'').slice(0,20);
const shapeOnly=v=>typeof v==='string'?v.replace(/\p{N}/gu,'#'):Array.isArray(v)?v.map(shapeOnly):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[shapeOnly(k),shapeOnly(x)])):v;

export const PRIVACY_NOTE='Amounts, card numbers, names, dates and free text are replaced by placeholders: # for each digit, [word] or [字] for other words. Only generic label words remain.';
export function buildReport({build,version,bank,job,records,items=[],structure,diagnostic,createdAt=new Date().toISOString()}){
 const sections=Object.fromEntries(Object.entries(job?.sections||{}).map(([k,v])=>[k,{status:v?.status||null,...(v?.reason?{reason:v.reason}:{}),...(Array.isArray(v?.missing)?{missing:v.missing}:{})}]));
 const run={status:job?.status||null,phase:job?.phase||null,readError:job?.readError?clean(job.readError):null,received:job?.received??null,pages:job?.pages??null,rejected:job?.rejected??null,
  rejectReasons:Object.fromEntries(Object.entries(job?.rejectReasons||{}).map(([k,v])=>[k,typeof v==='number'?v:null])),sections,
  diagnostic:diagnostic?{adapterBuild:diagnostic.adapterBuild||null,language:diagnostic.language||null,locale:diagnostic.locale||null,cards:diagnostic.cards??null,fieldCount:diagnostic.fieldCount??null}:null};
 const page=structure?.report?pageShape(structure.report):null;
 // Card pages a reading opened (#890): each keyed by run position only, rows bounded like the first page's.
 const cards=(Array.isArray(structure?.cards)?structure.cards:[]).filter(p=>p?.report&&Array.isArray(p.report.rows)&&/^card-\d{1,3}$/.test(p.card)).slice(-MAX_CARD_PAGES)
  .map(p=>({card:p.card,capturedAt:/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(p.capturedAt)?p.capturedAt:null,...pageShape(p.report,MAX_CARD_ROWS)}));
 const report={schema:1,kind:'cardybara-problem-report',createdAt,extension:{version:version||null,build:build||null},bank,region:REGION[bank]||null,
  run:shapeOnly(run),cards:cardFields(records,items,job?.sections?.card?.coverage),structure:page||cards.length?{capturedAt:structure.capturedAt||null,...(page||{}),...(cards.length?{cards}:{})}:null,
  privacy:PRIVACY_NOTE};
 // The whole report stays within the size cap: the oldest card pages go first, the first page stays.
 while(report.structure?.cards?.length&&JSON.stringify(report).length>REPORT_MAX_CHARS){report.structure.cards.shift();if(!report.structure.cards.length)delete report.structure.cards;}
 return report;
}
const pageShape=(r,max=1500)=>({lang:tagLike(r.lang),path:ident(r.path),hashShape:ident(r.hashShape),title:clean(r.title||''),
 rows:(r.rows||[]).slice(0,max).map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k,['text','aria'].includes(k)?clean(v):k==='id'?ident(v):k==='tag'||k==='role'?code(v):typeof v==='string'?tagLike(v):typeof v==='boolean'?v:null])))});

// Card detail pages a bank's reading opens, kept besides the first page (#890): Citi US and BOA show billing only
// there. A page is keyed by the card's position in the run (card-1, card-2, ...), never by tail or name, and the
// list is bounded: at most MAX_CARD_PAGES pages of MAX_CARD_ROWS rows, oldest dropped first. `fresh` starts a run.
export const CARD_PAGE_BANKS=['Citi US','BOA'];
export const MAX_CARD_PAGES=6,MAX_CARD_ROWS=300,REPORT_MAX_CHARS=400000;
export function keepCardPage(entry,{position,capturedAt,report},fresh=false){
 if(!Number.isInteger(position)||position<1||position>999||!report||!Array.isArray(report.rows))return entry||null;
 const page={card:'card-'+position,capturedAt:capturedAt||null,report:{...report,rows:report.rows.slice(0,MAX_CARD_ROWS)}};
 return {...(entry||{}),cards:[...(fresh?[]:Array.isArray(entry?.cards)?entry.cards:[]),page].slice(-MAX_CARD_PAGES)};
}

// One way to gather a report, for the popup and the wallet page. Outside the extension (no chrome.storage) the
// report still holds the run and field states, with no page structure.
export const reportFileName=bank=>'cardybara-problem-report-'+String(bank).replace(/\W+/g,'-').toLowerCase()+'.json';
export async function collectReport(job,state,api=globalThis.chrome){
 const DIAG='cardybara:last-read-diagnostic';let got={},version=null;
 try{if(api?.storage?.local)got=await api.storage.local.get([STRUCTURE_KEY,DIAG])||{};}catch{}
 try{version=api?.runtime?.getManifest?.().version||null;}catch{}
 const diag=got[DIAG];
 return buildReport({build:state?.runtimeBuild,version,bank:job.bank,job,records:state?.records?.[job.bank],items:bankItems(state,job.bank),structure:got[STRUCTURE_KEY]?.[job.bank]||null,diagnostic:diag?.bank===job.bank?diag:null});
}

// Replay a report's page structure as synthetic text a reader can parse, for a failing fixture.
// Each # becomes a digit from a counter so amounts differ; date shapes (numeric, or with the page's month word) become the 12th of the month in 2030, which reads the same day-first or month-first.
// With `card` ('card-2'), the page kept for that card in the run instead of the first page.
export function replayText(report,card=null){
 let n=0;const digit=()=>String((n++%9)+1);
 const MON='(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';
 const monthFirst=new RegExp(`\\b(${MON})\\.? #{1,2},? #{4}(?![#\\d])`,'gi'),dayFirst=new RegExp(`(?<![#\\d])#{1,2} (${MON})\\.?,? #{4}(?![#\\d])`,'gi');
 const value=s=>s.replace(monthFirst,(_,m)=>m+' 12, 2030').replace(dayFirst,(_,m)=>'12 '+m+' 2030').replace(/(?<![#\d])#{1,2}\/#{1,2}\/#{4}(?![#\d])/g,'12/12/2030').replace(/(?<![#\d])#{4}-#{2}-#{2}(?![#\d])/g,'2030-12-12')
  .replace(/(?<![#\d,.])####(?![#\d,.])/g,'0000').replace(/#/g,digit).replace(/\[word\]/g,'Word').replace(/\[字\]/g,'字').replace(/\[x\]/g,'x');
 const rows=card?(report?.structure?.cards||[]).filter(p=>p.card===card).flatMap(p=>p.rows||[]):report?.structure?.rows||[];
 return rows.flatMap(r=>[r.aria,r.text].filter(Boolean)).map(value).join('\n');
}
