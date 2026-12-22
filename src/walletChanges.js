// Changes to the wallet proposed as a set (stl00/Cardybara#1393, epic #1392): by the assistant, by an agent the user
// connected, or from the user's own pasted text. Three steps, and only the last writes:
//   readChangeSet     the shape is checked, strictly; anything unknown refuses the whole set
//   previewChangeSet  each change is matched to one card, checked, and compared with what the wallet says now
//   applyChangeSet    the rows the user confirmed are saved together, or none, and logged (changeLog.js)
// undoChanges puts logged changes back, unless the value was changed again since.
//
// A card or credit is never picked when more than one fits: the row lists the candidates and waits for `picks`. The values
// are checked by the code the wallet's own forms use (cardEdits.js, feeDate.js, walletRegistry.js, personalBenefits.js).
import {CARD_EDITS_KEY,readCardEdits,validCardName,validDate,validTail,withCardEdit,withoutCardEdits} from './cardEdits.js';
import {CARD_PRODUCT_KEY,readCardProductChoices,withCardProductChoice} from './cardProductChoice.js';
import {cleanFeeDate} from './feeDate.js';
import {heldCards,isClosedCard,isHiddenCard} from './heldCards.js';
import {creditTasks,feeDateNeededRows,latestOf,offCycleRows,offCycleStatus,taskMark,walletDay} from './personalBenefits.js';
import {cardProducts,matchCardProduct,normalizeProductName,productCore} from './productCatalog.js';
import {WALLET_CARDS_KEY,WALLET_REMOVED_KEY,mergeWalletCards,newWalletCard,removeWalletCard} from './walletRegistry.js';
import {localToday} from './closedCardForm.js';
import {CHANGE_KINDS,CHANGE_LOG_EVENT,CHANGE_LOG_KEY,MAX_CHANGES,SOURCES,cleanAgentName,mergeChangeLogs,readChangeLog} from './changeLog.js';
import {DOCUMENT_STORAGE} from './walletDocument.js';
import {writeStoredAll} from './walletStorage.js';

const plain=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const same=(a,b)=>JSON.stringify(a??null)===JSON.stringify(b??null);

// ---- shape ---------------------------------------------------------------------------------------------------------
const refuse=()=>{throw Error('invalid_change_set');};
const only=(o,keys)=>plain(o)&&Object.keys(o).every(k=>keys.includes(k))||refuse();
const line=(v,max)=>typeof v==='string'&&v.trim().length>=1&&v.length<=max&&!/[<>\u0000-\u001f]/.test(v)||refuse();
const optional=(o,keys,check)=>{for(const k of keys)if(o[k]!==undefined)check(o[k]);};
const isDayText=v=>line(v,40);
function checkFee(v){only(v,['month','day','year']);if(typeof v.month!=='number'||typeof v.day!=='number'||v.year!==undefined&&typeof v.year!=='number')refuse();}
function checkTarget(v){
 only(v,['productId','name','bank','region','tail']);optional(v,['productId','name','bank','region','tail'],x=>line(x,120));
 // A bank or region alone says which cards it is not, not which card it is.
 if(v.productId===undefined&&v.name===undefined&&v.tail===undefined)refuse();
}
const DAYS={opened_on:'openedOn',bonus_on:'bonusOn'};
const SHAPES={
 opened_on:c=>{only(c,['kind','card','on']);checkTarget(c.card);isDayText(c.on);},
 bonus_on:c=>SHAPES.opened_on(c),
 closed:c=>{only(c,['kind','card','on']);checkTarget(c.card);if(c.on!==null)isDayText(c.on);},
 fee_date:c=>{only(c,['kind','card','feeDate']);checkTarget(c.card);checkFee(c.feeDate);},
 credit_used:c=>{only(c,['kind','card','credit','on']);checkTarget(c.card);only(c.credit,['ruleId','title']);optional(c.credit,['ruleId','title'],x=>line(x,300));if(c.credit.ruleId===undefined&&c.credit.title===undefined)refuse();optional(c,['on'],isDayText);},
 add_card:c=>{only(c,['kind','productId','tail','name','openedOn','bonusOn','feeDate']);line(c.productId,120);optional(c,['tail','name'],x=>line(x,100));optional(c,['openedOn','bonusOn'],isDayText);optional(c,['feeDate'],checkFee);},
};
/** The set as its own copy, or throws `invalid_change_set`. `source` is {type:'user'|'assistant'} or {type:'agent', name}. */
export function readChangeSet(raw){
 only(raw,['id','source','createdAt','changes']);
 if(typeof raw.id!=='string'||!/^[A-Za-z0-9-]{1,64}$/.test(raw.id)||typeof raw.createdAt!=='string'||!Number.isFinite(Date.parse(raw.createdAt)))refuse();
 only(raw.source,['type','name']);if(!SOURCES.includes(raw.source.type))refuse();
 const name=raw.source.type==='agent'?cleanAgentName(raw.source.name):null;
 if(raw.source.type==='agent'?!name:raw.source.name!==undefined)refuse();
 if(!Array.isArray(raw.changes)||!raw.changes.length||raw.changes.length>MAX_CHANGES)refuse();
 for(const c of raw.changes){if(!plain(c)||!CHANGE_KINDS.includes(c.kind))refuse();SHAPES[c.kind](c);}
 return structuredClone({id:raw.id,source:{type:raw.source.type,...(name?{name}:{})},createdAt:raw.createdAt,changes:raw.changes});
}

