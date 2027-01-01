// The next questions under the latest answer (stl00/Cardybara#1646), chosen on this device from what that answer showed: no
// model call, and nothing is sent until one is tapped. The credit and fee questions are offered only when a rule on record can answer them.
import {creditTasks,taskStatus,activeTasks,isLocked} from './personalBenefits.js';
import {creditView} from './creditView.js';
import {profileForCard} from './benefitRules.js';
import {queryKnowledge} from './knowledge.js';
import {onlyHeld} from './chatResults.js';
import {ruleField} from './i18n-core.js';

const COUNT=3;
const L={
 'zh-CN':{left:card=>`${card} 这期还有哪些 credit 没用？`,abroad:'如果在国外消费，还用这张吗？',buy:{dining:'去餐厅吃饭呢，用哪张？',supermarket:'去超市买菜呢，用哪张？',flight:'买机票呢，用哪张？'},how:title=>`「${title}」怎么用？`,others:'其他卡还有哪些 credit 快到期？'},
 'zh-TW':{left:card=>`${card} 這期還有哪些 credit 沒用？`,abroad:'如果在國外消費，還用這張嗎？',buy:{dining:'去餐廳吃飯呢，用哪張？',supermarket:'去超市買菜呢，用哪張？',flight:'買機票呢，用哪張？'},how:title=>`「${title}」怎麼用？`,others:'其他卡還有哪些 credit 快到期？'},
 'en-US':{left:card=>`Which credits are left on my ${card} this period?`,abroad:'Is it still the best card if I pay abroad?',buy:{dining:'And for restaurants?',supermarket:'And for groceries?',flight:'And for flights?'},how:title=>`How do I use the ${title}?`,others:'Which credits on my other cards end soon?'},
};
const plain=name=>name.replace(/^The /,'');
// English titles open with the year's total, which is not what this period is worth.
const unpriced=title=>title.replace(/^(?:Two )?\$[\d,]+ /,'');
const DONE=new Set(['used','skipped']);
/** Up to three {key,text} for the results of the latest answer; none when it showed no result, and none already in `asked`. */
export function nextQuestions(results=[],{cards=[],events=[],day,language='zh-CN',asked=[]}){
 if(!results.length||!day)return [];
 const s=L[language]||L['zh-CN'],out=[],add=(key,text)=>{if(out.length<COUNT&&!asked.includes(text))out.push({key,text});};
 const tasks=activeTasks(creditTasks(cards,day),events).filter(task=>!isLocked(task,events)&&!DONE.has(taskStatus(task,events,day)));
 const choice=results.findLast(r=>r.type==='choice'),credits=results.findLast(r=>r.type==='credits');
 if(credits){
  const open=credits.items.map(item=>tasks.find(task=>task.title===item.title&&task.period.end===item.end&&task.cardId===onlyHeld(cards,item.card,item.cardRegion)?.id)).filter(Boolean);
  if(open.length)add('how',s.how(unpriced(ruleField(open[0].title,open[0],'title',language))));
  const shown=new Set(credits.items.map(i=>onlyHeld(cards,i.card,i.cardRegion)?.id));
  if(creditView(tasks,events,day).ending.some(e=>!shown.has(e.task.cardId)))add('others',s.others);
 }
 if(choice){
  // Named as the tools name it, never by the user's own words for it, and only when no other held card shares the name.
  const name=choice.view.card,card=onlyHeld(cards,name),{category,country}=choice.purchase;
  if(!credits&&card&&tasks.some(task=>task.cardId===card.id))add('left',s.left(plain(name)));
  const ids=cards.map(c=>profileForCard(c)?.productId).filter(Boolean);
  if(!country&&!choice.view.foreignFee&&queryKnowledge({kind:'fee',asOf:day}).rules.some(r=>r.terms.period==='foreign-transaction'&&r.productIds.some(id=>ids.includes(id))))add('abroad',s.abroad);
  if(cards.length>1){const next=['supermarket','dining','flight'].find(c=>c!==category&&!results.some(r=>r.type==='choice'&&r.purchase.category===c));if(next)add('buy',s.buy[next]);}
 }
 return out;
}
