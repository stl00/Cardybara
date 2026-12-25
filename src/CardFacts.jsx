import React,{useState} from 'react';
import {Button,Typography} from 'antd';
import {t,useI18n} from './i18n';
import InfoTip from './InfoTip.jsx';
import {cardFacts,rateConditions} from './cardFacts.js';
import {rateText} from './rateText.js';
import {currencySymbol} from './currency.js';
const {Text}=Typography;
const cash=(n,c)=>`${currencySymbol(c)}${n.toLocaleString('en-US')}`;

/** What the card costs and earns, always visible under the bill's numbers (#1373). Published facts stay under "hide amounts". */
export default function CardFacts({card,costEvents=[],amount,onSetFeeDate}){
 useI18n();
 const facts=cardFacts(card,{costEvents}),[all,setAll]=useState(false);
 if(facts.state!=='known')return <div className="card-facts" data-state={facts.state}><Text type="secondary">{facts.state==='variant'?t('这张卡有多个版本，年费和消费倍率未核实'):t('确认卡种后显示年费和消费倍率')}</Text></div>;
 const {fee,feeDate,rates,foreignFee}=facts,shown=all?rates.all:rates.short,unknown=<Text type="secondary">{t('未核实')}</Text>;
 const conditions=rateConditions(rates.all);
 const row=(key,label,value)=><div key={key} className="card-fact" data-fact={key}><dt>{label}</dt><dd>{value}</dd></div>;
 return <dl className="card-facts">
  {row('fee',t('公布年费'),<>{fee.amount==null?unknown:fee.amount===0?t('无年费'):cash(fee.amount,fee.currency)}{fee.paid&&<Text type="secondary"> · {t('本持卡年度实付 {0}',[amount(fee.paid.amount,fee.paid.currency)])}</Text>}</>)}
  {feeDate&&row('feeDate',feeDate.resetOnly?t('持卡年度重置日'):t('下次年费日'),feeDate.day||<Button type="link" size="small" className="card-fact-action" onClick={()=>onSetFeeDate?.(card)}>{t('设置日期')}</Button>)}
  {row('rates',<>{t('消费倍率')}{conditions.length>0&&<><InfoTip title={conditions.map(c=><div key={c.condition}>{c.labels.length>0&&`${c.labels.map(l=>t(l)).join(' / ')}: `}{t(c.condition)}</div>)}/></>}</>,
   rates.all.length?<>{shown.map((r,i)=><React.Fragment key={r.label}>{i>0&&' · '}<span className="card-rate"><b>{rateText(r)}</b> {t(r.label)}</span></React.Fragment>)}{rates.all.length>rates.short.length&&<> <Button type="link" size="small" className="card-fact-action" aria-expanded={all} onClick={()=>setAll(v=>!v)}>{all?t('收起'):t('全部 {0} 项',[rates.all.length])}</Button></>}{rates.noBase&&<Text type="secondary" className="card-rate-gap">{t('其他消费的倍率未核实')}</Text>}</>:unknown)}
  {row('foreignFee',<>{t('外币手续费')}{foreignFee?.rate>0&&<InfoTip title={t(foreignFee.condition)}/>}</>,foreignFee==null?unknown:foreignFee.rate===0?t('无'):`${foreignFee.rate}%`)}
 </dl>;
}
