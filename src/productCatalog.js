import catalog from './data/card-products.json' with {type:'json'};
import extra from './data/card-product-aliases.json' with {type:'json'};
import displayNames from './data/card-product-names.json' with {type:'json'};
// Public names in every language are also names a bank page may show.
export const cardProducts=catalog.products.map(p=>{const more=[...(extra.aliases[p.id]||[]),...Object.values(displayNames.names[p.id]||{})].filter(n=>!p.aliases.includes(n)&&n!==p.name);return more.length?{...p,aliases:[...p.aliases,...new Set(more)]}:p;});
export const normalizeProductName=value=>String(value||'').replace(/[®™℠]/g,'').normalize('NFKC').replace(/\(\s*\.{3}\s*\d{4,5}\s*\)/g,'').replace(/[•*]{2,}\s*\d{4,5}/g,'').toLowerCase().replace(/(?<=[\p{L}\p{N}])\+/gu,'plus').replace(/[^\p{L}\p{N}]+/gu,'');
// Words a bank page adds around a product name: the issuer, "the", "card" and "credit card", and Chinese equivalents.
// Product words, networks and tiers stay, so "Gold" never meets "Platinum" and a business card never meets a personal one.
const ISSUER=/\b(?:from\s+)?(?:american\s+express|amex|hsbc|barclays|barclaycard)\b|滙豐|匯豐|汇丰|美國運通|美国运通|渣打/giu,FILLER=/\b(?:the|credit\s+card|card)\b|信用卡|卡$/giu;
// The US issuers' own names (issuerOf in plaidCards.js), set aside only for a card of that bank: "Discover", "Chase" or
// "Bilt" can be a product word of another bank, and "Discover it" still needs its "it ..." words (#800).
const BANK_ISSUER={
 'Chase':/\b(?:(?:from|by)\s+)?chase\b/giu,
 'BOA':/\b(?:(?:from|by)\s+)?(?:bank\s+of\s+america|bofa)\b/giu,
 'Citi US':/\b(?:(?:from|by)\s+)?citi(?:bank)?\b/giu,
 'Capital One':/\b(?:(?:from|by)\s+)?capital\s+one\b/giu,
 'Discover':/\b(?:(?:from|by)\s+)?discover\b/giu,
 'U.S. Bank':/\b(?:(?:from|by)\s+)?u\.?\s?s\.?\s?bank\b/giu,
 'Wells Fargo':/\b(?:(?:from|by)\s+)?wells\s+fargo\b/giu,
 'Bilt':/\b(?:(?:from|by)\s+)?bilt\b/giu,
 'HSBC US':/\b(?:(?:from|by)\s+)?hsbc(?:\s+(?:bank\s+)?usa?)?\b/giu,
 'BOC HK':/\b(?:(?:from|by)\s+)?(?:boc|bank\s+of\s+china)\b|中銀香港|中银香港|中銀|中银/giu,
 'CNCBI':/\b(?:(?:from|by)\s+)?(?:cncbi|china\s+citic\s+bank(?:\s+international)?)\b|信銀國際|信银国际/giu,
 'Hang Seng':/\b(?:(?:from|by)\s+)?hang\s+seng\b|恒生|恆生/giu,
 'Citi HK':/\b(?:(?:from|by)\s+)?citi(?:bank)?\b|花旗/giu,
};
// Card networks and their tiers that Plaid names often add and catalogue names often leave out (#837). Set aside only in the
// last loose step, on both sides; product words such as "Select", "Plus" or "One" are not network phrases and stay.
const NETWORK=/\b(?:world\s+elite\s+mastercard|world\s+mastercard|mastercard|visa(?:\s+(?:signature|infinite|platinum))?)\b/giu;
// Tier and generic words that several products share: left alone after the network step, they are never picked.
const TIER=new Set(['platinum','gold','silver','signature','infinite','world','elite','preferred','premier','rewards','cash','classic','select','secured','student','business','travel','plus','one','reserve','prestige','premium']);
function coreText(value,bank,network=false){
 let text=String(value||'').replace(/[®™℠]/g,' ').normalize('NFKC').replace(/\(\s*\.{3}\s*\d{4,5}\s*\)/g,' ').replace(/[•*]{2,}\s*\d{4,5}/g,' ').toLowerCase().replace(/(?<=[\p{L}\p{N}])\+/gu,' plus');
 if(network)text=text.replace(NETWORK,' ');
 const own=Object.hasOwn(BANK_ISSUER,bank)?BANK_ISSUER[bank]:null;
 return (own?text.replace(own,' '):text).replace(ISSUER,' ').replace(/\s+/g,' ').trim().replace(FILLER,' ').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}
// Without its own bank's name a name can leave too little ("Discover it"): then the bank's name stays in, as before #800.
const words=(value,bank,network=false)=>{const own=coreText(value,bank,network);return own.replace(/\s+/g,'').length>=3?own:coreText(value,undefined,network);};
/** A name's product words: issuer (the card's own `bank` too, when given), "the" and "card" set aside; '' when too short. */
export function productCore(value,bank,network=false){const core=words(value,bank,network).replace(/\s+/g,'');return core.length>=3?core:'';}
// A single English word such as "platinum" or "gold" names a tier that several products share.
const bareWord=(value,bank)=>/^[a-z0-9]+$/.test(words(value,bank));
import {cleanPageName} from './cardName.js';
/**
 * Whether a card can carry this product: same region and bank. A card of an issuer the wallet does not know
 * (genericBank, #676) can take any product of its region, because co-brands are often listed under another institution.
 */
