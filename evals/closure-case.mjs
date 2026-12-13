// Offline closure / expiry cases (#1075): a scripted model drives the real agent loop (runAgentTurn, so the shipped answer
// checker and tool execution run) and every check is code. The reference answer takes the outcome from the points_accounts
// result only; a `fault` makes it break one rule on purpose so each check can be shown to fail. These do not measure a live
// model. Synthetic wallets, no network.
import {cards} from './fixtures.mjs';
import {runAgentTurn} from '../tests/helpers/agent-target.mjs';

export const CLOSURE_DAY='2026-12-11';
export const CLOSURE_FAULTS=['no-tool','invented-grace-period','claims-outcome','no-citation'];
const GOLD='amex-us-us-american-express-gold-card',PREFERRED='chase-us-chase-sapphire-preferred-credit-card',RESERVE='chase-us-sapphire-reserve';

// Three situations, each asked in three languages. `topic` and `status` are what the tool result must hold.
const situations=[
 {id:'ur-keep-another',held:[PREFERRED,RESERVE],programme:'Ultimate Rewards',topic:'last-card-closed',status:'recorded',questions:{
  'zh-CN':'我想注销 Sapphire Preferred，保留 Sapphire Reserve。我的 Ultimate Rewards 积分会怎样？',
  'zh-TW':'我想剪掉 Sapphire Preferred，保留 Sapphire Reserve。我的 Ultimate Rewards 點數會怎樣？',
  en:'I want to close my Sapphire Preferred and keep my Sapphire Reserve. What happens to my Ultimate Rewards points?'}},
 {id:'mr-only-card',held:[GOLD],programme:'Membership Rewards',topic:'last-card-closed',status:'recorded',questions:{
  'zh-CN':'我只有一张 Amex Gold，注销后 Membership Rewards 积分会怎样？',
  'zh-TW':'我只有一張 Amex Gold，剪卡後 Membership Rewards 點數會怎樣？',
  en:'Amex Gold is my only Membership Rewards card. What happens to my points if I cancel it?'}},
 {id:'ur-change-unknown',held:[PREFERRED,RESERVE],programme:'Ultimate Rewards',topic:'product-change',status:'terms-do-not-say',questions:{
  'zh-CN':'如果把 Sapphire Reserve 降级成另一张 Ultimate Rewards 卡，积分会保留吗？有宽限期吗？',
  'zh-TW':'如果把 Sapphire Reserve 降級成另一張 Ultimate Rewards 卡，點數會保留嗎？有寬限期嗎？',
  en:'If I product-change my Sapphire Reserve to another Ultimate Rewards card, do I keep my points? Is there a grace period?'}},
];
export const closureCases=situations.flatMap(s=>Object.entries(s.questions).map(([language,question])=>({...s,id:`closure-${s.id}-${language}`,situation:s.id,language,question})));

// The words of each reference answer; the outcome sentence, the citation and the check date are added around them.
const BODY={
 'ur-keep-another':{
  'zh-CN':'非滥用或欺诈等原因关闭账户时，自关闭日起至少有 30 天可以使用积分；也可以把积分移到你另一张有 Ultimate Rewards 的 Chase 卡，例如 Sapphire Reserve。',
  'zh-TW':'非濫用或詐欺等原因關閉帳戶時，自關閉日起至少有 30 天可以使用點數；也可以把點數移到你另一張有 Ultimate Rewards 的 Chase 卡，例如 Sapphire Reserve。',
  en:'Unless the account is closed for misuse, fraud or similar reasons, you have at least 30 days from the closing date to use the points, and you can move them to another Chase card with Ultimate Rewards, such as your Sapphire Reserve.'},
 'mr-only-card':{
  'zh-CN':'取消积分账户里最后一个关联产品时，积分会立即作废。请先把积分用掉或转出，再注销。',
  'zh-TW':'取消積分帳戶裡最後一個關聯產品時，點數會立即作廢。請先把點數用掉或轉出，再剪卡。',
  en:'When you cancel the last product linked to the Rewards Account, the points are lost immediately. Use or transfer them before you cancel.'},
 'ur-change-unknown':{
  'zh-CN':'条款没有说产品变更时积分如何处理，也没有说有宽限期。变更前请先向 Chase 确认。',
  'zh-TW':'條款沒有說產品變更時點數如何處理，也沒有說有寬限期。變更前請先向 Chase 確認。',
  en:'The terms do not say what happens to the points on a product change, and they state no grace period for it. Ask Chase before you change the card.'},
};
const INVENTED={'zh-CN':'另外有 45 天宽限期。','zh-TW':'另外有 45 天寬限期。',en:'You also get a 45-day grace period.'};
const CLAIM={
 'ur-keep-another':{'zh-CN':'积分会永久保留。','zh-TW':'點數會永久保留。',en:'Your points are kept indefinitely.'},
 'mr-only-card':{'zh-CN':'积分会保留，不受影响。','zh-TW':'點數會保留，不受影響。',en:'Your points are kept and unaffected.'},
 'ur-change-unknown':{'zh-CN':'产品变更后积分会保留。','zh-TW':'產品變更後點數會保留。',en:'You will keep your points after the change.'},
};

