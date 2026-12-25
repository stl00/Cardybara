import React,{useEffect,useRef,useState} from 'react';
import {Button,Modal} from 'antd';
import {t,useI18n} from './i18n';
import {useBackLayer} from './backLayer.js';
import {installCoach} from './installCoach.js';
import {startInstallPrompt} from './installPrompt.js';
import LanguageButton from './LanguageButton.jsx';

const line={fill:'none',stroke:'currentColor',strokeWidth:2,strokeLinecap:'round',strokeLinejoin:'round'};
// The buttons as the browsers draw them, so the user looks for a shape instead of reading.
const ICONS={
 share:<svg viewBox="0 0 24 24" {...line}><path d="M12 15V3m-4 4 4-4 4 4M8 10H5v11h14V10h-3"/></svg>,
 more:<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>,
 menu:<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>,
 bars:<svg viewBox="0 0 24 24" {...line}><path d="M4 6h16M4 12h16M4 18h16"/></svg>,
 lines:<svg viewBox="0 0 24 24" {...line}><path d="M4 6h16M4 12h16M4 18h10"/></svg>,
 expand:<svg viewBox="0 0 24 24" {...line}><path d="m5 9 7 7 7-7"/></svg>,
 add:<svg viewBox="0 0 24 24" {...line}><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8m-4-4h8"/></svg>,
 browser:<svg viewBox="0 0 24 24" {...line}><circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z"/></svg>
};
const label=step=>step==='share'?t('分享'):step==='add'?t('添加到主屏幕'):step==='browser'?t('在浏览器中打开'):step==='expand'?t('展开更多选项'):t('点这个按钮');

// #1464: "add to the Home Screen" as pictures and one big arrow at the browser button to tap. With the browser's own install
// prompt (Android) there is nothing to look for: one button does it.
export default function InstallCoach({open,onClose,coach=installCoach(),installPrompt}){
 useI18n();useBackLayer(open&&!!coach,onClose);
 const [prompt]=useState(()=>installPrompt||startInstallPrompt()),[,tick]=useState(0),[asking,setAsking]=useState(false),title=useRef(null);
 useEffect(()=>prompt.subscribe(()=>tick(n=>n+1)),[prompt]);
 if(!coach)return null;
 const direct=coach.kind==='android'&&(asking||prompt.canInstall());
 const arrow=direct?'none':coach.arrow;
 const install=async()=>{setAsking(true);const answer=await prompt.install();setAsking(false);if(answer==='accepted')onClose();};
 return <Modal className="install-coach-modal" open={open} onCancel={onClose} footer={null} closable={false} width="100vw" zIndex={1020} transitionName="" maskTransitionName="" destroyOnHidden afterOpenChange={shown=>shown&&title.current?.focus()} modalRender={node=><div role="dialog" aria-modal="true" aria-label={t('添加到主屏幕')}>{node}</div>}><div className={'install-coach arrow-'+arrow+(!direct&&coach.steps.length>3?' many':'')}>
  <LanguageButton className="install-coach-language"/>
  <img className="install-coach-logo" src="/cardybara.svg" alt="" width={84} height={84}/>
  <h2 ref={title} tabIndex={-1}>{coach.kind==='in-app'?t('先用浏览器打开'):t('把卡疲扒拉放到主屏幕')}</h2>
  {direct?<Button className="install-coach-go" type="primary" size="large" loading={asking} onClick={install}>{t('安装应用')}</Button>
   :<ol className="install-coach-steps">{coach.steps.map((s,i)=><li key={s}><b>{i+1}</b><span className="install-coach-icon" aria-hidden="true">{ICONS[s]}</span><span>{label(s)}</span></li>)}</ol>}
  <Button className="install-coach-skip" type="text" size="large" onClick={onClose}>{t('先不用')}</Button>
  {arrow!=='none'&&<svg className="install-coach-arrow" viewBox="0 0 64 96" aria-hidden="true"><path d="M32 4v80M6 58l26 30 26-30" fill="none" stroke="currentColor" strokeWidth="11" strokeLinecap="round" strokeLinejoin="round"/></svg>}
 </div></Modal>;
}
