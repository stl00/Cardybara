import React,{useEffect,useState} from 'react';
import {Alert,Button,Collapse,Descriptions,Flex,Tag,Typography} from 'antd';
import {t,useI18n} from './i18n';
import {BankIdentity,RegionLabel} from './Identity';
import CardArt from './CardArt';
import {CardDataSource} from './WalletTile.jsx';
import CardProductPicker,{cardTypeState} from './CardProductPicker.jsx';
import {CardEditSection} from './CardEditor.jsx';
import CardFacts from './CardFacts.jsx';
import {useCostLedger} from './CostTrackingUI.jsx';
import {cardFacts} from './cardFacts.js';
import {PlaidAddedBanner} from './PlaidLanding.jsx';
import {CardBenefitList,CardReferenceNotes,CardFeeSection,CardLedgerSection,CreditManager,useCardBenefitSummary} from './PersonalWallet.jsx';
import {usePaymentMarks} from './PaymentAssistant.jsx';
import {balanceStale,paymentItem} from './paymentStates.js';
import {cardDue,latestDueField,latestNoPayment,supersededByNoPayment} from './agentData.js';
import {anniversaryCredits,walletDay} from './personalBenefits.js';
import {feeDateText} from './feeDate.js';
import {isHiddenCard,isClosedCard} from './heldCards.js';
import {ClosedNotice} from './ClosedCard.jsx';
import {productDisplayName} from './cardName.js';
import {bankLink,opensBankApp} from './bankAppLinks.js';
import {validReading} from './live.js';
import OffSiteNote from './OffSiteNote.jsx';
import {fieldReason} from './fieldReason.js';
import {missingText,typedNote} from './missingField.js';
const {Text,Paragraph}=Typography;

