import React,{useEffect,useState} from 'react';
import {Alert,Typography} from 'antd';
import {t,useI18n,formatDateTime} from './i18n';
import platform from './platform';
import {readBenefitEvents} from './personalStore.js';
import {readCostEvents} from './costStore';
import {handoverOffer,handoverNotice} from './walletHandover.js';

// #1118: the one notice the extension's wallet page shows while it still has one. Later connector versions have no
// wallet page, and the next tagged package is a different extension id with empty storage, so the wallet kept here must
// be handed to the PWA from this install, before it is replaced. The notice stays until the PWA confirms every card.
export default function WalletHandoverNotice(){
 useI18n();
 const [state,setState]=useState(null),[busy,setBusy]=useState(false),[failed,setFailed]=useState(false);
 const load=async()=>{try{const offer=await handoverOffer({storage:localStorage,readBenefitEvents,readCostEvents});setState(handoverNotice({cards:offer.cards,stored:await platform.handover.read()}));}catch{setState(null);}};
 useEffect(()=>{void load();const again=()=>{if(document.visibilityState==='visible')void load();};document.addEventListener('visibilitychange',again);return()=>document.removeEventListener('visibilitychange',again);},[]);
 if(!platform.handover||!state||state.state==='none')return null;
 // Closable, so that after the hand-over it does not keep the other nudges out of the slot (#682).
 if(state.state==='moved')return <Alert className="handover-nudge" type="success" showIcon closable style={{marginBottom:20}} title={t('钱包已交给 Cardybara 应用：{0} 张卡（{1}）。',[state.cards,formatDateTime(state.at)])} description={t('扩展里的这份数据仍然保留，没有删除。')}/>;
 const send=async()=>{setBusy(true);setFailed(false);try{await platform.handover.offer(await handoverOffer({storage:localStorage,readBenefitEvents,readCostEvents}));await load();}catch{setFailed(true);}setBusy(false);};
 return <Alert type="warning" showIcon style={{marginBottom:20}} title={t('把这个钱包交给 Cardybara 应用')}
  description={<>{t('以后的扩展只负责读取银行，不再有钱包页面。这个钱包只保存在这个扩展里：请在替换或删除这个扩展之前先交给应用。新版连接器是另一个扩展，装上后它的存储是空的。已登录并开启同步的话，应用里已经有这份钱包。')}{failed&&<><br/>{t('没有交出去，请重试。')}</>}</>}
  action={<Typography.Link href="#overview" disabled={busy} onClick={e=>{e.preventDefault();if(!busy)void send();}}>{t('交给应用（{0} 张卡）',[state.cards])}</Typography.Link>}/>;
}
