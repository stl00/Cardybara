// The wallet document as sync sends it (stl00/Cardybara#1145, #1163): the same document written shorter so a long-used
// wallet fits the server's size and value limits (`WALLET_MAX_BYTES`, `MAX_NODES` in gateway/src/walletSchema.js).
// Nothing is dropped: `expandWalletWire(compactWalletWire(doc))` gives back every record.
//
// What stays visible to the server's content check: every section is still a JSON object, and every field that can
// hold text the user or a bank wrote (a credit's usage title, card ids, rule ids) is still a JSON value under a named
// key. Only fields of a fixed shape are joined into one string per mark, space-separated, each checked against its own
// pattern on the way in and out: the event id, the cycle's first and last day, the status word and the time it was
// marked. No compression and no base64. A mark that does not fit the shape exactly stays in `events` as it was.
//
//   personalBenefits: {schema:1, events:[...marks that do not fit], cycles:[{card, rule, revisionId, marks:[row]}]}
//   row: "<id> <first day> <last day> <status> <marked at>"; format 9 leaves out the status `used`. A mark with an amount used is
//     ["<row> <amount> <value|null> <limit> <currency> <used on>", {title}]; format 8 wrote [row, usage], still read.
//     Format 12 writes a cycle that is one whole calendar month as "<year-month>" in place of its first and last day.
//   paymentMarks: {schema:1, marks:[...marks that do not fit], cards:[{card, marks:["<date|yearless> <marked at> <bill date or label>"]}]}
//   (format 9 leaves out the kind `date`)
//   (the bill's yearless label is the bank's own text and comes last, so it may hold spaces).
//
// Format 9 (#1163) adds the sections below. Each replaces its list only when expanding the short form gives back exactly
// what went in; otherwise the section is sent as it was.
//   costLedger: {schema:1, cards:[{card, events:[{kind, id, at, value}]}]}  (schema, card id and key follow from these)
//   bankReadings: banks.<bank>.short instead of .patches: [{id, capturedAt, fields, read:{at?, source?, sources?}}]
//     A field's read time is the patch's own unless `read.at` names it; its source is `read.source` unless
//     `read.sources` names it (null: the field had none).
//   rewardReadings: {schema:1, cards:[{card, bank, rows:["<amount> <unit> <read at> <rules|ai|-> <label>"]}]}
//   manualBalances: {schema:1, programmes:[{programmeId, rows:["<card> <amount|null> <entered at>"]}]}
//
// Any document can be expanded, compact or not, so a backup and a server copy go through the same path.

const ID=/^[A-Za-z0-9-]{1,100}$/,DAY=/^\d{4}-\d{2}-\d{2}$/,AT=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const STATUSES=new Set(['unknown','unused','partial','used','skipped']);
const plain=v=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.getPrototypeOf(v)===Object.prototype;
const EVENT_KEYS=new Set(['schema','id','key','status','at','usage','revisionId']);
const order=field=>(a,b)=>a[field]<b[field]?-1:a[field]>b[field]?1:0;
const byId=order('id'),byKey=order('key');
const USAGE_KEYS=['amount','value','limit','currency','title','date'];
const stable=v=>JSON.stringify(v,(k,x)=>plain(x)?Object.fromEntries(Object.keys(x).sort().map(n=>[n,x[n]])):x);
/** The short form when it expands back to exactly `section`, else `section` itself. */
function lossless(section,short,expand){
 let back;try{back=expand(short);}catch{return section}
 return stable(back)===stable(section)?short:section;
}
const only=(v,keys)=>plain(v)&&Object.keys(v).every(k=>keys.includes(k));
const number=text=>{const n=Number(text);if(text===''||!Number.isFinite(n))throw bad();return n;};

