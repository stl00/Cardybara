import React,{useState} from 'react';
import {Button,Drawer,Typography,Segmented} from 'antd';
import {t,useI18n} from './i18n';
import {walletLedgerSummary} from './walletLedger';
import {CardIdentity} from './Identity';
import InfoTip from './InfoTip';
import {usePhone} from './usePhone.js';
import {useBackLayer} from './backLayer.js';
import {currencySymbol} from './currency.js';
const {Text}=Typography;
const cash=(n,c)=>`${currencySymbol(c)} ${n.toLocaleString(undefined,{minimumFractionDigits:0,maximumFractionDigits:2})}`;
/** Wallet-wide credit summary: one row per card on its current card year (the calendar year for a card without a fee date, #833), and a total per currency (#568). Amounts hide in hidden mode. */
function WalletLedgerBody({cards,events,day,hidden=false,onSetFeeDate}){
 useI18n();
 const [previous,setPrevious]=useState(false);
 const {rows,totals}=walletLedgerSummary(cards,events,day,{previous});
 const show=(n,c)=>hidden?'••••':cash(n,c);
 const offLine=(r,c)=>t('四年期 / 一次性已用 {0}',[show(r.offCycleUsed,c)]);
 // Three labelled figures side by side, so a row reads at a glance instead of as one long sentence.
 const figures=(r,c,strong=false)=><div className="wallet-ledger-grid">{[['可用',r.available],['已用',r.used],['未记录',r.notCaptured]].map(([label,n])=><div key={label}><Text type="secondary" className="wallet-ledger-label">{t(label)}</Text><Text strong={strong} className="wallet-ledger-amount">{show(n,c)}</Text></div>)}</div>;
 // A card with no fee date and only four-year / one-off figures (#986): the other figures would be three zeros.
 const offOnly=r=>r.offCycleUsed>0&&!r.available&&!r.used&&!r.notCaptured;
 return <div className="wallet-ledger">
  <Segmented size="small" className="wallet-ledger-period" value={previous?'previous':'current'} onChange={v=>setPrevious(v==='previous')} options={[{value:'current',label:t('本期')},{value:'previous',label:t('上一期')}]}/>
  {previous&&<div className="wallet-ledger-previous-note"><Text type="secondary" style={{overflowWrap:'anywhere'}}>{t('上一期：有年费日的卡看上一个持卡年度，没有年费日的卡看 {0} 年；这些周期都已结束。',[String(Number(day.slice(0,4))-1)])}</Text></div>}
  {totals.length>0&&<div className="wallet-ledger-totals">
   {totals.map(x=><div key={x.currency}><Text strong style={{overflowWrap:'anywhere'}}>{x.currency} · {t('{0} 张卡',[x.cards])}</Text>{offOnly(x)?<div><Text strong style={{overflowWrap:'anywhere'}}>{offLine(x,x.currency)}</Text></div>:figures(x,x.currency,true)}{x.offCycleUsed>0&&!offOnly(x)&&<div><Text type="secondary" style={{overflowWrap:'anywhere'}}>{offLine(x,x.currency)}</Text></div>}</div>)}
  </div>}
  {rows.map(r=>{const card=cards.find(c=>c.id===r.cardId);return <div key={r.cardId} className="wallet-ledger-row">
   <div className="wallet-ledger-card"><CardIdentity card={card}/>{r.needsFeeDate&&<InfoTip hover={false} label={`${t('需要设置年费日期')} · ${card.name} ${card.tail||''}`.trim()} title={r.available==null?t('填年费日，周年福利才能算周期'):r.cardYearCreditsLeftOut?t('按日历年计算；周年福利要填年费日才计入'):t('按日历年计算；填年费日后按持卡年度计算')} action={onSetFeeDate&&{label:t('设置年费日'),onClick:()=>onSetFeeDate(card)}}/>}</div>
   {previous&&r.period&&<div className="wallet-ledger-period-range"><Text type="secondary" style={{overflowWrap:'anywhere'}}>{r.period.start} — {r.period.end}</Text></div>}
   {r.beforeCard&&<div><Text type="secondary" style={{overflowWrap:'anywhere'}}>{t('这张卡在上一个持卡年度还没开，没有账本。')}</Text></div>}
   {r.available!=null&&!(r.needsFeeDate&&offOnly(r))&&<div className="wallet-ledger-figures">{figures(r,r.currency)}</div>}
   {r.offCycleUsed>0&&<div className="wallet-ledger-offcycle"><Text type="secondary" style={{overflowWrap:'anywhere'}}>{offLine(r,r.currency)}</Text></div>}
  </div>;})}
 </div>;
}
/** The Credits page's way into the ledger: a "Ledger" button that opens it in a side panel (a bottom sheet on a phone), so the
 *  page starts with the credits to act on. Renders nothing when no card has a ledger. */
export default function WalletLedgerSummary(props){
 useI18n();
 const phone=usePhone();
 const [open,setOpen]=useState(false);
 useBackLayer(open,()=>setOpen(false));
 const {cards,events,day}=props;
 if(!walletLedgerSummary(cards,events,day).rows.length)return null;
 return <><Button className="wallet-ledger-open" onClick={()=>setOpen(true)}>{t('账本')}</Button>
  <Drawer rootClassName="wallet-ledger-drawer" destroyOnHidden open={open} onClose={()=>setOpen(false)} placement={phone?'bottom':'right'} size={phone?'85%':440}
   title={<>{t('全部卡的 Credit 账本')} <InfoTip title={t('有年费日的卡按自己的持卡年度计算，没有年费日的卡按当前日历年计算；不同币种不相加。“已用”只来自你自己的标记，“未记录”是周期已结束但没有标记的部分。')}/></>}>
   {/* Setting a fee date opens the card, so the ledger sheet closes first instead of stacking under it. */}
   <WalletLedgerBody {...props} onSetFeeDate={props.onSetFeeDate&&(card=>{setOpen(false);props.onSetFeeDate(card)})}/>
  </Drawer></>;
}
