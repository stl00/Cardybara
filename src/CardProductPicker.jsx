import React,{useEffect,useMemo,useState} from 'react';
import {App,Button,Flex,Tag,Typography} from 'antd';
import ProductPickerPanel from './ProductPickerPanel.jsx';
import {t,useI18n} from './i18n';
import {cardProducts,matchCardProduct} from './productCatalog';
import {productDisplayName} from './cardName';
import {CARD_PRODUCT_KEY,readCardProductChoices,withCardProductChoice} from './cardProductChoice';
import {AUTO_SUGGEST_KEY,SUGGESTION_KEY,needsSuggestion,readSuggestions,requestSuggestion,suggestInExtension,suggestionFor,suggestionKey,withSuggestion} from './productSuggestion';
import {isModelReady,completeJSON} from '../extension-next/model-client.js';
import platform from './platform';
import {writeStored} from './walletStorage.js';
const {Text,Paragraph}=Typography;
export const CARD_PRODUCTS_CHANGE='cardybara-card-products-change';
const CHANGE=CARD_PRODUCTS_CHANGE;
export function loadCardProductChoices(){try{return readCardProductChoices(localStorage)}catch{return []}}
export function saveCardProductChoices(choices){if(!writeStored(CARD_PRODUCT_KEY,choices))return false;window.dispatchEvent(new Event(CHANGE));return true;}
const SUGGESTED='cardybara-product-suggestions-change',SUGGEST_PER_LOAD=10;
export function loadSuggestions(){try{return readSuggestions(localStorage)}catch{return []}}
export function useSuggestions(){
 const [rows,setRows]=useState(loadSuggestions);
 useEffect(()=>{const load=()=>setRows(loadSuggestions());window.addEventListener(SUGGESTED,load);window.addEventListener('storage',load);return()=>{window.removeEventListener(SUGGESTED,load);window.removeEventListener('storage',load)}},[]);
 return rows;
}
// Which model can suggest a product: the extension's own (the platform with an `assistant`, the owner's key), or the local
// debugging service beside `npm run dev` (`localService`). The web wallet has neither, so it asks nothing (#1117: a card the
// connector read must not make the PWA probe a local service that is not there).
const extensionModel=()=>!!platform.assistant;
async function modelReady(){
 if(extensionModel())return isModelReady();
 if(!platform.localService)return false;
 const r=await fetch('/api/parser/status',{signal:AbortSignal.timeout(2500)});return r.ok&&(await r.json()).configured===true;
}
/** Asks the user's own model about unrecognised cards, one at a time. Without a configured model it does nothing. */
// The extension calls the provider with the owner's key; the source wallet asks the local server.
const suggest=card=>extensionModel()?suggestInExtension(card,{completeJSON}):requestSuggestion('',card);
const saveSuggestion=(card,productId)=>{localStorage.setItem(SUGGESTION_KEY,JSON.stringify(withSuggestion(loadSuggestions(),card,productId)));window.dispatchEvent(new Event(SUGGESTED));};
export function autoSuggestOn(){try{return localStorage.getItem(AUTO_SUGGEST_KEY)==='on'}catch{return false}}
export function setAutoSuggest(on){localStorage.setItem(AUTO_SUGGEST_KEY,on?'on':'off');window.dispatchEvent(new Event(SUGGESTED));}
export function useModelReady(){const [ready,setReady]=useState(false);useEffect(()=>{let alive=true;modelReady().then(r=>{if(alive)setReady(!!r)},()=>{});return()=>{alive=false}},[]);return ready;}
/**
 * Off unless the user turns on automatic suggestions in Settings: sending card names to a cloud model
 * is its own consent. Otherwise a suggestion is asked for only from a card's own button.
 */