// ---- which card, which credit ----------------------------------------------------------------------------------------
// As in walletSync.js: an Amex US page shows five digits where other sources show the last four.
const sameDigits=(a,b)=>!!a&&!!b&&(a===b||a.length!==b.length&&Math.min(a.length,b.length)===4&&a.slice(-4)===b.slice(-4));
const tailsOf=c=>[c.tail,c.detected?.tail].filter(Boolean);
// A card the user renamed is still found by the name it had: here that only finds the card, it does not say what it is.
const productOf=c=>matchCardProduct(c).product||(c.detected?.name?matchCardProduct({...c,name:c.detected.name}).product:null)||null;
function namesOf(card){const p=productOf(card);return [card.name,card.pageName,card.detected?.name,p?.name,...(p?.aliases||[])].filter(Boolean);}
const partOf=(card,name)=>{const want=normalizeProductName(name),core=productCore(name,card.bank);return !!want&&namesOf(card).some(n=>normalizeProductName(n).includes(want)||!!core&&productCore(n,card.bank).includes(core));};
// The same product words once issuer and "card" are set aside, as matchCardProduct compares them.
const sameWords=(card,name)=>{const core=productCore(name,card.bank);return !!core&&namesOf(card).some(n=>productCore(n,card.bank)===core);};
/**
 * The cards a target fits, and whether that is certain. A full name, a card's or a catalogue product's, means that card or
 * product and nothing else: "American Express Gold Card" is not the Delta Gold card when only that one is held. Part of a name
 * can fit one card by chance, so it is certain only with the last digits.
 */
function cardsFor(target,cards){
 let sure=true;const {productId,name,bank,region,tail}=target;
 let found=cards.filter(c=>(!bank||c.bank===bank)&&(!region||c.region===region)&&(!productId||productOf(c)?.id===productId));
 if(name){
  const want=normalizeProductName(name),is=n=>!!n&&normalizeProductName(n)===want,full=want?found.filter(c=>namesOf(c).some(is)):[];
  const known=!!want&&cardProducts.some(p=>(!bank||p.bank===bank)&&(!region||p.region===region)&&[p.name,...p.aliases].some(is));
  if(full.length||known)found=full;
  else{found=found.filter(c=>partOf(c,name));sure=!!tail||found.every(c=>sameWords(c,name));}
 }
 return {sure,found:tail?found.filter(c=>tailsOf(c).some(t=>sameDigits(t,tail))):found};
}
const creditTitles=r=>[r.title,r.original?.title,...Object.values(r.translations||{}).map(t=>t?.title)].filter(Boolean);
const creditFits=(credit,r)=>credit.ruleId!==undefined?r.ruleId===credit.ruleId:creditTitles(r).some(t=>normalizeProductName(credit.title)&&normalizeProductName(t).includes(normalizeProductName(credit.title)));
const FEE_CYCLES=new Set(['account-anniversary','fee-month-year']);

