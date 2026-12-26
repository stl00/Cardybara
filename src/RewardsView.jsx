import React,{useState} from 'react';
import {Alert,Button,Modal,Card,Row,Col,Statistic,Typography,Tag,Empty,Collapse,Grid,Select,Space,Table,Tabs,Flex} from 'antd';
import NumberInput from './NumberInput.jsx';
import InfoTip from './InfoTip.jsx';
import {tabsMore} from './tabsMore.jsx';
import {t,useI18n,currentLanguage} from './i18n';
import {formatReadDate} from './i18n-core.js';
import {BankIdentity,CardIdentity,RegionLabel,RegionFlag} from './Identity';
import ItemLogo from './ItemLogo';
import {knowledgeSources} from './knowledge';
import {readingValue} from './pointValues.js';
import {cardEarnings} from './cardDecision.js';
import {usePointValues} from './PointValueSettings.jsx';
import {cardProducts} from './productCatalog';
import {manualOnly} from './manualBanks.js';
import {convertPoints,readingsFor,routesForCard,transferProgrammes,transferRoutes} from './transferRoutes';
import {FIXED_REDEMPTION_PROGRAMMES,fixedRedemptionsFor} from './fixedRedemptions.js';
import {redemptionOptions} from './redemptionOptions.js';
import {heldPointsBoostLimits} from './pointsBoostLimits.js';
import {bestPointsOption} from './bestPointsOption.js';
import {POOLING_TEXT,poolingRule,poolingRuleForRow,pointsReach,programmeTotals,shownInPooledEntry} from './pointsPooling';
import {MANUAL_BALANCES_EVENT,MANUAL_BALANCE_PROGRAMMES,MAX_MANUAL_BALANCE,readManualBalances,setManualBalance} from './manualBalances.js';
import {useBackLayer} from './backLayer.js';
import {currencySymbol} from './currency.js';
const {Paragraph,Text,Link}=Typography;
// Quiet UI (#688): one short line, the explanation behind its ⓘ.
function Note({text,tip,type='secondary'}){return <div><Text type={type}>{text}</Text>{tip?<> <InfoTip label={text} title={tip}/></>:null}</div>;}
const readingLines={shared:'共用积分池读数','per-card':'本卡独立账户','per-card-combinable':'本卡账户，可合并'};
const totalLines={shared:'共用积分池，只计一次','per-card':'按卡相加','per-card-combinable':'按卡相加，可合并'};
const NO_CARD='no-card';
const whole=n=>Number(n).toLocaleString('en-US');
/** When a balance row or programme total is from (#775): a typed balance is never labelled as read from the bank. */
export const balanceDateLine=r=>r.source==='manual'||(r.manualCount&&r.manualCount===r.cardCount)?t('你手动输入 · {0}',[r.date]):r.manualCount?t('含手动输入 · 最早 {0}',[r.date]):`${t('采集于 ')}${r.date}`;
// #775: enter, change or clear a balance by hand. A shared pool is one balance, so it asks for no card and clearing it
// clears every entry of the programme. Hidden mode prefills nothing.
function ManualBalance({rule,cards,hidden}){
 const [open,setOpen]=useState(false),[card,setCard]=useState(null),[value,setValue]=useState(null),[saved,setSaved]=useState([]),[failed,setFailed]=useState(false);
 useBackLayer(open,()=>setOpen(false));
 const members=pointsReach(cards).filter(m=>m.rule.id===rule.id).map(m=>m.card),shared=rule.pooling==='shared',ids=members.map(c=>c.id);
 if(!members.length)return null;
 const target=shared?null:card??members[0].id;
 const entry=(rows,id)=>rows.filter(r=>r.programmeId===rule.programmeId&&r.amount!==null&&(id?r.card===id:ids.includes(r.card))).toSorted((a,b)=>Date.parse(b.at)-Date.parse(a.at))[0];
 const show=(rows,id)=>{setValue(hidden?null:entry(rows,id)?.amount??null);};
 const start=()=>{const rows=readManualBalances(localStorage).rows;setSaved(rows);setCard(null);setFailed(false);show(rows,shared?null:members[0].id);setOpen(true);};
 const write=amount=>{try{
   // A pool entry stays on the card that already holds it.
   const cardIds=!shared?[target]:amount===null?ids:[entry(saved,null)?.card??ids[0]];
   if(!setManualBalance(localStorage,{cardIds,programmeId:rule.programmeId,amount}))return;window.dispatchEvent(new Event(MANUAL_BALANCES_EVENT));setOpen(false);
  }catch{setFailed(true);}};
 const current=entry(saved,target);
 return <><Button onClick={start}>{t('手动输入余额')}</Button>
  <Modal title={`${t('手动输入余额')} · ${t(rule.label)}`} open={open} onCancel={()=>setOpen(false)} footer={<Flex gap={8} justify="end" wrap>{current?<Button danger onClick={()=>write(null)}>{t('清除')}</Button>:null}<Button onClick={()=>setOpen(false)}>{t('取消')}</Button><Button type="primary" disabled={value==null} onClick={()=>write(value)}>{t('保存')}</Button></Flex>}>
   <Space orientation="vertical" size={12} style={{width:'100%'}}>
    {!shared&&members.length>1?<Select aria-label={t('卡片')} style={{width:'100%'}} value={target} onChange={id=>{setCard(id);show(saved,id);}} options={members.map(c=>({value:c.id,label:`${c.name}${c.tail?` · ${c.tail}`:''}`}))}/>:null}
    <NumberInput aria-label={t('积分余额')} min={0} max={MAX_MANUAL_BALANCE} precision={0} step={1000} value={value} placeholder={t('输入积分数')} onChange={v=>setValue(v??null)} style={{width:'100%'}}/>
    {current?<Text type="secondary">{t('你手动输入 · {0}',[formatReadDate(current.at)])}</Text>:null}
    <Text type="secondary">{t('只记在钱包里，不会改动银行账户；之后读到更新的银行读数时以银行读数为准。')}</Text>
    {failed?<Alert type="error" title={t('保存失败，刚才的设置没有生效。')}/>:null}
   </Space>
  </Modal></>;
}
const unitLabels={hours:'{0} 小时','days':'{0} 天','business-days':'{0} 个营业日'};
const timeLabel=time=>time?`${time.qualifier==='up-to'?t('最长'):t('预计')} ${t(unitLabels[time.unit],[time.value])}`:t('未列明');
const feeLabel=fee=>fee.kind==='excise-tax-offset'?t('消费税抵销费'):t('行政费');
const cardNames=ids=>ids.map(id=>cardProducts.find(p=>p.id===id)?.name||id).join(' / ');
const feeDetail=fee=>fee.perPoint?t('每点 ${0}，上限 ${1}',[fee.perPoint,fee.maximum]):`${money(fee.amount,fee.currency)}${fee.exempt?.length?` ${t('（{0} 除外）',[fee.exempt.join(' / ')])}`:''}`;
const money=(value,currency)=>`${currencySymbol(currency||'USD',{usd:'$'})}${Number(value).toLocaleString('en-US',{minimumFractionDigits:value%1?2:0,maximumFractionDigits:2})}`;
// #193: one reading at the value resolved for its programme, with whose value it is. Hidden balances stay hidden.
function ReadingValue({reading,card,hidden}){
 const values=usePointValues(),v=readingValue(reading,card,values,c=>cardEarnings(c,reading.capturedAt?.slice(0,10)||undefined));
 if(!v)return null;
 const unit=v.currency==='HKD'?t('港仙'):t('美分'),mile=v.pointValue.unit==='mile',basis=v.pointValue.basis==='user'?(mile?t('按你设定的每里 {0} {1}',[v.pointValue.cents,unit]):t('按你设定的每点 {0} {1}',[v.pointValue.cents,unit])):(mile?t('按默认市场估值每里 {0} {1}，可在设置里改',[v.pointValue.cents,unit]):t('按默认市场估值每点 {0} {1}，可在设置里改',[v.pointValue.cents,unit]));
 const line=`${hidden?'••••':t('约值 {0}',[money(v.value,v.currency)])} · ${v.pointValue.basis==='user'?t('你的估值'):t('默认估值')}`;
 return <div style={{marginTop:4}}><Note text={line} tip={basis}/></div>;
}
// Hidden balances must not reappear through a computed result, so nothing is prefilled or derived.
function Result({row,points,hidden}){
 if(row.coverage==='card-not-listed')return <Text type="secondary">{t('未知：这个读数的卡不在已核对范围内')}</Text>;
 const result=convertPoints(points,row.terms);
 if(result.status==='ratio-unknown')return <Text type="secondary">{t('未知：官方未列明此比例')}</Text>;
 if(hidden&&points!=null)return '••••';
 if(result.status==='no-points')return <Text type="secondary">—</Text>;
 if(result.status==='below-minimum')return <Text type="secondary">{t('低于最低 {0} 点',[whole(result.minimumPoints)])}</Text>;
 if(result.status==='below-increment')return <Text type="secondary">{t('不足一个增量（{0} 点）',[whole(result.incrementPoints)])}</Text>;
 return <><Text strong>{whole(result.receive)}</Text><br/><Text type="secondary">{t('使用 {0} 点',[whole(result.spend)])}{result.capped?` · ${t('已按单笔上限计算')}`:''}</Text>{result.fees.filter(f=>f.charge!=null).map(f=><div key={f.kind}><Text type="secondary">{feeLabel(f)} {money(f.charge,f.currency)}</Text></div>)}</>;
}
function PartnerTable({rows,points,hidden}){
 const phone=Grid.useBreakpoint().md===false;
 const columns=[
  {title:t('计划'),render:(_,r)=><><ItemLogo programme={r.partnerId}/> {r.partner}{r.cardSpecific?<div><Text type="secondary">{r.terms.ratio?t('仅适用：{0}',[cardNames(r.productIds)]):t('页面未列明：{0}',[cardNames(r.productIds)])}</Text></div>:null}</>},
  {title:t('兑换比例'),render:(_,r)=>r.coverage==='card-not-listed'?t('这个读数的卡不在已核对范围内'):r.terms.ratio?<>{whole(r.terms.ratio.from)} → {whole(r.terms.ratio.to)}{r.terms.ratioCondition==='turbo-program'?<div><Tag>{t('仅 Turbo 计划费率')}</Tag></div>:null}</>:<>{t('未逐项列明')}{r.terms.ratioStatement?<div><Text type="secondary">{t('Sapphire Preferred 页面称多数伙伴 {0}:{1}',[r.terms.ratioStatement.ratio.from,r.terms.ratioStatement.ratio.to])}</Text></div>:null}</>},
  {title:t('可得'),render:(_,r)=><Result row={r} points={points} hidden={hidden}/>},
  {title:t('最低 / 增量'),render:(_,r)=><>{r.terms.minimumPoints?whole(r.terms.minimumPoints):r.terms.minimumByStatus?t('{0}（Blue 等级）或 {1}（Silver 及以上）',[whole(r.terms.minimumByStatus.blue),whole(r.terms.minimumByStatus['silver-and-above'])]):t('未列明')} / {r.terms.incrementPoints?whole(r.terms.incrementPoints):t('未列明')}</>},
  {title:t('到账时间'),render:(_,r)=>timeLabel(r.terms.estimatedTime)},
  {title:t('费用'),render:(_,r)=>r.terms.fees?.length?r.terms.fees.map(f=><div key={f.kind}>{feeLabel(f)}: {feeDetail(f)}</div>):r.terms.feeStatement==='may-be-charged'?t('可能收取，转点前会告知'):t('页面未列明')},
 ];
 if(!phone)return <Table size="small" rowKey="ruleId" columns={columns} dataSource={rows} pagination={false} scroll={{x:760}}/>;
 const more=columns.slice(3),expandedRowRender=row=><Space orientation="vertical" size={4}>{more.map(c=><div key={c.title}><Text type="secondary">{c.title}</Text><div>{c.render(null,row)}</div></div>)}</Space>;
 return <Table className="partner-table" size="small" rowKey="ruleId" columns={columns.slice(0,3)} dataSource={rows} pagination={false} expandable={{expandedRowRender,expandRowByClick:true}}/>;
}
// The readings a programme offers for a trial transfer (#204): a shared pool is one reading, the newest; a combinable
// programme offers its combined total first, reaching every held transfer card, then each card's own balance.
function poolReadings(programme,accounts,cards,rule){
 const own=readingsFor(programme,accounts,cards);
 if(!rule||rule.pooling==='per-card'||!own.length)return own;
 const time=r=>Date.parse(r.capturedAt||r.date||'')||0,newest=own.toSorted((a,b)=>time(b)-time(a))[0];
 const members=pointsReach(cards).filter(m=>m.rule.id===rule.id),productIds=[...new Set(members.filter(m=>m.ownTransfer).map(m=>m.productId))];
 if(rule.pooling==='shared')return [{...newest,key:'pool',pooled:true,productIds}];
 const total=programmeTotals(accounts.current).totals.find(t=>t.ruleId===rule.id);
 return total?.basis==='sum-of-cards'?[{key:'combined',combined:true,manualCount:total.manualCount,cardCount:total.cardCount,date:total.date,amount:total.amount,usable:Number.isSafeInteger(total.amount),label:rule.label,productIds},...own]:own;
}
const kindLabels={'cash-back':'现金返还','statement-credit':'账单抵扣','gift-card':'礼品卡','issuer-travel':'发卡行旅行','pay-yourself-back':'Pay Yourself Back','pay-with-points':'用积分支付','dining':'餐饮','experiences':'体验','deposit':'存款'};
const usd=cents=>money(cents/100,'USD');
// #308/#465: the issuer's own redemptions beside the transfer partners, from the #307 records. Values come from redemptionOptions,
// the same function the assistant's points_accounts uses (deposit blocks, annual cap, card dependence). Hidden mode masks them like balances.
// #485: the answer to "which is best for this many points", from bestPointsOption (no maths here). Figures are masked in hidden mode.
function BestOption({programme,points,rows,heldProductIds,hidden}){
 const values=usePointValues(),best=bestPointsOption({programmeId:programme.id,region:programme.region,points,heldProductIds:heldProductIds||[],rows,overrides:values});
 if(!best)return null;
 const name=b=>b.type==='issuer'?t(kindLabels[b.kind]||b.kind):b.partner,basis=best.best.every(b=>b.basis==='user')?t('按你设定的估值'):best.best.every(b=>b.basis==='issuer')?t('按发卡行公布的比例'):best.best.every(b=>b.basis!=='user')?t('按默认市场估值，可在设置里改'):t('转点按你设定的估值，其余按公布的比例或默认估值');
 const names=best.best.map(name).join(' / '),amount=hidden?'••••':usd(best.cents);
 return <Alert showIcon type="success" style={{marginBottom:16}} title={best.best.length>1?t('已知价值最高（并列）：{0}，各约 {1}',[names,amount]):t('已知价值最高：{0}，约 {1}',[names,amount])} description={<>{basis}{best.notRanked>0?` · ${t('{0} 个选项未排名：价值未知或不固定',[best.notRanked])}`:''}</>}/>;
}
function IssuerRedemptions({programme,points,heldProductIds,hidden}){
 if(!FIXED_REDEMPTION_PROGRAMMES.includes(programme.id))return null;
 const stated=Number.isSafeInteger(points)&&points>0?points:null,en=currentLanguage()==='en-US';
 const options=redemptionOptions(programme.id,{points:stated,heldProductIds:heldProductIds||[]}),limitsFor=r=>heldPointsBoostLimits(r,heldProductIds||[]);
 return <div style={{marginTop:16}}><Paragraph strong style={{marginBottom:8}}>{t('通过发卡行兑换')}</Paragraph>
  {!options.length?<Text type="secondary">{t('暂无发卡行兑换记录。')}</Text>:<Collapse ghost size="small" items={options.map(o=>{
   const v=o.value,record=fixedRedemptionsFor(programme.id).find(r=>r.id===o.id),line=en?record.textEn:record.textZh;
   const value=v.status==='computed'?(hidden?'••••':usd(v.cents)):v.status==='varies'?t('不固定'):v.status==='needs-card'?t('需要持有指定的卡'):v.status==='above-annual-cap'?t('超过年度上限，不给合计'):v.status==='rate-only'?'—':t('未知');
   const sources=o.sources;
   return {key:o.id,forceRender:true,label:<Flex justify="space-between" gap={12}><span style={{minWidth:0}}><ItemLogo programme={programme.id} size={14}/> {t(kindLabels[o.kind]||o.kind)}</span><Text strong={v.status==='computed'} style={{flex:"none",textAlign:"right"}}>{value}</Text></Flex>,children:<><div><Text type="secondary">{line}{v.status==='computed'&&v.leftoverPoints>0&&!hidden?` ${t('按 1,000 点为单位，余 {0} 点未计入。',[v.leftoverPoints.toLocaleString('en-US')])}`:''}</Text></div>{sources.length?<div><Space wrap size={[12,4]}>{sources.map(s=><Link key={s.url} href={s.url} target="_blank" rel="noreferrer">{t(s.title)}</Link>)}</Space></div>:null}{limitsFor(record).map(l=><div key={l.productId}><Text type="secondary">{t('{0}：最高每点 {1} 美分（Points Boost 上限；实际价值取决于订购的行程）',[l.name,l.upToCentsPerPoint])}</Text>{l.source?<> <Link href={l.source.url} target="_blank" rel="noreferrer">{t(l.source.title)}</Link></>:null}</div>)}</>};})}/>}</div>;
}
export function ProgrammePanel({programme,accounts,cards,count,hidden}){
 const rule=poolingRule(programme.id),readings=poolReadings(programme,accounts,cards,rule),[selected,setSelected]=useState(null),[manual,setManual]=useState(null);
 const reading=selected===NO_CARD?null:readings.find(r=>r.key===selected)||readings[0]||null,points=manual??(reading?.usable?reading.amount:null),all=transferRoutes(programme.id);
 // The pooling rule (#192) decides which held cards' partners a reading reaches: its own, or every transfer card of the pool.
 const reach=reading?.productIds?{reachProductIds:reading.productIds,ownTransfer:true,via:[]}:reading?.cardRecord?pointsReach(cards).find(m=>m.card===reading.cardRecord):null;
 // Typing a number keeps the chosen card's scope: an amount must never change which rate applies.
 const rows=routesForCard(all,{hasCard:!!reading,productId:reading?.productId??null,...(reach?{productIds:reach.reachProductIds}:{})});
 const airlines=rows.filter(r=>r.kind==='airline'),hotels=rows.filter(r=>r.kind==='hotel'),others=rows.filter(r=>!['airline','hotel'].includes(r.kind)),sources=knowledgeSources([...new Set(all.flatMap(r=>r.sourceIds))]);
 const held=rule?[...new Set(pointsReach(cards).filter(m=>m.rule.id===rule.id).map(m=>m.productId))]:null;
 return <><Flex gap={16} wrap align="end" style={{marginBottom:16}}>
  {readings.length?<div><Text type="secondary">{t(reading?.source==='manual'?'积分余额':'卡片读数')}</Text><br/><Select aria-label={t(reading?.source==='manual'?'积分余额':'卡片读数')} value={reading?.key??NO_CARD} onChange={v=>{setSelected(v);setManual(null);}} style={{minWidth:260}} options={readings.map(r=>({value:r.key,label:`${r.pooled?t('积分池'):r.combined?t('合计（可合并）'):r.cardRecord?.name||r.label} · ${count(r.amount)}`})).concat({value:NO_CARD,label:t('不选卡，看全部比例')})}/></div>:null}
  <div><Text type="secondary">{t('试算积分')}</Text><br/><NumberInput aria-label={t('试算积分')} min={0} precision={0} max={1000000000} step={1000} value={manual} placeholder={hidden||!reading?.usable?t('输入积分数'):whole(reading.amount)} onChange={v=>setManual(v??null)} style={{width:180}}/></div>
  {rule&&MANUAL_BALANCE_PROGRAMMES.includes(rule.programmeId)?<ManualBalance rule={rule} cards={cards} hidden={hidden}/>:null}
 </Flex>
 <Space orientation="vertical" size={4} style={{width:'100%',marginBottom:16}}>
  {!readings.length&&!manualOnly(programme.bank)?<Note text={t('尚未读取这个计划的积分')} tip={t('刷新对应银行后会显示读数；也可以先输入积分数试算。')}/>:null}
  {rule?<Note text={t('积分池规则')} tip={<><div>{t(rule.summary)}</div><ul style={{margin:0,paddingInlineStart:18}}>{rule.caveats.map(c=><li key={c.id}>{t(c.summary)}</li>)}</ul></>}/>:readings.length>1?<Note text={t('分别列出，不合计')} tip={t('多张卡的读数分别列出；共用积分池未确认，不合计。')}/>:null}
  {reach&&!reach.ownTransfer&&reach.via.length?<Note text={t('经其他卡转出')} tip={t('这张卡本身没有转点伙伴；按积分池规则，经 {0} 转出。',[reach.via.map(c=>c.name).join(' / ')])}/>:null}
  {reading&&!reading.usable&&manual==null?<Note text={t('这个读数不用于计算')} tip={t('这个读数不是整数，不用于计算；可以输入积分数，或不选卡后试算。')}/>:null}
  {manual==null&&(reading?.source==='manual'||reading?.manualCount)?<Text type="secondary">{balanceDateLine(reading)}</Text>:null}
  {reading?.historical&&manual==null?<Note text={t('历史记录，未更新')} tip={t('历史记录；本次尚未取得更新读数。')}/>:null}
  {programme.id.endsWith('-hk')?<Note type="warning" text={t('香港只公开 Turbo 计划费率')} tip={t('是否已登记 Turbo 未核实，未登记的费率须登录查看。把已有伙伴账号加入转点时，页面列明每次收取400港元行政费，部分卡种除外。')}/>:null}
  {programme.id==='programme.bilt-rewards'?<Note type="warning" text={t('Bilt 的最低转点数看会员等级')} tip={t('Blue 等级会员每次最少转2,000点，Silver 及以上最少1,000点，都按1,000点递增。会员等级未核实，试算只按1,000点递增计算。Bilt 卡只能手动添加，不读取积分余额，可以输入积分数试算。')}/>:null}
  {programme.id.includes('ultimate')?<Note type="warning" text={t('Chase 没有逐项公布比例')} tip={t('Sapphire Preferred 页面只说多数伙伴1:1，没有逐项列明，因此这些伙伴不计算结果。World of Hyatt 的4:3只有 Sapphire Preferred 和 Ink Business Preferred 页面写明。')}/>:null}
  <Note type="warning" text={t('转点通常不可撤销')} tip={t('转点通常不可撤销，到账后积分不能退回。')}/>
 </Space>
 <BestOption programme={programme} points={points} rows={rows} heldProductIds={held} hidden={hidden&&manual==null}/>
 <Space orientation="vertical" size="large" style={{width:"100%"}}>
  {airlines.length?<div><Paragraph strong style={{marginBottom:8}}>{t('航空伙伴')}</Paragraph><PartnerTable rows={airlines} points={points} hidden={hidden&&manual==null}/></div>:null}
  {hotels.length?<div><Paragraph strong style={{marginBottom:8}}>{t('酒店伙伴')}</Paragraph><PartnerTable rows={hotels} points={points} hidden={hidden&&manual==null}/></div>:null}
  {others.length?<div><Paragraph strong style={{marginBottom:8}}>{t('其他伙伴')}</Paragraph><PartnerTable rows={others} points={points} hidden={hidden&&manual==null}/></div>:null}
 </Space>
 <IssuerRedemptions programme={programme} points={points} heldProductIds={held} hidden={hidden&&manual==null}/>
 <Collapse ghost size="small" style={{marginTop:12}} items={[{key:'sources',label:t('数据来源'),children:<><div>{t('来源（核对 {0}）：',[all[0]?.checkedAt||'—'])}<Space wrap size={[12,4]}>{sources.map(s=><Link key={s.id} href={s.url} target="_blank" rel="noreferrer">{t(s.title)}</Link>)}</Space></div>{rule?<div>{t('积分池规则（持卡人说明，核对 {0}）：',[rule.checkedAt])}<Space wrap size={[12,4]}>{knowledgeSources(rule.sourceIds).map(s=><Link key={s.id} href={s.url} target="_blank" rel="noreferrer">{t(s.title)}</Link>)}</Space></div>:null}</>}]}/></>;
}
export default function RewardsView({accounts,cards,count,hidden=false,collects=false}){
 useI18n();const render=r=><Col xs={24} md={12} xl={8} key={r.id}><Card className="reward-card" title={<BankIdentity bank={r.bank} label={r.label} flag={false}/>} extra={<RegionLabel region={r.region}/>}><Statistic value={r.amount} formatter={()=>count(r.amount)} suffix={r.unit==='USD'?t('美元现金奖励'):r.unit}/><ReadingValue reading={r} card={cards.find(c=>c.id===r.card)} hidden={hidden}/>{r.cardReading?<><div style={{marginTop:16}}><CardIdentity card={cards.find(c=>c.id===r.card)}/></div><div style={{marginTop:8,marginBottom:8}}><Note text={t(readingLines[poolingRuleForRow(r)?.pooling]||'共用关系未确认，不合计')} tip={t(POOLING_TEXT[poolingRuleForRow(r)?.pooling]?.reading||'卡片页面读数；共用积分池关系未确认，不合计。')}/></div>{r.source==='manual'?null:<Tag color="success">{t('已读取积分')}</Tag>}</>:<div style={{marginTop:16}}><Note text={t('历史记录，未更新')} tip={t('历史记录；本次尚未取得更新读数。')}/></div>}<Text type="secondary">{balanceDateLine(r)}</Text></Card></Col>;
 const tabs=transferProgrammes.filter(programme=>programme.tab!==false).map(programme=>({key:programme.id,label:<Space size={6}><RegionFlag region={programme.region} decorative/><ItemLogo programme={programme.id} size={14}/>{t(programme.label)} · {t(programme.region==='US'?'美国':'香港')}</Space>,children:<ProgrammePanel programme={programme} accounts={accounts} cards={cards} count={count} hidden={hidden}/>}));
 const {totals}=programmeTotals(accounts.current);
 const total=r=><Col xs={24} md={12} xl={8} key={r.ruleId}><Card className="reward-card" title={<BankIdentity bank={r.bank} label={`${t(r.label)} · ${t('合计')}`} flag={false}/>} extra={<RegionLabel region={r.region}/>}><Statistic value={r.amount} formatter={()=>count(r.amount)} suffix={r.unit}/><ReadingValue reading={{amount:r.amount,label:r.label,unit:r.unit,capturedAt:r.capturedAt}} card={cards.find(c=>r.cardIds.includes(c.id))} hidden={hidden}/><div style={{marginTop:8,marginBottom:8}}>{r.basis!=='record'?<Note text={t(totalLines[r.pooling])} tip={<><div>{t(POOLING_TEXT[r.pooling].total,[r.cardCount])}</div>{r.readingsSpanDays>0?<div>{t('各卡读数时间不同，采集日期按最早的读数。')}</div>:null}{r.notCounted?<div>{t('{0} 条没有对应卡片的历史记录未计入合计，避免重复计算。',[r.notCounted])}</div>:null}</>}/>:<Note text={t('历史记录，未更新')} tip={t('历史记录；本次尚未取得更新读数。')}/>}{r.readingsDiffer?<Note type="warning" text={t('同一积分池的卡读数不同')} tip={t('同一积分池的卡读数不同：新开的卡可能还没有关联到积分池，合计按最新读数。')}/>:null}</div><Text type="secondary">{balanceDateLine(r)}</Text>{r.display==='combined-with-detail'&&r.breakdown?.length?<Collapse ghost size="small" style={{marginTop:8}} items={[{key:'cards',label:t('按卡查看'),children:<Space orientation="vertical" size={4} style={{width:'100%'}}>{r.breakdown.map(b=><Flex key={b.card} justify="space-between" gap={8}>{cards.some(c=>c.id===b.card)?<CardIdentity card={cards.find(c=>c.id===b.card)}/>:<Text type="secondary">{t('未识别的卡片')}</Text>}<Text>{count(b.amount)}{b.source==='manual'?<Text type="secondary"> · {t('你手动输入 · {0}',[b.date])}</Text>:null}</Text></Flex>)}</Space>}]}/>:null}</Card></Col>;
 // A shared pool or a combinable programme shows only its total entry; a per-card programme keeps each card (#204).
 const own=accounts.current.filter(r=>!shownInPooledEntry(r));
 return <>{totals.length?<Row gutter={[20,20]} style={{marginBottom:20}}>{totals.map(total)}</Row>:null}{own.length?<Row gutter={[20,20]}>{own.map(render)}</Row>:null}{!accounts.current.length&&<Empty description={collects?t('尚未读取积分，请刷新对应银行。'):t('尚未读取积分。')}/>} {!!accounts.historical.length&&<Collapse style={{marginTop:24}} items={[{key:'history',label:t('查看之前的积分记录'),children:<Row gutter={[16,16]}>{accounts.historical.map(r=>render({...r,historical:true}))}</Row>}]} />}
 <Flex align="center" gap={4} style={{marginTop:32,marginBottom:8}}><Typography.Title level={4} style={{margin:0}}>{t('积分能转到哪里')}</Typography.Title><InfoTip label={t('转点前请看')} title={<ul style={{margin:0,paddingInlineStart:18}}><li>{t('转点通常不可撤销，到账后积分不能退回。')}</li><li>{t('积分池按计划和地区记录：美国 MR 共用一个积分池；香港 MR 每张卡独立；Chase UR 每张卡独立，但可在同一持卡人的卡之间合并。')}</li><li>{t('Bilt Rewards 每人只有一个账户，卡、房租和合作商户的积分都进这个账户。')}</li><li>{t('结果只是按公布比例算出的数量，不代表每点价值，也不代表有可兑换的航班或房间。')}</li><li>{t('账号是否已关联、是否满足条件未核实；本页不会执行转点。')}</li></ul>}/></Flex>
 <Tabs items={tabs} more={tabsMore()}/></>;
}
