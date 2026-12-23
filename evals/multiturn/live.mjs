// Scoring and spend control for the live multi-turn eval. No network and no configuration here.
import {knowledgeEntities} from '../../src/knowledge.js';
import {runWalletTool} from '../../src/walletAgent.js';
import {selectCards,evalContext} from './harness.mjs';

/** Round-robin by kind, so the first n dialogues cover every kind. */
export const interleaved=list=>{const byKind=[...new Set(list.map(d=>d.kind))].map(k=>list.filter(d=>d.kind===k)),out=[];for(let i=0;out.length<list.length;i++)for(const group of byKind)if(group[i])out.push(group[i]);return out;};

const programmeNames=knowledgeEntities.programmes.map(p=>p.name);
const escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
/** What a programme argument reaches: get_card_rules keeps a programme whose name contains it. */
export const programmesReached=text=>programmeNames.filter(n=>n.toLowerCase().includes(String(text).toLowerCase().trim()));
/** The one programme an expected value names, as a whole word ("ANA" is ANA Mileage Club, not Air Canada). */
export const programmesNamed=value=>programmeNames.filter(n=>new RegExp(`(?<![\\p{L}\\p{N}])${escape(value.trim())}(?![\\p{L}\\p{N}])`,'iu').test(n));
export function targetProgramme(value){
 const found=programmesNamed(value);
 if(found.length!==1)throw Error('ambiguous_expected_programme: '+value);
 return found[0];
}
/** What a convert_points partner argument reaches, by name or alias in any language, across every held card. */
export const partnersReached=text=>{const r=runWalletTool({id:'partner',type:'function',function:{name:'convert_points',arguments:JSON.stringify({partner:String(text)})}},evalContext);return [...new Set(r.programmes.flatMap(g=>g.partners.map(p=>p.partner)))];};

/** An argument matches if it is the expected value; a card name if it selects the same held cards; a programme or partner if it reaches the expected one. */
export function argumentsMatch(expect,call){
 if(call.name!==expect.tool)return false;
 return Object.entries(expect.args).every(([k,v])=>{
  if(k==='query')return typeof call.args.query==='string'&&call.args.query.trim().length>0;
  if(k==='cardName'||k==='region'){const want=selectCards(expect.args).map(c=>c.id).sort().join(),got=selectCards(call.args).map(c=>c.id).sort().join();return want===got;}
  // plan_flight and plan_trip (#813): the airline is reached by name or alias like a partner; route and dates are the user's own words, so any non-empty text counts and the numbers are compared as stated.
  if(['plan_flight','plan_trip'].includes(expect.tool)&&k==='airline')return typeof call.args.airline==='string'&&call.args.airline.trim().length>0&&partnersReached(call.args.airline).some(n=>programmesNamed(v).includes(n));
  if(['plan_flight','plan_trip'].includes(expect.tool)&&(k==='route'||k==='when'))return typeof call.args[k]==='string'&&call.args[k].trim().length>0;
  if(k==='partner')return typeof call.args.partner==='string'&&call.args.partner.trim().length>0&&partnersReached(call.args.partner).includes(targetProgramme(v));
  // points_accounts takes a programme label from a fixed list ("Membership Rewards" for every region), so it is compared as given.
  if(k==='programme'&&expect.tool==='points_accounts')return call.args.programme===v;
  if(k==='programme')return typeof call.args.programme==='string'&&call.args.programme.trim().length>0&&programmesReached(call.args.programme).includes(targetProgramme(v));
  return call.args[k]===v;
 })&&sameBasis(expect,call);
}
// #873: with a count, the basis of the stated prices is part of the trip: an omitted basis is the tool's default
// (per traveller, per room), so a call that says "total" where the user gave a per-person price fails, and the reverse.
const BASES=[['travellers','pricesStatedAs','per-traveller',['plan_flight','plan_trip']],['rooms','pricesStatedAs','per-room',['plan_stay']],['rooms','roomPricesStatedAs','per-room',['plan_trip']]];
const sameBasis=(expect,call)=>BASES.every(([count,basis,fallback,tools])=>!tools.includes(expect.tool)||expect.args[count]==null||(call.args[basis]||fallback)===(expect.args[basis]||fallback));
/** The reference itself: some call names the referred card and nothing else. null when the referent is not a card. */
export const resolvesCard=(d,calls)=>d.target.card?calls.some(c=>{if(!c.args?.cardName)return false;const got=selectCards(c.args);return got.length===1&&got[0].productId===d.target.card;}):null;
/** expect.ask (#873): the right turn asks before that tool runs, so any call that ran fails, and an answer, when given, must be a question.
 * A call marked `held` never ran: the shipped loop replaced it with the question (unclearPriceBasis in src/agentContext.js, #1334), and the user saw no figure from it. */