/** The cycle mark split into its parts, or null when it cannot be written as a row and still come back exactly. */
function cycleMark(e){
 if(!plain(e)||e.schema!==1||!Object.keys(e).every(k=>EVENT_KEYS.has(k)))return null;
 if(typeof e.id!=='string'||!ID.test(e.id)||!STATUSES.has(e.status)||typeof e.at!=='string'||!AT.test(e.at))return null;
 if(!(e.revisionId===null||typeof e.revisionId==='string'))return null;
 if(e.usage!==undefined&&!plain(e.usage))return null;
 let key;try{key=JSON.parse(e.key);}catch{return null}
 if(!Array.isArray(key)||key.length!==4||!key.every(x=>typeof x==='string')||!DAY.test(key[2])||!DAY.test(key[3])||JSON.stringify(key)!==e.key)return null;
 return {card:key[0],rule:key[1],start:key[2],end:key[3]};
}

function compactBenefits(section){
 if(!plain(section)||section.schema!==1||!Array.isArray(section.events))return section;
 const events=[],cycles=new Map();
 for(const e of section.events){
  const m=cycleMark(e);
  if(!m){events.push(e);continue;}
  const group=JSON.stringify([m.card,m.rule,e.revisionId]);
  if(!cycles.has(group))cycles.set(group,{card:m.card,rule:m.rule,revisionId:e.revisionId,marks:[]});
  const row=`${e.id} ${cycleText(m.start,m.end)}${e.status==='used'?'':' '+e.status} ${e.at}`;
  cycles.get(group).marks.push(e.usage===undefined?row:usageMark(row,e.usage));
 }
 return {...section,events,cycles:[...cycles.values()]};
}

const MONTH=/^\d{4}-(?:0[1-9]|1[0-2])$/;
const monthEnd=month=>new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),0)).toISOString().slice(0,10);
const cycleText=(start,end)=>{const month=start.slice(0,7);return MONTH.test(month)&&start===month+'-01'&&end===monthEnd(month)?month:`${start} ${end}`;};

/** The amount used written into the row, its title kept as a JSON value; `usage` as it is when the row cannot hold it. */
function usageMark(row,u){
 if(!only(u,USAGE_KEYS)||Object.keys(u).length!==USAGE_KEYS.length||typeof u.title!=='string'||typeof u.date!=='string'||!DAY.test(u.date)||typeof u.currency!=='string'||!/^[A-Z]{3}$/.test(u.currency)
  ||!Number.isFinite(u.amount)||!Number.isFinite(u.limit)||!(u.value===null||Number.isFinite(u.value)))return [row,u];
 return [`${row} ${u.amount} ${u.value} ${u.limit} ${u.currency} ${u.date}`,{title:u.title}];
}

const bad=()=>Error('invalid_wallet_document');
function expandBenefits(section){
 if(!plain(section)||section.cycles===undefined)return section;
 const {cycles,...rest}=section;
 if(!Array.isArray(cycles)||!Array.isArray(rest.events))throw bad();
 const events=[...rest.events];
 for(const c of cycles){
  if(!plain(c)||typeof c.card!=='string'||typeof c.rule!=='string'||!(c.revisionId===null||typeof c.revisionId==='string')||!Array.isArray(c.marks))throw bad();
  for(const mark of c.marks){
   const [row,extra]=typeof mark==='string'?[mark]:Array.isArray(mark)&&mark.length===2&&plain(mark[1])?mark:[];
   const parts=typeof row==='string'?row.split(' '):[];
   if(MONTH.test(parts[1]))parts.splice(1,1,parts[1]+'-01',monthEnd(parts[1]));
   if(parts.length===4||parts.length===9)parts.splice(3,0,'used');
   const long=parts.length===10;
   if(!long&&parts.length!==5)throw bad();
   const [id,start,end,status,at]=parts;
   if(!ID.test(id)||!DAY.test(start)||!DAY.test(end)||!STATUSES.has(status)||!AT.test(at))throw bad();
   let usage=extra;
   if(long){
    const [amount,value,limit,currency,date]=parts.slice(5);
    if(!only(extra,['title'])||typeof extra.title!=='string'||!DAY.test(date))throw bad();
    usage={amount:number(amount),value:value==='null'?null:number(value),limit:number(limit),currency,title:extra.title,date};
   }
   events.push({schema:1,id,key:JSON.stringify([c.card,c.rule,start,end]),status,at,...(usage?{usage}:{}),revisionId:c.revisionId});
  }
 }
 // The ledger is a set; both ends keep it in id order so a copy that went through the wire compares equal.
 return {...rest,events:events.sort(byId)};
}

