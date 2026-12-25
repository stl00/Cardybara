import React,{useState} from 'react';
import {Button,Dropdown} from 'antd';
import GlobalOutlined from '@ant-design/icons/es/icons/GlobalOutlined';
import {t,useI18n} from './i18n';
import {useBackLayer} from './backLayer.js';

export const LANGUAGE_OPTIONS=[{value:'zh-CN',label:'简体中文',short:'简'},{value:'zh-TW',label:'繁體中文',short:'繁'},{value:'en-US',label:'English',short:'EN'}];
// #1465: the phone's language switch, in the header where someone who cannot read the page still finds it.
export default function LanguageButton({className=''}){
 const {language,setLanguage}=useI18n(),now=LANGUAGE_OPTIONS.find(o=>o.value===language),[open,setOpen]=useState(false);
 useBackLayer(open,()=>setOpen(false));
 return <Dropdown open={open} onOpenChange={setOpen} trigger={['click']} placement="bottomRight" menu={{className:'language-menu',selectable:true,selectedKeys:[language],items:LANGUAGE_OPTIONS.map(o=>({key:o.value,label:<span lang={o.value} data-language={o.value}>{o.label}</span>})),onClick:({key})=>{setOpen(false);setLanguage(key);}}}>
  <Button className={('language-button '+className).trim()} type="text" icon={<GlobalOutlined/>} aria-label={t('界面语言')+' · '+now?.label}>{now?.short}</Button>
 </Dropdown>;
}
