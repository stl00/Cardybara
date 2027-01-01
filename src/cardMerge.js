import {isBankPage,isDeclined,isShortPage,cardMatcher,productOf,sameDigits,wideTail} from './sameCard.js';
import {mergeWalletCards} from './walletRegistry.js';
export {productOf};
// A bank-read card and a manual card of the same product are one card (stl00/Cardybara#417). The bank's readings
// (balance, statement, minimum, due date) stay with the bank-read card; what the user set by hand is moved onto it:
// fee date, bill typed in, display name, hidden flag, product choice, and every cost and benefit record that names
// the manual card's id. Pure functions: callers store the result and keep the undo record for one sync cycle.
const manualTail=c=>c.tail||'';
const bankTail=c=>c.tail||c.detected?.tail||'';
/**
 * Pairs each bank-read card with a manual card (or its own older four-digit row, `isShortPage`). Rules: same bank, same recognised product, and the same last digits
 * (sameCard.js: a four-digit manual card is the bank page's five-digit one, #1614). With four digits against five, one
 * side's product may be unknown: the connector reads into the card the page names, so the manual card must join it. If
 * both products are known and differ, the pair is `ambiguous` with `differs`. A better pair for either card wins.
 * A manual card always has digits (`newWalletCard` requires 4-5, stl00/Cardybara#460), so a card without them never
 * matches. A pair the user undid (`declined`) is never offered again. A bank card with one candidate merges; with
 * several (stored data that holds two manual cards of one bank and digits, such as an older backup) it is
 * `ambiguous` and the caller asks once. A manual card claimed by two bank cards is ambiguous for both. Nothing is guessed.
 */
export function planCardMerges({manual,bank,choices=[],declined=[]}){
 const SAME=0,UNKNOWN=1,DIFFERS=2,pairs=[],rows=[...manual,...bank];
 // A four-digit page row joins the one five-digit row it can be, whatever else joins that row. It takes no card itself, so
 // no row is both sides of a plan; with two different five-digit rows it could be, nothing is joined to it or from it.
 const fives=p=>rows.filter(c=>wideTail(c)?.length===5&&c.bank===p.bank&&!isDeclined(p,c,declined)&&sameDigits(wideTail(c),wideTail(p))&&!differ(p,c));
 const differ=(a,b)=>{const pa=productOf(a,choices),pb=productOf(b,choices);return !!pa&&!!pb&&pa!==pb;};
 const short=new Map(manual.filter(m=>isBankPage(m)&&wideTail(m)?.length===4).map(m=>[m.id,fives(m)]).filter(([,f])=>f.some(isBankPage)));
 const joined=[...short].filter(([,f])=>f.every(c=>wideTail(c)===wideTail(f[0]))).map(([id,f])=>({manualId:id,bankId:f.find(isBankPage).id}));
 for(const b of bank)for(const m of manual){
  if(isBankPage(m)||short.has(b.id)||m.bank!==b.bank||!sameDigits(manualTail(m),bankTail(b))||isDeclined(m,b,declined))continue;
  const pm=productOf(m,choices),pb=productOf(b,choices);
  if(pm&&pm===pb)pairs.push({m,b,rank:SAME});
  else if(manualTail(m)!==bankTail(b))pairs.push({m,b,rank:pm&&pb?DIFFERS:UNKNOWN});
 }
 const candidates=new Map(),settled=new Set(),differs=[];
 for(const rank of [SAME,UNKNOWN,DIFFERS]){
  const left=pairs.filter(p=>p.rank===rank&&!settled.has(p.m.id)&&!settled.has(p.b.id));
  for(const {m,b} of left){settled.add(m.id);settled.add(b.id);if(rank===DIFFERS)differs.push({m,b});else candidates.set(b.id,[...(candidates.get(b.id)||[]),m]);}
 }
 const claims=new Map();
 for(const list of candidates.values())for(const m of list)claims.set(m.id,(claims.get(m.id)||0)+1);
 const merges=joined.filter(j=>bank.some(b=>b.id===j.bankId)),ambiguous=[];
 for(const [bankId,list] of candidates){
  if(list.length===1&&claims.get(list[0].id)===1)merges.push({manualId:list[0].id,bankId});
  else ambiguous.push({bankId,manualIds:list.map(m=>m.id)});
 }
 for(const bankId of new Set(differs.map(p=>p.b.id)))ambiguous.push({bankId,manualIds:differs.filter(p=>p.b.id===bankId).map(p=>p.m.id),differs:true});
 return {merges,ambiguous};
}
/**
 * Adds `cards` (found by the connector, or from a backup) to the registry. `shown` is one row per card. `registry` is
 * what to store: it also holds a new row whose card is already there when the merge flow will fold the two or ask about
 * them, so the records of the row that goes move to the one that stays. Any other second row is left out, because sync
 * would only remove it again (#1614).
 */
