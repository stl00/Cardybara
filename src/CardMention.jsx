import React,{useState} from 'react';
import {Dropdown} from 'antd';
import CreditCardOutlined from '@ant-design/icons/es/icons/CreditCardOutlined';
import {ArtImage} from './CardArt.jsx';
import {cardPresentation} from './productCatalog';
import {cardHash} from './cardRoute.js';
import {t} from './i18n';

/** A card's art at the height of a line of text; an outline when the card has none. Decorative: the name is beside it. */
export function CardThumb({card}){
 const {art}=cardPresentation(card),[broken,setBroken]=useState(false);
 return <span className="card-thumb" aria-hidden="true">{art?.file&&!broken?<ArtImage art={art} alt="" onError={()=>setBroken(true)}/>:<CreditCardOutlined/>}</span>;
}
/** One of the user's cards named in an answer: its art, its name, and a tap opens it over the chat. */
export default function CardMention({cards,onOpen,children}){
 const [first]=cards,several=cards.length>1;
 const open=card=>e=>{if(e.metaKey||e.ctrlKey)return;e.preventDefault();onOpen(card);};
 const link=<a className="card-mention" href={cardHash(first.id)} aria-haspopup={several?'menu':'dialog'} onClick={several?e=>e.preventDefault():open(first)}><span className="card-mention-start"><CardThumb card={first}/>{'\u2060'}</span>{children}</a>;
 if(!several)return link;
 // The name fits more than one held card, so the user says which instead of the app guessing.
 return <Dropdown trigger={['click']} menu={{items:cards.map(c=>({key:c.id,icon:<CardThumb card={c}/>,label:[c.name,c.region,c.tail&&t('尾号 {0}',[c.tail])].filter(Boolean).join(' · ')})),onClick:({key})=>onOpen(cards.find(c=>c.id===key))}}>{link}</Dropdown>;
}