// ---- preview ---------------------------------------------------------------------------------------------------------
// As mergeWalletCards allows.
const MAX_CARDS=40;
const EDIT_FIELD={...DAYS,fee_date:'feeDate',closed:'closed'};
const CODES={invalid_card_opened:'future_date',invalid_card_bonus:'future_date',invalid_card_closed:'future_date',invalid_fee_date:'invalid_fee_date'};
/** True when the wallet already says what is proposed; a proposal that knows less (no year, no closing day) adds nothing. */
function alreadySays(kind,now,next){
 if(now==null)return false;
 if(kind==='fee_date')return now.month===next.month&&now.day===next.day&&(next.year==null||next.year===now.year);
 if(kind==='closed')return next.on===null||now.on===next.on;
 return same(now,next);
}
function previewEdit(c,card,state,today){
 const field=EDIT_FIELD[c.kind],now=state.edits.find(e=>e.cardId===card.id)?.[field]??null;
 if((c.kind in DAYS||c.kind==='closed'&&c.on!==null)&&!validDate(c.on))return {status:'invalid',code:'invalid_date',now,next:null};
 const next=c.kind==='fee_date'?cleanFeeDate(c.feeDate):c.kind==='closed'?{on:c.on}:c.on;
 // Alone on an empty row, so only this value's own rule can refuse it; opening against closing day is checked below.
 try{withCardEdit([],card,{[field]:next??c.feeDate},{today});}catch(e){return {status:'invalid',code:CODES[e.message]||'invalid_value',now,next};}
 return {status:now==null?'new':alreadySays(c.kind,now,next)?'same':'conflict',now,next};
}
// What a mark says besides its status, so the user sees everything the new one replaces.
const savedWith=e=>({...(e?.usedOn?{usedOn:e.usedOn}:{}),...(e?.uses!=null?{uses:e.uses}:{}),...(e?.usage?{amount:e.usage.amount,currency:e.usage.currency}:{})});
function previewCredit(c,card,state,day,pick,feeDateChanges){
 if(!heldCards([card]).length)return {status:'invalid',code:'card_closed'};
 if(c.on!==undefined&&!validDate(c.on))return {status:'invalid',code:'invalid_date'};
 const on=c.on??day;if(on>day)return {status:'invalid',code:'future_date'};
 const dated=[{...card,feeDate:state.edits.find(e=>e.cardId===card.id)?.feeDate}];
 const fits=r=>creditFits(c.credit,r)&&(!pick||r.ruleId===pick);
 const cycle=creditTasks(dated,on).filter(fits),off=offCycleRows(dated,on).filter(r=>['four-year','one-off'].includes(r.state)&&fits(r)),undated=feeDateNeededRows(dated,on).filter(fits);
 const rows=[...cycle,...off,...undated];
 if(!rows.length)return {status:'not_found',code:'credit_not_found'};
 if(rows.length>1)return {status:'ambiguous',code:'which_credit',credits:rows.map(r=>({ruleId:r.ruleId,title:r.title}))};
 const [r]=rows,about={ruleId:r.ruleId,title:r.title};
 // A card-year credit's cycle starts on the fee date, so it can only be marked once that date is saved.
 if(undated.length||feeDateChanges&&FEE_CYCLES.has(r.cycle))return {status:'invalid',code:'needs_fee_date',...about};
 if(r.state==='four-year'&&c.on===undefined)return {status:'invalid',code:'needs_date',...about};
 const mark=cycle.length?taskMark(r,state.events,day):offCycleStatus(r,state.events),current=mark.status==='available'?'unknown':mark.status||'unknown';
 const next={status:'used',key:r.key,revisionId:r.revisionId??null,...(r.uses?{uses:r.uses}:{}),...(r.spendUnlock?{unlocked:true}:{}),...(r.state==='four-year'?{usedOn:c.on}:{})};
 const last=latestOf(state.events,r.key),now={status:current,...savedWith(last),mark:last?.id??null};
 const done=current==='used'&&(r.state!=='four-year'||mark.usedOn===c.on);
 return {status:done?'same':['unknown','unused'].includes(current)&&!mark.changed?'new':'conflict',now,next,...about,...(r.period?.start?{cycle:r.period}:{})};
}
function previewAdd(c,state,today,pick,productName){
 const product=cardProducts.find(p=>p.id===c.productId);
 if(!product)return {status:'invalid',code:'unknown_product'};
 const tail=pick??c.tail,about={productId:product.id,bank:product.bank};
 if(tail===undefined)return {status:'needs_tail',code:'needs_tail',...about};
 if(!validTail(tail))return {status:'invalid',code:'invalid_tail',...about};
 const name=(c.name??productName(product)).trim();
 if(!validCardName(name))return {status:'invalid',code:'invalid_name',...about};
 const held=[...state.cards,...state.registry].find(o=>o.bank===product.bank&&[...tailsOf(o)].some(t=>sameDigits(t,tail)));
 if(held)return productOf(held)?.id===product.id?{status:'same',cardId:held.id,...about}:{status:'invalid',code:'digits_taken',...about};
 const feeDate=c.feeDate===undefined?undefined:cleanFeeDate(c.feeDate);
 if([c.openedOn,c.bonusOn].some(d=>d!==undefined&&!validDate(d)))return {status:'invalid',code:'invalid_date',...about};
 if(feeDate===null)return {status:'invalid',code:'invalid_fee_date',...about};
 const next={bank:product.bank,name,tail,productId:product.id,...(c.openedOn?{openedOn:c.openedOn}:{}),...(c.bonusOn?{bonusOn:c.bonusOn}:{}),...(feeDate?{feeDate}:{})};
 try{const card=newWalletCard(next,'preview');withCardProductChoice([],card,product.id);withCardEdit([],card,editOf(next),{today});}
 catch(e){return {status:'invalid',code:CODES[e.message]||'unsupported_card',...about};}
 return {status:'new',now:null,next,...about,...(state.cards.some(o=>productOf(o)?.id===product.id)?{alsoHeld:true}:{})};
}
const editOf=({openedOn,bonusOn,feeDate})=>({...(openedOn?{openedOn}:{}),...(bonusOn?{bonusOn}:{}),...(feeDate?{feeDate}:{})});
const valid=f=>{try{f();return true}catch{return false}};
/** Opening and closing day are checked against each other: with what is saved, and with the other one if the set has both. */
function checkOrder(rows,state,today){
 const open=r=>['new','conflict'].includes(r.status);
 for(const r of rows){
  if(!open(r)||!['opened_on','closed'].includes(r.kind))continue;
  const card={id:r.cardId},patch=x=>({[EDIT_FIELD[x.kind]]:x.next});
  if(valid(()=>withCardEdit(state.edits,card,patch(r),{today})))continue;
  const other=rows.find(x=>x!==r&&x.cardId===r.cardId&&open(x)&&['opened_on','closed'].includes(x.kind)&&x.kind!==r.kind);
  if(other&&valid(()=>withCardEdit(state.edits,card,{...patch(r),...patch(other)},{today})))r.needs=other.index;
  else Object.assign(r,{status:'invalid',code:'closed_before_opened'});
 }
 // Each day possible alone, but not together: the set contradicts itself.
 for(const a of rows.filter(r=>r.kind==='opened_on'&&open(r)))for(const b of rows.filter(r=>r.kind==='closed'&&r.cardId===a.cardId&&open(r)))
  if(!valid(()=>withCardEdit(state.edits,{id:a.cardId},{openedOn:a.next,closed:b.next},{today})))for(const r of [a,b])Object.assign(r,{status:'invalid',code:'closed_before_opened'});
}
/** Two different values for one thing: neither is taken. The same value twice counts once. */
function checkRepeats(rows,count){
 const groups=new Map();
 for(const r of rows){
  if(!['new','conflict'].includes(r.status))continue;
  const key=r.kind==='add_card'?`add ${r.next.bank} ${r.next.tail}`:r.kind==='credit_used'?r.next.key:`${r.kind} ${r.cardId}`;
  groups.set(key,[...(groups.get(key)||[]),r]);
 }
 // Digits are one card's in 4 and 5 digit form too, as everywhere else; and the wallet has a limit.
 const adds=rows.filter(r=>r.kind==='add_card'&&r.status==='new'),twice=adds.filter(a=>adds.some(b=>a!==b&&a.next.bank===b.next.bank&&a.next.tail!==b.next.tail&&sameDigits(a.next.tail,b.next.tail)));
 for(const r of twice)Object.assign(r,{status:'invalid',code:'contradictory'});
 for(const [first,...rest] of groups.values()){
  if(rest.some(r=>!same(r.next,first.next)))for(const r of [first,...rest])Object.assign(r,{status:'invalid',code:'contradictory'});
  else for(const r of rest)if(r.status!=='invalid')Object.assign(r,{status:'same',code:'repeated'});
 }
 for(const r of rows.filter(r=>r.kind==='add_card'&&r.status==='new').slice(Math.max(0,MAX_CARDS-count)))Object.assign(r,{status:'invalid',code:'card_limit'});
}
/**
 * One row per change: {index, kind, status, code?, cardId?, now, next, ...}. `status`:
 *   new        nothing is saved for it yet          same      the wallet already says this
 *   conflict   another value is saved (`now`)       ambiguous more than one card (`candidates`) or credit (`credits`) fits,
 *                                                             or one card fits only by part of its name
 *   not_found  no card or credit fits               needs_tail a card to add without its last digits
 *   invalid    cannot be saved, `code` says why
 * Only new and conflict rows can be applied. `needs` is the index of a row that has to be applied with this one.
 *
 * `state` is {cards, registry, edits, choices, events}: `cards` as the wallet shows them (edits and product choices applied),
 * the rest as stored. `picks[index]` is the user's answer to a row: {cardId}, {ruleId} or {tail}. A hidden card is never
 * matched. `today` is the user's calendar day, `day` the wallet day credits are counted in.
 */