export function joinCards(registry,cards,opts={}){
 const shown=mergeWalletCards({cards:registry},cards,opts).cards,same=cardMatcher([...shown,...cards],opts);
 const left=cards.filter(c=>!shown.some(s=>s.id===c.id||(isBankPage(s)===isBankPage(c)&&!isShortPage(s,c)&&same(s,c)))).flatMap(c=>mergeWalletCards({cards:[]},[c]).cards);
 if(!left.length)return {shown,registry:shown};
 const all=[...shown,...left],plan=planCardMerges({manual:all,bank:all.filter(isBankPage),...opts});
 const paired=new Set([...plan.merges.flatMap(m=>[m.manualId,m.bankId]),...plan.ambiguous.flatMap(a=>[a.bankId,...a.manualIds])]);
 return {shown,registry:[...shown,...left.filter(c=>paired.has(c.id))].slice(0,40)};
}
/** Moves the first element of a JSON-array key ([cardId, ...]) from one card id to another; other keys are unchanged. */
export function remapKey(key,from,to){
 try{const a=JSON.parse(key);if(Array.isArray(a)&&a[0]===from)return JSON.stringify([to,...a.slice(1)]);}catch{}
 return key;
}
// A cost event's key is ['fee', cardId, start] or ['account', cardId].
export function remapCostKey(key,from,to){
 try{const a=JSON.parse(key);if(Array.isArray(a)&&a[1]===from)return JSON.stringify([a[0],to,...a.slice(2)]);}catch{}
 return key;
}
/** Cost events (cardId) and benefit events (event.key) naming `from` now name `to`; returns the ids that moved so an undo can move them back. */
export function remapLedgers({costEvents=[],benefitEvents=[]},from,to){
 const moved=[];
 const cost=costEvents.map(e=>{if(e.cardId!==from)return e;moved.push(e.id);return {...e,cardId:to,key:remapCostKey(e.key,from,to)};});
 const benefit=benefitEvents.map(e=>{const key=remapKey(e.key,from,to);if(key===e.key)return e;moved.push(e.id);return {...e,key};});
 return {costEvents:cost,benefitEvents:benefit,moved};
}
const without=(rows,cardId)=>rows.filter(r=>r.cardId!==cardId);
/**
 * Merges manual card `manualId` into bank-read card `bank`. `state` is {registry, edits, choices, costEvents,
 * benefitEvents}; `cycle` is the sync-cycle counter now. Returns the new state and an `undo` record.
 */
export function applyCardMerge(state,manualId,bank,cycle){
 const manual=state.registry.find(c=>c.id===manualId&&(!isBankPage(c)||isShortPage(c,bank)));
 if(!manual)throw Error('merge_no_manual_card');
 if(bank.identitySource!=='bank-page'||bank.id===manualId)throw Error('merge_not_bank_card');
 const own=state.edits.find(e=>e.cardId===manualId),theirs=state.edits.find(e=>e.cardId===bank.id);
 // The bank decides tail and bank; the user's own fields win over anything older on the bank-read card.
 const carried={};
 for(const f of ['feeDate','feeDateConflict','hidden','bill','closed','openedOn','bonusOn'])if(own?.[f]!=null)carried[f]=own[f];
 if(!isBankPage(manual)&&manual.name&&manual.name!==bank.name)carried.name=own?.name||manual.name;else if(own?.name)carried.name=own.name;
 const mergedRow={...theirs,...carried,cardId:bank.id};
 const edits=[...without(state.edits,manualId).filter(e=>e.cardId!==bank.id),...(Object.keys(mergedRow).length>1?[mergedRow]:[])];
 const choice=state.choices.find(c=>c.cardId===manualId);
 const choices=[...state.choices.filter(c=>c.cardId!==manualId&&!(choice&&c.cardId===bank.id)),...(choice?[{cardId:bank.id,productId:choice.productId}]:[])];
 const ledgers=remapLedgers(state,manualId,bank.id);
 // The bank row keeps the manual card's fifth digit as evidence (#1624).
 const longer=!isBankPage(manual)&&manual.tail?.length===5&&bank.tail?.length===4&&sameDigits(manual.tail,bank.tail);
 const next={registry:state.registry.filter(c=>c.id!==manualId).map(c=>longer&&c.id===bank.id?{...c,tailEvidence:manual.tail}:c),edits,choices,costEvents:ledgers.costEvents,benefitEvents:ledgers.benefitEvents};
 return {state:next,undo:{manualId,bankId:bank.id,manual,manualEdit:own||null,bankEdit:theirs||null,choice:choice||null,bankChoice:choice?state.choices.find(c=>c.cardId===bank.id)||null:null,moved:ledgers.moved,cycle}};
}
/** A merge can be undone until the sync cycle after the one it happened in has finished. */
export const undoAvailable=(undo,cycle)=>!!undo&&cycle<=undo.cycle;
/** Puts the manual card back with everything that was moved, and returns the pair to remember as declined. */
export function undoCardMerge(state,undo,cycle){
 if(!undoAvailable(undo,cycle))throw Error('merge_undo_expired');
 const moved=new Set(undo.moved);
 const back=e=>!moved.has(e.id)?e:e.cardId!==undefined?{...e,cardId:undo.manualId,key:remapCostKey(e.key,undo.bankId,undo.manualId)}:{...e,key:remapKey(e.key,undo.bankId,undo.manualId)};
 const edits=state.edits.filter(e=>e.cardId!==undo.bankId&&e.cardId!==undo.manualId);
 if(undo.bankEdit)edits.push(undo.bankEdit);if(undo.manualEdit)edits.push(undo.manualEdit);
 const choices=state.choices.filter(c=>c.cardId!==undo.manualId&&!(undo.choice&&c.cardId===undo.bankId));
 if(undo.bankChoice)choices.push(undo.bankChoice);if(undo.choice)choices.push(undo.choice);
 return {state:{registry:[...state.registry.filter(c=>c.id!==undo.manualId),undo.manual],edits,choices,costEvents:state.costEvents.map(back),benefitEvents:state.benefitEvents.map(back)},declined:{manualId:undo.manualId,bankId:undo.bankId}};
}