// The one thing about this bill that cannot wait (#682: one tag).
function BillTag({card}){
 const item=paymentItem(card,usePaymentMarks(),walletDay());
 if(item.handled)return <Tag color="success">{t('本期已处理')}</Tag>;
 if(item.state==='overdue')return <Tag color="error">{t('还款日已过')}</Tag>;
 if(item.stale)return <Tag color="orange">{t('读数已过期')}</Tag>;
 return null;
}
function dueValue(card){
 const due=cardDue(card);
 if(due)return due.date;
 return latestDueField(card)==='duePartial'&&card.duePartial?t('{0}（银行未提供年份）',[card.duePartial]):card.due||t('未采集');
}
/** Due date, statement, minimum and balance. Unknown stays unknown, and what qualifies a number stays next to it. A missing one says why (#1340). */
function KeyNumbers({card,amount,onEditBill,notPrinted=[]}){
 const superseded=(...keys)=>keys.some(k=>supersededByNoPayment(card,k))&&t('早于银行的无需付款状态');
 const typed=key=>typedNote(card,key);
 // The bank's own answer keeps today's wording; every other missing value is worded by its reason.
 const why=(key,value,missing)=>{
  if(!missing)return {value};
  const found=fieldReason(card,key).reason,reason=found==='not_found'&&notPrinted.includes(key)?'not_printed':found,text=missingText(reason,{typeable:key!=='balance'});
  return {value:text||value,fill:reason==='not_automatic'&&key!=='balance'};
 };
 const numbers=[
  {key:'due',label:t('还款日'),...why('due',dueValue(card),!cardDue(card)&&!(latestDueField(card)==='duePartial'&&card.duePartial)&&!card.due),notes:[cardDue(card)?.inferred&&t('（年份按读取日期推断）'),superseded('due','duePartial'),typed('due')]},
  {key:'statement',label:t('账单金额'),...why('statement',amount(card.statement,card.currency),card.statement==null),notes:[superseded('statement'),typed('statement')]},
  {key:'minimum',label:t('最低还款'),...why('minimum',amount(card.minimum,card.currency),card.minimum==null),notes:[superseded('minimum'),typed('minimum')]},
  {key:'balance',label:t('当前余额'),...why('balance',amount(card.balance,card.currency),card.balance==null),notes:[balanceStale(card)&&t('读数已过期'),card.otherBalance?.CNY!=null&&`${t('同卡人民币余额')} ${amount(card.otherBalance.CNY,'CNY')}`]},
 ];
 return <div className="card-key-numbers">
  <div className="card-key-grid">{numbers.map(n=><div key={n.key} data-number={n.key}><Text type="secondary">{n.label}</Text><Text strong className="card-key-value">{n.value}</Text>{n.notes.filter(Boolean).map(note=><Text key={note} type="secondary" className="card-key-note">{note}</Text>)}</div>)}</div>
  {onEditBill&&numbers.some(n=>n.fill)&&<Button size="small" type="link" className="card-fill-by-hand" onClick={onEditBill}>{t('手动填写账单')}</Button>}
  {latestNoPayment(card)&&<div className="card-no-payment"><Text>{t(card.paymentStatus)}</Text></div>}
  <BillTag card={card}/>
 </div>;
}
/** Every figure with the day it was read, and where the figures came from. */
export function CardReadings({card,amount,fieldDate}){
 const row=(key,label,children)=>({key,label,children});
 const old=(...keys)=>keys.some(k=>supersededByNoPayment(card,k))&&<Text type="secondary"> · {t('早于银行的无需付款状态')}</Text>;
 return <>
  <Descriptions size="small" column={2} items={[
   row('balance',t('余额 · {0}',[fieldDate(card,'balance')]),amount(card.balance,card.currency)),
   row('statement',t('账单金额 · {0}',[fieldDate(card,'statement')]),amount(card.statement,card.currency)),
   ...(card.statementClosing!=null?[row('statementClosing',t('上期账单结欠 · {0}',[fieldDate(card,'statementClosing')]),amount(card.statementClosing,card.currency))]:[]),
   ...(validReading('statementDate',card.statementDate)?[row('statementDate',t('账单日 · {0}',[fieldDate(card,'statementDate')]),card.statementDate)]:[]),
   row('due',t('还款日 · {0}',[fieldDate(card,latestDueField(card))]),<>{dueValue(card)}{cardDue(card)?.inferred&&<Text type="secondary">{t('（年份按读取日期推断）')}</Text>}{old('due','duePartial')}</>),
   row('minimum',t('最低还款 · {0}',[fieldDate(card,'minimum')]),<>{amount(card.minimum,card.currency)}{old('minimum')}</>),
   row('autopay',t('自动还款 · {0}',[fieldDate(card,'autopay')]),card.autopay==='off'?t('未开启'):card.autopay==='on'?t('已开启'):t('未采集')),
   ...(card.bankRawBalance!=null?[row('raw',t('汇丰原始余额'),amount(card.bankRawBalance,card.currency))]:[]),
   ...(card.available!=null?[row('available',t('可用额度 · {0}',[fieldDate(card,'available')]),amount(card.available,card.currency))]:[]),
   ...(card.otherBalance?[row('other',t('同卡人民币余额'),amount(card.otherBalance.CNY,'CNY'))]:[]),
  ]}/>
  {latestNoPayment(card)&&<Descriptions size="small" column={1} items={[row('paymentStatus',t('还款状态 · {0}',[fieldDate(card,'paymentStatus')]),t(card.paymentStatus))]}/>}
  <CardDataSource card={card} fieldDate={fieldDate}/>
  <Paragraph type="secondary" className="card-snapshot-note">{t(card.note)||t('历史快照，当前余额及还款状态可能已变化。')} {t('余额采集 {0}；其他字段见各自日期{1}',[fieldDate(card,'balance'),latestNoPayment(card)?t(' · 银行当时显示：')+card.paymentStatus:''])}</Paragraph>
 </>;
}
const section=(key,title,summary,children,extra='')=>({key,className:`card-section-${key} ${extra}`.trim(),label:<div className="card-section-label"><Text strong>{title}</Text><Text type="secondary" className="card-section-summary">{summary}</Text></div>,children});

/**
 * The card drawer (#687): art, the bill's key numbers, the way to the bank and the card's basic facts (#1373) on top; everything else in collapsed
 * sections with a one-line summary. The card type opens by itself only while it is unconfirmed, and arriving to set the
 * fee date opens the editor's section.
 */