export function previewChangeSet(set,state,{picks={},today=localToday(),day=walletDay(),productName=p=>p.name}={}){
 const cards=state.cards.filter(c=>!isHiddenCard(c)),feeDated=new Set(),rows=[];
 const row=(c,index)=>{
  const base={index,kind:c.kind};
  if(c.kind==='add_card')return {...base,...previewAdd(c,state,today,picks[index]?.tail,productName)};
  const pick=picks[index]?.cardId,fit=cardsFor(c.card,cards),found=pick?fit.found.filter(x=>x.id===pick):fit.found;
  if(!found.length)return {...base,status:'not_found',code:'card_not_found'};
  if(found.length>1||!pick&&!fit.sure)return {...base,status:'ambiguous',code:'which_card',candidates:found.map(x=>({cardId:x.id,...(isClosedCard(x)?{closed:true}:{})}))};
  const [card]=found;
  return {...base,cardId:card.id,...(c.kind==='credit_used'?previewCredit(c,card,state,day,picks[index]?.ruleId,feeDated.has(card.id)):previewEdit(c,card,state,today))};
 };
 // Fee dates first: only one that will be saved moves a card-year credit's cycle.
 const each=f=>set.changes.forEach((c,i)=>{if(f(c.kind))rows[i]=row(c,i);});
 each(k=>k==='fee_date');for(const r of rows)if(['new','conflict'].includes(r?.status))feeDated.add(r.cardId);
 each(k=>k!=='fee_date');
 checkRepeats(rows,new Set([...state.cards,...state.registry].map(o=>o.id)).size);checkOrder(rows,state,today);
 return rows;
}

