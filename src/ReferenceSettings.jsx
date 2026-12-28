import React,{useState} from 'react';
import {Button,Card,Flex,Space,Switch,Typography} from 'antd';
import {t,useI18n} from './i18n';
import AssistantSettings from './AssistantSettings';
import {autoSuggestOn,setAutoSuggest,useModelReady} from './CardProductPicker.jsx';
import platform from './platform';
const {Paragraph,Text}=Typography;
// Archived experiments are offered only in a dev build (#679); their pages stay reachable by address.
const devBuild=()=>platform.kind==='dev'||!!platform.devBuild;
const Archived=()=>devBuild()&&<Card title={t('已归档的实验功能')}><Paragraph type="secondary">{t('此前的代码与历史记录均保留；MVP 默认不刷新这些数据。')}</Paragraph><Space wrap>{[['offers','卡片优惠'],['benefits','福利进度'],['transactions','交易记录']].map(([key,label])=><Button key={key} onClick={()=>location.hash=key}>{t(label)}</Button>)}</Space></Card>;
const Reference=()=><Card title={t('卡片与福利资料')}><Space wrap><Button onClick={()=>location.hash='guide'}>{t('查看完整福利资料')}</Button><Button onClick={()=>location.hash='catalog'}>{t('卡片资料库')}</Button></Space></Card>;
// Settings → Advanced. Bank reading is rule-based only: the model parser fallback and its consent were retired with
// the own model key (owner decision 2026-12-13, #1115, #1130), so there is no parser setting left here.
export default function ReferenceSettings(){
 useI18n();const [auto,setAuto]=useState(autoSuggestOn);const ready=useModelReady();
 // The web wallet is manual entry only: no bank refresh or model settings, so only the reference cards remain.
 if(platform.kind==='web')return <div className="parser-settings"><Reference/><Archived/></div>;
 return <div className="parser-settings"><Reference/><Card title={t('银行刷新')}><Paragraph>{t('MVP 刷新只读取积分、余额、账单、最低还款与还款日。优惠、福利和交易不参与本轮刷新。')}</Paragraph><Paragraph type="secondary">{t('需要登录时在银行官网完成；未读取到的字段保留原值与原日期。')}</Paragraph></Card>
 <AssistantSettings/>
 <Card title={t('AI 识别卡种')}>
 <Flex component="label" className="switch-row" align="center" gap={12} wrap><Switch checked={auto} disabled={!ready} onChange={on=>{try{setAutoSuggest(on);setAuto(on)}catch{}}}/><Text>{t('自动用 AI 推测未识别的卡种')}</Text></Flex>
 <Paragraph type="secondary" style={{marginTop:8,fontSize:12}}>{t('默认关闭。开启后，钱包会把未识别卡片的银行、地区和卡名（不含尾号和金额）发给 AI 服务，每个卡名只问一次；推测结果需要你在卡片详情里确认。')}</Paragraph>
 </Card>
 <Archived/></div>;
}
