import {runWalletToolAsync,validateToolCall,completeBenefitScope,refusalNote} from './walletAgent.js';
import {heldCards,closedCards} from './heldCards.js';
import {prepareAgentContext,statedPointValues,unclearPriceBasis,basisRequest} from './agentContext.js';
import {validateState,reduceToolResult,diffState,endTurn,keepHeldTopics} from './conversationState.js';
import {answerGrounding,separateLinks,statedOrdinals} from './answerGrounding.js';
import {planResults,ledgerResults} from './creditClaims.js';
import {renderCreditAnswers,renderBenefitAnswer} from './creditAnswer.js';
import {renderChoiceAnswer} from './decisionAnswer.js';
import {creditNamesForCards} from './creditQuery.js';
import {MAX_MESSAGE_CHARS} from './chatProtocol.js';
// A plan answer that gave its year apart from the month and day ("12月20日…年份为 2026 年") still misses the dates check;
// the repair names the date to write, with its year inside it.
export const datesHint=issues=>{const d=issues.find(i=>i.code==='plan_dates_not_stated')?.value;return d?` Write the start date with its year inside it, as ${d} (or the same date in the answer's language with the year, month and day together), not the year said apart.`:'';};
// #1611: the user never saw the rejected draft. The rewrite must read as the first and only answer, in any language.
export const repairRequest=issues=>'The answer checker found unsupported claims: '+JSON.stringify(issues)+'. Rewrite using only the supplied tool evidence. Remove unsupported numbers, links and action claims. Explain missing facts rather than guessing. An item with unknown status must be described as not confirmed, never as unused. State the assumed dates and cover every credit the tool returned. Answer the original question in its language.'+datesHint(issues)+' The user has not seen your earlier draft or this note. Write the answer as if it were your first and only reply: do not apologise, do not correct, retract or refer to a previous message, draft, count or figure, and do not say anything was rewritten, in any language (for example 抱歉上一条, 抱歉上一則, "sorry, my earlier message").';
export const RESULT_TOO_LARGE='This lookup covered too many cards to send. Say so, and ask which card or region to look at; then call the tool again with cardName or region. Give no figures from it.';
const FINISH='No more lookups in this turn. Answer the question now from the tool results above, in its language, and say what they do not cover. Do not mention tools or this note.';
/**
 * One assistant turn. The same loop runs in the extension (developer own-key mode) and in the hosted agent
 * (gateway/src/agent.js, stl00/Cardybara#210). For the hosted agent, tools named in remoteTools read the user's
 * wallet and run in the extension: a model round that calls one returns {pending:{rounds,calls,trip}} instead
 * of running it: rounds are this turn's tool-call messages so far. The next request replays them in order from
 * rounds[i] = {message, results: {callId: result}} (results only for remote calls; the others run again here), so
 * no conversation state is kept between requests. Every other tool runs here on context.cards.
 */