export function ProductSuggestionRunner({cards}){
 const key=cards.map(c=>[c.id,c.bank,c.region,c.name,c.plaid?.accountName,c.productChosen?1:0].join('|')).join('\n')+(autoSuggestOn()?'|on':'');
 useEffect(()=>{
  let alive=true;
  (async()=>{
   if(!autoSuggestOn())return;
   const waiting=cards.filter(c=>needsSuggestion(c,loadSuggestions())).slice(0,SUGGEST_PER_LOAD);
   if(!waiting.length)return;
   try{if(!await modelReady())return;}catch{return;}
   for(const card of waiting){
    if(!alive)return;
    if(!needsSuggestion(card,loadSuggestions()))continue;
    // A finished answer is kept even if the page moved on. A failed request is not cached and ends this run.
    let productId;try{productId=await suggest(card);}catch{return;}
    try{saveSuggestion(card,productId)}catch{return;}
   }
  })();
  return()=>{alive=false};
 },[key]); // Saved answers must not restart the run, or the per-load limit would never apply.
 return null;
}
export function useCardProductChoices(){
 const [choices,setChoices]=useState(loadCardProductChoices);
 useEffect(()=>{const load=()=>setChoices(loadCardProductChoices());window.addEventListener(CHANGE,load);window.addEventListener('storage',load);return()=>{window.removeEventListener(CHANGE,load);window.removeEventListener('storage',load)}},[]);
 return choices;
}
/** What is known about a card's type: the user's choice, else recognition judged on the card as read. */
export function cardTypeState(card){
 const auto=matchCardProduct({...card,name:card.pageName??card.name,productId:undefined}),chosen=card.productChosen?cardProducts.find(p=>p.id===card.productId)||null:null;
 return {auto,chosen,product:chosen||auto.product};
}
/**
 * In card details: what the wallet recognised, and a way to pick the card type when it could not tell. `ask` (a card just
 * added through Plaid, #677) opens the picker at once with "keep as is"; `onAnswered` is told when the user chose or kept.
 */