// ---- apply and undo --------------------------------------------------------------------------------------------------
const list=(storage,key)=>{try{const v=JSON.parse(storage.getItem(key));return Array.isArray(v)?v:[]}catch{return []}};
// The ledgers are awaited first: from reading the small stores to writing them nothing else runs, so no edit is lost between.
async function load(storage,io,cards){const [events,costs]=await Promise.all([io.readBenefitEvents(),io.readCostEvents()]);return {cards,events,costs,marks:[],registry:list(storage,WALLET_CARDS_KEY),removed:list(storage,WALLET_REMOVED_KEY),edits:readCardEdits(storage),choices:readCardProductChoices(storage)};}
// Two at once, from a double tap, would both see the wallet before either saved; the second waits and reads again.
let queue=Promise.resolve();
const oneAtATime=f=>{const run=queue.then(f);queue=run.catch(()=>{});return run;};
const KEYS=[WALLET_CARDS_KEY,WALLET_REMOVED_KEY,CARD_EDITS_KEY,CARD_PRODUCT_KEY,CHANGE_LOG_KEY];
/**
 * Saves the small stores and the credit marks as one change. The small stores go first, in one go; the marks then go in one
 * IndexedDB transaction. If that is refused, each small store gets its text back, unless something else wrote it meanwhile.
 */
