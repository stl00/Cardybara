import React from 'react';
import CheckOutlined from '@ant-design/icons/es/icons/CheckOutlined';
import {t} from './i18n';
import {purchaseText} from './ChoiceCard.jsx';
const DONE={choose_card:'比较了你的卡',find_benefits:'查了相关福利',get_card_rules:'核对了年费与转点规则',query_credits:'核对了 Credit',list_cards:'查看了持有的卡',plan_flight:'规划了机票',plan_stay:'规划了住宿',plan_trip:'规划了整趟行程的积分',bilt_housing_points:'计算了房租积分',closed_cards:'查看了已销的卡',find_protections:'查了旅行与购物保障',convert_points:'核算了转点',points_accounts:'查看了积分余额'};
const doneText=({name,result})=>result?.type==='choice'?t('比较了 {0} 张卡：{1}',[result.compared,purchaseText(result.purchase)]):DONE[name]?t(DONE[name]):null;
/** What was looked up and what is happening now (#1645). `label` gives the words for the current step. */
export default function ChatSteps({steps,label}){
 return <ul className="chat-steps">
  {steps.done.map((d,i)=>{const text=doneText(d);return text&&<li key={i} className="chat-step-done"><CheckOutlined aria-hidden="true"/><span>{text}</span></li>;})}
  <li className="chat-step-now"><span className="chat-live-dot" aria-hidden="true"/><span>{label(steps.now)}</span></li>
 </ul>;
}
