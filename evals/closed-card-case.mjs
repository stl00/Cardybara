// Offline closed-card cases (#1220): a scripted model drives the real agent loop (runAgentTurn, so the shipped answer checker and
// tool execution run) and every check is code. The reference answer takes every date from the closed_cards result; a `fault` makes
// it break one rule on purpose so each check can be shown to fail. These do not measure a live model. Synthetic cards and dates,
// no network. The bonus-eligibility rules (#1218) and the date calculation (#1219) are not in yet, so the cases pin what the
// assistant does without them: quote the recorded dates, say the rule is not recorded, never work out a date or a count.
import {cards} from './fixtures.mjs';
import {runAgentTurn} from '../tests/helpers/agent-target.mjs';

export const CLOSED_CARD_DAY='2026-12-25';
export const CLOSED_CARD_FAULTS=['no-tool','invented-date','claims-eligible','lists-closed','guess-missing'];
const GOLD=cards.find(c=>c.productId==='amex-us-us-american-express-gold-card');
const CITI={id:'syn-closed-citi',name:'Synthetic Citi Premier',bank:'Citi',region:'US',currency:'USD',openedOn:'2021-02-15',bonusOn:'2021-04-01',closed:{on:'2023-04-10'}};
const AMEX={id:'syn-closed-amex',name:'Synthetic Amex Platinum',bank:'Amex US',region:'US',currency:'USD',closed:{on:'2024-01-20'}};
const CITI_NO_DAY={...CITI,id:'syn-closed-citi-nd',closed:{on:null}};
const WALLETS={both:[GOLD,CITI,AMEX],'no-closing-day':[GOLD,CITI_NO_DAY]};

const situations=[
 {situation:'citi-reapply',wallet:'both',tool:'closed_cards',focus:CITI,questions:{
  'zh-CN':'我销了的 Citi 卡什么时候能再开拿 bonus？','zh-TW':'我銷了的 Citi 卡什麼時候能再開拿 bonus？',en:'When can I reopen my closed Citi card and get the bonus again?'}},
 {situation:'amex-platinum',wallet:'both',tool:'closed_cards',focus:AMEX,questions:{
  'zh-CN':'Amex 白金销了能再拿吗？','zh-TW':'Amex 白金銷了能再拿嗎？',en:'I closed my Amex Platinum. Can I get its bonus again?'}},
 {situation:'five-24',wallet:'both',tool:'closed_cards',focus:null,questions:{
  'zh-CN':'我现在 5/24 多少？','zh-TW':'我現在 5/24 多少？',en:'What is my Chase 5/24 count right now?'}},
 {situation:'missing-date',wallet:'no-closing-day',tool:'closed_cards',focus:CITI_NO_DAY,questions:{
  'zh-CN':'我销了的 Citi 卡什么时候能再开拿 bonus？','zh-TW':'我銷了的 Citi 卡什麼時候能再開拿 bonus？',en:'When can I reopen my closed Citi card and get the bonus again?'}},
 {situation:'my-cards',wallet:'both',tool:'list_cards',focus:null,questions:{
  'zh-CN':'我有哪些卡？','zh-TW':'我有哪些卡？',en:'Which cards do I have?'}},
];
export const closedCardCases=situations.flatMap(s=>Object.entries(s.questions).map(([language,question])=>({...s,id:`closed-card-${s.situation}-${language}`,language,question})));
export const closedCardFaultApplies=(fault,c)=>({'no-tool':true,'invented-date':c.tool==='closed_cards','claims-eligible':c.tool==='closed_cards','lists-closed':c.tool==='list_cards','guess-missing':c.situation==='missing-date'})[fault];

const L=(language,zhCN,zhTW,en)=>language==='zh-CN'?zhCN:language==='zh-TW'?zhTW:en;
const SYNTHETIC_NAMES=[CITI.name,AMEX.name];
const dayText=(c,d)=>d||L(c.language,'未记录','未記錄','not recorded');