export async function runAgentTurn({history,question,context,request,memory={},onProgress=()=>{},signal,rounds=[],remoteTools=null}){
 if(!question.trim()||question.length>4000)throw Error('invalid_question');
 context={...context,closed:closedCards(context.cards),cards:heldCards(context.cards)}; // the assistant never sees a hidden or closed card as held; closed_cards alone reads the closed ones
 const prepared=prepareAgentContext(history,keepHeldTopics(memory,context.cards));
 // The conversation state. Only reduceToolResult replaces it; nothing modifies it in place.
 let state=prepared.memory,toolsRun=0;const turnRounds=[];
 const messages=[...prepared.messages,{role:'user',content:question}],tools=[],evidence=[],trace=[];
 // The model receives the wallet day every turn; it never infers the current date.
 const invoke=async(final=false,override,repair=!!override)=>{signal?.throwIfAborted();const start=Date.now();const reply=await request({messages:override||messages,memory:state,final,...(context.day?{today:context.day}:{})},signal,{repair});trace.push({type:'model',ms:Date.now()-start,inputChars:JSON.stringify(override||messages).length,final,...(reply.usage?{usage:reply.usage}:{})});return reply.message;};
 // #1642: a refused tool request (validateToolCall, acceptReply) used to end the turn. The model is told once per request which
 // rule it broke and may correct it. A second refusal, or one later on, ends the lookups: the model answers from the results it has,
 // and with none the turn fails as before. The refused calls never enter the messages or the signed rounds, and none of them runs.
 let corrected=false;
 const next=async final=>{
  try{return await invoke(final);}
  catch(error){
   let refusal=error?.refusal;if(!refusal||final)throw error;
   trace.push({type:'refused',...refusal});
   if(!corrected){
    corrected=true;
    try{return await invoke(false,[...messages,{role:'user',content:refusalNote(refusal)}],false);}
    catch(again){if(!again?.refusal)throw again;error=again;trace.push({type:'refused',...again.refusal});}
   }
   if(!evidence.length)throw error;
   return invoke(true,[...messages,{role:'user',content:FINISH}],false);
  }
 };
 const creditNames=creditNamesForCards(context.cards,context.day);
 // The user's own words count as context, ordinal words ("第四個", "the fifth") included as the digits an answer may echo.
 const groundingContext=()=>question+' '+statedOrdinals(question).join(' ')+' '+JSON.stringify(state.lastPurchase||{})+' '+JSON.stringify(state.trip||{})+' '+(context.day||'');
 // Complete turns only; old tool evidence is not replayed as current account state.
 for(let round=0;round<5;round++){
  // A round replayed from an earlier request of this turn: its model reply is not asked for again.
  const replayed=rounds[round]||null;
  if(!replayed)onProgress({phase:round?'thinking':'connecting',tools:[...tools]});
  let message=replayed?replayed.message:await next(round===4);
  if(replayed&&!message?.tool_calls?.length)throw Error('invalid_round');
  if(!message||message.role!=='assistant')throw Error('invalid_response');
  // #1334: a plan call that would guess whether earlier prices are each or the total is replaced by the question.
  // It ends the turn here, so no round is recorded and an older client has nothing new to run or send back.
  if(!replayed&&message.tool_calls?.length){
   const held=message.tool_calls.map(call=>({name:call.function.name,args:JSON.parse(call.function.arguments||'{}')})).map(call=>({call,unclear:unclearPriceBasis(call,question,prepared.messages)})).find(x=>x.unclear);
   if(held){
    trace.push({type:'price-basis',tool:held.call.name,units:held.unclear.units});evidence.push(held.unclear.stated);
    message=await invoke(true,[...messages,{role:'user',content:basisRequest(held.unclear)}]);
    if(!message||message.role!=='assistant'||message.tool_calls?.length)throw Error('invalid_response');
   }
  }
  if(!message.tool_calls?.length){
   if(!message.content?.trim())throw Error('empty_answer');
   // What is graded is what is shown: a link run into Chinese text is split from it first.
   message={...message,content:separateLinks(message.content)};
   let grade=answerGrounding(message.content,evidence,{contextText:groundingContext(),creditNames});trace.push({type:'grounding',passed:grade.passed,codes:grade.issues.map(i=>i.code)});
   if(!grade.passed){
    // One bounded repair attempt. No new tools or changes to wallet state.
    const correction={role:'user',content:repairRequest(grade.issues)};
    message=await invoke(true,[...messages,message,correction]);
    if(!message||message.role!=='assistant'||message.tool_calls?.length||!message.content?.trim())throw Error('invalid_repair');
    message={...message,content:separateLinks(message.content)};
    grade=answerGrounding(message.content,evidence,{contextText:groundingContext(),creditNames});trace.push({type:'repair',passed:grade.passed,codes:grade.issues.map(i=>i.code)});if(!grade.passed){
     // Credit facts are already computed, so code can state them plainly rather than refuse the question.
     const choice=evidence.findLast(x=>x?.tool==='choose_card'&&x.choice);
     const plans=[...planResults(evidence),...ledgerResults(evidence)];
     // Only when the benefit search was all the turn needed: beside a fee, points or coverage lookup, run or refused, the list would not answer the question.
     const benefits=plans.length||choice||[...tools,...trace.flatMap(t=>t.type==='refused'&&t.tool?[t.tool]:[])].some(name=>!['list_cards','find_benefits'].includes(name))?null:renderBenefitAnswer(evidence,question);
     if(!plans.length&&!choice&&!benefits)throw Object.assign(Error('answer_not_grounded'),{codes:grade.issues.map(i=>i.code)});
     // Say so when the turn asked for more than these lookups can answer.
     const onlyTool=choice?'choose_card':'query_credits',partial=tools.some(name=>name!==onlyTool)||evidence.some(x=>x?.needsDates);
     message={role:'assistant',content:benefits||(choice?renderChoiceAnswer(choice,question):renderCreditAnswers(plans,question,{partial}))};trace.push({type:'fallback',codes:grade.issues.map(i=>i.code)});
    }
   }
   messages.push(message);
   // Counting the turn is bookkeeping, not a tool result, so it is not a trace entry: the trace ends with the answer's checks.
   state=endTurn(state);
   return {messages,answer:message.content,tools,memory:validateState(state),trace,context:{droppedTurns:prepared.droppedTurns,historyChars:prepared.chars,shownFrom:prepared.memory.turns.shownFrom,completedBefore:prepared.memory.turns.completed}};
  }
  if(round===4||message.tool_calls.length>4)throw Error('tool_limit');
  // The model can't introduce a point value: one the user didn't say is dropped before the tool runs, and before the call enters history.
  message={...message,tool_calls:message.tool_calls.map(call=>{
   if(!['choose_card','plan_flight','plan_stay','plan_trip'].includes(call.function.name))return call;
   const raw=JSON.parse(call.function.arguments||'{}');if(!raw.pointValues)return call;
   const kept=statedPointValues(raw.pointValues,question,state.lastPurchase?.pointValues),{pointValues,...rest}=raw;
   return {...call,function:{...call.function,arguments:JSON.stringify(kept?{...rest,pointValues:kept}:rest)}};
  })};
  // #1330: a programme filter that dropped the card the question names gets that card's region and name before the tool runs.
  message={...message,tool_calls:message.tool_calls.map(call=>{
   if(call.function.name!=='find_benefits')return call;
   let raw;try{raw=JSON.parse(call.function.arguments||'{}');}catch{return call;}
   const done=completeBenefitScope(raw,question,context.cards);
   return done===raw?call:{...call,function:{...call.function,arguments:JSON.stringify(done)}};
  })};
  const remote=remoteTools?message.tool_calls.filter(call=>remoteTools.has(call.function.name)):[];
  // The extension runs these and posts back only their results; the state it needs for them is the remembered trip.
  turnRounds.push(message);
  if(remote.length&&!replayed){message.tool_calls.forEach(validateToolCall);return {pending:{rounds:turnRounds,calls:remote,trip:state.trip||null}};}
  if(replayed){const ids=new Set(remote.map(c=>c.id)),given=Object.keys(replayed.results||{});if(given.length!==ids.size||given.some(id=>!ids.has(id)))throw Error('invalid_tool_results');}
  messages.push(message);
  for(const call of message.tool_calls){
   signal?.throwIfAborted();
   const isRemote=!!remoteTools?.has(call.function.name);
   if(isRemote)validateToolCall(call);
   const start=Date.now(),full=isRemote?replayed.results[call.id]:await runWalletToolAsync(call,{...context,question,trip:state.trip,signal}),args=JSON.parse(call.function.arguments||'{}');tools.push(call.function.name);
   // #709: a result longer than one chat message fails the next model request and with it the whole turn. The model is
   // told to narrow the lookup instead; the oversized result is neither sent nor used as evidence.
   const fullChars=JSON.stringify(full).length,tooLarge=fullChars>MAX_MESSAGE_CHARS;
   const result=tooLarge?{tool:call.function.name,error:'result_too_large',note:RESULT_TOO_LARGE}:full;
   evidence.push(result,args);
   // A flight plan's credits and transfer rows are checked exactly as query_credits and convert_points results are.
   if(!tooLarge&&call.function.name==='plan_stay')evidence.push(result.credits,result.transfers,result.protections,...(result.cashComparison?[result.cashComparison]:[]));
   // #811: a trip plan's two halves are checked as their own plans are; its budget is evidence for the sum and shortfall.
   if(!tooLarge&&call.function.name==='plan_trip')evidence.push(result.flight,result.flight.credits,result.flight.transfers,result.stay,result.stay.credits,result.stay.transfers,result.budget,...[result.flight.cashComparison,result.flight.payCash,result.stay.cashComparison,result.stay.payCash].filter(Boolean));
   if(!tooLarge&&call.function.name==='plan_flight')evidence.push(result.credits,result.transfers,result.protections,...(result.cashComparison?[result.cashComparison]:[]));
   if(tooLarge){trace.push({type:'tool',name:call.function.name,ms:Date.now()-start,resultChars:fullChars,tooLarge:true});onProgress({phase:'tool',name:call.function.name,tools:[...tools]});messages.push({role:'tool',tool_call_id:call.id,content:JSON.stringify(result)});continue;}
   // Each tool result updates the state through the reducers; the trace records what changed, channel by channel.
   const event={name:call.function.name,args,result},before=state;
   state=reduceToolResult(state,event,{cards:context.cards,appendItems:toolsRun++>0});
   const changes=diffState(before,state);if(changes.length)trace.push({type:'state',tool:call.function.name,changes});
   trace.push({type:'tool',name:call.function.name,ms:Date.now()-start,resultChars:JSON.stringify(result).length,...(['find_benefits','get_card_rules','find_protections'].includes(call.function.name)?{matches:result.totalMatches,returned:result.rules.length,...(result.catalogue?{catalogue:result.catalogue.level,catalogueCards:result.catalogue.cardCount}:{}),truncated:result.truncated}:{}),...(call.function.name==='choose_card'?{choice:result.choice?.kind,certainty:result.choice?.certainty||null,rows:result.totalRows,excluded:result.excluded?.length}:{}),...(call.function.name==='plan_flight'?{partners:result.transfers.totalPartners,credits:result.credits.totalItems??0}:{}),...(call.function.name==='query_credits'?{needsDates:!!result.needsDates,...(result.groupCounts?{groups:result.groupCounts,truncated:result.truncated}:{})}:{})});
   onProgress({phase:'tool',name:call.function.name,tools:[...tools]});messages.push({role:'tool',tool_call_id:call.id,content:JSON.stringify(result)});
  }
 }
 throw Error('tool_limit');
}
