import React from 'react';
import {Card,Flex,Switch,Typography} from 'antd';
import {t,useI18n} from './i18n';
const {Text}=Typography;
// The connector's read-health reports (#1132). The connector holds the setting (on by default) and sends the reports; this
// switch shows what it says and asks it to change, so it appears only where a connector that knows the setting answered.
export default function HealthReportSettings({on,onChange}){
 useI18n();
 return <Card className="health-report-settings" title={t('读取健康报告')} style={{marginBottom:20}}>
  <Flex vertical gap={8}>
   <Flex component="label" className="switch-row" align="center" gap={12} wrap><Switch aria-label={t('发送读取健康报告')} checked={on} onChange={onChange}/><Text>{t('发送读取健康报告')}</Text></Flex>
   <Text type="secondary">{t('每读完一家银行，连接器发给卡疲扒拉服务一行：银行名称、连接器版本、读取规则版本、结果代码、读到了哪类内容（账单、积分、优惠）和耗时区间；不含卡号、金额、优惠内容、页面文字或账户信息。')}</Text>
  </Flex>
 </Card>;
}
