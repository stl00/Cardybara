import React,{useEffect,useRef,useState} from 'react';
import {Avatar,Button,Drawer,Modal,Popover} from 'antd';
import {t,useI18n} from './i18n';
import AccountSettings from './AccountSettings.jsx';
import {useBackLayer} from './backLayer.js';
import {ACCOUNT_CHANGE_EVENT,OPEN_ACCOUNT_EVENT,SYNC_CHANGE_EVENT,SYNC_STATUS_EVENT,readAccount,syncIsOn} from './accountClient.js';

// The header's account entry (#500): a plain Sign in button when signed out (never a badge or a prompt), an avatar with a
// sync dot when signed in. The panel is the same AccountSettings flow as Settings, in a bottom sheet on phones and a
// modal (signed out) or popover (signed in) on desktop.
const noStore={getItem:()=>null,setItem:()=>{},removeItem:()=>{}};
const store=()=>typeof localStorage==='undefined'?noStore:localStorage;
const DOT={synced:'synced',syncing:'syncing',offline:'offline',error:'error',signed_out:'error',newer:'error',too_large:'error',invalid_document:'error'};

export default function AccountEntry({gateway,phone,onSettings}){
 useI18n();
 const [account,setAccount]=useState(()=>readAccount(store()));
 const [on,setOn]=useState(()=>syncIsOn(store()));
 const [status,setStatus]=useState(null);
 const [open,setOpen]=useState(false);
 const was=useRef(!!account);
 useBackLayer(open,()=>setOpen(false));
 useEffect(()=>{
  // Signing in or out closes whatever is open, so nothing reopens by itself as the other branch (no nagging).
  const a=()=>{const next=readAccount(store());if(!!next!==was.current){was.current=!!next;setOpen(false);}setAccount(next);setOn(syncIsOn(store()));};
  const o=()=>{setOn(syncIsOn(store()));setStatus(null);};
  const s=e=>setStatus(e.detail);
  const openSheet=()=>{if(!readAccount(store()))setOpen(true);};
  window.addEventListener(OPEN_ACCOUNT_EVENT,openSheet);
  window.addEventListener(ACCOUNT_CHANGE_EVENT,a);window.addEventListener(SYNC_CHANGE_EVENT,o);window.addEventListener(SYNC_STATUS_EVENT,s);
  return()=>{window.removeEventListener(OPEN_ACCOUNT_EVENT,openSheet);window.removeEventListener(ACCOUNT_CHANGE_EVENT,a);window.removeEventListener(SYNC_CHANGE_EVENT,o);window.removeEventListener(SYNC_STATUS_EVENT,s);};
 },[]);
 const panel=<AccountSettings gateway={gateway} variant="sheet" onSettings={()=>{setOpen(false);onSettings?.();}}/>;
 const sheet=<Drawer rootClassName="account-drawer" placement="bottom" size="auto" open={open} onClose={()=>setOpen(false)} destroyOnHidden title={null} closable={false} aria-label={account?t('账号'):t('登录卡疲扒拉')}><div className="more-handle" aria-hidden="true"/>{panel}</Drawer>;
 if(!account)return <>
  <Button className="account-entry" onClick={()=>setOpen(true)}>{t('登录')}</Button>
  {phone?sheet:<Modal className="account-modal" open={open} onCancel={()=>setOpen(false)} footer={null} width={400} destroyOnHidden modalRender={node=><div role="dialog" aria-label={t('登录卡疲扒拉')}>{node}</div>}>{panel}</Modal>}
 </>;
 const dot=on?DOT[status]||'syncing':null;
 const email=account.email||'';
 const avatar=<button type="button" className="account-entry account-avatar" data-sync={dot||'off'} aria-haspopup="dialog" aria-expanded={open} aria-label={t('账号')+(email?' · '+email:'')} onClick={phone?()=>setOpen(true):undefined}>
  <Avatar size={32}>{(email.trim()[0]||'?').toUpperCase()}</Avatar>{dot&&<span className={'sync-dot sync-dot-'+dot} aria-hidden="true"/>}
 </button>;
 if(phone)return <>{avatar}{sheet}</>;
 return <Popover trigger="click" placement="bottomRight" open={open} onOpenChange={setOpen} destroyOnHidden content={<div className="account-popover">{panel}</div>}>{avatar}</Popover>;
}
