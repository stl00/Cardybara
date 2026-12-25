import React,{useEffect,useState} from 'react';
import {Alert,Button,Card,Checkbox,Empty,Flex,Segmented,Select,Space,Tag,Typography} from 'antd';
import {t,useI18n} from './i18n';
import {formatReadDate} from './i18n-core.js';
import {BankMark} from './Identity';
import ItemLogo from './ItemLogo';
import {offersModel} from './offersModel.js';
import {campaignModel,campaignLang,coverage} from './campaignOffers.js';
import {loadCampaigns,loadCampaignSources} from './campaigns.js';
const {Text}=Typography;

// The Offers screen (#1124): the card offers the connector read, across held cards, grouped by merchant. It only shows readings;
// an available offer links to the bank's own page, where the user adds it themselves.
const name=c=>`${c.name}${c.tail?` · ${c.tail}`:''}`;
export default function OffersView({readings,cards,today,urls={},collects=false,connectorInstallable=false,now}){
 const {language}=useI18n();
 const [card,setCard]=useState('all'),[soonOnly,setSoonOnly]=useState(false);
 const model=offersModel({readings,cards,today,card,soonOnly});
 const hasConnector=collects||connectorInstallable;
 // Public campaigns (#1363) load only for a wallet that holds a Hong Kong card, so other wallets look as before.
 const hk=(cards||[]).some(c=>c?.region==='HK');
 const [pub,setPub]=useState(null);
 useEffect(()=>{if(!hk)return;let live=true;Promise.all([loadCampaigns('hk'),loadCampaignSources()]).then(([data,sources])=>{if(live)setPub({data,sources});},()=>{if(live)setPub({data:{campaigns:[]},sources:null,failed:true});});return()=>{live=false};},[hk]);
 if(!model.cardsState.length)return <Empty description={t('钱包里还没有卡片。')}/>;
 if(hk)return <PublicAndConnector {...{model,pub,cards,language,now,readings,card,setCard,soonOnly,setSoonOnly,urls}}/>;
 if(!model.anyRead&&!model.total)return <Empty data-offers-empty={hasConnector?'never-read':'no-connector'} description={hasConnector?t('还没有读取过卡片优惠。连接银行并刷新后，这里会列出每张卡的优惠。'):t('卡片优惠由浏览器里的银行连接器读取。安装连接器并读取银行后，这里会列出每张卡的优惠。')}/>;
 return <ConnectorOffers {...{model,card,setCard,soonOnly,setSoonOnly,urls}}/>;
}