async function save(storage,io,before,{registry,removed,edits,choices,log,marks}){
 const texts=KEYS.map(k=>storage.getItem(k));
 const entries=[[WALLET_CARDS_KEY,registry,before.registry],[WALLET_REMOVED_KEY,removed,before.removed],[CARD_EDITS_KEY,edits,before.edits],[CARD_PRODUCT_KEY,choices,before.choices]].filter(([,now,old])=>now!==old).map(([k,now])=>[k,now]);
 if(!writeStoredAll([...entries,[CHANGE_LOG_KEY,log]],storage))return false;
 if(marks.length){
  const written=KEYS.map(k=>storage.getItem(k));
  try{await io.appendBenefitEvents(marks);}
  catch{
   KEYS.forEach((k,i)=>{if(storage.getItem(k)!==written[i]||texts[i]===written[i])return;try{if(texts[i]===null)storage.removeItem(k);else storage.setItem(k,texts[i]);}catch{}});
   return false;
  }
 }
 for(const [key,event] of [[CARD_EDITS_KEY,'cardybara-card-edits-change'],[CARD_PRODUCT_KEY,'cardybara-card-products-change'],[CHANGE_LOG_KEY,CHANGE_LOG_EVENT]])
  if(key===CHANGE_LOG_KEY||entries.some(([k])=>k===key))globalThis.window?.dispatchEvent?.(new Event(event));
 return true;
}
const eventId=(setId,n)=>`${setId}-${n}`;
// After every logged set, also one from a device whose clock is ahead: the log keeps the newest.
const timeAfter=(log,now)=>new Date(Math.max(now.getTime(),...log.sets.map(s=>Date.parse(s.at)+1))).toISOString();
const shown=r=>[r.kind,r.status,r.cardId,r.now,r.next];
/**
 * Saves the rows the user confirmed. `selected` are their indexes and `seen` the preview they were shown: when the wallet
 * changed in between so that a confirmed row now reads differently, nothing is saved and the new preview comes back.
 *   {ok:true, setId, applied:[index], addedCards:[card]}
 *   {ok:false, code:'wallet_changed'|'not_applicable'|'not_saved', rows?}
 * `io` is {readBenefitEvents, readCostEvents, appendBenefitEvents} (personalStore.js), so tests can pass fakes.
 */
