import React,{useMemo,useRef,useState} from 'react';
import {Button,Card,Collapse,Empty,Input,Space,Tag,Typography} from 'antd';
import NumberInput from './NumberInput.jsx';
import MessageOutlined from '@ant-design/icons/es/icons/MessageOutlined';
import DownOutlined from '@ant-design/icons/es/icons/DownOutlined';
import UpOutlined from '@ant-design/icons/es/icons/UpOutlined';
import {t,formatNumber,useI18n} from './i18n';
import {usePersonalMarks} from './PersonalWallet.jsx';
import {QUICK_CATEGORIES,OTHER_CURRENCY,choicesByCurrency} from './purchaseChoice.js';
import {usePointValues} from './PointValueSettings.jsx';
import {ArtImage} from './CardArt.jsx';
import {BankMark} from './Identity.jsx';
import ItemLogo from './ItemLogo.jsx';
import InfoTip from './InfoTip.jsx';
import {cardPresentation} from './productCatalog.js';
import {currencySymbol} from './currency.js';
const {Text}=Typography;
export const CATEGORY_LABELS={dining:'餐厅',supermarket:'超市',gas:'加油',['online-retail']:'网购',flight:'机票',hotel:'酒店',travel:'其他旅行',transit:'公共交通',streaming:'流媒体',drugstore:'药妆店',entertainment:'娱乐',other:'其他消费',
 wholesale:'仓储会员店',['ev-charging']:'电动车充电',['vacation-rental']:'短租民宿',['car-rental']:'租车',utilities:'水电煤',telecom:'电信',office:'办公用品',advertising:'广告',shipping:'邮寄',fitness:'健身',housing:'房租房贷'};
