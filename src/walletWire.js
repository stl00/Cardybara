// The wallet document as sync sends it (stl00/Cardybara#1145): the same document, with the benefit marks written
// shorter so a long-used wallet fits the server's size and value limits (`WALLET_MAX_BYTES`, `MAX_NODES` in
// gateway/src/walletSchema.js), and the handled-bill marks grouped by card. Nothing is dropped: `expandWalletWire(compactWalletWire(doc))` gives back every event.
//
// What stays visible to the server's content check: every section is still a JSON object, and every field that can
// hold text the user or a bank wrote (a credit's usage title, card ids, rule ids) is still a JSON value under a named
// key. Only fields of a fixed shape are joined into one string per mark, space-separated, each checked against its own
// pattern on the way in and out: the event id, the cycle's first and last day, the status word and the time it was
// marked. No compression and no base64. A mark that does not fit the shape exactly stays in `events` as it was.
//
//   personalBenefits: {schema:1, events:[...marks that do not fit], cycles:[{card, rule, revisionId, marks:[row]}]}
//   row: "<id> <first day> <last day> <status> <marked at>", or [that string, usage] when the mark records an amount used.
//   paymentMarks: {schema:1, marks:[...marks that do not fit], cards:[{card, marks:["<date|yearless> <marked at> <bill date or label>"]}]}
//   (the bill's yearless label is the bank's own text and comes last, so it may hold spaces).
//
// Any document can be expanded, compact or not, so a backup and a server copy go through the same path.

const ID=/^[A-Za-z0-9-]{1,100}$/,DAY=/^\d{4}-\d{2}-\d{2}$/,AT=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const STATUSES=new Set(['unknown','unused','partial','used','skipped']);
const plain=v=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.getPrototypeOf(v)===Object.prototype;
const EVENT_KEYS=new Set(['schema','id','key','status','at','usage','revisionId']);
const order=field=>(a,b)=>a[field]<b[field]?-1:a[field]>b[field]?1:0;
const byId=order('id'),byKey=order('key');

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
  const row=`${e.id} ${m.start} ${m.end} ${e.status} ${e.at}`;
  cycles.get(group).marks.push(e.usage===undefined?row:[row,e.usage]);
 }
 return {...section,events,cycles:[...cycles.values()]};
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
   const [row,usage]=typeof mark==='string'?[mark]:Array.isArray(mark)&&mark.length===2&&plain(mark[1])?mark:[];
   const parts=typeof row==='string'?row.split(' '):[];
   if(parts.length!==5)throw bad();
   const [id,start,end,status,at]=parts;
   if(!ID.test(id)||!DAY.test(start)||!DAY.test(end)||!STATUSES.has(status)||!AT.test(at))throw bad();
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
  cards.get(b.card).marks.push(`${b.kind} ${m.at} ${b.value}`);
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
   const i=row.indexOf(' '),j=row.indexOf(' ',i+1);
   const kind=row.slice(0,i),at=row.slice(i+1,j),value=row.slice(j+1);
   if(i<0||j<0||!KINDS.has(kind)||!AT.test(at))throw bad();
   marks.push({key:JSON.stringify([c.card,kind,value]),at});
  }
 }
 return {...rest,marks:marks.sort(byKey)};
}

const SECTIONS={personalBenefits:[compactBenefits,expandBenefits],paymentMarks:[compactMarks,expandMarks]};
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
 * Benefit events and payment marks are sets (merged by id and by key), so every document keeps them in one order: by
 * id and by key. Without that, a copy that went through the wire would differ from this device's only in order, and
 * sync would push it again on every check.
 */
export function sortedLedgers(doc){
 if(!plain(doc))return doc;
 const out={...doc};
 if(plain(out.personalBenefits)&&Array.isArray(out.personalBenefits.events))out.personalBenefits={...out.personalBenefits,events:[...out.personalBenefits.events].sort(byId)};
 if(plain(out.paymentMarks)&&Array.isArray(out.paymentMarks.marks))out.paymentMarks={...out.paymentMarks,marks:[...out.paymentMarks.marks].sort(byKey)};
 return out;
}