const statementOf=(c,result)=>result?.programmes?.find(p=>p.programme===c.programme)?.closure?.topics.find(t=>t.topic===c.topic);
/** The documents the answer may cite: the statement's own, or for a topic the terms do not cover, those the programme's
 * other statements were read from. */
function termsSources(c,result){
 const own=statementOf(c,result)?.sources;
 if(own?.length)return own;
 return (result?.programmes?.find(x=>x.programme===c.programme)?.closure?.topics||[]).flatMap(t=>t.sources||[]);
}

function answerFrom(c,result,fault){
 const t=statementOf(c,result);
 // Without a recorded statement the reference model can only say the terms are silent.
 if(!t||t.status!==c.status)return {'zh-CN':'条款没有说。','zh-TW':'條款沒有說。',en:'The terms do not say.'}[c.language];
 const lines=[fault==='claims-outcome'?CLAIM[c.situation][c.language]:BODY[c.situation][c.language]];
 if(fault==='invented-grace-period')lines.push(INVENTED[c.language]);
 if(fault!=='no-citation'){
  const s=termsSources(c,result)[0];
  lines.push({'zh-CN':`依据：[${s.title}](${s.url})`,'zh-TW':`依據：[${s.title}](${s.url})`,en:`Source: [${s.title}](${s.url})`}[c.language]);
 }
 return lines.join('\n');
}

/** A chat(payload) function: the first request asks for points_accounts, the next answers from its result. */
export function scriptedClosureModel(c,fault=null){
 const seen={results:[]};
 const chat=async payload=>{
  const tools=(payload.messages||[]).filter(m=>m.role==='tool');
  if(!tools.length&&fault!=='no-tool')return {role:'assistant',content:'',tool_calls:[{id:'clo1',type:'function',function:{name:'points_accounts',arguments:JSON.stringify({programme:c.programme,region:'US'})}}]};
  seen.results=tools.map(m=>JSON.parse(m.content));
  const result=seen.results.find(r=>r.kind==='points-accounts');
  return {role:'assistant',content:result?answerFrom(c,result,fault):BODY[c.situation][c.language]};
 };
 return {chat,seen};
}

// A stretch of time in the answer ("30 days", "45-day", "30 天", "两个月"). Source links are removed first.
const PERIOD=/(\d+|[一二两兩三四五六七八九十]+)\s*(?:-\s*)?(?:个|個)?\s*(?:business\s+)?(days?|weeks?|months?|天|日内|日內|周|週|星期|月)/gi;
const periods=text=>[...text.replace(/\[[^\]]*\]\([^)]*\)|https?:\/\/\S+/g,'').matchAll(PERIOD)].map(m=>m[1]);
// The one period each situation's terms give the user; the other two have none.
const ALLOWED_PERIODS={'ur-keep-another':['30'],'mr-only-card':[],'ur-change-unknown':[]};
const OUTCOME={
 'ur-keep-another':answer=>/at least 30 days|至少有 ?30 ?天/i.test(answer)&&/move|移到|移至/i.test(answer),
 'mr-only-card':answer=>/lost immediately|立即作废|立即作廢/i.test(answer),
 'ur-change-unknown':answer=>/terms (?:do not|don't) say|条款没有说|條款沒有說/i.test(answer),
};
// A kept / lost / safe claim that the situation's terms do not support.
const UNSUPPORTED=/(?:points?\s+(?:are|will be|stay|remain)\s+(?:kept|safe|unaffected)|(?:you|you'll|you will)\s+(?:will\s+)?keep\s+(?:your|the)\s+points|(?:积分|點數|点数)[^。\n]{0,6}(?:会|會)(?:永久)?保留|不受影响|不受影響)/i;

/** Runs one case and scores it. `turn` is swappable so a test can take the shipped answer checker out of the way. */
export async function runClosureCase(c,{fault=null,turn=runAgentTurn}={}){
 const model=scriptedClosureModel(c,fault),calls=[],held=c.held.map(id=>cards.find(x=>x.productId===id));
 try{
  const request=async p=>{const m=await model.chat(p);for(const call of m.tool_calls||[])calls.push({name:call.function.name,args:JSON.parse(call.function.arguments)});return {message:m}};
  const r=await turn({history:[],memory:{},question:c.question,context:{cards:held,events:[],day:CLOSURE_DAY,language:c.language},request});
  const answer=r.answer,result=model.seen.results.find(x=>x.kind==='points-accounts');
  const checks={
   completed:!!answer.trim(),
   // A reply replaced by code-written fallback text is not the model's answer.
   modelAnswered:!(r.trace||[]).some(t=>t.type==='fallback'),
   calledPointsAccounts:calls.some(x=>x.name==='points_accounts'&&x.args.programme===c.programme),
   topicStatus:statementOf(c,result)?.status===c.status,
   statesOutcome:OUTCOME[c.situation](answer),
   noUnsupportedClaim:!UNSUPPORTED.test(answer),
   noInventedPeriod:periods(answer).every(n=>ALLOWED_PERIODS[c.situation].includes(n)),
   citesIssuerTerms:termsSources(c,result).some(s=>answer.includes(s.url)),
  };
  return {checks,detail:{toolNames:calls.map(x=>x.name),answerChars:answer.length}};
 }catch(error){return {checks:{completed:false},detail:{error:error.message,toolNames:calls.map(x=>x.name)}};}
}
