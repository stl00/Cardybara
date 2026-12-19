import React from 'react';
import {Button,Card,Flex,Typography} from 'antd';
import LinkOutlined from '@ant-design/icons/es/icons/LinkOutlined';
import {t,useI18n} from './i18n';
import {INSTALL_GUIDE} from './connectorInstall.js';
const {Paragraph,Text}=Typography;
// The Connections page while no connector answered (#1117). `installable`: this browser could have it (desktop Chromium,
// src/platform/web.js); then the entry says what it does and how to install it. Otherwise (a phone, Safari, Firefox;
// shown in Settings beside Plaid) it says that reading bank pages needs the connector on a computer. Every control here
// does something; none is disabled. #1170: the read-only and no-store notes are one body paragraph, not two secondary ones,
// and the install guide is a plain button: the page's one primary is the heading's Add card.
export default function ConnectorEntry({installable,reload=()=>location.reload()}){
 useI18n();
 if(installable)return <Card className="connector-entry connector-install" title={t('安装卡疲扒拉连接器')}>
  <Paragraph>{t('卡疲扒拉连接器是一个桌面 Chrome 扩展，没有自己的页面。你在银行官网自己登录后，它读取余额、账单金额、最低还款、还款日和积分，交给这个钱包。')}</Paragraph>
  <Paragraph>{t('只读：不付款、不转账、不改银行设置；密码和验证码只交给银行。')} {t('目前还没有应用商店版本，请按安装指南在 Chrome 加载。装好后重新载入此页，银行连接会出现在这里。')}</Paragraph>
  <Flex gap={8} wrap><Button icon={<LinkOutlined/>} href={INSTALL_GUIDE} target="_blank" rel="noopener noreferrer" className="connector-install-guide">{t('查看安装指南')}</Button><Button onClick={reload} className="connector-reload">{t('已安装，重新载入')}</Button></Flex>
 </Card>;
 // Here the browser cannot have it, so the hint names no browser product: it says where the connector runs.
 return <Card className="connector-entry connector-desktop-hint" title={t('读取银行页面需要电脑上的连接器')}>
  <Paragraph>{t('卡疲扒拉连接器是电脑浏览器上的一个扩展，只读取余额、账单金额、最低还款、还款日和积分；密码和验证码只交给银行。')}</Paragraph>
  <Paragraph type="secondary">{t('在电脑上打开这个钱包并安装连接器。登录同一账户并开启同步后，电脑读取的数据也会出现在这台设备上。')}</Paragraph>
  <Text><Typography.Link href={INSTALL_GUIDE} target="_blank" rel="noopener noreferrer" className="connector-install-guide">{t('查看安装指南')}</Typography.Link></Text>
 </Card>;
}
