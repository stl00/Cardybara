import React,{useState} from 'react';
import {Alert,Button,Card,Empty,Flex,Segmented,Select,Space,Tag,Typography} from 'antd';
import {t,useI18n} from './i18n';
import {formatReadDate} from './i18n-core.js';
import {BankMark} from './Identity';
import ItemLogo from './ItemLogo';
import {offersModel} from './offersModel.js';
const {Text}=Typography;

// The Offers screen (#1124): the card offers the connector read, across held cards, grouped by merchant. It only shows readings;
// an available offer links to the bank's own page, where the user adds it themselves.
export default function OffersView({readings,cards,today,urls={},collects=false,connectorInstallable=false}){
 useI18n();
 const [card,setCard]=useState('all'),[soonOnly,setSoonOnly]=useState(false);
 const model=offersModel({readings,cards,today,card,soonOnly});
 const hasConnector=collects||connectorInstallable;
 if(!model.cardsState.length)return <Empty description={t('钱包里还没有卡片。')}/>;
 if(!model.anyRead&&!model.total)return <Empty data-offers-empty={hasConnector?'never-read':'no-connector'} description={hasConnector?t('还没有读取过卡片优惠。连接银行并刷新后，这里会列出每张卡的优惠。'):t('卡片优惠由浏览器里的银行连接器读取。安装连接器并读取银行后，这里会列出每张卡的优惠。')}/>;
 const partial=model.cardsState.filter(s=>s.state==='partial'),never=model.cardsState.filter(s=>s.state==='never');
 const name=c=>`${c.name}${c.tail?` · ${c.tail}`:''}`;
 const cardOptions=[{value:'all',label:t('全部卡片')},...model.cardsState.map(s=>({value:s.card.id,label:name(s.card)}))];
 return <>
  <Space orientation="vertical" size={8} style={{width:'100%',marginBottom:16}}>
   {partial.map(s=><Alert key={s.card.id} type="warning" showIcon data-offers-note="partial" title={t('{0}：只读到一部分优惠，列表可能不全（{1}）',[name(s.card),formatReadDate(s.at)])}/>)}
   {never.length?<Alert type="info" showIcon data-offers-note="never" title={t('还没有读取这些卡的优惠：{0}',[never.map(s=>name(s.card)).join('、')])}/>:null}
  </Space>
  <Flex wrap gap={12} justify="space-between" className="filters" style={{marginBottom:16}}>
   <Select aria-label={t('按卡片筛选')} value={card} onChange={setCard} options={cardOptions} style={{minWidth:200}}/>
   <Segmented aria-label={t('按到期筛选')} value={soonOnly?'soon':'all'} onChange={v=>setSoonOnly(v==='soon')} options={[{value:'all',label:t('全部 · {0}',[model.total])},{value:'soon',label:t('即将结束 · {0}',[model.soon])}]}/>
  </Flex>
  {model.groups.length?<Space orientation="vertical" size={16} style={{width:'100%'}}>{model.groups.map(g=>
   <Card key={g.key} size="small" data-offer-merchant={g.key} title={<span className="offer-title"><ItemLogo text={g.merchant}/><Text ellipsis={{tooltip:g.merchant}}>{g.merchant}</Text></span>}>
    <Space orientation="vertical" size={12} style={{width:'100%'}}>{g.rows.map(r=>
     <Flex key={`${r.cardId}|${r.valueText}`} wrap gap={8} justify="space-between" align="start" data-offer-row={r.status}>
      <div style={{minWidth:0}}>
       <div><Text strong>{r.valueText}</Text> <Tag color={r.status==='added'?'success':'default'}>{r.status==='added'?t('已添加'):t('未添加')}</Tag>{r.ended?<Tag>{t('已结束')}</Tag>:r.soon?<Tag color="warning">{t('即将结束')}</Tag>:null}</div>
       <div><Text type="secondary"><BankMark bank={r.bank} size={14}/> {r.cardName} · {r.endDate?t('到期 {0}',[r.endDate]):t('未列明到期日')} · {t('读取于 {0}',[r.readDay])}</Text></div>
      </div>
      {r.status==='available'&&!r.ended&&urls[r.bank]?<Button size="small" href={urls[r.bank]} target="_blank" rel="noopener noreferrer">{t('去银行页面添加')}</Button>:null}
     </Flex>)}
    </Space>
   </Card>)}</Space>:<Empty description={t('没有匹配的优惠')}/>}
  <Text type="secondary" className="source-note" style={{display:'block',marginTop:16}}>{t('这里只显示银行页面上读到的优惠，不会替你添加。想添加请到银行页面自己操作。')}</Text>
 </>;
}
