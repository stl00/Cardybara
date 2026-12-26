// The last resort when a model answer about a purchase fails its checks twice: code writes it from the decision.
import {answerLanguage} from './creditAnswer.js';
const WORDS={
 'zh-CN':{unknownType:'卡种未知，没有参与比较：{0}。在钱包里选择卡种后才能比较。',use:'用 {0}。',depends:'这笔没有现金返现的卡可比；积分卡之间要看你给每点的估值。',currency:'你的卡用不同货币结算，要看在哪里、用什么货币付：',none:'没有找到能比较的卡。',value:'按记录的规则约得 {0} {1}。',rate:'{0}% 返现（没有可比金额，只比较比例）。',valuedRate:'{0}，{1} 倍积分约合消费的 {2}%（没有可比金额，只比较比例）。',valuedMile:'{0}，每 {1} 港币 1 里约合消费的 {2}%（没有可比金额，只比较比例）。',stated:'按你说的每{1} {0} 分',user:'按你设定的每{1} {0} 分',default:'按默认市场估值每{1} {0} 分（{2}，可在设置里改）',point:'点',mileUnit:'里',valuedAt:'{0}：{1}。',worth:'约值 {0} {1}',holds:'只要每点估值不低于 {0} 分，结论不变。',conditional:'这是有条件的结果：商户编码、剩余上限和登记状态都未确认。',confirmed:'规则没有附加条件，但实际入账仍以银行为准。',points:'积分方案',nonCash:'{0}% 以 {1} 计，不是现金返现',over:'你给每点估值超过 {0} {1}分时，这张卡更划算',rate2:'每单位消费 {0}',mile:'每 {0} 港币 1 里',foreign:'这张卡的外币手续费没有记录，不代表没有。',noFee:'发卡行公布这张卡不收外币手续费。',fee:'这张卡的外币手续费为 {0}%。',net:'扣除后约为消费的 {0}%。',feeMaybe:'这张卡的外币手续费为 {0}%，按结算货币在境外付款时是否收取未确认。',assumed:'没有给出货币，按当地货币付款估计。',note:'这是根据比较结果自动整理的摘要。'},
 'zh-TW':{unknownType:'卡種未知，沒有參與比較：{0}。在錢包裡選擇卡種後才能比較。',use:'用 {0}。',depends:'這筆沒有現金回饋的卡可比；積分卡之間要看你給每點的估值。',currency:'你的卡用不同貨幣結算，要看在哪裡、用什麼貨幣付：',none:'沒有找到能比較的卡。',value:'按記錄的規則約得 {0} {1}。',rate:'{0}% 回饋（沒有可比金額，只比較比例）。',valuedRate:'{0}，{1} 倍積分約合消費的 {2}%（沒有可比金額，只比較比例）。',valuedMile:'{0}，每 {1} 港幣 1 里約合消費的 {2}%（沒有可比金額，只比較比例）。',stated:'按你說的每{1} {0} 分',user:'按你設定的每{1} {0} 分',default:'按預設市場估值每{1} {0} 分（{2}，可在設定裡改）',point:'點',mileUnit:'里',valuedAt:'{0}：{1}。',worth:'約值 {0} {1}',holds:'只要每點估值不低於 {0} 分，結論不變。',conditional:'這是有條件的結果：商戶編碼、剩餘上限和登記狀態都未確認。',confirmed:'規則沒有附加條件，但實際入帳仍以銀行為準。',points:'積分方案',nonCash:'{0}% 以 {1} 計，不是現金回饋',over:'你給每點估值超過 {0} {1}分時，這張卡更划算',rate2:'每單位消費 {0}',mile:'每 {0} 港幣 1 里',foreign:'這張卡的外幣手續費沒有記錄，不代表沒有。',noFee:'發卡行公布這張卡不收外幣手續費。',fee:'這張卡的外幣手續費為 {0}%。',net:'扣除後約為消費的 {0}%。',feeMaybe:'這張卡的外幣手續費為 {0}%，按結算貨幣在境外付款時是否收取未確認。',assumed:'沒有給出貨幣，按當地貨幣付款估計。',note:'這是根據比較結果自動整理的摘要。'},
 en:{unknownType:'Not compared, card type unknown: {0}. Choose the card type in the wallet to include it.',use:'Use {0}.',depends:'No cash-back card applies here. Among points cards, it depends on what you value a point at.',currency:'Your cards bill in different currencies, so it depends on where and in which currency you pay:',none:'No card could be compared.',value:'About {0} {1} on the recorded rules.',rate:'{0}% cash back (no comparable amount, so rates are compared).',valuedRate:'{0}, {1}x points are worth about {2}% of spend (no comparable amount, so rates are compared).',valuedMile:'{0}, 1 mile per HKD {1} is worth about {2}% of spend (no comparable amount, so rates are compared).',stated:'at your {0} cents a {1}',user:'at the {0} cents a {1} you set',default:'at the default market valuation of {0} cents a {1} ({2}; you can change it in settings)',point:'point',mileUnit:'mile',valuedAt:'{0} is valued {1}.',worth:'worth about {0} {1}',holds:'The choice holds at any value of {0} cents a point or more.',conditional:'This is conditional: merchant coding, remaining caps and enrollment are not confirmed.',confirmed:'The rule has no added condition, though the bank decides what posts.',points:'Points options',nonCash:'{0}% in {1}, which is not cash back',over:'better once you value a point above {0} {1} cents',rate2:'{0} per unit of spend',mile:'1 mile per HKD {0}',foreign:'Foreign transaction fees are not recorded for this card, which does not mean there are none.',noFee:'The issuer says this card has no foreign transaction fee.',fee:'This card charges a {0}% foreign transaction fee.',net:'After the fee that is about {0}% of spend.',feeMaybe:'This card has a {0}% foreign transaction fee; whether it applies when paying abroad in the billing currency is not confirmed.',assumed:'No currency was given, so payment in the local currency is assumed.',note:'This is an automatic summary of the comparison.'}
};
const HOUSING={
 'zh-CN':{none:'房租或房贷不按卡的日常倍率计算，这里没有可确认的返现或积分。',bilt:'{0}：积分取决于你选的奖励方案和当期账单周期内的日常消费，见这张卡的 housing-points 规则，不给固定倍率。',other:'{0}：房东或贷款服务商是否接受刷卡、手续费多少都未知，不算有返现。'},
 'zh-TW':{none:'房租或房貸不按卡的日常倍率計算，這裡沒有可確認的回饋或積分。',bilt:'{0}：積分取決於你選的獎勵方案和當期帳單週期內的日常消費，見這張卡的 housing-points 規則，不給固定倍率。',other:'{0}：房東或貸款服務商是否接受刷卡、手續費多少都未知，不算有回饋。'},
 en:{none:'Rent or a mortgage is not priced at a card\'s everyday rate, so there is no confirmed reward or points here.',bilt:'{0}: points depend on the rewards option you chose and the everyday spend in the billing cycle; see the card\'s housing-points rule. No fixed rate is given.',other:'{0}: whether the landlord or servicer takes cards, and the fee, are unknown, so no reward is claimed.'}
};
const cap=text=>text.charAt(0).toUpperCase()+text.slice(1);
const fill=(text,...args)=>args.reduce((t,a,i)=>t.replace('{'+i+'}',a),text);
// Whose number a value is (#193): the user's, said or set, or the default market valuation with its source.
const basisText=(w,v,unit)=>fill(w[v.basis]||w.default,v.cents,unit==='HKD-per-mile'||/^miles-/.test(unit||'')?w.mileUnit:w.point,v.source?.name||'');
function feeLine(w,{foreignFee:fee,netPercentAfterForeignFee:net},lang){
 return fee.status==='unknown'?w.foreign:fee.applies==='unconfirmed'?fill(w.feeMaybe,fee.rate):fee.rate===0?w.noFee:[fill(w.fee,fee.rate),net!=null?fill(w.net,net):'',fee.currencyAssumed?w.assumed:''].filter(Boolean).join(lang==='en'?' ':'');
}
export function renderChoiceAnswer(result,question){
 const lang=answerLanguage(question),w=WORDS[lang],lines=[],{choice}=result;
 // A card of unknown type is named as left out, never silently dropped (#703).
 const unmatched=(result.excluded||[]).filter(e=>e.reason==='product-unmatched').map(e=>e.card),left=unmatched.length?fill(w.unknownType,unmatched.join(lang==='en'?', ':'、')):null;
 if(choice.kind==='none'&&choice.reason==='housing-not-priced'){const h=HOUSING[lang];return [h.none,...(result.housing?.cards||[]).map(c=>fill(c.housingRule?h.bilt:h.other,c.card))].join('\n');}
 if(choice.kind==='none')return [w.none,...(left?[left]:[]),w.note].join('\n\n');
 if(choice.kind==='depends-on-currency')return [w.currency,...choice.options.map(o=>`- ${o.currency}: ${o.card||'—'}${o.pointValue?' · '+basisText(w,o.pointValue,o.unit):''}${o.foreignFee?' · '+feeLine(w,o,lang):''}`),'',w.note].join('\n');
 if(choice.kind==='use-card'){
  lines.push(fill(w.use,choice.card));
  const lead=result.rows.find(r=>r.card===choice.card);
  lines.push(cap(choice.basis==='money'?fill(w.value,choice.currency,choice.value):choice.basis==='rate-at-point-value'?fill(lead.earn.unit==='HKD-per-mile'?w.valuedMile:w.valuedRate,basisText(w,lead.pointValue,lead.earn.unit),lead.earn.rate,lead.percentAtPointValue):fill(w.rate,lead.earn.rate)));
  if(choice.basis==='money'&&choice.pointValue){lines.push(fill(w.valuedAt,choice.pointValue.programme,basisText(w,choice.pointValue,lead.earn.unit)));if(choice.holdsAboveCentsPerPoint!=null)lines.push(fill(w.holds,choice.holdsAboveCentsPerPoint));}
  lines.push(choice.certainty==='confirmed'?w.confirmed:w.conditional);
  if(lead.foreignFee)lines.push(feeLine(w,lead,lang));
 }else lines.push(w.depends);
 if(result.pointsAlternatives.length){
  lines.push('','**'+w.points+'**');
  for(const p of result.pointsAlternatives)lines.push(p.nonCash&&!p.pointValue?`- ${p.card}: ${fill(w.nonCash,p.rate,p.rewardCurrency)}`:`- ${p.card}${p.programme?' · '+p.programme:''}: ${p.points!=null?p.points:p.unit==='HKD-per-mile'?fill(w.mile,p.rate):fill(w.rate2,p.rate)}${p.pointValue?' · '+basisText(w,p.pointValue,p.unit)+(p.valueAtPointValue!=null?' '+fill(w.worth,result.purchase.currency||'',p.valueAtPointValue):''):''}${p.breakEvenCentsPerPoint!=null?' ('+fill(w.over,p.breakEvenCentsPerPoint,result.purchase.currency||'')+')':''}`);
 }
 if(left)lines.push('',left);
 lines.push('',w.note);
 return lines.join('\n');
}
