import {validateToolCall} from './walletAgent.js';
import {validateState,reduceToolResult,startTurn} from './conversationState.js';
// The conversation state lives in conversationState.js; memory is that state as it travels between turns.
export {validateState as validateMemory,purchaseMemory,topicContext} from './conversationState.js';
const VALUE_ALIASES={mr:['membership rewards','美国运通积分','美國運通積分'],ur:['ultimate rewards'],bilt:['bilt rewards','bilt points'],'bilt rewards':['bilt','bilt points'],'asia miles':['亚洲万里通','亞洲萬里通','cathay','国泰','國泰'],cathay:['asia miles','亚洲万里通','亞洲萬里通','国泰','國泰'],hilton:['希尔顿','希爾頓','hilton honors'],marriott:['万豪','萬豪','bonvoy'],hyatt:['凯悦','凱悅'],ihg:['洲际','洲際']};
const aliasesFor=key=>{const k=key.toLowerCase().trim(),base=k.replace(/\s+(?:us|hk|ca)$/,'');return [...new Set([k,base,...(VALUE_ALIASES[base]||[])])];};
/** A point value survives only if the user's own words this turn contain it, or memory already held it. */
export function statedPointValues(values,question,remembered={}){
 if(!values)return null;
 const text=question.normalize('NFKC').toLowerCase();
 // The number must be said as a value: next to a cents unit, or right after the programme's name. "Dinner for 2" is not a point value.
 // The value must be said about that programme: its name or a known alias as a whole word, then within a few
 // characters a valuing word or a cents unit, then the number. A bare 分 is never 分钟, and a rating or a price
 // elsewhere in the sentence can't be borrowed.
 const stated=(key,value)=>{
  const n=String(value).replace('.','\\.'),names=aliasesFor(key).map(a=>a.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'));
  return names.some(name=>{
   const named=`(?<![a-z])${name}(?![a-z])`,num=`(?<![\\d.])${n}(?![\\d.])`,unit=`\\s*(?:美分|港分|分(?![钟鐘半])|cents?\\b|¢)`;
   return new RegExp(`${named}[^\\d]{0,12}?(?:值|是|估|=|:|：|\\bat\\b|\\bworth\\b|\\bvalued?\\b)[^\\d]{0,4}${num}`).test(text)||new RegExp(`${named}[^\\d]{0,8}${num}${unit}`).test(text);
  });
 };
 const kept=Object.fromEntries(Object.entries(values).filter(([k,v])=>stated(k,v)||remembered?.[k]===v));
 return Object.keys(kept).length?kept:null;
}
// A count of people or rooms that arrives after the prices ("75000 miles", then "it's for two") leaves open whether
// those prices are each or the total. The prompt tells the model to ask, but it takes the per-person default instead
// (#1334), so code checks the user's own words before the plan runs, as it does for point values (statedPointValues).
// It only looks for a missing word: whenever the user's words may settle the basis, the call runs as before.
const COUNTS=[
 {count:'travellers',prices:['milesNeeded','cashFare'],unit:'person'},
 {count:'rooms',prices:['pointsPerNight','cashRatePerNight'],unit:'room'},
];
// "per night" and "each way" say nothing about people or rooms, so they are not a basis.
const BASIS=/\beach\b(?!\s+(?:night|way|leg))|\bper[\s-]+(?:person|people|travell?er|passenger|adult|guest|head|pax|seat|ticket|room)\b|\bapiece\b|\ba (?:head|person|room)\b|\btotal\b|\baltogether\b|\bcombined\b|\bin all\b|\b(?:just|only) me\b|\bsolo\b|\bby myself\b|\bfor (?:one|me)\b|\b(?:one|1|single) (?:person|adult|travell?er|passenger|ticket|seat|room)\b|每(?:个|個)?(?:人|位|间|間|房|张|張)|人均|(?:单|單)人|[一1]\s*(?:个|個)?(?:人|位)|[一1]\s*(?:间|間)|各|[总總]|共|全部|加起[来來]|加埋|(?:就|只有|得|只係)我/i;
const PARTY=/(?:\b(?:two|three|four|five|six|seven|eight|nine|[2-9])\s+(?:of us|people|persons|adults|travell?ers|passengers|guests|rooms|tickets|seats)\b)|\b(?:my (?:wife|husband|partner|family)|couple)\b|[两兩二三四五六七八九2-9]\s*(?:个|個)?(?:人|位|间|間)/i;
const numbersIn=text=>new Set([...text.normalize('NFKC').matchAll(/(\d[\d,]*(?:\.\d+)?)\s*([k千万萬])?/gi)].map(m=>+(Number(m[1].replace(/,/g,''))*({k:1e3,千:1e3,万:1e4,萬:1e4}[m[2]?.toLowerCase()]||1)).toFixed(2)));
/**
 * What to ask before a plan call may run, or null when it may.
 * @param {{name:string,args:object}} call  a validated plan_flight, plan_stay or plan_trip call
 * @param {string} question  this turn's words
 * @param {{role:string,content:string}[]} earlier  the chat shown before this question
 * @returns {null|{units:string[],stated:object}}
 */
export function unclearPriceBasis({name,args},question,earlier){
 if(!['plan_flight','plan_stay','plan_trip'].includes(name))return null;
 const said=earlier.filter(m=>m.role==='user').map(m=>m.content||'').join('\n');
 if(BASIS.test(question)||BASIS.test(said)||PARTY.test(said))return null;
 // Asked once already: the reply is the model's to read, never a second round of the same question.
 const last=earlier.findLast(m=>m.role==='assistant')?.content||'';
 if(/[?？]/.test(last)&&BASIS.test(last))return null;
 const now=numbersIn(question),before=numbersIn(said),units=[],stated={};
 for(const {count,prices,unit} of COUNTS){
  if(!(args[count]>1))continue;
  const given=prices.filter(k=>args[k]!==undefined);
  // Prices said in this message came with the count; a number the user never typed is not this check's business.
  if(!given.some(k=>before.has(args[k]))||given.some(k=>now.has(args[k])))continue;
  units.push(unit);for(const k of given)stated[k]=args[k];stated[count]=args[count];
 }
 return units.length?{units,stated}:null;
}
/** The one instruction that replaces the call. It is not kept in the chat. */
export const basisRequest=({units})=>`The user gave the prices in an earlier message and only now said how many ${units.map(u=>u==='room'?'rooms':'people').join(' and ')}. They have not said whether those prices are per ${units.join(' and per ')} or the total. Do not calculate or plan anything and do not assume either. In the user's language, reply with only one short question asking whether those prices are per ${units.join(' (and per ')}${units.length>1?')':''} or the total for everyone.`;
// The topic index lets a follow-up say "the second one" or "that card" without replaying old tool results. It holds
// only public catalogue ids, written by code from tool results; names are rendered from the shipped catalogue when
// the prompt is built, so no text from a chat, a model or a bank page can reach the system message through it.
export function prepareAgentContext(history,memory={},{maxTurns=6,maxChars=22000}={}){
 let state=validateState(memory),turn;const turns=[];
 for(const m of history){
  if(m.role==='user'){turn=[];turns.push(turn);turn.push({role:'user',content:m.content});}
  else if(m.role==='assistant'){
   // A purchase compared in a turn the client kept but whose state was lost is recovered from its arguments.
   for(const c of m.tool_calls||[]){const checked=validateToolCall(c);if(checked.name==='choose_card')state=reduceToolResult(state,{name:checked.name,args:checked.args});}
   if(m.content?.trim()&&turn)turn.push({role:'assistant',content:m.content.slice(0,5000)});
  }
 }
 // Historical tool evidence is deliberately discarded: mutable wallet state must be read afresh.
 const selected=[];let chars=0;
 for(const t of turns.slice(-maxTurns).reverse()){
  const size=JSON.stringify(t).length;if(chars+size>maxChars)break;selected.unshift(...t);chars+=size;
 }
 const shown=selected.filter(m=>m.role==='user').length,droppedTurns=turns.length-shown;
 // The history a client sends back was already trimmed last turn, so where the shown chat starts comes from the
 // turns the state counted, not from the length of this history.
 return {messages:selected,memory:startTurn(state,{historyTurns:turns.length,shownTurns:shown}),droppedTurns,chars};
}