export const applyChangeSet=(set,options)=>oneAtATime(()=>applyNow(set,options));
async function applyNow(set,{storage,io,cards,selected,seen,picks={},today=localToday(),day=walletDay(),productName,now=()=>new Date(),newId=()=>crypto.randomUUID()}){
 const state=await load(storage,io,cards),rows=previewChangeSet(set,state,{picks,today,day,...(productName?{productName}:{})}),chosen=[...new Set(selected)].map(i=>rows[i]);
 if(!chosen.length||chosen.some(r=>!r))return {ok:false,code:'not_applicable',rows};
 if(chosen.some(r=>!same(shown(r),seen?.[r.index]&&shown(seen[r.index]))))return {ok:false,code:'wallet_changed',rows};
 if(chosen.some(r=>!['new','conflict'].includes(r.status)))return {ok:false,code:'not_applicable',rows};
 const setId=newId(),changes=[],marks=[],addedCards=[],patches=new Map();
 let {registry,edits,choices}=state;
 try{
  for(const r of chosen){
   if(r.kind==='add_card'){
    const card=newWalletCard(r.next,newId()),edit=editOf(r.next);
    registry=mergeWalletCards({cards:registry},[card]).cards;
    if(!registry.some(c=>c.id===card.id))throw Error('duplicate_card');
    choices=withCardProductChoice(choices,card,r.next.productId);
    if(Object.keys(edit).length)edits=withCardEdit(edits,card,edit,{today});
    addedCards.push(card);changes.push({n:r.index,card:card.id,kind:r.kind,from:null,to:r.next});
   }else if(r.kind==='credit_used'){
    const {key,status,revisionId,...details}=r.next,[,rule,...cycle]=JSON.parse(key);
    marks.push({id:eventId(setId,r.index),key,status,revisionId,details});
    const {status:from,mark:_,...was}=r.now;
    changes.push({n:r.index,card:r.cardId,kind:r.kind,rule,cycle:cycle.join(' '),from,to:'used',...savedWith(details),was});
   }else{
    const conflict=r.kind==='fee_date'?edits.find(e=>e.cardId===r.cardId)?.feeDateConflict:null;
    patches.set(r.cardId,{...patches.get(r.cardId),[EDIT_FIELD[r.kind]]:r.next});
    changes.push({n:r.index,card:r.cardId,kind:r.kind,from:r.now,to:r.next,...(conflict?{conflict}:{})});
   }
  }
  // One patch per card, so an opening and a closing day that only fit together are checked together.
  for(const [id,patch] of patches)edits=withCardEdit(edits,{id},patch,{today});
 }catch{return {ok:false,code:'not_applicable',rows};}
 const old=readChangeLog(storage),entry={id:setId,source:set.source.type,...(set.source.name?{agent:set.source.name}:{}),at:timeAfter(old,now()),changes};
 const log=mergeChangeLogs(old,{schema:1,sets:[entry]});
 // The log is what makes a change undoable, so a change it cannot hold is not made.
 if(log.sets.find(s=>s.id===setId)?.changes.length!==changes.length)return {ok:false,code:'not_applicable',rows};
 if(!await save(storage,io,state,{registry,removed:state.removed,edits,choices,log,marks}))return {ok:false,code:'not_saved'};
 return {ok:true,setId,applied:chosen.map(r=>r.index),addedCards};
}

const creditKey=c=>JSON.stringify([c.card,c.rule,...c.cycle.split(' ')]);
/** Puts one card's edits of one set back together; throws the reason when it cannot. */
function undoEdits(state,group,today){
 const row=state.edits.find(e=>e.cardId===group[0].card),patch={};
 if(!state.cards.some(c=>c.id===group[0].card))throw Error('card_gone');
 for(const c of group){if(!same(row?.[EDIT_FIELD[c.kind]],c.to))throw Error('changed_since');patch[EDIT_FIELD[c.kind]]=c.from;}
 let edits;try{edits=withCardEdit(state.edits,{id:group[0].card},patch,{today});}catch{throw Error('closed_before_opened');}
 const conflict=group.find(c=>c.kind==='fee_date')?.conflict;
 return {...state,edits:conflict?edits.map(e=>e.cardId===group[0].card?{...e,feeDateConflict:conflict}:e):edits};
}
// Every small store the wallet document carries, apart from those the undo itself puts back.
const OTHER_STORES=Object.keys(DOCUMENT_STORAGE).filter(k=>![WALLET_CARDS_KEY,WALLET_REMOVED_KEY,CARD_EDITS_KEY,CARD_PRODUCT_KEY,CHANGE_LOG_KEY].includes(k));
function undoAdd(state,c,storage){
 const card=state.registry.find(x=>x.id===c.card);if(!card)throw Error('card_gone');
 const {cardId,...edit}=state.edits.find(e=>e.cardId===c.card)||{},want=editOf(c.to);
 const untouched=card.identitySource!=='bank-page'&&['bank','name','tail'].every(k=>card[k]===c.to[k])&&Object.keys(edit).length===Object.keys(want).length&&Object.keys(want).every(k=>same(edit[k],want[k]))
  &&state.choices.find(x=>x.cardId===c.card)?.productId===c.to.productId;
 // Records made for the card since would be left without a card.
 if(!untouched||state.costs.some(e=>e.cardId===c.card)||state.events.some(e=>{try{return JSON.parse(e.key)[0]===c.card}catch{return false}}))throw Error('changed_since');
 if(OTHER_STORES.some(k=>storage.getItem(k)?.includes(c.card)))throw Error('changed_since');
 // The removal below also hides a bank-read card with these digits, so it is not made while there is one.
 if([...state.cards,...state.registry].some(o=>o.id!==c.card&&o.bank===card.bank&&tailsOf(o).some(t=>sameDigits(t,card.tail))))throw Error('changed_since');
 // Recorded as the wallet's own removal is, or a device that synced the card before would bring it back.
 return {...state,...removeWalletCard(state.registry,state.removed,card),edits:withoutCardEdits(state.edits,c.card),choices:state.choices.filter(x=>x.cardId!==c.card)};
}
/** The ledger only grows, so undoing a mark adds one that says what the mark before it said. Its id is its own: the same undo
 * on two devices makes two marks, which merge, not one id with two times, which would not. */
