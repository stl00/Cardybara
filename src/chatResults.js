// What an answer shows besides its text (stl00/Cardybara#1644): the comparison a wallet tool worked out on this device.
// Every figure comes from the tool's result, never from the model's words. A result is kept with the turn on this device
// only; nothing here is sent anywhere.
import {choiceView} from './purchaseChoice.js';
import {PURCHASE_CATEGORIES} from './cardDecision.js';
import {toolCardName} from './walletSummary.js';
import {splitCardMentions} from './cardMentions.js';

export const MAX_RESULTS=3;
const MAX_BYTES=12000;
/** The part of a wallet tool's result worth drawing, or null. Only a card choice for now, and only one that names a card. */
export function resultOf(name,result){
 if(name!=='choose_card'||result?.choice?.kind!=='use-card')return null;
 const {category,amount,currency,merchant,channel,portal,country}=result.purchase,view=choiceView(result),short=v=>v?String(v).slice(0,80):null;
 return view.earn?{type:'choice',v:1,purchase:{category,amount:amount??null,currency:currency||null,merchant:short(merchant),channel:channel||null,portal:short(portal),country:short(country)},compared:result.totalRows,view}:null;
}
const about=r=>JSON.stringify([r.type,...['category','amount','currency','merchant','channel','portal','country'].map(k=>r.purchase[k]??null)]).toLowerCase();
/** Adds a result. Asked again about the same purchase, the later result replaces the earlier one in its place. */
export function addResult(list,result){
 const at=list.findIndex(r=>about(r)===about(result));
 return at<0?[...list,result].slice(-MAX_RESULTS):list.map((r,i)=>i===at?result:r);
}
/** The held card a result names: results use the tools' names, the wallet its own. */
export const heldFor=(cards,name,region)=>cards.find(c=>toolCardName(c)===name&&(!region||c.region===region))||null;
// Words that turn an answer away from the card named in the same sentence: "Your Gold cap is used up, so use …", "改用".
const AWAY=/used up|maxed|hit (?:the|its|your) (?:cap|limit)|(?:reached|over|past) (?:the|its|your) (?:cap|limit)|exhausted|\b(?:skip|avoid)\b|instead(?! of)|don['’]?t use|do not use|not use|用完|用尽|用盡|用满|用滿|到上限|达到上限|達到上限|超过上限|超過上限|改用|换用|換用|不要用|别用|別用|不建议|不建議|跳过|跳過|已满|已滿|capped out/i;
// A cap said as a condition ("until the cap is used up") is part of recommending the card.
const CONDITION=/\b(?:if|unless|until|once|as long as|provided|assuming|after|not (?:yet )?(?:reached|used))\b|haven['’]?t|如果|若|假如|除非|只要|前提|直到|还没|還沒|未用|没有用完|沒有用完|之前|之后|之後/i;
/**
 * The results an answer may stand beside. The card an answer recommends is the first held one it names, so a comparison is
 * drawn only when its card comes first ("Reserve rather than Gold" gets no Gold); with several purchases, among the first as
 * many names as there are cards drawn. A name that could mean two held cards says neither, and a sentence that turns away from
 * the card draws nothing. Hiding is the safe error.
 */
export function resultsFor(results,answer,cards,index){
 const drawn=results.map(r=>heldFor(cards,r.view.card,r.view.cardRegion)?.id),named=[...new Set(splitCardMentions(answer,index).filter(p=>p.ids).map(p=>p.ids.length===1?p.ids[0]:null))].slice(0,new Set(drawn).size);
 const firstSaid=id=>answer.split(/(?<=[。！？!?；;])|(?<=\.)\s+|\n/).find(s=>splitCardMentions(s,index).some(p=>p.ids?.includes(id))),away=id=>{const s=firstSaid(id);return AWAY.test(s)&&!CONDITION.test(s);};
 return results.filter((r,i)=>drawn[i]&&named.includes(drawn[i])&&!away(drawn[i]));
}
const text=v=>typeof v==='string',num=v=>typeof v==='number'&&Number.isFinite(v),opt=(ok,v)=>v==null||ok(v),earns=e=>!!e&&num(e.rate)&&text(e.unit);
const valid=r=>{const p=r?.purchase,w=r?.view;return r?.type==='choice'&&r.v===1&&!!p&&PURCHASE_CATEGORIES.includes(p.category)&&opt(num,p.amount)&&['currency','merchant','channel','portal','country'].every(k=>opt(text,p[k]))&&Number.isInteger(r.compared)
 &&w?.kind==='use-card'&&text(w.card)&&opt(text,w.cardRegion)&&earns(w.earn)&&opt(num,w.value)&&opt(num,w.percent)&&['others','points','changes','sources','reasons'].every(k=>Array.isArray(w[k]))
 &&w.others.every(o=>earns(o)&&text(o.card))&&w.changes.every(c=>text(c?.kind))&&w.points.every(x=>text(x?.card))&&w.sources.every(s=>text(s?.title)&&/^https:\/\//.test(s.url))&&JSON.stringify(r).length<=MAX_BYTES;};
/** Results read back from storage. One this build cannot read is dropped; the text of the turn stays. */
export const cleanResults=list=>(Array.isArray(list)?list:[]).filter(r=>{try{return valid(r)}catch{return false}}).slice(0,MAX_RESULTS);

/** What the assistant is doing: finished lookups, and the current step. `now` is a tool's name or a phase. */
export const NO_STEPS={done:[],now:{phase:'connecting'}};
export function nextStep({done,now},{phase,name}){
 // The gateway reports a wallet tool again once it has the result; a step is listed again only with a result of its own.
 const again=now.name&&!now.result&&done.some(d=>d.name===now.name);
 return {done:now.name&&!again?[...done,now]:done,now:name?{name}:{phase}};
}
/** The running tool's result, so its step can say what was compared. */
export const stepResult=({done,now},result)=>({done,now:{...now,result}});