// The icon each chip shows, from the logo registry's categories, so a chip looks like the same thing elsewhere.
const CATEGORY_ICONS={dining:'dining',supermarket:'grocery',gas:'fuel',['online-retail']:'shopping',flight:'airline',hotel:'hotel',travel:'travel',transit:'ground-transport',streaming:'streaming',drugstore:'pharmacy',entertainment:'entertainment',other:'general'};
// Most-used first; the rest open under "more". Only categories the engine offers are drawn.
// Four up front (#686); flights and hotels keep their own chips under "more", apart from other travel (#222 review).
const PRIMARY=['dining','supermarket','online-retail','gas'].filter(c=>QUICK_CATEGORIES.includes(c));
const MORE=QUICK_CATEGORIES.filter(c=>!PRIMARY.includes(c));
const MAX_RUNNERS_UP=2;
const PAYING={USD:'付美元',HKD:'付港币',CAD:'付加元',GBP:'付英镑',[OTHER_CURRENCY]:'付其他外币'};
const payingText=c=>PAYING[c]?t(PAYING[c]):t('付 {0}',[c]);
const symbolOf=currencySymbol;
export const money=(n,c,hidden)=>hidden?'••••':`${symbolOf(c)}${formatNumber(n,{minimumFractionDigits:2,maximumFractionDigits:2})}`;
const APPROX='≈ ';
export const percentText=n=>`${formatNumber(n,{maximumFractionDigits:2})}%`;
export function rateText(e){
 if(!e)return '';
 if(e.unit==='cashback-percent')return e.nonCash?t('{0}% {1}（不是现金）',[e.rate,e.rewardCurrency]):t('{0}% 现金返现',[e.rate]);
 if(e.unit==='points-per-USD')return t('每美元 {0} 积分',[e.rate]);
 if(e.unit==='miles-per-USD')return t('每美元 {0} 里',[e.rate]);
 if(e.unit==='HKD-per-mile')return t('每 HK${0} 1 里',[e.rate]);
 if(e.unit==='points-per-HKD')return t('每港币 {0} 积分',[e.rate]);
 if(e.unit==='points-per-CAD')return t('每加元 {0} 积分',[e.rate]);
 return String(e.rate);
}
export const ruleText=e=>e?.programme&&!e.isCash&&!e.nonCash?`${rateText(e)} · ${e.programme}`:rateText(e);
// #193: whose value a point was compared at, always said beside the result.
function valueBasis(v){
 const unit=v.currency==='HKD'?t('港仙'):t('美分');
 if(v.basis==='default')return t('积分按默认市场估值每点 {0} {1}（{2}），可在设置里改',[v.cents,unit,v.source?.name||'']);
 return v.basis==='user'?t('积分按你设定的每点 {0} {1}',[v.cents,unit]):t('积分按你说的每点 {0} {1}',[v.cents,unit]);
}
// #661: the fee as recorded; nothing recorded is said as unknown, never shown as none.
function feeText(fee){
 if(!fee)return '';
 if(fee.status==='unknown')return t('外币手续费未记录');
 if(fee.applies==='unconfirmed')return t('外币手续费 {0}%（是否收取未确认）',[fee.rate]);
 return fee.rate===0?t('无外币手续费'):t('外币手续费 {0}%',[fee.rate]);
}
export const withFee=(text,fee)=>fee?`${text} · ${feeText(fee)}`:text;
function changeText(c,cards){
 if(c.kind==='foreign-fee-may-apply')return t('{0} 的外币手续费 {1}% 在这种付款方式下是否收取未确认。',[c.card,c.rate]);
 if(c.kind==='credit-if-it-applies')return c.wouldChangeChoice?t('如果 {0} 的「{1}」还能用，它会更划算。',[c.card,t(c.title)]):t('{0} 的「{1}」没有计入：还没标记为未使用，或商户不在名单上。',[c.card,t(c.title)]);
 if(c.kind==='higher-rate-if')return t('{0} 满足额外条件时可达 {1}。',[c.card,rateText(c)]);
 if(c.kind==='if-coded-differently')return t('如果商户没有按这个类别入账，{0} 更好。',[nameOf(cards,c.card,c.cardRegion)]);
 if(c.kind==='cap'&&c.capExceeded)return t(c.afterCapRate==null?'这笔超过了 {0} 的奖励上限，超出部分的比例没有记录。':'这笔超过了 {0} 的奖励上限，超出部分按较低的比例算。',[c.card]);
 if(c.kind==='cap')return t('{0} 的奖励有上限，剩余额度未知。',[c.card]);
 return t('{0} 的外币手续费没有记录，不代表没有。',[c.card]);
}
/** The held card a result row names; the engine names cards, the art needs the card. */
export const cardFor=(cards,name,region)=>cards.find(c=>c.name===name&&(!region||c.region===region))||cards.find(c=>c.name===name)||null;
/** A card's name, with its region when the wallet holds a card of the same name from another one. */
export const nameOf=(cards,name,region)=>region&&cards.some(c=>c.name===name&&c.region&&c.region!==region)?`${name} (${region})`:name;
/** A card's own product art at a fixed height, or a neutral tile with the bank's mark; never another card's art. */
export function ChoiceArt({card,height,size,loading}){
 const [broken,setBroken]=useState(false),art=card?cardPresentation(card).art:null;
 return <span className={`pc-art pc-art-${size}`} aria-hidden="true">{art?.file&&!broken?<ArtImage art={art} alt="" loading={loading} onError={()=>setBroken(true)}/>:<span className="pc-art-none">{card?<BankMark bank={card.bank} size={Math.round(height*0.42)}/>:null}</span>}</span>;
}
/** What a runner-up gives up against the choice: money when both came to money, else percentage points. */
function gapText(lead,o,currency,hidden){
 if(lead.value!=null&&o.value!=null){const d=Math.round((lead.value-o.value)*100)/100;return d===0?t('持平'):d>0?t('少 {0}',[money(d,currency,hidden)]):null;}
 if(lead.percent!=null&&o.percent!=null){const d=Math.round((lead.percent-o.percent)*100)/100;return d===0?t('持平'):d<0?null:t('少 {0} 个百分点',[formatNumber(d,{maximumFractionDigits:2})]);}
 return null;
}
// #193: a default valuation is named as one beside the figure, and a counted credit is said to be in the money.
function caption(r,big,cash,hidden){
 const fromDefault=r.pointValue?.basis==='default';
 if(big&&r.foreignFee?.applies==='yes'&&r.foreignFee.rate>0&&!(r.basis==='money'&&r.value!=null))return t('扣除外币手续费后');
 if(r.basis==='money'&&r.value!=null){const amount=money(r.value,r.currency,hidden);return r.credit?t('这笔约得 {0}（含抵扣）',[amount]):fromDefault?t('这笔约得 {0}（默认估值）',[amount]):t('这笔约得 {0}',[amount]);}
 if(!big)return r.earn?.capExceeded?t('超过奖励上限，合计未知'):r.earn?.nonCash?t('不是现金，未折算'):t('积分未估值');
 return cash?t('现金返现'):fromDefault?t('按默认估值折算'):t('按积分估值折算');
}
function Hero({r,card,label,hidden,onDetail,paying}){
 const cash=!!r.earn?.isCash,big=r.percent!=null?`${cash?'':APPROX}${percentText(r.percent)}`:null;
 const name=onDetail&&card?<button type="button" className="pc-card-name" onClick={()=>onDetail(card)} aria-label={t('查看 {0} 的详情',[label])}>{label}</button>:<span className="pc-card-name">{label}</span>;
 return <div className="pc-hero">
  <ChoiceArt key={card?.id||r.card} card={card} height={56} size="hero"/>
  <div className="pc-hero-main">
   <Text type="secondary" className="pc-eyebrow">{paying?t('{0}，建议用',[payingText(paying)]):t('建议用')}</Text>
   {name}
   <Text className="pc-rule">{ruleText(r.earn)}</Text>
   <Space size={[6,6]} wrap className="pc-tags">
    <Tag color={r.certainty==='confirmed'?'success':'warning'}>{r.certainty==='confirmed'?t('规则没有附加条件'):t('有附加条件')}</Tag>
    {r.foreignFee&&<Text type={r.foreignFee.status==='recorded'&&r.foreignFee.rate===0?undefined:'warning'} className="pc-fee">{feeText(r.foreignFee)}</Text>}
    {r.credit&&<Text className="pc-credit">{t('已计入 {0}',[t(r.credit.title)])}</Text>}
   </Space>
  </div>
  <div className="pc-hero-return">
   {big?<span className="pc-big">{big}</span>:<span className="pc-big pc-big-rate">{rateText(r.earn)}</span>}
   <Text type="secondary" className="pc-big-caption">{caption(r,big,cash,hidden)}</Text>
  </div>
 </div>;
}
export function RunnerUps({r,cards,hidden,breakEven,onDetail}){
 const list=r.others.slice(0,MAX_RUNNERS_UP);if(!list.length)return null;
 return <div className="pc-others">
  <Text type="secondary" className="pc-section-label">{r.kind==='use-card'?t('其他选择'):t('可比较的卡')}</Text>
  <ul>{list.map((o,i)=>{
   const gap=r.kind==='use-card'?gapText(r,o,r.currency,hidden):null,even=breakEven.get(o.card),card=cardFor(cards,o.card,o.cardRegion),name=nameOf(cards,o.card,o.cardRegion);
   return <li key={i} className="pc-other">
    <ChoiceArt key={o.card} card={card} height={28} size="row"/>
    <span className="pc-other-main">{onDetail&&card?<button type="button" className="pc-other-name" aria-haspopup="dialog" onClick={()=>onDetail(card)}>{name}</button>:<span className="pc-other-name">{name}</span>}<Text type="secondary" className="pc-other-rule" title={withFee(ruleText(o),o.foreignFee)}>{withFee(ruleText(o),o.foreignFee)}</Text></span>
    <span className="pc-other-return">{o.percent!=null?<span className="pc-other-percent">{`${o.isCash?'':APPROX}${percentText(o.percent)}`}</span>:null}{gap?<Text type="secondary" className="pc-other-gap">{gap}</Text>:even!=null&&r.kind==='use-card'?<Text type="secondary" className="pc-other-gap">{t('每点估值超过 {0} 分时更划算',[even])}</Text>:null}</span>
   </li>;
  })}</ul>
 </div>;
}
/** Which card to use when paying in another currency, each net of its foreign fee; nothing to choose. */
function Elsewhere({list,cards}){
 if(!list.length)return null;
 return <div className="pc-others pc-elsewhere">
  <Text type="secondary" className="pc-section-label">{t('换一种货币付款')}</Text>
  <ul>{list.map(({currency,choice:c})=><li key={currency} className="pc-other">
   <ChoiceArt key={c.card} card={cardFor(cards,c.card,c.cardRegion)} height={28} size="row"/>
   <span className="pc-other-main"><span className="pc-other-name">{t('{0}：{1}',[payingText(currency),nameOf(cards,c.card,c.cardRegion)])}</span><Text type="secondary" className="pc-other-rule" title={withFee(ruleText(c.earn),c.foreignFee)}>{withFee(ruleText(c.earn),c.foreignFee)}</Text></span>
   <span className="pc-other-return">{c.percent!=null?<span className="pc-other-percent">{`${c.earn?.isCash?'':APPROX}${percentText(c.percent)}`}</span>:null}</span>
  </li>)}</ul>
 </div>;
}
/** Everything that qualifies the answer, folded into one disclosure instead of a wall of notes. */
export function Why({r,cards,onSettings,label,before=[],sources=[]}){
 const values=new Map();
 if(r.pointValue)values.set(r.pointValue.programme+'|'+r.pointValue.basis,{v:r.pointValue,holds:r.holdsAbove});
 for(const p of r.points)if(p.pointValue){const k=p.pointValue.programme+'|'+p.pointValue.basis;if(!values.has(k))values.set(k,{v:p.pointValue});}
 const lines=[...before];
 if(r.kind==='use-card')lines.push(r.certainty==='confirmed'?t('{0} 这类消费的规则没有附加条件。',[r.card]):t('有条件：商户编码、上限或登记未确认'));
 for(const {v,holds} of values.values())lines.push(t('{0}：{1}',[v.programme||'',valueBasis(v)])+(holds!=null?' · '+t('每点估值不低于 {0} 分时结论不变',[holds]):''));
 for(const c of r.changes)lines.push(changeText(c,cards));
 if(r.excluded)lines.push(t('{0} 张卡没有这类消费的规则或无法识别卡种，未参与比较。',[r.excluded]));
 if(r.otherCurrency)lines.push(t('{0} 张卡的外币手续费未记录或不确定，未参与比较。',[r.otherCurrency]));
 lines.push(t('按持有卡的公开规则计算，不含优惠活动；实际入账以银行为准。'));
 const count=r.changes.length;
 return <Collapse ghost size="small" className="pc-why" items={[{key:'why',label:<span>{label||t('为什么 · 可能改变结果的情况')}{count&&!label?<span className="pc-why-count"> ({count})</span>:null}</span>,children:<>
  <ul className="pc-why-list">{lines.map((line,i)=><li key={i}>{line}</li>)}{sources.length>0&&<li>{t('规则来源')}{sources.map(s=><React.Fragment key={s.url}> <a href={s.url} target="_blank" rel="noopener noreferrer">{s.title}</a></React.Fragment>)}</li>}</ul>
  {values.size>0&&onSettings&&<Button type="link" size="small" className="pc-why-settings" onClick={onSettings}>{t('调整积分估值')}</Button>}
 </>}]}/>;
}
/** The result as drawn for one quickChoice answer; exported for the render test. */
export function ChoiceResult({r,cards,hidden,onDetail,onSettings,paying=null,elsewhere=[]}){
 if(r.kind==='none')return <><div className="pc-empty"><Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={<><Text>{t('你持有的卡里，没有这类消费的规则。')}</Text><InfoTip title={t('换个类别试试，或在卡片详情里确认卡种。')}/></>}/></div><Elsewhere list={elsewhere} cards={cards}/></>;
 const breakEven=new Map(r.points.filter(p=>p.breakEvenCentsPerPoint!=null).map(p=>[p.card,p.breakEvenCentsPerPoint]));
 return <>
  {r.kind==='use-card'?<Hero r={r} card={cardFor(cards,r.card,r.cardRegion)} label={nameOf(cards,r.card,r.cardRegion)} hidden={hidden} onDetail={onDetail} paying={paying}/>:<div className="pc-notice"><Text>{t('这笔没有现金返现卡可比；积分卡之间要看你给每点的估值，可在设置的积分估值里填写。')}</Text>{onSettings&&<Button type="link" size="small" onClick={onSettings}>{t('调整积分估值')}</Button>}</div>}
  <RunnerUps r={r} cards={cards} hidden={hidden} breakEven={breakEven}/>
  <Elsewhere list={elsewhere} cards={cards}/>
  <Why r={r} cards={cards} onSettings={onSettings}/>
 </>;
}
/** The chips are one radio group: arrows move and choose, Tab leaves, as in any radio group. */
function CategoryChips({value,onChange}){
 const [more,setMore]=useState(MORE.includes(value)),group=useRef(null);
 const shown=more?[...PRIMARY,...MORE]:[...PRIMARY,...(MORE.includes(value)?[value]:[])];
 const onKeyDown=e=>{
  const step={ArrowRight:1,ArrowDown:1,ArrowLeft:-1,ArrowUp:-1}[e.key],at=shown.indexOf(value);
  let next=null;if(step)next=(at+step+shown.length)%shown.length;else if(e.key==='Home')next=0;else if(e.key==='End')next=shown.length-1;
  if(next==null)return;e.preventDefault();onChange(shown[next]);setTimeout(()=>group.current?.querySelector(`[data-category="${shown[next]}"]`)?.focus(),0);
 };
 return <div className="pc-chips-row">
  <div className="pc-chips" role="radiogroup" aria-label={t('消费类别')} ref={group} onKeyDown={onKeyDown}>
   {shown.map(c=><button key={c} type="button" role="radio" aria-checked={c===value} tabIndex={c===value?0:-1} data-category={c} className="pc-chip" onClick={()=>onChange(c)}><span aria-hidden="true" className="pc-chip-icon"><ItemLogo category={CATEGORY_ICONS[c]} size={15}/></span>{t(CATEGORY_LABELS[c])}</button>)}
  </div>
  {MORE.length>0&&<button type="button" className="pc-chip pc-chip-more" aria-expanded={more} onClick={()=>setMore(!more)}>{more?t('收起'):t('更多类别')}{more?<UpOutlined aria-hidden="true"/>:<DownOutlined aria-hidden="true"/>}</button>}
 </div>;
}
export default function PurchaseChooser({cards,hidden=false,onAsk,onDetail,onSettings}){
 useI18n();const {events=[],day}=usePersonalMarks()||{},pointValues=usePointValues();
 const [details,setDetails]=useState(false);
 const [category,setCategory]=useState('dining'),[amount,setAmount]=useState(null),[merchant,setMerchant]=useState('');
 const {currency,result,elsewhere}=useMemo(()=>day?choicesByCurrency({category,amount,merchant},{cards,events,day,pointValues}):{currency:null,result:null,elsewhere:[]},[category,amount,merchant,cards,events,day,pointValues]);
 // Named only when the wallet bills in more than one currency; otherwise there is nothing to tell apart.
 const paying=elsewhere.some(e=>e.currency!==OTHER_CURRENCY)?currency:null;
 const amountField=<NumberInput aria-label={t('金额（选填）')} placeholder={t('金额（选填）')} min={0} inputMode="decimal" value={amount} onChange={v=>setAmount(v??null)} prefix={currency?<Text type="secondary">{symbolOf(currency)}</Text>:undefined} className="pc-amount"/>;
 const summary=result?.kind==='use-card'?t('建议用 {0}',[nameOf(cards,result.card,result.cardRegion)])+(result.percent!=null?' · '+percentText(result.percent):''):result?.kind==='none'?t('你持有的卡里，没有这类消费的规则。'):result?.kind==='points-depends'?t('这笔没有现金返现卡可比；积分卡之间要看你给每点的估值，可在设置的积分估值里填写。'):'';
 return <Card className="purchase-chooser" title={t('这笔消费，用哪张卡？')} extra={onAsk&&<Button type="link" icon={<MessageOutlined/>} onClick={onAsk}>{t('问卡疲扒拉')}</Button>}>
  <CategoryChips value={category} onChange={setCategory}/>
  <button type="button" className="pc-details-toggle" aria-expanded={details} onClick={()=>setDetails(!details)}>{details?t('收起'):t('补充金额和商户')}{details?<UpOutlined aria-hidden="true"/>:<DownOutlined aria-hidden="true"/>}</button>
  {details&&<div className="pc-fields">
   {amountField}
   <Input aria-label={t('商户（选填）')} placeholder={t('商户（选填）')} value={merchant} onChange={e=>setMerchant(e.target.value)} maxLength={80} allowClear className="pc-merchant"/>
  </div>}
  <span className="pc-sr" aria-live="polite">{summary}</span>
  {result&&<div className="pc-result"><ChoiceResult r={result} cards={cards} hidden={hidden} onDetail={onDetail} onSettings={onSettings} paying={paying} elsewhere={elsewhere}/></div>}
 </Card>;
}
