// Finds the user's own cards in an assistant answer, so each name can carry its card art and open the card. Runs on the
// device on finished text: the model is not asked for links and never sees a card id, so older answers work the same way.
import {cardProducts,matchCardProduct} from './productCatalog.js';
import {genericCardName} from './cardName.js';

const CJK=/[\p{Script=Han}]/u;
const clean=value=>String(value||'').replace(/[®™℠]/g,'').normalize('NFKC').replace(/\s+/g,' ').trim();
const key=value=>clean(value).toLowerCase();
/**
 * Whether a name says one product by itself in running text. A lone English word ("Gold", "Platinum") names a tier or an
 * everyday thing, so it is never linked; a short code in capitals ("CSR") is.
 */
function distinct(name){
 if(CJK.test(name))return name.replace(/\s/g,'').length>=4;
 return /^[A-Z]{3,5}$/.test(name)||name.length>=6&&name.split(' ').length>=2;
}
const forms=names=>[...new Set(names.map(clean).flatMap(n=>[n,n.replace(/^the /i,'')]))].filter(distinct);
const REGIONS={US:/^(?:US|USA|U\.S\.|美国|美國|美卡|美版)/i,HK:/^(?:HK|Hong Kong|香港|港版)/i,CA:/^(?:CA|Canada|加拿大)/i,UK:/^(?:UK|U\.K\.|英国|英國)/i};
const escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');

/**
 * Names to look for: held cards under every name they go by, and the rest of the catalogue so that a longer product's name
 * ("Sapphire Reserve for Business") is taken whole instead of matching the held card inside it.
 */
export function cardMentionIndex(cards=[]){
 if(!cards.length)return null;
 const held=new Map(),add=(name,card)=>{const k=key(name);(held.get(k)||held.set(k,new Map()).get(k)).set(card.id,card);};
 for(const card of cards){
  const product=matchCardProduct(card).product,own=genericCardName(card)?[]:[card.name,card.pageName];
  for(const name of forms([...own.filter(Boolean),...(product?[product.name,...product.aliases]:[])]))add(name,card);
 }
 const all=new Map();
 for(const name of forms(cardProducts.flatMap(p=>[p.name,...p.aliases])))all.set(key(name),name);
 for(const card of cards)for(const name of forms([card.name,card.pageName].filter(Boolean)))all.set(key(name),name);
 // Codes are matched in capitals only, by a check after the match, because the pattern ignores case.
 const pattern=[...all.values()].sort((a,b)=>b.length-a.length).map(n=>escape(n).replace(/ /g,'[®™℠]*\\s+')).join('|');
 return {held,pattern:new RegExp(`(?<![A-Za-z0-9])(?:${pattern})(?![A-Za-z0-9])[®™℠]*`,'giu')};
}

/** Splits text into strings and {text,ids}: ids are the held cards that name can mean, more than one when it cannot say which. */
export function splitCardMentions(text,index){
 if(!index||!text)return [text];
 const out=[];let from=0;
 for(const m of text.matchAll(index.pattern)){
  const name=clean(m[0]);let cards=[...(index.held.get(key(name))?.values()||[])];
  if(!cards.length||(/^[a-z]{3,5}$/i.test(name)&&name!==name.toUpperCase()))continue;
  // "The Platinum Card (HK)": a market said right after the name decides, and one the user holds no such card in means none.
  const after=text.slice(m.index+m[0].length).match(/^\s*[（(]\s*([^）)]{2,20})/)?.[1];
  const region=after&&Object.keys(REGIONS).find(r=>REGIONS[r].test(after));
  if(region)cards=cards.filter(c=>c.region===region);
  if(!cards.length)continue;
  if(m.index>from)out.push(text.slice(from,m.index));
  out.push({text:m[0],ids:cards.map(c=>c.id)});from=m.index+m[0].length;
 }
 if(from<text.length)out.push(text.slice(from));
 return out;
}

const SKIP=new Set(['a','code','pre']);
/** rehype plugin: a card name becomes <span data-card-ids="[…]">; text inside links and code is left alone. */
export function rehypeCardMentions({index}={}){
 const walk=node=>{
  if(!node.children||SKIP.has(node.tagName))return;
  node.children=node.children.flatMap(child=>{
   if(child.type!=='text'){walk(child);return [child];}
   return splitCardMentions(child.value,index).map(part=>typeof part==='string'?{type:'text',value:part}
    :{type:'element',tagName:'span',properties:{dataCardIds:JSON.stringify(part.ids)},children:[{type:'text',value:part.text}]});
  });
 };
 return tree=>{if(index)walk(tree);};
}
