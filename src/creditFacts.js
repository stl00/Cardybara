// What a benefit row says besides its amount (#1246): cycle, how it unlocks, where it is used, minimum nights.
// Parts are zh-CN source text with arguments, translated by the caller; a fact the data does not state is left out.
import taxonomy from './data/knowledge/taxonomy.json' with {type:'json'};
import {cycleLabel} from './creditCycle.js';
import {currencySymbol} from './currency.js';
export const FORM_LABELS={
 'statement-credit':'账单抵扣','wallet-credit':'账户余额发放','checkout-discount':'结账立减','percent-discount':'折扣优惠',
 'bogo':'买一送一','certificate':'兑换凭证','elite-status':'精英会籍','subscription':'订阅会员','access':'使用次数或资格',
 'fee-waiver':'年费减免','fee-refund':'费用返还','earning-boost':'额外奖励','redemption-discount':'兑换优惠',
 'cash-bonus':'现金奖励','protection':'保险保障','service':'服务权益','account-feature':'账户功能'
};
export const UNLOCK_LABELS={
 'automatic':'自动生效','enrollment':'需登记','link-card':'需绑定卡片','activation-each-period':'每期需激活',
 'spend-threshold':'消费达标后解锁','renewal':'续卡后发放','booking-channel':'须经指定渠道预订','relationship':'需账户关系'
};
export const CHANNEL_LABELS={
 'amex-fhr':'Amex Travel FHR','amex-thc':'Amex Travel THC','amex-travel':'Amex Travel','chase-the-edit':'Chase The Edit',
 'chase-travel':'Chase Travel','front-desk':'酒店前台','issuer-app-booking':'发卡行 App 预订','direct':'直接向商户'
};
/** What the user must pick for a credit (#1248); the wallet never guesses the pick. */
export const CHOICE_TEXT={
 airline:'取决于你选定的航空公司',merchant:'取决于你选定的商户',category:'取决于你选定的类别',unknown:'取决于你的选择'
};
export const choiceText=(row,tr)=>row.requiresChoice?tr(CHOICE_TEXT[row.requiresChoice.what]||CHOICE_TEXT.unknown):null;
export const OTHER_SCENARIO='其他';
const SCENARIOS=taxonomy.scenarios;
export const scenarioLabel=id=>SCENARIOS.find(s=>s.id===id)?.label||OTHER_SCENARIO;
/**
 * Items ({scenario}) grouped by scenario; order inside a group is kept. Groups follow the taxonomy order, or with
 * `firstSeen` the items' own order, so a deadline-sorted list still starts with its most urgent row.
 */
export function groupByScenario(items,{firstSeen=false}={}){
 const known=new Set(SCENARIOS.map(s=>s.id)),of=x=>known.has(x.scenario)?x.scenario:null;
 const order=firstSeen?[...new Set(items.map(of))]:[...SCENARIOS.map(s=>s.id),null];
 return order.map(id=>({id:id||'other',label:scenarioLabel(id),items:items.filter(x=>of(x)===id)})).filter(g=>g.items.length);
}
/** The forms present among items, in the label table's order. */
export const formsOf=items=>Object.keys(FORM_LABELS).filter(f=>items.some(x=>x.form===f));
const cash=(n,c)=>`${currencySymbol(c)} ${n.toLocaleString('en-US')}`.trim();
/** `tr(text,args)` translates one zh-CN source string. */
export function factText(row,tr,{cycle=row.cycle??row.period?.cycle??null}={}){
 const parts=[];
 if(typeof cycle==='string'&&cycleLabel(cycle))parts.push(tr(cycleLabel(cycle)));
 if(row.unlock&&UNLOCK_LABELS[row.unlock])parts.push(tr(UNLOCK_LABELS[row.unlock]));
 if(row.channels?.length)parts.push(tr('渠道：{0}',[row.channels.map(c=>tr(CHANNEL_LABELS[c]||c)).join(' / ')]));
 if(Number.isFinite(row.minimumNights))parts.push(tr('至少入住 {0} 晚',[row.minimumNights]));
 if(row.requiresChoice)parts.push(choiceText(row,tr));
 return parts.join(' · ');
}
/** "Locked until <threshold> in <window>". The window is the rule's own, else its cycle; no number is made up. */
export function lockedText(row,tr,{cycle=row.cycle??null,currency=row.currency}={}){
 const {amount,currency:unit,window}=row.spendUnlock||{},when=window?tr(cycleLabel(window)||window):cycleLabel(cycle)?tr(cycleLabel(cycle)):null;
 if(Number.isFinite(amount))return when?tr('未解锁：周期（{0}）内消费满 {1} 后解锁',[when,cash(amount,unit||currency)]):tr('未解锁：消费满 {0} 后解锁',[cash(amount,unit||currency)]);
 return when?tr('未解锁：周期（{0}）内达到消费门槛后解锁',[when]):tr('未解锁：达到消费门槛后解锁');
}
/** How many uses of a quota row the mark records. */
export const usesUsed=(row,status,mark)=>status==='used'?row.uses:status==='partial'?Math.min(mark?.uses??0,row.uses):0;
