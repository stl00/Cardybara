import React from 'react';
import {Alert} from 'antd';
import {t,useI18n} from './i18n';
import {bankName} from './Identity';
import {offSiteHost} from './offSiteCard.js';

/** One line on a card the bank connection does not read, from the issuer page's own account site (#919). */
export default function OffSiteNote({card,products}){
 useI18n();
 const host=offSiteHost(card,products);
 if(!host)return null;
 return <Alert style={{marginBottom:12}} type="info" showIcon title={t('{0} 连接不读取这张卡：发卡行页面说它在 {1} 管理。账单字段仍可手动填写，已通过 Plaid 绑定的卡也可由 Plaid 提供。',[bankName(card.bank),host])}/>;
}