export default function CardDetail({onReopen,card,cards,urls,hidden=false,amount,fieldDate,isNew,askType,onAnswered,onManualEdit,openFeeDate=false,openBill=0,onSetFeeDate,notPrinted}){
 const {language}=useI18n();
 const {auto,product}=cardTypeState(card),summary=useCardBenefitSummary(card),link=bankLink(card.bank,urls);
 const [open,setOpen]=useState(()=>[...(!product||askType?['type']:[]),...(openFeeDate?['edit']:[])]);
 const reveal=key=>setOpen(keys=>keys.includes(key)?keys:[...keys,key]);
 useEffect(()=>{if(askType)reveal('type');},[askType]);
 useEffect(()=>{if(openFeeDate)reveal('edit');},[openFeeDate]);
 // "Fill in by hand" (here or on the payments row) opens the bill editor inside the edit section (#1340).
 const [billRuns,setBillRuns]=useState(0),editBill=()=>{reveal('edit');setBillRuns(n=>n+1);};
 useEffect(()=>{if(openBill)reveal('edit');},[openBill]);
 const typeSummary=product?productDisplayName(product.id,language)||product.name:auto.candidates.length>1?t('有 {0} 个可能的卡种，无法确定',[auto.candidates.length]):t('未能识别卡种');
 const feeSummary=card.feeDate?t('年费日 {0}',[feeDateText(card.feeDate)]):anniversaryCredits(card).length?t('填年费日，周年福利才能算周期'):cardFacts(card).fee?.amount===0?t('无年费'):t('年费日未设置');
 const items=[
  section('type',t('卡种'),typeSummary,<CardProductPicker card={card} ask={askType} onAnswered={onAnswered}/>),
  section('fee',t('年费与持卡年度'),feeSummary,<CardFeeSection card={card} hidden={hidden}/>),
  ...(summary?[
   section('ledger',t('Credit 账本'),t('按持卡年度或日历年查看'),<CardLedgerSection card={card} hidden={hidden} onSetFeeDate={onSetFeeDate}/>),
  ]:[]),
  section('source',t('数据来源'),card.balance==null?t('各项读取日期和卡面说明'):t('余额 {0} · {1}',[amount(card.balance,card.currency),fieldDate(card,'balance')]),<><CardReadings card={card} amount={amount} fieldDate={fieldDate}/><CardReferenceNotes profile={summary?.profile}/></>,'card-data-source'),
  section('edit',t('编辑卡片与账单'),t('名称、尾号和手动账单'),<CardEditSection card={card} cards={cards} onManualEdit={onManualEdit} openFeeDate={openFeeDate} openBill={(Number(openBill)||0)+billRuns}/>),
 ];
 return <>
  {isNew&&<PlaidAddedBanner ask={askType} onKeep={onAnswered}/>}
  {isClosedCard(card)&&<ClosedNotice card={card} onReopen={onReopen}/>}
  {isHiddenCard(card)&&<Alert style={{marginBottom:12}} type="info" showIcon title={t('这张卡已隐藏')} description={t('银行刷新照常读取这张卡，但总览、积分、福利、提醒和用卡助手都当作你没有持有它。')}/>}
  <OffSiteNote card={card}/>
  <CardArt card={card} large/>
  <Flex wrap justify="center" align="center" gap={8} className="card-identity-line">
   <BankIdentity bank={card.bank} flag={false} size={20}/><RegionLabel region={card.region}/><Text type="secondary">{card.tail?`•••• ${card.tail}`:t('尾号待识别')}</Text>
  </Flex>
  <KeyNumbers card={card} amount={amount} onEditBill={editBill} notPrinted={notPrinted}/>
  {link&&<Button className="card-bank-link" type="primary" size="large" block href={link} target="_blank" rel="noopener noreferrer">{t(opensBankApp(card.bank)?'打开银行 App 或官网':'前往银行官网')}</Button>}
  <CardFacts card={card} costEvents={useCostLedger()?.events} amount={amount} onSetFeeDate={onSetFeeDate}/>
  {summary&&<CreditManager cards={[card]} compact onPage hidden={hidden}/>}
  {summary&&<CardBenefitList profile={summary.profile}/>}
  <Collapse ghost className="card-sections" activeKey={open} onChange={keys=>setOpen([].concat(keys))} items={items}/>
 </>;
}
