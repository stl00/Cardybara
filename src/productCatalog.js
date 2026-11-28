import catalog from './data/card-products.json' with {type:'json'};
import extra from './data/card-product-aliases.json' with {type:'json'};
import displayNames from './data/card-product-names.json' with {type:'json'};
// Public names in every language are also names a bank page may show.
export const cardProducts=catalog.products.map(p=>{const more=[...(extra.aliases[p.id]||[]),...Object.values(displayNames.names[p.id]||{})].filter(n=>!p.aliases.includes(n)&&n!==p.name);return more.length?{...p,aliases:[...p.aliases,...new Set(more)]}:p;});
export const normalizeProductName=value=>String(value||'').replace(/[®™℠]/g,'').normalize('NFKC').replace(/\(\s*\.{3}\s*\d{4,5}\s*\)/g,'').replace(/[•*]{2,}\s*\d{4,5}/g,'').toLowerCase().replace(/(?<=[\p{L}\p{N}])\+/gu,'plus').replace(/[^\p{L}\p{N}]+/gu,'');
// Words a bank page adds around a product name: the issuer, "the", "card" and "credit card", and Chinese equivalents.
// Product words, networks and tiers stay, so "Gold" never meets "Platinum" and a business card never meets a personal one.
const ISSUER=/\b(?:from\s+)?(?:american\s+express|amex|hsbc|barclays|barclaycard)\b|滙豐|匯豐|汇丰|美國運通|美国运通|渣打/giu,FILLER=/\b(?:the|credit\s+card|card)\b|信用卡|卡$/giu;
function coreText(value){
 const text=String(value||'').replace(/[®™℠]/g,' ').normalize('NFKC').replace(/\(\s*\.{3}\s*\d{4,5}\s*\)/g,' ').replace(/[•*]{2,}\s*\d{4,5}/g,' ').toLowerCase();
 return text.replace(ISSUER,' ').replace(/\s+/g,' ').trim().replace(FILLER,' ').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}
export function productCore(value){const core=coreText(value).replace(/\s+/g,'');return core.length>=3?core:'';}
// A single English word such as "platinum" or "gold" names a tier that several products share.
const bareWord=value=>/^[a-z0-9]+$/.test(coreText(value));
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
 const core=productCore(name);
 if(!matches.length&&core){
  const cores=p=>[p.name,...p.aliases].map(productCore).filter(Boolean);
  loose=true;matches=scoped.filter(p=>cores(p).includes(core));
  if(matches.length&&bareWord(name))matches=[...matches,...scoped.filter(p=>!matches.includes(p)&&cores(p).some(c=>c.includes(core)))];
 }
 // A loose tie is still "not recognised"; its candidates only help the user choose.
 return {status:matches.length===1?'matched':matches.length&&!loose?'ambiguous':'unknown',...(matches.length===1?{product:matches[0]}:{}),candidates:matches.map(p=>p.id)};
}
export function cardPresentation(card){const m=matchCardProduct(card);return {match:m,art:m.product?.art|| (card.art?{file:card.art,verification:'legacy-asset'}:null)};}