export default function CardProductPicker({card,ask:askNow=false,onAnswered}){
 const {language}=useI18n(),{message}=App.useApp(),suggestions=useSuggestions(),label=p=>productDisplayName(p.id,language)||p.name;
 const {auto,chosen}=cardTypeState(card);
 const scoped=useMemo(()=>cardProducts.filter(p=>p.bank===card.bank&&p.region===card.region),[card.bank,card.region]);
 // An issuer the wallet does not know has no products of its own: offer the whole catalogue of its region instead (#678).
 const other=!!card.genericBank&&!scoped.length,pool=useMemo(()=>other?cardProducts.filter(p=>p.region===card.region):scoped,[other,scoped,card.region]);
 const otherTitle=other?t('{0} 的其他卡',[card.bank]):null;
 const suggested=chosen||auto.status==='matched'?null:suggestionFor(card,suggestions);
 const ready=useModelReady(),[asking,setAsking]=useState(false),askable=!suggested&&!chosen&&auto.status!=='matched'&&ready&&needsSuggestion(card,suggestions);
 const ask=async()=>{setAsking(true);try{saveSuggestion(card,await suggest(card));}catch{message.error(t('AI 暂时无法给出建议，请稍后再试。'))}finally{setAsking(false)}};
 const answeredNone=!suggested&&!chosen&&auto.status!=='matched'&&suggestions.some(r=>r.key===suggestionKey(card)&&r.productId===null);
 // Asking after a link lists the names that nearly matched, then the AI suggestion.
 const first=new Set(askNow?[...auto.candidates,...(suggested?[suggested.id]:[])]:[...(suggested?[suggested.id]:[]),...auto.candidates]);
 const [editing,setEditing]=useState(askNow&&scoped.length>0);
 const save=productId=>{try{if(!saveCardProductChoices(withCardProductChoice(loadCardProductChoices(),card,productId)))return;setEditing(false);message.success(productId?t('已设定卡种。'):t('已改回自动识别。'));if(productId)onAnswered?.();}catch{message.error(t('保存失败，刚才的设置没有生效。'))}};
 const status=chosen?<><Tag color="processing">{t('你选择的卡种')}</Tag><Text>{label(chosen)}</Text></>:auto.status==='matched'?<><Tag color="success">{t('已自动识别')}</Tag><Text>{label(auto.product)}</Text></>:auto.candidates.length>1?<Tag color="warning">{t('有 {0} 个可能的卡种，无法确定',[auto.candidates.length])}</Tag>:<Tag>{t('未能识别卡种')}</Tag>;
 const product=chosen||auto.product,showPicker=!product&&!suggested&&pool.length>0;
 // The AI suggestion and the names that nearly matched come first in the panel, tagged.
 const badges=Object.fromEntries([...first].map(id=>[id,<Tag key="b" color={id===suggested?.id?'purple':'default'}>{id===suggested?.id?t('AI 建议'):t('可能')}</Tag>]));
 // For an unknown issuer, keeping Plaid's name also drops an earlier choice.
 const keep=other?()=>{if(chosen)save(null);setEditing(false);onAnswered?.()}:askNow?()=>{setEditing(false);onAnswered?.()}:undefined;
 return <div className="card-product-picker">
  {card.pageName&&card.pageName!==card.name&&<Paragraph type="secondary" style={{margin:'0 0 6px',fontSize:12}}>{t('银行页面显示：{0}',[card.pageName])}</Paragraph>}
  <Flex align="center" gap={8} wrap><Text type="secondary">{t('卡种')}</Text>{status}{product&&!product.art&&<Text type="secondary">{t('这个卡种暂时没有卡面图片。')}</Text>}</Flex>
  {suggested&&!editing&&<div className="card-product-suggestion">
   <Flex align="center" gap={8} wrap><Tag color="purple">{t('AI 建议')}</Tag><Text>{label(suggested)}</Text>{!suggested.art&&<Text type="secondary">· {t('无卡面')}</Text>}</Flex>
   <Paragraph type="secondary" style={{margin:'4px 0',fontSize:12}}>{t('由 AI 服务根据卡名推测，确认前不当作已识别。')}</Paragraph>
   <Flex gap={8} wrap><Button size="small" type="primary" onClick={()=>save(suggested.id)}>{t('确认是这个卡种')}</Button><Button size="small" onClick={()=>setEditing(true)}>{t('改选卡种')}</Button></Flex>
  </div>}
  <Flex gap={8} wrap align="center" style={{marginTop:showPicker?8:4}}>
   {showPicker?<Button size="small" type="primary" ghost className="card-product-choose" style={{height:'auto',whiteSpace:'normal'}} onClick={()=>setEditing(true)}>{otherTitle||t('选择这张卡的卡种')}</Button>:!suggested&&<Button size="small" type="link" className="card-product-choose" style={{paddingInline:0}} onClick={()=>setEditing(true)}>{t('改选卡种')}</Button>}
   {chosen&&<Button size="small" type="link" onClick={()=>save(null)}>{t('改回自动识别')}</Button>}
  </Flex>
  <ProductPickerPanel open={editing} onClose={()=>setEditing(false)} onChoose={save} products={pool} title={otherTitle||t('选择这张卡的卡种')} selectedId={chosen?.id} badges={badges} onKeep={keep} keepLabel={other?t('保留 Plaid 卡名'):undefined}/>
  {askable&&<Flex gap={8} wrap align="center" style={{marginTop:8}}><Button size="small" loading={asking} onClick={ask}>{t('用 AI 推测卡种')}</Button><Text type="secondary" style={{fontSize:12}}>{t('会把银行、地区和卡名（不含尾号）发给 AI 服务。')}</Text></Flex>}
  {answeredNone&&<Paragraph type="secondary" style={{margin:'6px 0 0',fontSize:12}}>{t('AI 也无法确定这张卡的卡种。')}</Paragraph>}
  {!product&&!pool.length&&<Paragraph type="secondary" style={{margin:'6px 0 0'}}>{t('资料库里还没有这家银行的卡种。')}</Paragraph>}
  {showPicker&&<Paragraph type="secondary" style={{margin:'6px 0 0',fontSize:12}}>{t('用来显示卡面和公开福利，不改变读到的金额。像“CREDIT CARD”这样的笼统卡名会换成卡种名。')}</Paragraph>}
 </div>;
}
