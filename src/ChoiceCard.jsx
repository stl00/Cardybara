import React from 'react';
import {t,formatNumber} from './i18n';
import {ChoiceArt,RunnerUps,Why,cardFor,nameOf,money,percentText,rateText,ruleText,withFee,CATEGORY_LABELS} from './PurchaseChooser.jsx';
const APPROX='≈ ';
/** "Dining · US$100": what was compared, as the engine read it. */
export function purchaseText({category,amount,currency,merchant}){
 const words=[merchant||(CATEGORY_LABELS[category]?t(CATEGORY_LABELS[category]):null),amount!=null&&currency?money(amount,currency):null];
 return words.filter(Boolean).join(' · ');
}
const estimate=(cash,text)=>cash?text:APPROX+text;
/** What the card to use comes to: money when an amount was given, else a rate. */
function figure(r){
 const cash=!!r.earn.isCash;
 if(r.basis==='money'&&r.value!=null)return estimate(cash,money(r.value,r.currency));
 return r.percent!=null?estimate(cash,percentText(r.percent)):null;
}
/** How the figure came about, one step per line, before what could change it. */
function sums(r,{amount,currency}){
 const {earn}=r;
 if(amount==null||!currency||earn.reward==null||earn.isCash||earn.nonCash||r.foreignFee?.rate)return [];
 return [t('{0}，{1}，共 {2} 积分',[money(amount,currency),ruleText(earn),formatNumber(earn.reward,{maximumFractionDigits:0})])];
}
/**
 * A card comparison beside an answer (#1644): the card to use and what it comes to, how that was worked out, and up to two
 * others. `cards` carry the names tools use; a tap on a card opens it.
 */
export default function ChoiceCard({result,cards,titled,onDetail,onSettings}){
 const {view:r,purchase}=result,card=cardFor(cards,r.card,r.cardRegion),name=nameOf(cards,r.card,r.cardRegion),big=figure(r),rule=withFee(rateText(r.earn),r.foreignFee);
 const even=new Map(r.points.filter(p=>p.breakEvenCentsPerPoint!=null).map(p=>[p.card,p.breakEvenCentsPerPoint]));
 const body=<><ChoiceArt key={card?.id||r.card} card={card} height={60} size="chat" loading="eager"/><span className="choice-main"><span className="choice-name">{name}</span><span className="choice-big">{big||rule}</span>{big&&<span className="choice-rule">{rule}</span>}{r.credit&&<span className="choice-rule">{t('已计入 {0}',[t(r.credit.title)])}</span>}</span></>;
 return <section className="chat-choice" aria-label={t('建议用 {0}',[name])}>
  {titled&&<div className="choice-title">{purchaseText(purchase)}</div>}
  {card&&onDetail?<button type="button" className="choice-hero" aria-haspopup="dialog" onClick={()=>onDetail(card)}>{body}</button>:<div className="choice-hero">{body}</div>}
  <Why r={r} cards={cards} label={t('怎么算的')} before={sums(r,purchase)} sources={r.sources} onSettings={onSettings}/>
  <RunnerUps r={r} cards={cards} breakEven={even} onDetail={onDetail}/>
 </section>;
}
/** The comparison as text, for Copy. */
export function choiceText(result,cards){
 const {view:r,purchase}=result,line=(o,big)=>'- '+[nameOf(cards,o.card,o.cardRegion),big,withFee(ruleText(o.earn||o),o.foreignFee)].filter(Boolean).join(' · ');
 return [purchaseText(purchase),line(r,figure(r)),...r.others.slice(0,2).map(o=>line(o,o.value!=null?estimate(o.isCash,money(o.value,r.currency)):o.percent!=null?estimate(o.isCash,percentText(o.percent)):null))].filter(Boolean).join('\n');
}
