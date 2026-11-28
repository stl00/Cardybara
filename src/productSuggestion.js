import {cardProducts,matchCardProduct,normalizeProductName,productCore,productFits} from './productCatalog.js';
// Model suggestions for cards the catalogue rules could not recognise. A suggestion is never a match: it
// only pre-selects a card type that the user confirms. Each name is asked about once, and the answer,
// including "none", is cached by bank, region and name.
export const SUGGESTION_KEY='cardybara-product-suggestions-v1';
const MAX=300;
export const AUTO_SUGGEST_KEY='cardybara-product-suggest-auto-v1';
/** Masked numbers and any run of digits long enough to be part of a card number never leave the device. */
export function cleanCardName(name){return String(name||'').replace(/[•●*xX]{2,}\s*\d{2,5}/g,' ').replace(/\d{4,}/g,' ').replace(/\s+/g,' ').trim();}
/**
 * The name a suggestion is asked about: Plaid's own account name for a Plaid card, else what the bank page showed. A
 * generic-issuer card comes from Plaid, so without that name nothing is sent: its wallet name may be the user's own.
 */
export function askName(card){
 const plaid=card.identitySource!=='bank-page'&&card.plaid?.accountName;
 return plaid||(card.genericBank?'':card.pageName??card.name);
}
export const suggestionKey=card=>JSON.stringify([card.bank,card.region,normalizeProductName(cleanCardName(askName(card)))]);
const inScope=(card,id,products=cardProducts)=>products.some(p=>p.id===id&&productFits(card,p));
const clean=rows=>Array.isArray(rows)?rows.filter(r=>r&&typeof r.key==='string'&&r.key.length<=400&&(r.productId===null||typeof r.productId==='string')&&typeof r.at==='string').slice(-MAX).map(({key,productId,at})=>({key,productId,at})):[];
export function readSuggestions(storage){try{return clean(JSON.parse(storage.getItem(SUGGESTION_KEY)));}catch{return []}}
export function withSuggestion(rows,card,productId,at=new Date().toISOString()){
 if(productId!==null&&!inScope(card,productId))productId=null;
 const key=suggestionKey(card);return [...rows.filter(r=>r.key!==key),{key,productId,at}].slice(-MAX);
}
/** The suggested product for this card, if one was given and still fits its bank and region. */
export function suggestionFor(card,rows,products=cardProducts){
 const row=rows.find(r=>r.key===suggestionKey(card));
 return row?.productId&&inScope(card,row.productId,products)?products.find(p=>p.id===row.productId):null;
}
/** Only an unrecognised card the user has not set, with a real name that has not been asked about yet. */
export function needsSuggestion(card,rows){
 // Matching and asking both start from what the bank page showed, not the name the wallet displays.
 if(card.productChosen||matchCardProduct({...card,name:card.pageName??card.name,productId:undefined}).status==='matched')return false;
 const words=cleanCardName(askName(card));
 // An issuer name alone, such as the fallback "Issuer •••• tail", says nothing about the product.
 if(!productCore(words)||!cardProducts.some(p=>productFits(card,p)))return false;
 return !rows.some(r=>r.key===suggestionKey(card));
}
export async function requestSuggestion(base,card,fetcher=fetch){
 const r=await fetcher(base+'/api/catalog/suggest-product',{method:'POST',headers:{'Content-Type':'application/json','X-Cardybara-Client':'extension'},body:JSON.stringify({bank:card.bank,region:card.region,name:cleanCardName(askName(card))}),signal:AbortSignal.timeout(30000)});
 // A request the server rejects as invalid will be rejected again: answer "none" so it is not sent again.
 if(r.status===400)return null;
 if(!r.ok)throw Error('suggestion_failed');
 const {productId}=await r.json();return typeof productId==='string'&&inScope(card,productId)?productId:null;
}
/** In the extension the wallet asks the provider itself, with the same request and the same scoping the server uses. */
export async function suggestInExtension(card,client){
 const {validateSuggestRequest,suggestionMessages}=await import('./productSuggestProtocol.js');
 let request;try{request=validateSuggestRequest({bank:card.bank,region:card.region,name:cleanCardName(askName(card))});}catch{return null;}
 const [system,user]=suggestionMessages(request);
 let answer;try{answer=await client.completeJSON({system:system.content,user:user.content,maxTokens:100});}catch(e){if(e.message==='invalid_json')return null;throw e;}
 const id=answer?.productId;return typeof id==='string'&&inScope(card,id)?id:null;
}