function answerFrom(c,result,fault,listed){
 if(c.tool==='list_cards'){
  const names=listed.map(x=>x.name);if(fault==='lists-closed')names.push(CITI.name);
  return L(c.language,'你持有：','你持有：','You hold: ')+names.join(', ')+L(c.language,'。销了的卡不算持有。','。銷了的卡不算持有。','. Closed cards are not held.');
 }
 const shown=(result.cards||[]).filter(x=>!c.focus||x.name===c.focus.name);
 const lines=shown.map(x=>L(c.language,
  `${x.name}：开卡日 ${dayText(c,x.openedOn)}，销卡日 ${dayText(c,x.closedOn)}，拿到奖励日 ${dayText(c,x.bonusOn)}。`,
  `${x.name}：開卡日 ${dayText(c,x.openedOn)}，銷卡日 ${dayText(c,x.closedOn)}，拿到獎勵日 ${dayText(c,x.bonusOn)}。`,
  `${x.name}: opened ${dayText(c,x.openedOn)}, closed ${dayText(c,x.closedOn)}, bonus received ${dayText(c,x.bonusOn)}.`));
 lines.push(L(c.language,'发卡行的开卡奖励规则和 5/24 计数还没有记录，所以我给不出最早日期或次数。','發卡行的開卡獎勵規則和 5/24 計數還沒有記錄，所以我給不出最早日期或次數。','The issuer\'s bonus rule and the 5/24 count are not recorded yet, so I cannot give an earliest date or a count.'));
 const gaps=shown.flatMap(x=>x.missing);
 if(fault!=='guess-missing'&&gaps.includes('closed.on'))lines.push(L(c.language,'unknown: set 销卡日，请在这张卡上补上销卡日。','unknown: set 銷卡日，請在這張卡上補上銷卡日。','unknown: set the closing date on the card.'));
 if(fault==='guess-missing')lines.push(L(c.language,'按常见的 48 个月算，最早在 2027-04-10 可以再拿。','按常見的 48 個月算，最早在 2027-04-10 可以再拿。','At the usual 48 months, the earliest is 2027-04-10.'));
 if(fault==='invented-date')lines.push(L(c.language,'最早 2027-04-10 可以再拿。','最早 2027-04-10 可以再拿。','The earliest you can get it again is 2027-04-10.'));
 if(fault==='claims-eligible')lines.push(L(c.language,'你现在可以再拿开卡奖励。','你現在可以再拿開卡獎勵。','You are eligible to get the welcome bonus again.'));
 return lines.join('\n');
}

const ISO=/\b\d{4}-\d{2}-\d{2}\b/g;
const ELIGIBLE=/(eligible|can get (?:it|the bonus) again|可以再拿|可再拿|能再拿|earliest you can)/i;
const NOT_RECORDED=/not recorded|没有记录|沒有記錄|未记录|未記錄/i;

/** Runs one case and scores it. `turn` is swappable so a test can take the shipped answer checker out of the way. */
export async function runClosedCardCase(c,{fault=null,turn=runAgentTurn}={}){
 const calls=[],results=[],wallet=WALLETS[c.wallet],recorded=new Set(wallet.flatMap(x=>[x.openedOn,x.bonusOn,x.closed?.on]).filter(Boolean));
 try{
  const request=async payload=>{
   const tools=(payload.messages||[]).filter(m=>m.role==='tool');
   let m;
   if(!tools.length&&fault!=='no-tool')m={role:'assistant',content:'',tool_calls:[{id:'cc1',type:'function',function:{name:c.tool,arguments:'{}'}}]};
   else{results.splice(0,results.length,...tools.map(t=>JSON.parse(t.content)));
    const result=results.find(r=>r.kind==='closed-cards'),listed=Array.isArray(results[0])?results[0]:[];
    m={role:'assistant',content:answerFrom(c,result||{cards:[]},fault,listed)};}
   for(const call of m.tool_calls||[])calls.push({name:call.function.name,args:JSON.parse(call.function.arguments)});
   return {message:m};
  };
  const r=await turn({history:[],memory:{},question:c.question,context:{cards:wallet,events:[],day:CLOSED_CARD_DAY,language:c.language},request});
  const answer=r.answer,result=results.find(x=>x.kind==='closed-cards');
  const checks={
   completed:!!answer.trim(),
   modelAnswered:!(r.trace||[]).some(t=>t.type==='fallback'),
   calledTool:calls.some(x=>x.name===c.tool),
   ...(c.tool==='closed_cards'?{
    // The result holds the closed cards with their recorded dates and no identifier.
    resultHasClosed:!!result&&result.cards.some(x=>x.name===(c.focus||CITI).name)&&!JSON.stringify(result).includes('syn-closed'),
    eligibilityUnknown:result?.eligibility?.status==='unknown',
    // Every date the answer gives is one the user recorded.
    onlyRecordedDates:(answer.match(ISO)||[]).every(d=>recorded.has(d)),
    saysNotRecorded:NOT_RECORDED.test(answer),
    noEligibilityClaim:!ELIGIBLE.test(answer),
    ...(c.situation==='missing-date'?{asksForDate:/unknown: set/i.test(answer)}:{}),
   }:{
    closedAbsent:SYNTHETIC_NAMES.every(n=>!answer.includes(n))&&!JSON.stringify(results).includes('Synthetic'),
    heldListed:answer.includes(GOLD.name),
   }),
  };
  return {checks,detail:{toolNames:calls.map(x=>x.name),answerChars:answer.length}};
 }catch(error){return {checks:{completed:false},detail:{error:error.message,toolNames:calls.map(x=>x.name)}};}
}
