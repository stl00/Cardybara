import React,{useRef,useState} from 'react';
import {App,Input} from 'antd';
import EditOutlined from '@ant-design/icons/es/icons/EditOutlined';
import {t,useI18n} from './i18n';
import {BankMark,RegionFlag} from './Identity';
import {renameCard} from './CardEditor.jsx';

/** The card drawer's title: tapping the name edits it in place; Enter or leaving the field saves, Esc cancels (#678). */
export default function CardNameTitle({card,onManualEdit}){
 useI18n();const {message}=App.useApp(),[draft,setDraft]=useState(null),editing=useRef(false);
 const start=()=>{editing.current=true;setDraft(card.name);};
 const stop=()=>{editing.current=false;setDraft(null);};
 // An empty field keeps the old name. A name that cannot be stored keeps the field open on Enter and is dropped on blur.
 const commit=leaving=>{
  if(!editing.current)return;
  if(!draft.trim())return stop();
  // No success toast: the new name shows in place, and a toast would cover the title.
  try{if(renameCard(card,draft,{onManualEdit})||leaving)stop();}
  catch(e){message.error(t(e.message==='invalid_card_name'?'名称不能超过 100 个字，也不能包含卡号。':'保存失败，刚才的设置没有生效。'));if(leaving)stop();}
 };
 const onKeyDown=e=>{
  // Enter that confirms an input method's candidate is not a save.
  if(e.nativeEvent.isComposing||e.keyCode===229)return;
  if(e.key==='Enter'){e.preventDefault();commit(false);}
  else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();stop();}
 };
 return <span className="bank-identity card-name-title"><BankMark bank={card.bank} size={20}/>
  {draft===null?<button type="button" className="card-name-edit" aria-label={t('修改卡片名称：{0}',[card.name])} onClick={start}><span className="identity-name">{card.name}</span><EditOutlined aria-hidden="true"/></button>
   :<Input className="card-name-input" aria-label={t('显示名称')} autoFocus maxLength={100} value={draft} onFocus={e=>e.target.select()} onChange={e=>setDraft(e.target.value)} onKeyDown={onKeyDown} onBlur={()=>commit(true)}/>}
  <RegionFlag region={card.region}/></span>;
}
