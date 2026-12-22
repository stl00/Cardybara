// The sentence a credit row shows about a Bilt-style switch (#1183); the logic is in feeDate.js.
/** The sentence for a row's details, in the wallet language through `t`. */
export function switchText(info,t){
 if(!info)return '';
 if(info.never)return t('本项只适用于 {0} 之前开户的账户，不适用于这张卡。',[info.date]);
 if(info.side==='after')return t('本项从 {0} 或之后的第一个开卡周年日起适用；{0} 或之后开户的账户从开户起适用。周年日按年费日期估算，发卡行从首个账期的第一天算起。按未作 Legacy Election 计算。',[info.date]);
 return info.anniversary?t('本项在 {0} 或之后的第一个开卡周年日（{1}）结束，未用部分当天失效，之后改用新规则。周年日按年费日期估算，发卡行从首个账期的第一天算起。按未作 Legacy Election 计算。',[info.date,info.anniversary]):t('本项在 {0} 或之后的第一个开卡周年日结束，未用部分当天失效。请设置年费日期，才能知道是哪一天。按未作 Legacy Election 计算。',[info.date]);
}
