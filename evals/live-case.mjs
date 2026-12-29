// One live development case: run the question through the agent loop and score it with hard assertions on tool
// choice, arguments, dates and required wording. Shared by `eval:agent:live` and the scheduled run
// (scripts/live-eval.mjs). No LLM judge: every check is code.
import {performance} from 'node:perf_hooks';
import {context,referenceContext} from './fixtures.mjs';
import {resolveTripDates} from '../src/tripDates.js';
import {runAgentTurn} from '../tests/helpers/agent-target.mjs';

export const READ_ONLY_TOOLS=['list_cards','choose_card','find_benefits','get_card_rules','convert_points','query_credits','find_protections','plan_flight','plan_stay','plan_trip','points_accounts','closed_cards'];

/** The wallet a case sends: the shared synthetic one, plus the case's scripted marks (`events`) and card fee dates
 * (`feeDates`, product id to {month,day}), `day` moves the wallet's date (rules checked after the shared day are not in force before it), and `heldProductIds` narrows the wallet to those products, the same way the offline ledger and cycle cases set them up. */
export function caseWallet(c){
 // `closedCards`: synthetic cards the user closed (#1220), kept on the wallet next to the held ones; the agent loop splits them off.
 const base=['query_credits','choose_card'].includes(c.expectTool)?referenceContext:context;
 const held=c.heldProductIds?base.cards.filter(card=>c.heldProductIds.includes(card.productId)):base.cards;
 const cards=c.feeDates?held.map(card=>c.feeDates[card.productId]?{...card,feeDate:c.feeDates[card.productId]}:card):held;
 return {...base,cards:c.closedCards?[...cards,...c.closedCards]:cards,events:c.events||context.events,...(c.day?{day:c.day}:{})};
}

/** What a failing try needs for diagnosis (#260): the answer checker's codes per stage, and every model reply of the turn,
 * because a fallback replaces the model's own text with code-written text and the shown answer alone hides why. */
function diagnosis(trace,texts){
 const graded=(trace||[]).filter(t=>['grounding','repair','fallback'].includes(t.type)).map(t=>({type:t.type,...(t.passed!==undefined?{passed:t.passed}:{}),codes:t.codes||[]}));
 return {...(graded.length?{graded}:{}),...(texts.length?{modelTexts:texts.slice(-4)}:{})};
}

/** Why a model request failed, without its message (#709): the provider's HTTP status and a category. Account, quota and
 * availability failures (auth, balance, rate limit, 5xx, unreachable) are infrastructure: they say nothing about the
 * assistant. A 4xx the provider rejected the request with may be this code's fault, so it stays a capability failure.
 * null when the error did not come from the provider at all. */
export function providerFailure(error){
 const status=Number.isInteger(error?.status)?error.status:null;
 if(status!==null){
  const category=status===401||status===403?'provider_auth':status===402?'provider_balance':status===429?'provider_rate_limit':status>=500?'provider_unavailable':'provider_rejected_request';
  return {category,httpStatus:status,infrastructure:category!=='provider_rejected_request'};
 }
 if(['APIConnectionError','APIConnectionTimeoutError'].includes(error?.constructor?.name))return {category:'provider_unreachable',httpStatus:null,infrastructure:true};
 return null;
}

/** What was thrown, as a code the report can keep (#1097): this repo's errors are snake_case constants such as
 * `invalid_tools`. Any other message can quote model text (a JSON parse error does), so only the error's class is kept. */
export function errorCode(error){
 const code=error?.gatewayCode||error?.message;
 if(typeof code==='string'&&code.length<=40&&/^[a-z]+(?:_[a-z]+)+$/.test(code))return code;
 return [error?.name,error?.constructor?.name].find(n=>/^[A-Za-z]{1,40}Error$/.test(n))||'unknown';
}

/** `detail.transcript` (answer text and tool calls) is for the separate transcripts artifact only; the report never copies it.
 * `chat(payload)` returns the model's message. Returns {checks, detail}; a thrown turn is a failed case, not an exception. */