function undoCredit(state,setId,c,newId){
 const key=creditKey(c),marks=state.events.filter(e=>e.key===key),mine=marks.find(e=>e.id===eventId(setId,c.n)),last=latestOf(marks,key);
 // Compared by what the mark says, as dates are: a later mark that was itself undone left this one's value.
 if(!mine||last.status!=='used'||!same(savedWith(last),savedWith(mine)))throw Error('changed_since');
 const older=marks.filter(e=>e!==mine&&latestOf([e,mine],key)===mine),old=latestOf(older,key),{usage,usedOn,uses,unlocked}=old||{};
 const mark={id:newId(),key,status:old?.status??'unknown',revisionId:old?.revisionId??null,details:{...(usage?{usage}:{}),...(usedOn?{usedOn}:{}),...(uses!=null?{uses}:{}),...(unlocked?{unlocked}:{})}};
 return {...state,marks:[...state.marks,mark]};
}
/**
 * Undoes a logged set, or only the changes `only` lists by their `n`. A change whose value was changed again since stays, and
 * comes back in `refused` with the reason: changed_since, card_gone or closed_before_opened.
 *   {ok:true, undone:[n], refused:[{n, code}]}, {ok:false, code:'not_found'|'not_saved'|'nothing_undone', refused?}
 */
export const undoChanges=(setId,options)=>oneAtATime(()=>undoNow(setId,options));
async function undoNow(setId,{storage,io,cards,only=null,today=localToday(),now=()=>new Date(),newId=()=>crypto.randomUUID()}){
 const before=await load(storage,io,cards),log=readChangeLog(storage),entry=log.sets.find(s=>s.id===setId),todo=(entry?.changes||[]).filter(c=>!c.undone&&(!only||only.includes(c.n)));
 if(!todo.length)return {ok:false,code:'not_found'};
 let state=before;const undone=[],refused=[];
 const step=(group,f)=>{try{state=f(state);undone.push(...group.map(c=>c.n));}catch(e){refused.push(...group.map(c=>({n:c.n,code:e.message})));}};
 const edits=new Map();for(const c of todo)if(EDIT_FIELD[c.kind])edits.set(c.card,[...(edits.get(c.card)||[]),c]);
 for(const group of edits.values()){
  // A value changed since keeps only itself; the card's other values still go back.
  const row=before.edits.find(e=>e.cardId===group[0].card),stale=group.filter(c=>!same(row?.[EDIT_FIELD[c.kind]],c.to)),rest=group.filter(c=>!stale.includes(c));
  if(stale.length)step(stale,s=>undoEdits(s,stale,today));
  if(!rest.length)continue;
  // Together first, as two days may only fit together; if that fails, each on its own.
  let whole;try{whole=undoEdits(state,rest,today);}catch{}
  if(whole){state=whole;undone.push(...rest.map(c=>c.n));}else for(const c of rest)step([c],s=>undoEdits(s,[c],today));
 }
 for(const c of todo.filter(c=>c.kind==='credit_used'))step([c],s=>undoCredit(s,setId,c,newId));
 for(const c of todo.filter(c=>c.kind==='add_card'))step([c],s=>undoAdd(s,c,storage));
 if(!undone.length)return {ok:false,code:'nothing_undone',refused};
 const at=now().toISOString(),next={schema:1,sets:log.sets.map(s=>s.id===setId?{...s,changes:s.changes.map(c=>undone.includes(c.n)?{...c,undone:at}:c)}:s)};
 if(!await save(storage,io,before,{registry:state.registry,removed:state.removed,edits:state.edits,choices:state.choices,log:next,marks:state.marks}))return {ok:false,code:'not_saved'};
 return {ok:true,undone:undone.sort((a,b)=>a-b),refused};
}
