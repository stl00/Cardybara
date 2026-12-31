import React,{createContext,useContext,useRef,useState} from 'react';
import {Dropdown} from 'antd';
import CreditCardOutlined from '@ant-design/icons/es/icons/CreditCardOutlined';
import {ArtImage} from './CardArt.jsx';
import {RegionLabel} from './Identity.jsx';
import {cardPresentation} from './productCatalog';
import {cardHash} from './cardRoute.js';

/** {cards, onOpen} for the names inside an answer. A context, so a new wallet object re-renders the names instead of remounting them. */
export const CardMentions=createContext(null);
/** A card's art at the height of a line of text; an outline when the card has none. Decorative: the name is beside it. */
function CardThumb({card}){
 const {art}=cardPresentation(card),[broken,setBroken]=useState(false);
 return <span className="card-thumb" aria-hidden="true">{art?.file&&!broken?<ArtImage art={art} alt="" loading="eager" onError={()=>setBroken(true)}/>:<CreditCardOutlined/>}</span>;
}
/** One of the user's cards named in an answer: its art, its name, and a tap opens it over the chat. */
function CardMention({cards,onOpen,children}){
 const [first]=cards,several=cards.length>1,trigger=useRef(null);
 const name=<><span className="card-mention-start"><CardThumb card={first}/>{'\u2060'}</span>{children}</>;
 if(!several)return <a className="card-mention" href={cardHash(first.id)} aria-haspopup="dialog" onClick={e=>{if(e.metaKey||e.ctrlKey)return;e.preventDefault();onOpen(first);}}>{name}</a>;
 // An inline element, not a <button>, so a long name can wrap; no href, because it names no single card.
 const link=<a ref={trigger} className="card-mention" role="button" tabIndex={0} aria-haspopup="menu" onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();e.currentTarget.click();}}}>{name}</a>;
 // The name fits more than one held card, so the user says which instead of the app guessing.
 return <Dropdown trigger={['click']} classNames={{root:'card-mention-menu'}} menu={{items:cards.map(c=>({key:c.id,icon:<CardThumb card={c}/>,label:<><span className="card-mention-name">{c.name}</span><span className="card-mention-which"><RegionLabel region={c.region}/>{c.tail&&<span>•••• {c.tail}</span>}</span></>})),onClick:({key})=>{trigger.current?.focus();onOpen(cards.find(c=>c.id===key));}}}>{link}</Dropdown>;
}
/** The markdown `span` of an answer: a card mention when it carries card ids of the wallet, plain text otherwise. */
export function MentionSpan({children,'data-card-ids':ids}){
 const mentions=useContext(CardMentions),cards=ids&&mentions?JSON.parse(ids).map(id=>mentions.cards.find(c=>c.id===id)).filter(Boolean):[];
 return cards.length?<CardMention cards={cards} onOpen={mentions.onOpen}>{children}</CardMention>:<span>{children}</span>;
}
