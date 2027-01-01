import React,{useEffect,useState} from 'react';
import {Typography} from 'antd';
import PictureOutlined from '@ant-design/icons/es/icons/PictureOutlined';
import {t,useI18n} from './i18n';
import {BankIdentity} from './Identity';
import {cardPresentation} from './productCatalog';
import {suggestionFor} from './productSuggestion';
import {useSuggestions} from './CardProductPicker.jsx';
const hint=(match,suggested)=>match.status==='matched'?'卡面待补全':suggested?'有 AI 建议的卡种，打开卡片确认':'未识别卡种，打开卡片可选择';
const pct=n=>`${n*100}%`;
/**
 * A product's own art file, cut to its crop when the issuer image holds more than the card. The crop has no size of its
 * own: the stylesheet gives it a height with `--art-height`, next to the frame's, so the two cannot drift apart.
 */
export function ArtImage({art,alt,onError,loading='lazy'}){
 const crop=art.crop;
 return crop?<span className="art-crop" style={{display:'block',aspectRatio:`${crop.width} / ${crop.height}`}}><img src={`/assets/${art.file}`} alt={alt} loading={loading} onError={onError} style={{position:'absolute',maxWidth:'none',width:pct(crop.canvasWidth/crop.width),height:pct(crop.canvasHeight/crop.height),left:pct(-crop.x/crop.width),top:pct(-crop.y/crop.height),objectFit:'fill',filter:'none',transform:'none'}}/></span>:<img src={`/assets/${art.file}`} alt={alt} loading={loading} onError={onError}/>;
}
export default function CardArt({card,large=false}){
 useI18n();const suggestions=useSuggestions(),{art,match}=cardPresentation(card),[broken,setBroken]=useState(false);useEffect(()=>setBroken(false),[art?.file]);
 return <div className={`card-art ${large?'large':''}`}>{art?.file&&!broken?<ArtImage art={art} alt={t('{0} 产品卡面',[card.name])} onError={()=>setBroken(true)}/>:<div className="missing-art"><PictureOutlined/><span>{broken?t('图片暂时无法加载'):t(hint(match,match.status!=='matched'&&suggestionFor(card,suggestions)))}</span><Typography.Text type="secondary"><BankIdentity bank={card.bank}/></Typography.Text></div>}</div>;
}
