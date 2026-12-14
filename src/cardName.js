// What a bank page calls a card is evidence, not a display name. This file turns it into a clean name, and a
// recognised card into its catalogue name in the wallet's language.
import names from './data/card-product-names.json' with {type:'json'};
import {cardProducts} from './productCatalog.js';
const CURRENCY=/\s*[-–—(（]\s*(?:港幣|港币|人民幣|人民币|美元|HKD|CNY|RMB|USD)\s*[)）]?\s*$/iu;
/** Removes the last digits, a currency side, trademark signs and page clutter. Product words stay. */
export function cleanPageName(value){
 // Marks go before NFKC, which would turn ™ and ℠ into the letters "TM" and "SM" glued to the name.
 let s=String(value||'').replace(/[®™℠]/gu,' ').normalize('NFKC');
 s=s.replace(/\((?:tm|r|sm)\)/giu,' ');
 s=s.replace(/\(\s*\.{3}\s*\d{2,5}\s*\)/g,' ').replace(/[•●*·]{2,}\s*\d{2,5}/g,' ').replace(/(?<![\p{L}\p{N}])[xX]{2,}\s*\d{2,5}/gu,' ').replace(/\.{3}\s*\d{4,5}/g,' ');
 s=s.replace(/\b(?:ending(?:\s+in)?|account\s+ending)\s*\d{4,5}\b/giu,' ').replace(/尾[號号]\s*\d{4,5}/gu,' ');
 s=s.replace(/\s*[-–—]\s*\d{4,5}\s*$/u,' ').replace(/\d{9,}/g,' ');
 for(let i=0;i<2;i++)s=s.replace(CURRENCY,' ').replace(/\s+/g,' ').trim();
 return s.replace(/[\s\-–—·•,:;]+$/u,'').replace(/^[\s\-–—·•,:;]+/u,'').trim();
}
const CHINESE={'zh-CN':'zh-TW','zh-TW':'zh-CN'};
/** Catalogue name in the language, falling back as documented in card-product-names.json. */
export function productDisplayName(productId,language='zh-CN'){
 const entry=names.names[productId],product=cardProducts.find(p=>p.id===productId);
 if(!product)return null;
 return entry?.[language]||entry?.[CHINESE[language]]||entry?.['en-US']||product.name;
}
import {matchCardProduct} from './productCatalog.js';
/**
 * A recognised card shows its catalogue name in the wallet's language; anything else shows the cleaned page
 * name. The page name is kept as `pageName`, so matching and suggestions always start from what the bank showed.
 * A name the user typed is theirs: it is never cleaned or replaced.
 */
// Words that name no product: what Plaid or a bank list gives for a card it does not name ("CREDIT CARD", "Visa
// Signature"), plus the issuer itself. A card whose name is only these words carries no name of its own.
const GENERIC=new Set(['credit','card','cards','account','visa','mastercard','master','signature','infinite','world','elite','rewards',
 'chase','amex','american','express','bank','of','america','boa','bofa','citi','citibank','hsbc','sc','standard','chartered','us','u.s.',
 '信用卡','信用咭']);
// Issuers added for #676, removed as whole phrases so a lone "one" or "it" stays a product word ("Discover it").
const ISSUER_PHRASES=/\b(?:capital\s+one|discover|u\.?\s*s\.?\s+bank|us\s+bank|wells\s+fargo|bilt|barclaycard|barclays)\b/gu;
const WORDS=/[^\p{L}\p{N}.]+/u;
/** True when a card's name says nothing beyond "a card from this bank" (or is the `bank tail` fallback name). */
export function genericCardName(card){
 const name=String(card?.name??'').normalize('NFKC').toLowerCase().replace(/[®™℠]/gu,' ');
 const bank=String(card?.bank??'').normalize('NFKC').toLowerCase();
 if(card?.tail&&name.replace(/\s+/g,' ').trim()===`${bank} ${card.tail}`)return true;
 const tail=String(card?.tail??'');
 // The card's own issuer (any bank, including a generic-issuer institution) names no product either (#801). It is
 // removed as a whole phrase, so one of its words on its own ("One Card" at Capital One) still counts.
 const ownWords=bank.split(WORDS).filter(Boolean).map(w=>w.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'));
 let rest=name.replace(ISSUER_PHRASES,' ');
 if(ownWords.length)rest=rest.replace(new RegExp(`(?<![\\p{L}\\p{N}])${ownWords.join('[^\\p{L}\\p{N}]+')}(?![\\p{L}\\p{N}])`,'gu'),' ');
 const words=rest.split(WORDS).filter(Boolean);
 return words.length===0||words.every(w=>GENERIC.has(w)||(tail&&w===tail));
}
export function presentCard(card,language){
 // Not read from a bank page (a manual or Plaid-added card): its name is kept, except that a card type the user chose
 // replaces a name that names no product (#580 follow-up: Plaid calls many cards just "CREDIT CARD").
 if(card.identitySource!=='bank-page'){
  // A manual card paired with Plaid whose name is still Plaid's own and not the user's: Plaid's name is page evidence,
  // so a recognised card shows its catalogue name and Plaid's words stay in pageName (#839).
  const plaidName=card.plaid?.accountName;
  if(plaidName&&card.name===plaidName&&!card.userSet?.includes('name')){
   const {productId:_chosen,...rest}=card;
   const m=matchCardProduct({...rest,name:cleanPageName(card.name)||card.name});
   if(m.status==='matched')return {...card,pageName:card.pageName??card.name,productId:m.product.id,name:productDisplayName(m.product.id,language)};
  }
  if(!card.productChosen||card.userSet?.includes('name')||!genericCardName(card))return card;
  const named=productDisplayName(card.productId,language);
  return named?{...card,pageName:card.pageName??card.name,name:named}:card;
 }
 const pageName=cleanPageName(card.pageName??card.name)||String(card.pageName??card.name??'');
 const m=matchCardProduct({...card,name:pageName});
 // A name the user set on a bank-page card wins over both; the bank's words stay in pageName.
 const own=card.userSet?.includes('name')?card.name:null;
 return m.status==='matched'?{...card,pageName,productId:m.product.id,name:own??productDisplayName(m.product.id,language)}:{...card,pageName,name:own??pageName};
}
