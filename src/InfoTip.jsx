import React,{useRef,useState} from 'react';
import {Button,Popover,Tooltip} from 'antd';
import InfoCircleOutlined from '@ant-design/icons/es/icons/InfoCircleOutlined';
import {t,useI18n} from './i18n';

// Quiet UI (#682): explanations and caveats sit behind an ⓘ instead of an always-on paragraph. A pointer that can hover
// gets a Tooltip (it also opens on keyboard focus); touch gets a Popover that opens on tap. The trigger is a plain button,
// not an antd Button: it is not an action, so the density check does not count it as one.
const HOVER='(hover: hover) and (pointer: fine)';
const canHover=()=>typeof matchMedia!=='function'||matchMedia(HOVER).matches;

// `action` ({label,onClick}) is something to do about the caveat (#1033). It must be reachable by keyboard, so it is always
// a click Popover that takes focus when it opens; Escape and Tab hand focus back to the ⓘ (the popup sits at the end of
// the document, so Tab would otherwise leave the row).
function ActionTip({title,label,action}){
 const [open,setOpen]=useState(false);
 const trigger=useRef(null),button=useRef(null);
 const close=()=>{setOpen(false);trigger.current?.focus({preventScroll:true});};
 const onKeyDown=e=>{
  if(e.key!=='Escape'&&e.key!=='Tab')return;
  // A forward Tab is left to run from the ⓘ, on to the next control after it.
  if(e.key==='Escape'||e.shiftKey)e.preventDefault();
  close();
 };
 const content=<div className="info-tip-content" role="dialog" aria-label={label} onKeyDown={onKeyDown}><div>{title}</div><Button ref={button} type="link" className="info-tip-action" style={{paddingInline:0}} onClick={()=>{close();action.onClick();}}>{action.label}</Button></div>;
 return <Popover content={content} trigger="click" open={open} onOpenChange={setOpen} afterOpenChange={shown=>shown&&button.current?.focus({preventScroll:true})}><button ref={trigger} type="button" className="info-tip" aria-label={label} aria-haspopup="dialog" aria-expanded={open} onClick={e=>e.stopPropagation()} onKeyDown={e=>{if(e.key==='Escape'&&open)close();}}><InfoCircleOutlined aria-hidden="true"/></button></Popover>;
}

export default function InfoTip({title,label,hover,action}){
 useI18n();
 const [detected]=useState(canHover);
 if(!title)return null;
 if(action)return <ActionTip title={title} label={label||t('说明')} action={action}/>;
 const trigger=<button type="button" className="info-tip" aria-label={label||t('说明')} onClick={e=>e.stopPropagation()}><InfoCircleOutlined aria-hidden="true"/></button>;
 const content=<div className="info-tip-content">{title}</div>;
 return (hover??detected)?<Tooltip title={content} trigger={['hover','focus']}>{trigger}</Tooltip>:<Popover content={content} trigger="click">{trigger}</Popover>;
}
