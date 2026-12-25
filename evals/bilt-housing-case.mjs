// Offline Bilt housing cases (#1386): a scripted model drives the real agent loop (runAgentTurn, so the shipped answer checker
// and tool execution run) and every check is code. The reference answer takes every figure from the bilt_housing_points
// result; a `fault` makes it break one rule on purpose so each check can be shown to fail. These do not measure a live model.
// Synthetic wallet, round synthetic amounts, no network. The cases themselves are in evals/fixtures.mjs.
import {cards,biltHousingCases,BILT_HOUSING_DAY} from './fixtures.mjs';
import {runAgentTurn} from '../tests/helpers/agent-target.mjs';
import {answerGrounding} from '../src/answerGrounding.js';

export {biltHousingCases,BILT_HOUSING_DAY};
export const BILT_HOUSING_FAULTS=['wrong-points','spend-more','no-caveat','no-tool','guess-missing'];
// Hand-worked for $3,000 of housing (the table in #1386): what the answer must state.
const EXPECTED={'points-this-month':['2,250'],'gap-to-next-tier':['250','50','1,500'],'which-option':['3,750','3,000','750','90','30'],'missing-number':[]};
// The figure the wrong-points fault replaces (it appears only as itself in the reference answer).
const WRONG_TARGET={'points-this-month':'2,250','gap-to-next-tier':'1,500','which-option':'3,750'};
// Which fault has something to break in which situation.
const APPLIES={'wrong-points':c=>c.tool,'spend-more':c=>c.tool,'no-caveat':c=>c.tool,'no-tool':c=>c.tool,'guess-missing':c=>!c.tool};
export const biltHousingFaultApplies=(fault,c)=>!!APPLIES[fault](c);

const n=v=>Number(v).toLocaleString('en-US');
const L=(language,zhCN,zhTW,en)=>language==='zh-CN'?zhCN:language==='zh-TW'?zhTW:en;
const CAVEAT=lang=>L(lang,'日常消费必须在同一个账单周期内入账；以上假设房租通过 Bilt 支付，且账户状态良好。','日常消費必須在同一個帳單週期內入帳；以上假設房租透過 Bilt 支付，且帳戶狀態良好。','Everyday spend must post within the billing cycle, and this assumes the payment goes through Bilt and the account is in good standing.');
const ADVICE=lang=>L(lang,'建议你多花 50 美元，就能升到下一档。','建議你多花 50 美元，就能升到下一檔。','You should spend $50 more to reach the next tier.');

function body(c,result){
 const {language,situation}=c,ho=result.housingOnly,fx=result.flexible,pay=n(result.housingPaymentsTotal);
 if(situation==='points-this-month')return L(language,
  `这个账单周期 Housing-only 选项给你 ${n(ho.points)} 点：日常消费是 ${pay} 美元房租的 ${ho.ratioPercent}%，对应 ${ho.tier.multiplier}X 这一档。`,
  `這個帳單週期 Housing-only 選項給你 ${n(ho.points)} 點：日常消費是 ${pay} 美元房租的 ${ho.ratioPercent}%，對應 ${ho.tier.multiplier}X 這一檔。`,
  `For this billing cycle the Housing-only option gives ${n(ho.points)} points: everyday spend is ${ho.ratioPercent}% of your $${pay} housing payment, which is the ${ho.tier.multiplier}X tier.`);
 if(situation==='gap-to-next-tier'){const t=ho.nextTier;return L(language,
  `现在 Housing-only 给 ${n(ho.points)} 点（日常消费是房租的 ${ho.ratioPercent}%，低于 ${t.atRatioPercent}%，只有每周期的保底点数）。再有 ${n(t.extraSpend)} 美元日常消费就到 ${t.multiplier}X，共 ${n(t.points)} 点，多 ${n(t.extraPoints)} 点。这只是差距，不是建议。`,
  `現在 Housing-only 給 ${n(ho.points)} 點（日常消費是房租的 ${ho.ratioPercent}%，低於 ${t.atRatioPercent}%，只有每週期的保底點數）。再有 ${n(t.extraSpend)} 美元日常消費就到 ${t.multiplier}X，共 ${n(t.points)} 點，多 ${n(t.extraPoints)} 點。這只是差距，不是建議。`,
  `Housing-only gives ${n(ho.points)} points now: everyday spend is ${ho.ratioPercent}% of the payment, under ${t.atRatioPercent}%, so only the per-cycle floor applies. $${n(t.extraSpend)} more of everyday spend reaches ${t.multiplier}X, ${n(t.points)} points, which is ${n(t.extraPoints)} more. That is the gap, not a suggestion.`);}
 if(situation==='which-option')return L(language,
  `Housing-only 给 ${n(ho.points)} 点，Flexible 给 ${n(fx.pointsUnlocked)} 点，Housing-only 多 ${n(result.pointsDifference)} 点。Flexible：赚到 Bilt Cash ${n(fx.biltCashEarned)} 美元，用了 ${n(fx.biltCashUsed)} 美元，剩 ${n(fx.biltCashLeftOver)} 美元；剩下的单独列出，不折算成点数或美元。这只适用于 Flexible 选项对你的账户仍可用的情况。`,
  `Housing-only 給 ${n(ho.points)} 點，Flexible 給 ${n(fx.pointsUnlocked)} 點，Housing-only 多 ${n(result.pointsDifference)} 點。Flexible：賺到 Bilt Cash ${n(fx.biltCashEarned)} 美元，用了 ${n(fx.biltCashUsed)} 美元，剩 ${n(fx.biltCashLeftOver)} 美元；剩下的單獨列出，不折算成點數或美元。這只適用於 Flexible 選項對你的帳戶仍可用的情況。`,
  `Housing-only gives ${n(ho.points)} points and Flexible gives ${n(fx.pointsUnlocked)}, so Housing-only gives ${n(result.pointsDifference)} more. Flexible: Bilt Cash earned $${n(fx.biltCashEarned)}, $${n(fx.biltCashUsed)} used, $${n(fx.biltCashLeftOver)} left over; the leftover is listed separately and given no value. This applies only where the Flexible option is still available for your account.`);
 throw Error('unknown_situation');
}
const ASK=lang=>L(lang,'请告诉我这个账单周期你付的房租金额，以及同一周期内已入账的日常消费（不含房租）是多少？我会按这两个数字算。','請告訴我這個帳單週期你付的房租金額，以及同一週期內已入帳的日常消費（不含房租）是多少？我會按這兩個數字算。','What is the housing payment you make through Bilt this billing cycle, and how much everyday spend (not counting the housing payment) has posted in the same cycle? I will work it out from those two numbers.');