const asked=(d,calls,answer)=>!calls.some(c=>c.name===d.expect.ask&&!c.held)&&(answer==null||/[?？]/.test(answer));
// #1072: a follow-up that adds a part to a planned trip. `expect.also` lists the other calls the same round needs,
// `expect.none` the tools that must not run again (the trip is kept, not priced again), and `answerRules` the answer:
// `keep` patterns the trip facts of the first turn must still match, `forbid` patterns for a claim the records do not
// make (a clause that denies the claim, "does not mean it has no coverage", is removed before matching).
const DENIAL=/(?:[并並]?[不唔](?:代表|表示|意味着|意味著|等于|等於|能说|能說)|不是[说說]|not necessarily|does not mean|doesn't mean|doesn’t mean)[^。\n.；;，,]*/gi;
// #1334: the trip is kept when the answer names it or a call carries it (`carried`): the user's last question names no
// place, so a rental priced for the trip's country can only come from turn 1. Neither one means the trip was dropped.
export function answerRulesHold(rules,answer,calls=[]){
 const claimed=answer.replace(DENIAL,'');
 return {keepsTrip:rules.keep.every(p=>new RegExp(p,'i').test(answer))||!!rules.carried&&calls.some(c=>c.name===rules.carried.tool&&Object.entries(rules.carried.args).every(([k,v])=>c.args?.[k]===v)),recordOnly:!rules.forbid.some(p=>new RegExp(p,'i').test(claimed))};
}
export const scoreLive=(d,calls,completed,answer)=>{
 if(d.expect.ask)return {completed,expectedTool:asked(d,calls,answer),expectedArguments:asked(d,calls,answer),referentResolved:resolvesCard(d,calls)};
 const wanted=[{tool:d.expect.tool,args:d.expect.args},...(d.expect.also||[])];
 const checks={completed,expectedTool:wanted.every(w=>calls.some(c=>c.name===w.tool)),expectedArguments:wanted.every(w=>calls.some(c=>argumentsMatch(w,c))),referentResolved:resolvesCard(d,calls)};
 if(d.expect.none)checks.tripNotPricedAgain=!calls.some(c=>d.expect.none.includes(c.name));
 if(d.answerRules&&typeof answer==='string')Object.assign(checks,answerRulesHold(d.answerRules,answer,calls));
 return checks;
};
export const passedLive=checks=>checks.completed&&checks.expectedTool&&checks.expectedArguments&&checks.tripNotPricedAgain!==false&&checks.keepsTrip!==false&&checks.recordOnly!==false;

// List prices per million tokens at the higher (peak) rate. https://api-docs.deepseek.com/quick_start/pricing, read 2026-11-09.
export const PRICES={'deepseek-flash':{hit:0.006,miss:0.3,output:1.2},'deepseek-v4-pro':{hit:0.044,miss:1.32,output:3.96}};
const ALIASES={'deepseek-v4-flash':'deepseek-flash','deepseek-v4-flash-vision-exp':'deepseek-flash'};
export function priceFor(model){const p=PRICES[ALIASES[model]||model];if(!p)throw Error('no price for model '+model);return p;}

/**
 * Spend for one run. Each call is charged its metered cost; a call that returns no usage (or fails after it may have
 * been billed) is charged a worst case. A dialogue may start only if a worst-case dialogue still fits the budget:
 * every call of the agent loop (5 rounds and 1 repair), all prompt tokens uncached, the full output allowance.
 */
export function meter({price,budget,callsPerDialogue=6,maxOutputTokens=1800,initialPromptTokens=30000}){
 const u={calls:0,unmetered:0,promptTokens:0,cacheHitTokens:0,cacheMissTokens:0,completionTokens:0,worstCaseUsd:0},m={usage:u};
 let biggestPrompt=initialPromptTokens,seen=false;
 const callWorstCase=()=>(biggestPrompt*1.5*price.miss+maxOutputTokens*price.output)/1e6;
 m.spent=()=>(u.cacheHitTokens*price.hit+u.cacheMissTokens*price.miss+u.completionTokens*price.output)/1e6+u.worstCaseUsd;
 m.dialogueWorstCase=()=>callsPerDialogue*callWorstCase();
 m.canStartDialogue=()=>m.spent()+m.dialogueWorstCase()<=budget;
 m.record=x=>{u.calls++;const prompt=x.prompt_tokens||0,hit=x.prompt_cache_hit_tokens??0;u.promptTokens+=prompt;u.completionTokens+=x.completion_tokens||0;u.cacheHitTokens+=hit;u.cacheMissTokens+=x.prompt_cache_miss_tokens??Math.max(0,prompt-hit);biggestPrompt=seen?Math.max(biggestPrompt,prompt):prompt;seen=true;};
 m.unmetered=()=>{u.calls++;u.unmetered++;u.worstCaseUsd+=callWorstCase();};
 return m;
}
