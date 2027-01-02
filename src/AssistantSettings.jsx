import React,{useEffect,useState} from 'react';
import {Alert,App,Button,Card,Flex,Space,Switch,Tag,Typography} from 'antd';
import {t,useI18n} from './i18n';
import {quietly} from './chatStore.js';
import {clearChats} from './useChatSync.js';
import {gatewayConfigured,keyStatus,setModelEnabled,testKey,takeAssistantNotice} from '../extension-next/model-client.js';
const {Paragraph,Text}=Typography;
const internal=()=>location.protocol==='chrome-extension:'&&!!globalThis.chrome?.runtime?.id;
const failures={hosted_over_cap:'已达到托管服务的用量上限，请稍后再试。',hosted_client_cap:'今天从这个网络使用托管服务的次数已到上限，请明天再试。',model_rate_limited:'托管服务暂时繁忙，请稍后再试。',model_failed:'暂时连不上托管服务，请稍后再试。',model_not_ready:'托管服务还没有开通，请稍后再试。'};
// The assistant runs only on the Cardybara hosted service (no invite code, owner decision 2026-11-16). The user's own
// model key was retired (owner decision 2026-12-13, #1115, #1130), so this card only turns the assistant off or on.
export default function AssistantSettings(){
 useI18n();const {message}=App.useApp();
 const [status,setStatus]=useState(null),[busy,setBusy]=useState(''),[error,setError]=useState('');
 const refresh=async()=>setStatus(await keyStatus());
 useEffect(()=>{if(internal())void refresh();},[]);
 const run=async(name,fn)=>{setBusy(name);setError('');try{await fn();}catch(e){setError(t(failures[e.message]||failures.model_failed));}finally{setBusy('');}};
 if(!internal())return <Card title={t('AI 服务')}><Paragraph>{t('AI 在浏览器插件里设置：打开插件里的钱包，进入设置。本页使用本机调试服务。')}</Paragraph></Card>;
 const test=()=>run('test',async()=>{await testKey();message.success(t('连接成功，托管服务可用。'));});
 return <Card title={t('AI 服务')} extra={<Tag color={status?.ready?'success':'default'}>{status?.ready?t('已就绪'):status?.provider?t('已关闭'):t('未添加')}</Tag>}>
  <Flex vertical gap={12}>
   <Paragraph style={{margin:0}}>{t('聊天助手和 AI 识别卡种通过 Cardybara 托管服务运行，不需要邀请码，打开就能用。不想用 AI 可以在这里关闭，钱包其他功能不受影响。')}</Paragraph>
   <Paragraph type="secondary" style={{margin:0}}>{t('聊天助手在 Cardybara 服务上运行：服务收到你的问题、持有的卡种和助手请求的钱包查询结果，交给 AI 模型处理；不收到卡号、账单和从银行读到的余额；你手动输入的积分余额只在你问到积分时发送（引用它的回答会随对话前文一起发送）。钱包默认只保存在本机，只有登录账号并开启同步时才会另存一份到服务器。服务答完不保存这些内容，只记录时间、用量和状态；登录并开启同步时，网页版的对话会随账号另存一份。为了防止滥用，服务会统计用量：没登录时按网络地址统计，保留一天；登录后按账号统计，月底后删除。两者都只存加盐后的哈希值。卡片识别也经过 Cardybara 服务。')}</Paragraph>
   {!gatewayConfigured&&<Alert showIcon type="info" title={t('托管服务还没有开通，请稍后再试。')}/>}
   {status?.provider&&<Flex component="label" className="switch-row" align="center" gap={12} wrap><Switch checked={!!status?.enabled} loading={busy==='enabled'} onChange={on=>run('enabled',async()=>{await setModelEnabled(on);if(!on)await quietly(clearChats);await refresh();})}/><Text>{t('在本插件里使用 AI')}</Text></Flex>}
   {status?.provider&&<Space wrap><Button loading={busy==='test'} onClick={test}>{t('测试连接')}</Button></Space>}
  </Flex>
  {error&&<Alert showIcon type="warning" title={error} style={{marginTop:16}}/>}
 </Card>;
}
/**
 * The one notice after an update deleted a model key an older build had saved (#1130): shown once, wherever the wallet
 * opens, then never again. The flag is taken before showing, so a second mount (StrictMode) shows nothing more; the
 * notification's key keeps one on screen. Renders nothing.
 */
export function AssistantNotice(){
 useI18n();const {notification}=App.useApp();
 useEffect(()=>{void takeAssistantNotice().then(show=>{if(show)notification.info({key:'assistant-hosted',className:'assistant-hosted-notice',duration:0,title:t('聊天助手改用 Cardybara 托管服务'),description:t('这个版本不再支持接入你自己的 AI 服务，原来的设置已从本插件里删除。聊天助手改用 Cardybara 托管服务，无需设置；不想用可以在设置的“AI 服务”里关闭。')});},()=>{});},[]);
 return null;
}
