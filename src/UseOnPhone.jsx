import React from 'react';
import {QRCode,Typography} from 'antd';
import {t,useI18n} from './i18n';
import {runtimeKind} from './runtime.js';
import {APP_ORIGIN} from './extensionSignIn.js';
const {Text}=Typography;

// #878: the extension shows where the same wallet opens on an iPhone. The QR code holds the bare web address and nothing
// else (no account, session or wallet data, no query), and antd draws it locally, so there is no network request.
export const PHONE_ADDRESS=APP_ORIGIN;
// Which sentence applies: signed out, signed in with sync off, or signed in with sync on.
export const phoneState=(account,on)=>!account?'signed_out':on?'ready':'sync_off';
const stateLine=s=>s==='signed_out'?t('先在这里登录，卡片和读数才会同步到手机。'):s==='sync_off'?t('同步已关闭，手机上的钱包一开始是空的。在上面打开同步后再来。'):null;
export default function UseOnPhone({kind=runtimeKind(),account=null,on=false}){
 useI18n();
 if(kind!=='extension')return null;
 const state=phoneState(account,on),line=stateLine(state);
 return <div className="use-on-phone"><Text strong>{t('在手机上使用')}</Text>
  <div className="use-on-phone-body"><QRCode type="svg" value={PHONE_ADDRESS} size={112} bordered={false} errorLevel="M" aria-label={t('手机上打开钱包的二维码')}/>
   <div><Text copyable className="use-on-phone-address">{PHONE_ADDRESS}</Text>
    <Text type="secondary" className="use-on-phone-steps" style={{display:'block'}}>{t('用 iPhone 相机扫码，在 Safari 打开，点“分享”选“添加到主屏幕”，再用同一个账号登录。')}</Text>
    {line&&<Text type="warning" className="use-on-phone-state" style={{display:'block'}}>{line}</Text>}</div></div></div>;
}