const KINDS=new Set(['date','yearless']);
/** A handled-bill mark split into its parts, or null when it cannot be written as a row and still come back exactly. */
function billMark(m){
 if(!plain(m)||Object.keys(m).length!==2||typeof m.key!=='string'||typeof m.at!=='string'||!AT.test(m.at))return null;
 let key;try{key=JSON.parse(m.key);}catch{return null}
 if(!Array.isArray(key)||key.length!==3||!key.every(x=>typeof x==='string')||!KINDS.has(key[1])||JSON.stringify(key)!==m.key)return null;
 return {card:key[0],kind:key[1],value:key[2]};
}
function compactMarks(section){
 if(!plain(section)||section.schema!==1||!Array.isArray(section.marks))return section;
 const marks=[],cards=new Map();
 for(const m of section.marks){
  const b=billMark(m);
  if(!b){marks.push(m);continue;}
  if(!cards.has(b.card))cards.set(b.card,{card:b.card,marks:[]});
  cards.get(b.card).marks.push(`${b.kind==='date'?'':b.kind+' '}${m.at} ${b.value}`);
 }
 return {...section,marks,cards:[...cards.values()]};
}
function expandMarks(section){
 if(!plain(section)||section.cards===undefined)return section;
 const {cards,...rest}=section;
 if(!Array.isArray(cards)||!Array.isArray(rest.marks))throw bad();
 const marks=[...rest.marks];
 for(const c of cards){
  if(!plain(c)||typeof c.card!=='string'||!Array.isArray(c.marks))throw bad();
  for(const row of c.marks){
   if(typeof row!=='string')throw bad();
   const parts=row.split(' ');
   if(AT.test(parts[0]))parts.unshift('date');
   const [kind,at]=parts,value=parts.slice(2).join(' ');
   if(parts.length<3||!KINDS.has(kind)||!AT.test(at))throw bad();
   marks.push({key:JSON.stringify([c.card,kind,value]),at});
  }
 }
 return {...rest,marks:marks.sort(byKey)};
}

// ---- cost ledger -------------------------------------------------------------------------------------------------
function compactCosts(section){
 if(!plain(section)||section.schema!==1||!Array.isArray(section.events)||!section.events.every(plain))return section;
 const cards=new Map();
 for(const e of section.events){
  if(!cards.has(e.cardId))cards.set(e.cardId,{card:e.cardId,events:[]});
  cards.get(e.cardId).events.push({kind:e.kind,id:e.id,at:e.at,value:e.value});
 }
 const {events,...rest}=section;
 return lossless(section,{...rest,cards:[...cards.values()]},expandCosts);
}
function expandCosts(section){
 if(!plain(section)||section.cards===undefined)return section;
 const {cards,...rest}=section;
 if(!Array.isArray(cards)||rest.events!==undefined)throw bad();
 const events=[];
 for(const c of cards){
  if(!only(c,['card','events'])||typeof c.card!=='string'||!Array.isArray(c.events))throw bad();
  for(const e of c.events){
   if(!only(e,['kind','id','at','value'])||!['fee','account'].includes(e.kind)||typeof e.id!=='string'||!plain(e.value))throw bad();
   const key=JSON.stringify(e.kind==='fee'?['fee',c.card,e.value.start]:['account',c.card]);
   events.push({schema:1,id:e.id,kind:e.kind,cardId:c.card,key,at:e.at,value:e.value});
  }
 }
 return {...rest,events:events.sort(byId)};
}

