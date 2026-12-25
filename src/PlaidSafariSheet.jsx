import React,{useEffect,useRef,useState} from 'react';
import {Button,Flex,Modal,Typography} from 'antd';
import CompassOutlined from '@ant-design/icons/es/icons/CompassOutlined';
import RightOutlined from '@ant-design/icons/es/icons/RightOutlined';
import {t,useI18n} from './i18n';
import {useBackLayer} from './backLayer.js';
import {PLAID_CHANGE_EVENT,readPlaidCache} from './plaidClient.js';
import {ACCOUNT_CHANGE_EVENT,readAccount} from './accountClient.js';
import {PLAID_SAFARI_EVENT,clearPending,pendingResult,readPending,safariLink,savePending} from './plaidSafari.js';

const POLL_MS=3000,POLLS=5;
// #1466: "connect your bank in Safari, then come back here". The button is a real link, because iOS opens another app only
// from the user's own tap. On return it reads the card list a few times; a new card or a repaired
// connection ends the wait.
export default function PlaidSafariSheet({client,onLinked}){
 useI18n();
 const [link,setLink]=useState(null),url=link?.url,[left,setLeft]=useState(false),linked=useRef(onLinked);linked.current=onLinked;
 const close=()=>{clearPending(localStorage);setLink(null);setLeft(false);};
 useBackLayer(!!url,close);
 useEffect(()=>{const open=e=>{setLeft(false);setLink(e.detail);if(readPlaidCache(localStorage).fetchedAt==null)client?.cards();};window.addEventListener(PLAID_SAFARI_EVENT,open);return()=>window.removeEventListener(PLAID_SAFARI_EVENT,open);},[client]);
 // Signed out: the wait belonged to that account.
 useEffect(()=>{const out=()=>{if(!readAccount(localStorage))close();};window.addEventListener(ACCOUNT_CHANGE_EVENT,out);return()=>window.removeEventListener(ACCOUNT_CHANGE_EVENT,out);},[]);
 useEffect(()=>{
  if(!client)return;
  let timer=null,polls=0,stopped=false;
  // Any reader of the card list may be the first to see the new card, so the answer is taken from the cache they share.
  const seen=()=>{
   if(stopped)return false;
   const pending=readPending(localStorage),result=pendingResult(pending,readPlaidCache(localStorage));
   if(!result)return false;
   clearTimeout(timer);close();if(result==='linked')linked.current(pending.known.map(accountId=>({accountId})));return true;
  };
  const poll=async()=>{
   clearTimeout(timer);
   if(document.visibilityState!=='visible'||!readPending(localStorage))return;
   await client.cards();
   if(!seen()&&!stopped&&readPending(localStorage)&&++polls<POLLS)timer=setTimeout(poll,POLL_MS);
  };
  const shown=()=>{if(document.visibilityState==='visible'){polls=0;poll();}};
  document.addEventListener('visibilitychange',shown);window.addEventListener(PLAID_CHANGE_EVENT,seen);shown();
  return()=>{stopped=true;clearTimeout(timer);document.removeEventListener('visibilitychange',shown);window.removeEventListener(PLAID_CHANGE_EVENT,seen);};
 },[client]);
 const go=()=>{savePending(localStorage,readPlaidCache(localStorage),{itemId:link.itemId});setLeft(true);};
 return <Modal className="plaid-safari" open={!!url} onCancel={close} centered width={360} footer={null} destroyOnHidden title={t('去 Safari 连接银行')}>
  <Flex className="plaid-safari-steps" align="center" justify="center" gap={14} aria-hidden="true">
   <span className="plaid-safari-icon"><CompassOutlined/></span><RightOutlined/><img src="/cardybara.svg" alt="" width={56} height={56}/>
  </Flex>
  <Typography.Paragraph className="plaid-safari-text">{t('连好后回到主屏幕，再点开卡疲扒拉，新卡会自动出现。')}</Typography.Paragraph>
  <Button className="plaid-safari-go" type="primary" size="large" block href={url?safariLink(url):undefined} onClick={go}>{left?t('再次打开 Safari'):t('打开 Safari')}</Button>
  {left&&<Button className="plaid-safari-here" type="link" block onClick={()=>{const here=url;close();location.assign(here);}}>{t('Safari 没有打开？在这里继续')}</Button>}
 </Modal>;
}
