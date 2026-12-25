import React from 'react';
import {Button,Collapse,Flex,Modal,Typography} from 'antd';
import {t,useI18n} from './i18n';
import appPlatform from './platform';
import {gatewayConfigured} from '../extension-next/model-client.js';
import InstallAppButton from './InstallAppButton.jsx';
import {installCoach,openInstallCoach} from './installCoach.js';
import usePlaidLink from './usePlaidLink.js';
import {SignInElsewhere} from './WalletOnboarding.jsx';
import {guideSteps,browserPlatform,installKind,isStandalone} from './webFirstLaunch.js';
import {useBackLayer} from './backLayer.js';
const {Paragraph,Title}=Typography;
const INSTALL={
 ios:'iPhone / iPad（Safari）：点底部的“分享”，选“添加到主屏幕”。',
 android:'Android（Chrome）：打开菜单，点“安装应用”。',
 desktop:'电脑（Chrome / Edge）：点地址栏右侧的安装图标。'
};
const HEADINGS={what:'这是什么',where:'数据保存在哪里',keep:'怎么保住数据',plaid:'美国信用卡自动导入',extras:'可选功能'};
// One section of the guide. `platform` and `standalone` come from the browser; they are props so a test can pick any.
export function GuideStep({step,platform,standalone,onExport,installPrompt,heading=true}){
 useI18n();const install=installKind({platform,standalone}),title=heading&&<Title level={4}>{t(HEADINGS[step])}</Title>;
 if(step==='what')return <>{title}<Paragraph>{t('卡疲扒拉是一个在浏览器里运行的信用卡钱包，也可以当作应用使用。')}</Paragraph><Paragraph>{t('不需要账号、注册或银行登录。你手动添加自己的卡，就能看到每张卡的福利、额度和年费日。')}</Paragraph></>;
 if(step==='where')return <>{title}<Paragraph>{t('钱包数据默认只保存在你输入它的那个浏览器里，不上传。只有你登录账号并开启同步后，才会存一份到服务器；银行密码、Cookie 和验证码永远不会上传。')}</Paragraph><Paragraph>{t('如果你想在多台设备上用，可以在“设置”里登录（可选）。登录后同步默认开启，钱包的一份副本会存到服务器；可随时关闭。')}</Paragraph><Paragraph>{t('没有同步时，我们看不到你的钱包。没有同步的话，换一部手机、换一个浏览器，或使用隐私窗口，打开的都是另一个空钱包。')}</Paragraph></>;
 if(step==='keep')return <>{title}
  {install?<Paragraph className="guide-install">{t('添加到主屏幕或安装成应用，数据更不容易丢。')}{' '}{t(INSTALL[install])}</Paragraph>:<Paragraph>{t('你正在以应用方式运行，不需要再安装。')}</Paragraph>}
  {install&&install!=='ios'&&<InstallAppButton controller={installPrompt}/>}
  {install&&installCoach()&&<Paragraph><Button className="guide-coach" type="primary" onClick={openInstallCoach}>{t('看怎么添加')}</Button></Paragraph>}
  {install==='ios'&&<Paragraph>{t('iPhone 上的 Safari 可能清除约一周没打开的网站的数据，添加到主屏幕后不受此影响。')}</Paragraph>}
  <Paragraph>{t('清除网站数据会删除钱包。请经常在“数据管理”里导出备份。')}</Paragraph>
  <Button className="guide-export" onClick={onExport}>{t('现在导出备份')}</Button></>;
 if(step==='plaid')return <>{title}<Paragraph>{t('如果你有美国信用卡，可以登录后通过 Plaid 连接，自动读取余额、账单金额、最低还款和还款日。')}</Paragraph><Paragraph>{t('只读，银行密码只交给银行和 Plaid。在“总览”或“设置”里随时可以连接，也可以不连。')}</Paragraph></>;
 return <>{title}
  <Paragraph>{t('到期提醒需要你允许通知权限；在 iPhone 上还需要先添加到主屏幕。')}</Paragraph>
  <Paragraph>{t('用卡助手会把你的问题、对话前文、持有的卡种、积分估值、是否填了年费日和助手请求的钱包查询结果发送到 Cardybara 服务来回答；不含卡号、账单和从银行读到的余额；你手动输入的积分余额只在你问到积分时发送（引用它的回答会随对话前文一起发送）。')}</Paragraph></>;
}
// The modal: one screen, one primary action (#680). Everything the guide explains stays one tap away in the sections.
// Skipping or closing counts as finished, so the caller records "seen" in `onClose`. With `plaidGateway` the primary
// starts Plaid Link; the hook lives here, so it continues into Link after a sign-in even once the guide is closed.
export default function WebFirstLaunchGuide({open,onClose,onAddCard,onExport,installPrompt,plaidGateway=null,platform=browserPlatform(),standalone=isStandalone(),plaid=!!appPlatform.plaid&&gatewayConfigured,cards=0}){
 useI18n();useBackLayer(open,onClose);const link=usePlaidLink({gateway:plaidGateway,active:!!plaidGateway}),connects=!!plaidGateway&&!link.unavailable;
 const primary=()=>{onClose();if(connects)link.press();else onAddCard?.();};
 return <Modal className="web-guide" open={open} onCancel={onClose} centered title={t('开始使用 Cardybara')} destroyOnHidden
  styles={{body:{maxHeight:'60vh',overflowY:'auto'}}} width={440}
  footer={<><SignInElsewhere className="guide-sign-in" cards={cards} onOpen={onClose}/><Flex justify="space-between" gap={8}><Button className="guide-skip" type="text" onClick={onClose}>{t('跳过')}</Button>
   <Button className="guide-next" type="primary" onClick={primary}>{connects?t('连接卡片'):t('添加卡片')}</Button></Flex></>}>
  <Paragraph>{t('记下你的信用卡，就能看到福利、额度和年费日。数据默认只保存在这个浏览器里。')}</Paragraph>
  <Collapse ghost className="guide-sections" items={guideSteps({plaid}).map(step=>({key:step,label:t(HEADINGS[step]),
   children:<GuideStep step={step} heading={false} platform={platform} standalone={standalone} onExport={onExport} installPrompt={installPrompt}/>}))}/>
 </Modal>;
}