// ---- bank readings -----------------------------------------------------------------------------------------------
function shortPatch(p){
 if(!plain(p)||!plain(p.fields)||!plain(p.fieldCapturedAt))return p;
 const names=Object.keys(p.fields),sources=plain(p.fieldSources)?p.fieldSources:{};
 const at=Object.fromEntries(names.filter(k=>p.fieldCapturedAt[k]!==p.capturedAt).map(k=>[k,p.fieldCapturedAt[k]]));
 const counts=new Map();for(const k of names)if(sources[k]!==undefined)counts.set(sources[k],(counts.get(sources[k])||0)+1);
 const source=[...counts].sort((a,b)=>b[1]-a[1])[0]?.[0];
 const other=source===undefined?{}:Object.fromEntries(names.filter(k=>sources[k]!==source).map(k=>[k,sources[k]??null]));
 return {id:p.id,capturedAt:p.capturedAt,fields:p.fields,read:{...(Object.keys(at).length?{at}:{}),...(source===undefined?{}:{source}),...(Object.keys(other).length?{sources:other}:{})}};
}
function longPatch(p){
 if(!only(p,['id','capturedAt','fields','read'])||!plain(p.fields)||!only(p.read,['at','source','sources']))throw bad();
 const {at={},source,sources={}}=p.read,names=Object.keys(p.fields);
 if(!only(at,names)||!only(sources,names))throw bad();
 const fieldCapturedAt={},fieldSources={};
 for(const k of names){
  fieldCapturedAt[k]=at[k]??p.capturedAt;
  const s=Object.hasOwn(sources,k)?sources[k]:source;
  if(typeof s==='string')fieldSources[k]=s;
 }
 return {id:p.id,capturedAt:p.capturedAt,fields:p.fields,fieldCapturedAt,...(Object.keys(fieldSources).length?{fieldSources}:{})};
}
const mapBanks=(section,fn)=>({...section,banks:Object.fromEntries(Object.entries(section.banks).map(([bank,e])=>[bank,fn(e)]))});
function compactReadings(section){
 if(!plain(section)||section.schema!==1||!plain(section.banks))return section;
 return lossless(section,mapBanks(section,e=>{
  if(!plain(e)||!Array.isArray(e.patches))return e;
  const {patches,...rest}=e;
  return {...rest,short:patches.map(shortPatch)};
 }),expandReadings);
}
function expandReadings(section){
 if(!plain(section)||!plain(section.banks))return section;
 return mapBanks(section,e=>{
  if(!plain(e)||e.short===undefined)return e;
  const {short,...rest}=e;
  if(!Array.isArray(short)||rest.patches!==undefined)throw bad();
  return {...rest,patches:short.map(longPatch)};
 });
}

// ---- point readings ----------------------------------------------------------------------------------------------
function compactRewards(section){
 if(!plain(section)||section.schema!==1||!Array.isArray(section.rows)||!section.rows.every(plain))return section;
 // Consecutive rows of one card share a header, so the order the rows came in is kept.
 const cards=[];
 for(const r of section.rows){
  let group=cards.at(-1);
  if(!group||group.card!==r.card||group.bank!==r.bank)cards.push(group={card:r.card,bank:r.bank,rows:[]});
  group.rows.push(`${r.amount} ${r.unit} ${r.capturedAt} ${r.method??'-'} ${r.label}`);
 }
 const {rows,...rest}=section;
 return lossless(section,{...rest,cards},expandRewards);
}
function expandRewards(section){
 if(!plain(section)||section.cards===undefined)return section;
 const {cards,...rest}=section;
 if(!Array.isArray(cards)||rest.rows!==undefined)throw bad();
 const rows=[];
 for(const c of cards){
  if(!only(c,['card','bank','rows'])||typeof c.card!=='string'||typeof c.bank!=='string'||!Array.isArray(c.rows))throw bad();
  for(const row of c.rows){
   const m=typeof row==='string'&&/^(\S+) (\S+) (\S+) (rules|ai|-) ([\s\S]*)$/.exec(row);
   if(!m)throw bad();
   rows.push({card:c.card,bank:c.bank,label:m[5],amount:number(m[1]),unit:m[2],capturedAt:m[3],...(m[4]==='-'?{}:{method:m[4]})});
  }
 }
 return {...rest,rows};
}

