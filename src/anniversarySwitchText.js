// The sentence a credit row shows about a Bilt-style switch (#1183); the logic is in feeDate.js.
/** The sentence for a row's details, in the wallet language through `t`. */
export function switchText(info,t){
 if(!info)return '';
 if(info.side==='after')return t('本项从 {0} 或之后的第一个开卡周年日起适用；{0} 或之后开户的账户从开户起适用。按未作 Legacy Election 计算。',[info.date]);
 return info.anniversary?t('本项只适用到 {0} 或之后的第一个开卡周年日（{1}）；此后改用新规则。按未作 Legacy Election 计算。',[info.date,info.anniversary]):t('本项只适用到 {0} 或之后的第一个开卡周年日；设置年费日期后才能知道是哪一天。按未作 Legacy Election 计算。',[info.date]);
}
