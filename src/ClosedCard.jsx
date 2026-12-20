import React,{useEffect} from 'react';
import {Alert,Button,Checkbox,Form,Input,Modal,Typography} from 'antd';
import {t,useI18n} from './i18n';
import {useBackLayer} from './backLayer.js';
import {closePatch,localToday} from './closedCardForm.js';
const {Paragraph}=Typography;

/** "已销卡 · 2026-03-04", or without a day when the user does not remember it. */
export const closedText=card=>card?.closed?.on?t('已销卡 · {0}',[card.closed.on]):t('已销卡 · 日期不记得');
/** The three states of a card that is not in the totals, one line each, with no overlap (#1217). */
export const stateLines=()=>[t('隐藏：卡还在钱包里，银行照常读取，只是总览和助手当作你没有持有它。'),t('已销卡：账户已经关闭，记录和日期保留，可以随时恢复。'),t('移除：卡和它的本机读数一起删除，银行页面也不会再把它加回来。')];

/** The small form behind "标记为已销卡…": closing day (today by default, or not remembered), and the opening and bonus days if still empty. */
export function CloseCardModal({card,open,onCancel,onSave}){
 useI18n();const [form]=Form.useForm(),unknown=Form.useWatch('unknown',form),max=localToday();
 useBackLayer(!!open,onCancel);
 useEffect(()=>{if(open&&card)form.setFieldsValue({closedOn:max,unknown:false,openedOn:card.openedOn||'',bonusOn:card.bonusOn||''});},[open,card?.id]);
 const submit=async()=>{let v;try{v=await form.validateFields()}catch{return;}onSave(card,closePatch(card,v));};
 return <Modal className="close-card-modal" title={t('标记为已销卡')} open={open} onCancel={onCancel} onOk={submit} okText={t('标记为已销卡')} cancelText={t('取消')} destroyOnHidden>
  <Paragraph type="secondary">{t('已销卡：账户已经关闭，记录和日期保留，可以随时恢复。')}</Paragraph>
  <Form form={form} layout="vertical">
   <Form.Item name="closedOn" label={t('销卡日期')} rules={[{required:!unknown,message:t('请填写销卡日期，或选择“不记得”。')}]}><Input type="date" max={max} disabled={!!unknown}/></Form.Item>
   <Form.Item name="unknown" valuePropName="checked"><Checkbox>{t('不记得')}</Checkbox></Form.Item>
   {!card?.openedOn&&<Form.Item name="openedOn" label={t('开卡日期')} extra={t('不知道可以留空。')}><Input type="date" max={max}/></Form.Item>}
   {!card?.bonusOn&&<Form.Item name="bonusOn" label={t('开卡奖励入账日')}><Input type="date" max={max}/></Form.Item>}
  </Form>
 </Modal>;
}

/** Top of a closed card's drawer. */
export function ClosedNotice({card,onReopen}){
 useI18n();
 return <Alert className="closed-card-notice" style={{marginBottom:12}} type="info" showIcon title={closedText(card)} description={t('已销卡：账户已经关闭，记录和日期保留，可以随时恢复。')} action={<Button size="small" onClick={()=>onReopen(card)}>{t('恢复为持有')}</Button>}/>;
}