// ---- typed balances ----------------------------------------------------------------------------------------------
const rowKey=r=>r.card+'\n'+r.programmeId;
function compactBalances(section){
 if(!plain(section)||section.schema!==1||!Array.isArray(section.rows)||!section.rows.every(plain))return section;
 const programmes=new Map();
 for(const r of section.rows){
  if(!programmes.has(r.programmeId))programmes.set(r.programmeId,{programmeId:r.programmeId,rows:[]});
  programmes.get(r.programmeId).rows.push(`${r.card} ${r.amount} ${r.at}`);
 }
 const {rows,...rest}=section;
 return lossless(section,{...rest,programmes:[...programmes.values()]},expandBalances);
}
function expandBalances(section){
 if(!plain(section)||section.programmes===undefined)return section;
 const {programmes,...rest}=section;
 if(!Array.isArray(programmes)||rest.rows!==undefined)throw bad();
 const rows=[];
 for(const p of programmes){
  if(!only(p,['programmeId','rows'])||typeof p.programmeId!=='string'||!Array.isArray(p.rows))throw bad();
  for(const row of p.rows){
   const parts=typeof row==='string'?row.split(' '):[];
   if(parts.length!==3)throw bad();
   const [card,amount,at]=parts;
   rows.push({card,programmeId:p.programmeId,amount:amount==='null'?null:number(amount),at});
  }
 }
 // The order manualBalances.js keeps them in: by card, then programme.
 return {...rest,rows:rows.sort((a,b)=>rowKey(a)<rowKey(b)?-1:rowKey(a)>rowKey(b)?1:0)};
}

const SECTIONS={personalBenefits:[compactBenefits,expandBenefits],paymentMarks:[compactMarks,expandMarks],costLedger:[compactCosts,expandCosts],
 bankReadings:[compactReadings,expandReadings],rewardReadings:[compactRewards,expandRewards],manualBalances:[compactBalances,expandBalances]};
const each=(doc,i)=>{
 if(!plain(doc))return doc;
 const out={...doc};
 for(const [name,fns] of Object.entries(SECTIONS))if(out[name]!==undefined)out[name]=fns[i](out[name]);
 return out;
};
/** The document as sync uploads it. Leaves anything it does not recognise as it is. */
export const compactWalletWire=doc=>each(doc,0);
/** Any document, compact or not, with every section in its full form. Throws `invalid_wallet_document` on a malformed compact section. */
export const expandWalletWire=doc=>each(doc,1);
/**
 * Benefit events, cost events and payment marks are sets (merged by id and by key), so every document keeps them in one
 * order: by id and by key. Without that, a copy that went through the wire would differ from this device's only in order, and
 * sync would push it again on every check.
 */
export function sortedLedgers(doc){
 if(!plain(doc))return doc;
 const out={...doc};
 if(plain(out.personalBenefits)&&Array.isArray(out.personalBenefits.events))out.personalBenefits={...out.personalBenefits,events:[...out.personalBenefits.events].sort(byId)};
 if(plain(out.costLedger)&&Array.isArray(out.costLedger.events))out.costLedger={...out.costLedger,events:[...out.costLedger.events].sort(byId)};
 if(plain(out.paymentMarks)&&Array.isArray(out.paymentMarks.marks))out.paymentMarks={...out.paymentMarks,marks:[...out.paymentMarks.marks].sort(byKey)};
 return out;
}