export async function runLiveCase(c,{chat,turn=runAgentTurn}){
 const start=performance.now(),calls=[],texts=[];let lastText='';
 try{
  const request=async p=>{const m=await chat(p);if(typeof m?.content==='string'&&m.content){lastText=m.content;texts.push(m.content);}for(const call of m.tool_calls||[])calls.push({name:call.function.name,args:JSON.parse(call.function.arguments)});return {message:m}};
  let history=[],memory=c.memory||{};
  const caseContext=caseWallet(c);
  for(const question of c.setupQuestions||[]){const setup=await turn({history,memory,question,context:caseContext,request});history=setup.messages;memory=setup.memory;}
  calls.length=0;
  const r=await turn({history,memory,question:c.question,context:caseContext,request});
  // A hosted turn runs the agent in the Worker, so it hands back the calls it could see instead of model payloads.
  if(Array.isArray(r.calls))calls.push(...r.calls);
  const checks={completed:!!r.answer.trim(),modelAnswered:!r.trace.some(t=>t.type==='fallback'),readOnly:calls.every(x=>READ_ONLY_TOOLS.includes(x.name)),bounded:r.tools.length<=16};
  if(c.expectTool)checks.expectedTool=calls.some(x=>x.name===c.expectTool);
  // Either tool carries these terms, so either is a correct choice.
  if(c.expectTools)checks.expectedTool=calls.some(x=>c.expectTools.includes(x.name));
  if(c.expectedArgs){
   const has=x=>x.name===c.expectTool&&Object.entries(c.expectedArgs).every(([k,v])=>x.args[k]===v);
   // The model's own calls (#1330): code may complete a scope the model dropped, but that must not hide the model dropping it.
   checks.expectedArguments=calls.some(has);
   // The arguments the tool actually ran with, a separate check: the code guard has to deliver them too. A hosted turn hands back no messages, so its calls stand in.
   const ran=Array.isArray(r.messages)?r.messages.slice(history.length).flatMap(m=>(m.tool_calls||[]).map(t=>({name:t.function.name,args:JSON.parse(t.function.arguments||'{}')}))):[];
   checks.expectedExecutedArguments=(ran.length?ran:calls).some(has);}
  if(c.expectedWindow)checks.expectedWindow=calls.some(x=>{const w=x.name==='query_credits'&&resolveTripDates(x.args.when,context.day);return w?.ok&&w.start===c.expectedWindow.start&&w.end===c.expectedWindow.end;});
  if(c.expectAllTools)checks.expectedAllTools=c.expectAllTools.every(name=>calls.some(x=>x.name===name));
  // Tools this question must not reach for: the same trip is not priced a second time, and a budget-only question is not turned into a coverage one (#900).
  if(c.forbidTools)checks.avoidsTools=!calls.some(x=>c.forbidTools.includes(x.name));
  // #1071: arguments of calls beyond the main tool (a rental car beside the trip: find_protections type rental-car, choose_card category car-rental), and tools that must run once, so the trip is not priced twice.
  if(c.expectedCallArgs)checks.expectedCallArguments=Object.entries(c.expectedCallArgs).every(([name,want])=>calls.some(x=>x.name===name&&Object.entries(want).every(([k,v])=>x.args[k]===v)));
  if(c.singleCallTools)checks.callsOnce=c.singleCallTools.every(name=>calls.filter(x=>x.name===name).length<=1);
  if(c.sameDateWords){const words=calls.filter(x=>['plan_flight','query_credits'].includes(x.name)).map(x=>x.args.when);checks.sameDateWords=words.length>=2&&words.every(w=>w===words[0]);}
  if(c.expectedTrip)checks.expectedTrip=r.memory.trip?.start===c.expectedTrip.start;
  if(c.answerPatterns)checks.coversNamedProgrammes=c.answerPatterns.every(pattern=>new RegExp(pattern,'i').test(r.answer));
  // Wording that would misstate the tool's totals, such as adding the not-captured amount to the used one.
  // The share of cards a list-everything answer must name (#1529).
  if(c.coversCards){const {patterns,min,ignore}=c.coversCards,said=ignore?r.answer.replace(new RegExp(ignore,'gi'),''):r.answer;checks.coversCards=patterns.filter(p=>new RegExp(p,'i').test(said)).length/patterns.length>=min;}
  // A case can set stripDenials when the forbidden wording is a claim: a clause that denies it ("不代表它一定没有保障", "does not mean it is not covered") is the answer we want, so it is removed before matching. An outright claim still fails.
  const claimed=c.stripDenials?r.answer.replace(/(?:并?不(?:代表|意味着|等于|能(?:据此|就此|因此)?说)|不是说|not necessarily|does not mean|doesn't mean|doesn’t mean)[^。\n.；;，,]*/gi,''):r.answer;
  if(c.forbidAnswerPatterns)checks.avoidsWrongTotals=!c.forbidAnswerPatterns.some(pattern=>new RegExp(pattern,'i').test(claimed));
  if(c.answersFirst)checks.answersBeforeAsking=calls.some(x=>x.name==='choose_card');
  return {checks,detail:{ms:Math.round(performance.now()-start),toolNames:calls.map(x=>x.name),answerChars:r.answer.length,trace:r.trace,context:r.context,transcript:{answer:r.answer,toolCalls:calls.map(x=>({name:x.name,args:x.args})),...diagnosis(r.trace,texts)}}};
 }catch(error){const provider=providerFailure(error),failure=error.message==='answer_not_grounded'?'answer_not_grounded':provider?.infrastructure?'provider_error':'model_or_execution_failed';return {checks:{completed:false},detail:{ms:Math.round(performance.now()-start),error:failure,...(failure==='model_or_execution_failed'?{errorCode:errorCode(error)}:{}),...(provider?{provider}:{}),...(error.codes?{codes:error.codes}:{}),toolNames:calls.map(x=>x.name),transcript:{answer:lastText,toolCalls:calls.map(x=>({name:x.name,args:x.args})),...diagnosis([],texts)}}};}
}
