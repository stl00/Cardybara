// The logic behind the review sheet and the change history (stl00/Cardybara#1394, epic #1392). No React here: what is selected
// by default, what a row says, how the confirmed rows are saved, and how a saved change reads in the history. The writing is
// walletChanges.js (#1393); this file only decides what the user is asked and passes on what they answered.
import {readCardEdits} from './cardEdits.js';
import {readCardProductChoices} from './cardProductChoice.js';
import {feeDateText} from './feeDate.js';
import {getKnowledgeRule,ruleText} from './knowledge.js';
import {readChangeLog} from './changeLog.js';
import {WALLET_CARDS_KEY} from './walletRegistry.js';
import {applyChangeSet,previewChangeSet,undoChanges} from './walletChanges.js';

export const APPLICABLE=['new','conflict'];
export const MAX_AGENT_TEXT=60;
/** A row the user can tick: something new or in conflict, and not waiting for a card, a credit or digits. */
export const canSelect=row=>!!row&&APPLICABLE.includes(row.status);
/** New values are selected; a conflict is not, until the user picks it. */
export const initialSelection=rows=>new Set(rows.filter(r=>r.status==='new').map(r=>r.index));
/**
 * Ticking or clearing a row. A row that has to be saved with another one (`needs`) moves together with it, so the sheet never
 * holds a selection that cannot be saved.
 */
export function toggleRow(rows,selected,index,on){
 const next=new Set(selected),row=rows[index];
 if(!canSelect(row))return next;
 const group=[index,...(row.needs!==undefined?[row.needs]:[]),...rows.filter(r=>r.needs===index).map(r=>r.index)].filter(i=>canSelect(rows[i]));
 for(const i of group)on?next.add(i):next.delete(i);
 return next;
}
/** Selected rows that can still be saved, in order: what the confirm button counts. */
export const chosenRows=(rows,selected)=>rows.filter(r=>selected.has(r.index)&&canSelect(r)&&(r.needs===undefined||selected.has(r.needs)));
/** True when no row can ever be applied: the sheet then offers only to close. */
export const nothingToApply=rows=>!rows.some(canSelect)&&!rows.some(r=>['ambiguous','needs_tail'].includes(r.status));

/** Text an agent supplied, as one short plain line: no markup, no links, cut to length. */
export function plainAgentText(v,max=MAX_AGENT_TEXT){
 const s=typeof v==='string'?v.normalize('NFKC').replace(/[\p{C}<>]/gu,' ').replace(/\s+/g,' ').trim():'';
 const text=s.replace(/\b(?:https?|ftp):\/\/\S+|\bwww\.\S+/gi,'').replace(/\s+/g,' ').trim();
 return text.length>max?`${text.slice(0,max-1)}…`:text;
}
/** Who wrote it, for the screen: the kind of source and the name to show. */
export function sourceOf(source,agent){return {type:source,name:source==='agent'?plainAgentText(agent):''};}

// ---- state ---------------------------------------------------------------------------------------------------------
const list=(storage,key)=>{try{const v=JSON.parse(storage.getItem(key));return Array.isArray(v)?v:[]}catch{return []}};
/** What previewChangeSet reads, taken from the stores as walletChanges.js takes it. `cards` are the cards as the wallet shows them. */
export async function readPreviewState({storage,io,cards}){
 return {cards,registry:list(storage,WALLET_CARDS_KEY),edits:readCardEdits(storage),choices:readCardProductChoices(storage),events:await io.readBenefitEvents()};
}
const subsetOf=(set,indexes)=>({...set,changes:indexes.map(i=>set.changes[i])});
const subPicks=(picks,indexes)=>Object.fromEntries(indexes.map((full,i)=>[i,picks[full]]).filter(([,p])=>p));
const shown=r=>JSON.stringify([r.kind,r.status,r.cardId,r.now,r.next]);
const back=(row,indexes,rows)=>({...row,index:indexes[row.index],...(row.needs!==undefined?{needs:indexes[row.needs]}:{})});

/** The preview of the whole set, with the user's answers so far. */
export async function previewSet(set,{storage,io,cards,picks={},...options}){
 return previewChangeSet(set,await readPreviewState({storage,io,cards}),{picks,...options});
}
/**
 * Saves what the user confirmed, and only that. The set is previewed again without the rows they left out, because some rows
 * depend on the others (a card-year credit waits for a fee date that is in the set; the card limit counts every added card).
 * If a confirmed row now reads differently from what they saw, nothing is saved and the changed rows come back to be looked at.
 *   {ok:true, setId, applied:[index], addedCards}   {ok:false, code:'wallet_changed'|'not_applicable'|'not_saved', rows}
 */