export const productFits=(card,product)=>product.region===card.region&&(product.bank===card.bank||card.genericBank===true);
export function matchCardProduct(card,products=cardProducts){
 if(!card?.bank||!card?.region)return {status:'unknown',candidates:[]};
 const scoped=products.filter(p=>p.bank===card.bank&&p.region===card.region);
 const explicit=products.find(p=>p.id===card.productId&&productFits(card,p));if(explicit)return {status:'matched',product:explicit,candidates:[explicit.id]};
 const name=cleanPageName(card.name),key=normalizeProductName(name);if(!key)return {status:'unknown',candidates:[]};
 let loose=false,matches=scoped.filter(p=>[p.name,...p.aliases].some(a=>normalizeProductName(a)===key));
 // A page that cuts a long name to a few characters and "..." (or U+2026) gives a prefix, not a name. It is compared with the
 // start of each product's names of this bank and region. One product is a match; several are offered and never picked.
 const cut=/(?:\.{3}|\u2026)\s*$/.test(name)||/(?:\.{3}|\u2026)\s*$/.test(String(card.name||'').replace(/[®™℠]/g,'').trim());
 if(cut&&!matches.length){
  const prefix=normalizeProductName(name.replace(/(?:\.{3}|\u2026)\s*$/,'')),found=prefix.length>=4?scoped.filter(p=>[p.name,...p.aliases].some(a=>normalizeProductName(a).startsWith(prefix))):[];
  return {status:found.length===1?'matched':found.length?'ambiguous':'unknown',...(found.length===1?{product:found[0]}:{}),candidates:found.map(p=>p.id)};
 }
 // Only when nothing matches exactly: the same product words once issuer and "card" are set aside. A tie stays unresolved,
 // and so does a bare English word that other products also contain: "Platinum" could be several Platinum cards.
 const core=productCore(name,card.bank);
 if(!matches.length&&core){
  const cores=p=>[p.name,...p.aliases].map(a=>productCore(a,card.bank)).filter(Boolean);
  loose=true;matches=scoped.filter(p=>cores(p).includes(core));
  if(matches.length&&bareWord(name,card.bank))matches=[...matches,...scoped.filter(p=>!matches.includes(p)&&cores(p).some(c=>c.includes(core)))];
 }
 // Still nothing: the same once network and tier phrases ("Visa Signature", "World Elite Mastercard") are set aside on both
 // sides (#837). The same rules hold: a tie or a bare word shared with other products stays unresolved.
 const bare=productCore(name,card.bank,true);
 if(!matches.length&&bare&&card.genericBank!==true){
  const cores=p=>[p.name,...p.aliases].map(a=>productCore(a,card.bank,true)).filter(Boolean);
  loose=true;matches=scoped.filter(p=>cores(p).includes(bare));
  // A product the issuer's page names with one network phrase and nothing else (`exactNetwork`, #925) is never reached by a card
  // name that states another ("Cash Wise Visa" for a World Elite Mastercard, "World Elite Mastercard" for a plain Mastercard).
  const phrase=v=>{const m=String(v||'').toLowerCase().match(NETWORK);return m?m[0].replace(/\s+/g,' '):'';},asked=phrase(name),all=[...String(name).toLowerCase().matchAll(NETWORK)].map(m=>m[0].replace(/\s+/g,' '));
  if(asked)matches=matches.filter(p=>!p.exactNetwork||all.includes(phrase(p.name)));
  // A product's own word ("Autograph") picks the product of that exact name, not "Autograph Journey"; a tier word left alone
  // ("Platinum Visa") still also offers every product that contains it, so it is never picked over them.
  if(matches.length&&TIER.has(bare))matches=[...matches,...scoped.filter(p=>!matches.includes(p)&&cores(p).some(c=>c.includes(bare)))];
 }
 // A card of an issuer the wallet does not know (genericBank, no chosen type) whose own bank gives nothing: an exact name or
 // alias of any product of its region (#838). Only exact names cross banks; several are offered and never picked.
 if(!matches.length&&card.genericBank===true&&!card.productId){
  const found=products.filter(p=>p.region===card.region&&[p.name,...p.aliases].some(a=>normalizeProductName(a)===key));
  if(found.length)return {status:found.length===1?'matched':'ambiguous',...(found.length===1?{product:found[0]}:{}),candidates:found.map(p=>p.id)};
 }
 // A loose tie is still "not recognised"; its candidates only help the user choose.
 return {status:matches.length===1?'matched':matches.length&&!loose?'ambiguous':'unknown',...(matches.length===1?{product:matches[0]}:{}),candidates:matches.map(p=>p.id)};
}
export function cardPresentation(card){const m=matchCardProduct(card);return {match:m,art:m.product?.art|| (card.art?{file:card.art,verification:'legacy-asset'}:null)};}
