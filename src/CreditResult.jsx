import React,{useState} from 'react';
import {App,Button} from 'antd';
import {t} from './i18n';
import {ruleField} from './i18n-core.js';
import {usePersonalMarks} from './PersonalWallet.jsx';
import {creditTasks,taskMark,beforeUsed} from './personalBenefits.js';
import {onlyHeld} from './chatResults.js';
import {ChoiceArt} from './PurchaseChooser.jsx';
import {currencySymbol} from './currency.js';
// The year is said only when it is not this one, so a row's facts stay on one line.
const near=(end,day)=>end.slice(0,4)===day.slice(0,4)?end.slice(5):end;
const cash=(n,c)=>`${currencySymbol(c)}${n.toLocaleString()}`;
/**
 * The credits an answer names, by card (#1647). Whether one is used is read from the same marks as the Credits page every time
 * it is drawn, never from the saved answer; a tap here writes the same mark.
 */
export default function CreditResult({result,cards,onDetail}){
 const {events,ready,mark,day}=usePersonalMarks(),{message}=App.useApp(),[busy,setBusy]=useState('');
 const tasks=creditTasks(cards,day),groups=new Map();
 for(const item of result.items){const key=item.card+'|'+(item.cardRegion||'');if(!groups.has(key))groups.set(key,[]);groups.get(key).push(item);}
 const set=async(task,undo)=>{setBusy(task.key);const back=undo&&beforeUsed(task,events,day);try{await mark(task.key,back?back.status:'used',task.revisionId,back?back.details:task.spendUnlock?{unlocked:true}:{});}catch{message.error(t('保存失败，刚才的标记没有生效。'));}finally{setBusy('');}};
 return <>{[...groups].map(([key,items])=>{
  const card=onlyHeld(cards,items[0].card,items[0].cardRegion),head=<><ChoiceArt card={card} height={28} size="row" loading="eager"/><span className="choice-name">{card?.name||items[0].card}</span></>;
  return <section key={key} className="chat-choice chat-credits" aria-label={card?.name||items[0].card}>
   {card?<button type="button" className="choice-hero" aria-haspopup="dialog" onClick={()=>onDetail(card)}>{head}</button>:<div className="choice-hero">{head}</div>}
   <ul>{items.map(item=>{
    const task=card&&tasks.find(x=>x.cardId===card.id&&x.title===item.title&&x.period.end===item.end),marked=task&&taskMark(task,events,day),used=marked?.status==='used',title=task?ruleField(task.title,task,'title'):t(item.title);
    // An amount already recorded, or a credit counted in uses, takes more than one tap: those are marked on the Credits page.
    const simple=task&&!task.uses&&!(marked.mark?.usage&&!marked.changed);
    const facts=[item.limit!=null?t(item.uses?'每期 {0} 次':'最多 {0}',[item.uses?item.limit:cash(item.limit,item.currency)]):null,item.end>=day?t('{0} 截止',[near(item.end,day)]):t('{0} 已截止',[near(item.end,day)]),task&&task.requiresEnrollment!==false&&!used?t('需核对登记'):null].filter(Boolean).join(' · ');
    return <li key={item.title+item.end}><span className="chat-credit-main"><span className="chat-credit-title">{title}</span><span className="choice-rule">{used?t('已用完'):marked?.status==='skipped'?t('本期不适用'):facts}</span></span>
     {simple?<Button size="small" loading={busy===task.key} disabled={!ready||!!busy} aria-label={(used?t('撤销'):t('用过了'))+' · '+title} onClick={()=>set(task,used)}>{used?t('撤销'):t('用过了')}</Button>:task?<Button size="small" type="link" href="#credits" aria-label={t(used?'查看':'去标记')+' · '+title}>{t(used?'查看':'去标记')}</Button>:null}</li>;
   })}</ul>
  </section>;})}{result.more>0&&<Button type="link" href="#credits" className="chat-credits-more">{t('另有 {0} 项，去 Credit 页面看',[result.more])}</Button>}</>;
}
/** The credits as text, for Copy. The mark is left out: it can change after the answer. */
export const creditText=(result)=>result.items.map(i=>'- '+[i.card,t(i.title),i.uses?t('每期 {0} 次',[i.limit]):i.limit!=null&&i.currency?cash(i.limit,i.currency):null,i.end].filter(Boolean).join(' · ')).join('\n');
