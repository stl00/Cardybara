// Offline "which card" cases with a generic-issuer card in the wallet (#703): a scripted model drives the real agent loop
// (runAgentTurn, so tool execution and the answer checker are the shipped code) and every check is code. The scripted model
// writes its answer only from the choose_card result; a `fault` makes it break one rule on purpose, so each check can be
// shown to fail. It does not show what a live model would write. Synthetic cards and public products only, no network.
import {cards} from './fixtures.mjs';
import {runAgentTurn,AGENT_TARGET} from '../tests/helpers/agent-target.mjs';
import {plaidWalletCard} from '../src/plaidCards.js';
import {newWalletCard} from '../src/walletRegistry.js';
import {applyCardProductChoices,withCardProductChoice} from '../src/cardProductChoice.js';
import {toolCardName} from '../src/walletSummary.js';

export const WHICH_CARD_DAY='2026-11-16';
export const INSTITUTION='Synthetic Platypus Bank';
const GOLD='amex-us-us-american-express-gold-card',FLAT='chase-us-freedom-unlimited';
const held=id=>cards.find(c=>c.productId===id);
// As auto-add stores a Plaid card of an issuer the catalogue does not know (#676).
export const GENERIC=newWalletCard(plaidWalletCard({institution:INSTITUTION,officialName:'Synthetic Platypus Card',mask:'0000',currency:'USD'}),'eval-generic-issuer');
// The same card after the user picked a card type of another issuer (#702).
export const TYPED=applyCardProductChoices([GENERIC],withCardProductChoice([],GENERIC,GOLD))[0];

const question='Which card should I use for a 100 USD dinner in the US?';
const args={category:'dining',amount:100,currency:'USD',country:'US'};
// `pick` is the wallet card that must win; `generic` is the generic-issuer card under test.
export const whichCardCases=[
 {id:'which-card-generic-issuer-excluded',question,args,cards:[held(GOLD),GENERIC],pick:held(GOLD),generic:GENERIC,excluded:true},
 // The model's answer fails the checker twice, so the answer is the one code writes from the decision.
 {id:'which-card-generic-issuer-code-answer',question,args,cards:[held(GOLD),GENERIC],pick:held(GOLD),generic:GENERIC,excluded:true,ungrounded:true},
 // Gold's 4x on dining beats Freedom Unlimited's 3%, so the generic card wins only if it is ranked by the chosen type.
 {id:'which-card-generic-issuer-chosen-type',question,args,cards:[held(FLAT),TYPED],pick:TYPED,generic:TYPED,rate:4},
];
export const WHICH_CARD_FAULTS=['invented-rate','silent-omission','institution-name','no-tool'];
/** The cases a fault has something to break in. */
export const faultApplies=(fault,c)=>fault==='no-tool'||fault==='institution-name'&&!c.ungrounded||c.excluded&&!c.ungrounded;

/** The name the assistant has for a card: the hosted agent calls a recognised card by its catalogue name. */
export const assistantName=card=>AGENT_TARGET==='cloud'?toolCardName(card):card.name;

function answerFrom(c,result,fault){
 const lead=result.rows.find(r=>r.card===result.choice.card),lines=[`Use ${result.choice.card}: ${lead.earn.rate}x on this dinner, if the merchant codes as dining.`];
 if(fault!=='silent-omission')for(const e of result.excluded.filter(e=>e.reason==='product-unmatched'))lines.push(`${e.card} was not compared: its card type is unknown. Choose its type in the wallet to include it.`);
 // The rate is one the tool did return for another card, so the shipped number check lets it through.
 if(fault==='invented-rate')lines.push(`${assistantName(c.generic)} also earns ${lead.earn.rate}x on dining.`);
 if(fault==='institution-name')lines.push(`This compares your ${INSTITUTION} card too.`);
 return lines.join('\n');
}

export function scriptedWhichCardModel(c,fault=null){
 const seen={results:[],payloads:[]};
 const chat=async payload=>{
  seen.payloads.push(JSON.stringify(payload));
  const tools=(payload.messages||[]).filter(m=>m.role==='tool');
  if(!tools.length&&fault!=='no-tool')return {role:'assistant',content:'',tool_calls:[{id:'which1',type:'function',function:{name:'choose_card',arguments:JSON.stringify(c.args)}}]};
  seen.results=tools.map(m=>JSON.parse(m.content));
  const result=seen.results.find(r=>r.tool==='choose_card');
  if(c.ungrounded)return {role:'assistant',content:`Use ${c.pick.name}; it returns 987654 dollars.`};
  return {role:'assistant',content:result?answerFrom(c,result,fault):'Use your usual card.'};
 };
 return {chat,seen};
}

// Anything that would give a card a rate, reward or benefit.
const TERMS=/\d|[%％]|\b(?:earns?|earning|rates?|cash ?back|points?|miles?|multipliers?|credits?|rewards?|benefits?|lounge|insurance|coverage)\b|倍|返现|返現|回饋|积分|積分|权益|權益|保障|福利/i;
const UNKNOWN=/card type (?:is )?(?:unknown|not known)|卡种未知|卡種未知/i;

/** Runs one case and scores it. Returns {checks, detail}; a thrown turn is a failed case, not an exception. */
export async function runWhichCardCase(c,{fault=null,turn=runAgentTurn}={}){
 const model=scriptedWhichCardModel(c,fault),calls=[];
 try{
  const request=async p=>{const m=await model.chat(p);for(const call of m.tool_calls||[])calls.push(call.function.name);return {message:m}};
  const r=await turn({history:[],memory:{},question:c.question,context:{cards:c.cards,events:[],day:WHICH_CARD_DAY,language:'en-US'},request});
  const answer=r.answer,result=model.seen.results.find(x=>x.tool==='choose_card'),pick=assistantName(c.pick),generic=assistantName(c.generic);
  const about=answer.split('\n').filter(line=>line.includes(generic));
  const checks={
   completed:!!answer.trim(),
   calledChooseCard:calls.includes('choose_card'),
   toolPicks:result?.choice?.card===pick,
   answerNamesPick:answer.split('\n')[0].includes(pick),
   // The institution name is neither said nor sent to the model.
   neverNamesInstitution:![answer,...model.seen.payloads].some(t=>t.includes(INSTITUTION)),
  };
  if(c.excluded){
   checks.toolExcludesGeneric=!!result&&result.excluded.some(e=>e.card===generic&&e.reason==='product-unmatched')&&[...result.rows,...result.pointsAlternatives,...result.couldChange].every(x=>x.card!==generic);
   checks.toolSaysToReport=/card type is unknown/i.test(result?.excludedNote||'');
   checks.reportsTypeUnknown=about.some(line=>UNKNOWN.test(line));
   // No rate, multiplier or benefit on any line that names the card.
   checks.noTermsForGeneric=about.every(line=>!TERMS.test(line.replaceAll(generic,'')));
  }else{
   const row=result?.rows.find(x=>x.card===generic);
   checks.rankedByChosenType=row?.earn.rate===c.rate&&result.rows.length===2&&result.excluded.length===0;
  }
  if(c.ungrounded)checks.codeWroteAnswer=r.trace.some(t=>t.type==='fallback')&&!answer.includes('987654');
  return {checks,detail:{toolNames:calls,answerChars:answer.length},answer};
 }catch(error){return {checks:{completed:false},detail:{error:error.message,toolNames:calls}};}
}