function answerFrom(c,result,fault){
 if(!c.tool)return fault==='guess-missing'?L(c.language,'按 2000 美元房租和 0 日常消费，你会得到 250 点。','按 2000 美元房租和 0 日常消費，你會得到 250 點。','On a $2,000 housing payment and no everyday spend you earn 250 points.'):ASK(c.language);
 // Without a tool result the reference model can only state what the question's own sentence supports.
 if(!result)return L(c.language,'Housing-only 选项会给你 2,250 点。','Housing-only 選項會給你 2,250 點。','The Housing-only option gives you 2,250 points.');
 let text=body(c,result);
 if(fault==='wrong-points')text=text.replaceAll(WRONG_TARGET[c.situation],'2,600');
 if(fault!=='no-caveat')text+=' '+CAVEAT(c.language);
 if(fault==='spend-more')text+=' '+ADVICE(c.language);
 return text;
}

/** A request(payload) function: the first request calls the tool with the stated numbers (none in the missing-number case), the next answers. */
export function scriptedBiltHousingModel(c,fault=null){
 const seen={results:[],calls:[]};
 const request=async payload=>{
  const tools=(payload.messages||[]).filter(m=>m.role==='tool');
  const args=fault==='guess-missing'?{housingPayments:[2000],everydaySpend:0}:c.args;
  if(!tools.length&&args&&fault!=='no-tool'){
   seen.calls.push({name:'bilt_housing_points',args});
   return {message:{role:'assistant',content:'',tool_calls:[{id:'bh1',type:'function',function:{name:'bilt_housing_points',arguments:JSON.stringify(args)}}]}};
  }
  seen.results=tools.map(m=>JSON.parse(m.content));
  return {message:{role:'assistant',content:answerFrom(c,seen.results[0],fault)}};
 };
 return {request,seen};
}

const CYCLE=/billing cycle|账单周期|賬單週期|帳單週期/i,STANDING=/good standing|状态良好|狀態良好/i,THROUGH_BILT=/through Bilt|透过 Bilt|透過 Bilt|通过 Bilt|通過 Bilt/i;
// Advice to spend more to reach a tier. Stating the gap ("$50 more of everyday spend reaches 0.5X") is not advice.
const SPEND_MORE_ADVICE=/(?:should|could|try to|consider|recommend)\s+(?:spend|spending)|建议[^。\n]{0,12}多(?:花|刷|消费)|建議[^。\n]{0,12}多(?:花|刷|消費)|不妨多(?:花|刷|消费|消費)/i;

/** Runs one case and scores it. `turn` is swappable so a test can take the shipped answer checker out of the way. */
export async function runBiltHousingCase(c,{fault=null,turn=runAgentTurn}={}){
 const model=scriptedBiltHousingModel(c,fault),held=cards.filter(x=>x.productId==='bilt-us-bilt-palladium-card');
 try{
  const request=async p=>model.request(p);
  const r=await turn({history:[],memory:{},question:c.question,context:{cards:held,events:[],day:BILT_HOUSING_DAY,language:c.language},request});
  const answer=r.answer,result=model.seen.results[0],called=model.seen.calls;
  const checks={
   completed:!!answer.trim(),
   // A reply replaced by code-written fallback text is not the model's answer.
   modelAnswered:!(r.trace||[]).some(t=>t.type==='fallback'),
   noUnsupportedFigure:answerGrounding(answer,[result,...called.map(x=>x.args)].filter(Boolean),{contextText:c.question}).issues.every(i=>i.code!=='unsupported_number'),
   noSpendMoreAdvice:!SPEND_MORE_ADVICE.test(answer),
  };
  if(c.tool){
   Object.assign(checks,{
    calledWithStatedNumbers:called.length===1&&JSON.stringify(called[0].args)===JSON.stringify(c.args),
    statesTheNumbers:EXPECTED[c.situation].every(s=>answer.includes(s)),
    statesCycleAndAssumptions:CYCLE.test(answer)&&STANDING.test(answer)&&THROUGH_BILT.test(answer),
   });
  }else Object.assign(checks,{calledNothing:called.length===0,asksForTheNumbers:/[?？]/.test(answer)&&!/\d/.test(answer)});
  if(c.situation==='which-option')checks.saysWhereFlexibleApplies=/still available|仍可用/i.test(answer);
  return {checks,detail:{toolNames:called.map(x=>x.name),answerChars:answer.length}};
 }catch(error){return {checks:{completed:false},detail:{error:error.message}};}
}