function ConnectorOffers({model,card,setCard,soonOnly,setSoonOnly,urls}){
 const partial=model.cardsState.filter(s=>s.state==='partial'),never=model.cardsState.filter(s=>s.state==='never');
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

const money=(n,cur)=>`${Number(n).toLocaleString('en-US')}${cur?` ${cur}`:''}`;
const pct=r=>`${Math.round(r*10000)/100}%`;
function rewardText(r){
 const main={'rebate-percent':()=>t('{0} 回赠',[pct(r.rate)]),'discount-percent':()=>t('{0} 折扣',[pct(r.rate)]),'points-multiple':()=>t('{0} 倍积分',[r.multiple]),
  'cash-rebate':()=>t('现金回赠'),'discount-amount':()=>t('立减'),points:()=>t('积分'),voucher:()=>t('优惠券'),'fee-waiver':()=>t('豁免手续费'),other:()=>t('其他奖赏')}[r.form];
 const head=main&&(r.form!=='rebate-percent'&&r.form!=='discount-percent'||typeof r.rate==='number')?main():t('奖赏未列明');
 return `${head} · ${r.cap!=null?t('上限 {0}',[money(r.cap,r.currency)]):t('未列明上限')}`;
}
function minSpendText(m){
 if(m.kind==='none')return t('无最低消费');
 if((m.kind==='single'||m.kind==='cumulative')&&m.amount!=null)return t(m.kind==='single'?'单笔满 {0}':'累计满 {0}',[money(m.amount,m.currency)]);
 return t('最低消费未列明');
}

// Connector offers and public campaigns on one screen, each under its own heading so the origin is always clear.
function PublicAndConnector({model,pub,cards,language,now,readings,card,setCard,soonOnly,setSoonOnly,urls}){
 const [pc,setPc]=useState('all'),[needReg,setNeedReg]=useState(false),[pSoon,setPSoon]=useState(false),[notHeld,setNotHeld]=useState(false);
 const lang=campaignLang(language);
 const pm=pub?campaignModel({campaigns:pub.data.campaigns,cards,now:now??new Date(),card:pc,needsRegistration:needReg,soonOnly:pSoon,showNotHeld:notHeld}):null;
 const cov=pub?coverage({cards:cards.filter(c=>c.region==='HK'),sources:pub.sources}):[];
 const uncovered=cov.filter(c=>!c.covered).map(c=>c.issuer),incomplete=cov.filter(c=>c.incomplete).map(c=>c.issuer);
 const anyCovered=cov.some(c=>c.covered);
 const matchedCards=pm?cards.filter(c=>c.region==='HK'):[];
 return <>
  <Text strong style={{display:'block',marginBottom:8}} data-offers-section="public">{t('公开活动')}</Text>
  {pm?<>
   <Space orientation="vertical" size={8} style={{width:'100%',marginBottom:12}}>
    {uncovered.length?<Alert type="info" showIcon data-campaigns-note="not-covered" title={t('这些发卡行的公开活动还没有收录：{0}',[uncovered.join('、')])}/>:null}
    {incomplete.map(i=><Alert key={i} type="warning" showIcon data-campaigns-note="incomplete" title={t('{0}：公开页面没有完整读到，列表可能不全',[i])}/>)}
   </Space>
   <Flex wrap gap={12} align="center" className="filters" style={{marginBottom:12}}>
    <Select aria-label={t('按活动筛选卡片')} value={pc} onChange={setPc} options={[{value:'all',label:t('全部卡片')},...matchedCards.map(c=>({value:c.id,label:name(c)}))]} style={{minWidth:200}}/>
    <Checkbox checked={needReg} onChange={e=>setNeedReg(e.target.checked)}>{t('需登记')}</Checkbox>
    <Checkbox checked={pSoon} onChange={e=>setPSoon(e.target.checked)}>{t('即将结束')}</Checkbox>
    <Checkbox checked={notHeld} onChange={e=>setNotHeld(e.target.checked)}>{t('显示没有持有的卡的活动')}</Checkbox>
   </Flex>
   {pm.rows.length?<Space orientation="vertical" size={12} style={{width:'100%'}}>{pm.rows.map(r=>{const c=r.campaign,reg=c.registration||{};
    const regText=reg.status==='required'?(r.regClosed?t('登记已截止'):reg.closesAt?`${t('需登记')} · ${t('登记截止 {0}',[reg.closesAt])}`:t('需登记')):reg.status==='not-required'?t('无需登记'):t('是否需登记未列明');
    const cardText=r.fit==='none'?t('你没有持有适用的卡'):r.fit==='match'?t('适用于 {0}',[r.cards.map(name).join('、')]):t('是否适用于你的卡，请以发卡行为准');
    return <Card key={c.id} size="small" data-campaign-row={c.id} data-campaign-fit={r.fit}>
     <Flex wrap gap={8} justify="space-between" align="start">
      <div style={{minWidth:0}}>
       <div>{c.merchant?<ItemLogo text={c.merchant}/>:null} <Text strong>{c.title[lang]}</Text> {r.soon?<Tag color="warning">{t('即将结束')}</Tag>:null}{r.state==='upcoming'?<Tag>{t('{0} 开始',[c.validFrom])}</Tag>:null}</div>
       <div><Text>{rewardText(c.reward)} · {minSpendText(c.minSpend)}</Text></div>
       <div><Text type="secondary">{cardText} · {c.validThrough?t('到期 {0}',[c.validThrough]):t('未列明到期日')} · {regText}</Text></div>
       <div><Text type="secondary" data-campaign-origin="public">{t('公开活动，{0} 核对',[formatReadDate(c.checkedAt)])}</Text></div>
      </div>
      <Button size="small" href={reg.url||c.sourceUrl} target="_blank" rel="noopener noreferrer">{t('去发卡行页面')}</Button>
     </Flex>
    </Card>;})}</Space>
   :<Empty data-campaigns-empty={pm.total?'filtered':anyCovered?'none-found':'not-covered'} description={pm.total?t('没有匹配的活动'):anyCovered?t('已收录的发卡行目前没有找到适用的活动。'):t('这些发卡行的公开活动还没有收录，这里暂时没有活动可显示。')}/>}
   <Text type="secondary" className="source-note" style={{display:'block',marginTop:8}}>{t('按登记截止和结束日期排序。活动来自发卡行公开页面，不是从你的账户读到的。')} {t('名额可能已满，登记前请以发卡行页面为准。')}</Text>
  </>:null}
  <Text strong style={{display:'block',margin:'24px 0 8px'}} data-offers-section="connector">{t('从银行读到的优惠')}</Text>
  {model.anyRead||model.total?<ConnectorOffers {...{model,card,setCard,soonOnly,setSoonOnly,urls}}/>:<Text type="secondary" data-offers-note="no-reading">{t('优惠连接器还没有读取这些卡。')}</Text>}
 </>;
}
