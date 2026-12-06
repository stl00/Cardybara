import React,{useState} from 'react';
import {Alert,Button,Card,Select,Space,Table,Tag,Typography} from 'antd';
import {useI18n,t} from './i18n';
import {BankIdentity} from './Identity';
import {CONNECTABLE_BANKS,bankOrder} from '../extension-next/providers.js';
import {evidenceRows} from './bankEvidence.js';
export default function CollectorPanel({connected,state,send}){
 useI18n();const [bank,setBank]=useState(()=>bankOrder(CONNECTABLE_BANKS)[0]);
 // Each row's claims come from the bank's providers.js evidence level, never from a list of bank names (#891).
 const rows=evidenceRows(CONNECTABLE_BANKS).map(r=>({...r,real:t(r.real),synthetic:t(r.synthetic),other:t(r.other)}));
 return <Card title={t('数据读取支持')}>
 <Typography.Paragraph type="secondary">{t('银行页面会变化。完成一轮刷新不代表每类数据都已读取，具体以银行卡片上的本次结果与字段日期为准。')}</Typography.Paragraph>
 <Typography.Paragraph type="secondary">{t('真实验证目前只来自一个开发账户。其他卡片只经过合成页面测试，可能漏读，也可能把其他账户当成卡。')}</Typography.Paragraph>
 <Table size="small" pagination={false} scroll={{x:800}} dataSource={rows} columns={[{title:t('银行'),dataIndex:'bank',render:v=><BankIdentity bank={v}/>},{title:t('真实账户'),dataIndex:'real'},{title:t('合成页面测试'),dataIndex:'synthetic'},{title:t('积分与账单副页'),dataIndex:'other'}]}/>
 {connected&&<Space wrap style={{marginTop:20}}><Select aria-label={t('管理银行采集')} value={bank} onChange={setBank} style={{width:240}} options={CONNECTABLE_BANKS.map(b=>({value:b,label:<BankIdentity bank={b} size={20}/>}))}/><Button onClick={()=>send(state?.disabled.includes(bank)?'connect':'disconnect',bank)}>{state?.disabled.includes(bank)?t('启用采集'):t('停用并清除读数')}</Button><Button onClick={()=>send('clear',bank)}>{t('清除此银行本机读数')}</Button><Button disabled={state?.run?.status!=='running'} onClick={()=>send('cancel')}>{t('取消本轮采集')}</Button></Space>}
 <Typography.Paragraph type="secondary" className="source-note">{t('清除读数只影响扩展采集的数据，导入的历史备份仍会保留。')}</Typography.Paragraph>
 </Card>;
}