export async function confirmChanges(set,{rows,selected,picks={},storage,io,cards,...options}){
 const indexes=chosenRows(rows,selected).map(r=>r.index).sort((a,b)=>a-b);
 if(!indexes.length)return {ok:false,code:'not_applicable',rows};
 const part=subsetOf(set,indexes),own=subPicks(picks,indexes);
 const now=await previewChangeSet(part,await readPreviewState({storage,io,cards}),{picks:own,...options});
 const moved=now.map(r=>back(r,indexes,rows)),differs=moved.filter(r=>!canSelect(r)||shown(r)!==shown(rows[r.index]));
 if(differs.length){const next=rows.map(r=>moved.find(m=>m.index===r.index)||r);return {ok:false,code:'wallet_changed',rows:next};}
 const result=await applyChangeSet(part,{storage,io,cards,picks:own,selected:now.map(r=>r.index),seen:now,...options});
 if(!result.ok)return {...result,rows:result.rows?result.rows.map(r=>back(r,indexes,rows)).reduce((all,r)=>all.map(x=>x.index===r.index?r:x),rows):rows};
 return {...result,applied:result.applied.map(i=>indexes[i]),part};
}
/** A saved set read back from the log: what was written, for the screen after saving. */
export const loggedSet=(storage,setId)=>readChangeLog(storage).sets.find(s=>s.id===setId)||null;
export {undoChanges};

// ---- words ---------------------------------------------------------------------------------------------------------
/** The code a row carries -> the key of the sentence that explains it. */
export const REASONS={
 card_not_found:'钱包里找不到这张卡。',which_card:'有不止一张卡对得上，请选一张。',credit_not_found:'这张卡上找不到这项福利。',which_credit:'有不止一项福利对得上，请选一项。',
 card_closed:'这张卡已销卡，不能标记福利。',invalid_date:'日期写得不对。',future_date:'日期不能晚于今天。',invalid_fee_date:'年费日的月份和日期不对。',invalid_value:'这个值不能保存。',
 needs_fee_date:'这项福利按年费日起算，要先有年费日。',needs_date:'这项福利要有使用日期。',needs_tail:'要添加的卡缺尾号，请填 4 或 5 位。',invalid_tail:'尾号要是 4 或 5 位数字。',
 invalid_name:'卡的名称不能超过 100 个字，也不能含卡号。',digits_taken:'这个尾号已经是另一种卡。',unknown_product:'不认识这种卡。',unsupported_card:'这种卡暂时不能添加。',
 closed_before_opened:'销卡日期不能早于开卡日期。',contradictory:'这批修改里同一项有两个不同的值，都没有采用。',card_limit:'钱包里的卡已经到上限。',repeated:'这批修改里已经有同样的一条。',
};
export const KIND_LABELS={opened_on:'开卡日期',bonus_on:'开卡奖励入账日',fee_date:'年费日',closed:'销卡日期',credit_used:'福利使用',add_card:'添加卡片'};
export const SOURCE_LABELS={user:'你',assistant:'卡疲扒拉助手'};
/** The short name of a value as the wallet shows it; `none` is the word for no value. */
export function valueText(kind,value,{none='',closed='',used='',name=null}={}){
 if(value==null)return none;
 if(kind==='fee_date')return feeDateText(value);
 if(kind==='closed')return value.on||closed;
 if(kind==='add_card')return [value.name,value.tail?`•••• ${value.tail}`:''].filter(Boolean).join(' ');
 if(kind==='credit_used')return used;
 return String(value);
}
/** A credit's title in the user's language, from the rule id the log holds; the last part of the id when the rule is gone. */
export function creditTitle(ruleId,language='zh-CN'){
 try{const rule=getKnowledgeRule(ruleId);if(rule)return ruleText(rule,language).title||ruleId;}catch{}
 return String(ruleId||'').split('.').pop();
}
/** A card's name for a log line: the card as the wallet shows it, or the name the change itself carried, or none. */
export const cardLabel=(cards,id,change)=>{
 const c=cards.find(x=>x.id===id);
 if(c)return {name:c.name,tail:c.tail||''};
 return change?.kind==='add_card'?{name:change.to.name,tail:change.to.tail}:null;
};
/** Newest first, with the sets that have nothing left to undo kept: the history shows what happened, not only what can be undone. */
export const historyEntries=storage=>readChangeLog(storage).sets;
export const canUndo=set=>set.changes.some(c=>!c.undone);

/**
 * Where a value in Edit card came from: the newest logged change of that kind on that card that was not undone, when it came
 * from the assistant or an agent and still is the saved value. Null when the user wrote it, or nobody did through a change set.
 */
export function valueSource(log,cardId,kind,current){
 for(const s of log.sets){ // newest first
  for(const c of [...s.changes].reverse()){
   if(c.card!==cardId||c.kind!==kind||c.undone)continue;
   if(JSON.stringify(c.to)!==JSON.stringify(current))return null;
   return s.source==='user'?null:{source:s.source,agent:s.agent||null,at:s.at};
  }
 }
 return null;
}
