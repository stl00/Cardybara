// Finds the user's own cards in an assistant answer, so each name can carry its card art and open the card (#1638). Runs on
// the device on the answer's text: the model is not asked for links and never sees a card id, so older answers work the same way.
import {cardProducts,matchCardProduct} from './productCatalog.js';
import {genericCardName} from './cardName.js';

const CJK=/\p{Script=Han}/u;
const clean=value=>String(value||'').replace(/[®™℠]/g,'').normalize('NFKC').replace(/\s+/g,' ').trim();
const key=value=>clean(value).toLowerCase();
/**
 * Names that are also a loyalty programme, a lounge or an everyday phrase. In "transfer to World of Hyatt" no card is meant,
 * so these count only with "card" after them. tests/card-mentions.test.mjs compares the list with the programmes on record.
 */
export const ALSO_NOT_A_CARD=new Set(['world of hyatt','ihg one rewards','air canada aeroplan','td aeroplan','hilton honors','hilton honors american express',
 'united club','united business','discover it','choice privileges','hawaiian airlines','holland america','princess cruises','miles & more','one key','air france klm',
 'carnival rewards','priceline rewards','emirates skywards rewards','emirates premium','wyndham rewards','barnes & noble','amazon prime rewards',
 'travel rewards','premium rewards','venture rewards','business essentials','premier credit','secured card','corporate card','business card','capital vacations','blue cash','gold rewards','preferred rewards gold']);
const BARE_TIER=/^(?:(?:platinum|gold|blue|business) card|(?:the )?green card)$/i;
/**
 * Whether a name says one product by itself in running text. A lone English word ("Gold", "Platinum") names a tier or an
 * everyday thing, so it is never linked; a short code in capitals ("CSR") is. "American Express Card" names only the issuer.
 */
function distinct(name){
 if(ALSO_NOT_A_CARD.has(key(name))||BARE_TIER.test(name)||(genericCardName({name})&&!name.includes('+'))||/^美[国國][运運]通(?:信用)?卡$/.test(name))return false;
 if(CJK.test(name))return name.replace(/\s/g,'').length>=4;
 return /^[A-Z]{3,5}$/.test(name)||name.length>=6&&name.split(' ').length>=2;
}
const CHINESE_TIER={gold:['金卡'],platinum:['白金卡']};
/** What people call an American Express card: "Amex Gold", "Business Platinum", "Amex 金卡". The tier alone is not among them. */
function amexNames(name){
 if(CJK.test(name))return [];
 const base=clean(name).replace(/\b(?:from )?(?:american express|amex)\b/gi,' ').replace(/\b(?:credit )?card\b/gi,' ').replace(/^\s*the\b/i,' ').replace(/\s+/g,' ').trim();
 if(!base||/^(?:business|corporate)$/i.test(base))return [];
 return [`Amex ${base}`,`Amex ${base} Card`,`American Express ${base}`,`American Express ${base} Card`,base,`${base} Card`,
  ...(base.includes(' ')?[]:[`The ${base} Card from American Express`]),
  ...(CHINESE_TIER[base.toLowerCase()]||[]).flatMap(t=>['Amex','美国运通','美國運通'].flatMap(by=>[`${by} ${t}`,`${by}${t}`]))];
}
const withCard=name=>ALSO_NOT_A_CARD.has(key(name))&&!/card$/i.test(name)?[`${name} Card`,`${name} Credit Card`,`${name} 卡`,`${name}卡`,`${name} 信用卡`]:[];
const forms=names=>[...new Set(names.filter(Boolean).map(clean).flatMap(n=>[n,n.replace(/^the /i,'')]).flatMap(n=>[n,...withCard(n)]))].filter(distinct);
// "Capital One Savor for Students" must be known whole, or the shorter "Capital One Savor" is taken first.
const withIssuer=(p,names)=>{const by=/^(?:Citi|Chase|Capital One|Wells Fargo)/.exec(p.bank)?.[0];return by?names.flatMap(n=>n.startsWith(by)||CJK.test(n)?[n]:[n,`${by} ${n}`]):names;};
const productForms=p=>{const names=[p.name,...p.aliases];return withIssuer(p,forms([...names,...(/^Amex /.test(p.bank)?names.flatMap(amexNames):[])]));};
// A name the user typed or Plaid gave is linked only when it reads as a card's: it says "card" or an issuer, and has a word
// beyond everyday ones. "Travel Card", "日常消费" and "Ultimate Rewards" are ordinary words of an answer.
const SAYS_CARD=/card|visa|mastercard|卡|amex|american express|chase|citi|hsbc|bank|capital one|discover|barclays|bilt|运通|運通|汇丰|滙豐|匯豐|渣打|花旗|中银|中銀|恒生|恆生/i;
const EVERYDAY=/\b(?:my|the|new|old|main|daily|everyday|travel|business|personal|food|dining|gas|grocery|cash|back|rewards?|points?|credit|debit|charge|card|visa|mastercard|signature|platinum|gold|green|blue)\b|我的|日常|消费|消費|旅行|旅游|旅遊|商务|商務|吃饭|吃飯|餐饮|餐飲|返现|返現|积分|積分|信用卡|借记卡|白金|金卡|主卡|副卡|[新旧舊主副的卡]/giu;
const ISSUERS=/\b(?:amex|american express|chase|citi(?:bank)?|hsbc|bank of america|capital one|discover|barclays|membership|ultimate|thankyou)\b/gi;
// "Amex Platinum" is only an issuer and a tier, and still says one card.
const ISSUER_TIER=/(?:amex|american express|chase|citi(?:bank)?|hsbc|bank of america|capital one|discover|barclays|运通|運通).*(?:\b(?:platinum|gold|green)\b|金卡)/i;
const ownName=name=>ISSUER_TIER.test(clean(name))||SAYS_CARD.test(name)&&clean(name).replace(ISSUERS,'').replace(EVERYDAY,'').replace(/[^\p{L}\p{N}]/gu,'').length>=2;
let catalogue;
const catalogueForms=()=>catalogue??=cardProducts.map(p=>({id:p.id,names:productForms(p)}));

// A market in brackets right after a name. The end of the word is checked: "(used at …)" and "(US$895)" name no market.
const REGIONS={US:/^(?:(?:Amex|American Express)\s+)?(?:(?:USA?|U\.S\.)(?![A-Za-z0-9$])|美国|美國|美卡|美版)/i,HK:/^(?:(?:Amex|American Express)\s+)?(?:(?:HK|Hong Kong)(?![A-Za-z0-9$])|香港|港版|港卡)/i,CA:/^(?:(?:Amex|American Express)\s+)?(?:(?:CA|Canada)(?![A-Za-z0-9$])|加拿大)/i,UK:/^(?:(?:Amex|American Express)\s+)?(?:(?:UK|U\.K\.)(?![A-Za-z0-9$])|英国|英國)/i};
// Words that turn the name beside them into another product: "Chase Sapphire Reserve for Business", "Delta Amex Gold". In
// capitals, or with "card" after them, so "for business meals" does not; 商务舱 is a cabin.
const ANOTHER=/^[®™℠]*\s*[（(]?\s*(?:(?:(?:for )?(?:Business(?! class)|Students?|Corporate|Secured)|for (?:Good Credit|(?:Charles )?Schwab|Morgan Stanley))(?![A-Za-z])|(?:for )?(?:business|student|corporate|secured) (?:credit )?card|(?:商业|商業|商务|商務|企业|企業|公司|学生|學生)(?:信用卡|卡|版|\s*[）)]))/;
const COBRAND=/(?:Delta|Hilton|Marriott|Business|Corporate|Schwab|Morgan Stanley)[®™℠]*\s+$/;
// Another issuer before a bare tier: "Citi Green Card". Before a full name it is the card's own: "Chase United Explorer".
const OTHER_ISSUER=/(?:Citi|Chase|Capital One|Wells Fargo)[®™℠]*\s+$/;
/**
 * Whether what follows a name in a still-growing text is enough to know the name is over: "Sapphire Reserve for" may become
 * "… for Business", and "(" may open a market. Punctuation ends a name at once.
 */
const settled=rest=>/^[®™℠]*\s*[,.;:!?，。；：、！？|]/.test(rest)||rest.length>=40;
const escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');

/**
 * Names to look for: held cards under every name they go by, and the rest of the catalogue so that a longer product's name
 * ("Sapphire Reserve for Business") is taken whole instead of matching the held card inside it.
 */
export function cardMentionIndex(cards=[]){
 if(!cards.length)return null;
 const held=new Map(),all=new Set(),exact=new Map(),add=(name,card)=>{const k=key(name);all.add(k);if(/^[a-z]/.test(name)||BARE_TIER.test(name))exact.set(k,clean(name));if(!held.has(k))held.set(k,new Map());held.get(k).set(card.id,card);};
 for(const {names} of catalogueForms())for(const name of names)all.add(key(name));
 for(const card of cards){
  const product=matchCardProduct(card).product;
  for(const name of forms(genericCardName(card)?[]:[card.name,card.pageName].filter(n=>n&&ownName(n))))add(name,card);
  // The wallet itself calls the card "Green Card": the answer will too, so its own name counts, written exactly so.
  if(product&&BARE_TIER.test(clean(card.name)))add(card.name,card);
  if(product)for(const name of catalogueForms().find(p=>p.id===product.id).names)add(name,card);
 }
 // One pattern per first two characters: a single pattern of some 2,000 names took 0.4 s on a long answer, on every streamed piece.
 const starts=new Map();
 for(const name of [...all].sort((a,b)=>b.length-a.length)){const at=name.slice(0,2);if(!starts.has(at))starts.set(at,[]);starts.get(at).push(escape(name).replace(/ /g,'[®™℠]*\\s+'));}
 for(const [at,names] of starts)starts.set(at,new RegExp(`(?:${names.join('|')})(?![A-Za-z0-9])[®™℠]*`,'iuy'));
 return {held,starts,exact};
}
/** Every catalogue or held name in the text, longest first, never starting inside a word. */
function* namesIn(text,{starts}){
 const lower=text.toLowerCase();
 // A character whose lower case has another length would shift the positions; such text is looked up as written.
 const look=lower.length===text.length?lower:text;
 for(let i=0;i<text.length-1;i++){
  const pattern=starts.get(look.slice(i,i+2));
  if(!pattern||/[A-Za-z0-9]/.test(text[i-1]||'')||/[A-Za-z]-$/.test(text.slice(Math.max(0,i-2),i)))continue;
  pattern.lastIndex=i;let m=pattern.exec(text);
  // "Sapphire Reserve for business meals" is about meals: without the capital the name ends before "for".
  const use=m?.[0].search(/\s+for\s+[a-z]/);
  if(use>0){pattern.lastIndex=i;m=pattern.exec(text.slice(0,i+use));}
  if(m){yield m;i+=m[0].length-1;}
 }
}

/**
 * Splits text into strings and {text,ids}: ids are the held cards that name can mean, more than one when it cannot say which.
 * `growing`: the text is still being written, so a name near its end may yet become a longer one and is left alone.
 */
export function splitCardMentions(text,index,{growing=false}={}){
 if(!index||!text)return [text];
 const out=[];let from=0;
 for(const m of namesIn(text,index)){
  const name=clean(m[0]),end=m.index+m[0].length;let cards=[...(index.held.get(key(name))?.values()||[])];
  // The pattern ignores case, but a product's name is written with a capital ("discover it" is not one) and a code all in them.
  // A name the wallet shows in small letters also counts written so; a bare tier counts only as the wallet writes it.
  const tier=BARE_TIER.test(name),before=text.slice(Math.max(0,m.index-20),m.index);
  if(!cards.length||index.exact.get(key(name))!==name&&(tier||/^[a-z]/.test(name)&&!/^the [A-Z]/.test(name)||/^[a-z]{3,5}$/i.test(name)&&name!==name.toUpperCase()))continue;
  if(ANOTHER.test(text.slice(end,end+40))||COBRAND.test(before)||tier&&OTHER_ISSUER.test(before)||growing&&!settled(text.slice(end)))continue;
  // "The Platinum Card (HK)": a market said right after the name decides, and one the user holds no such card in means none.
  const after=text.slice(end).match(/^\s*[（(]\s*([^）)]{2,20})/)?.[1];
  const region=after&&Object.keys(REGIONS).find(r=>REGIONS[r].test(after));
  if(region)cards=cards.filter(c=>c.region===region);
  if(!cards.length)continue;
  if(m.index>from)out.push(text.slice(from,m.index));
  out.push({text:m[0],ids:cards.map(c=>c.id)});from=end;
 }
 if(from<text.length)out.push(text.slice(from));
 return out;
}

const SKIP=new Set(['a','code','pre']);
/** rehype plugin: a card name becomes <span data-card-ids="[…]">; text inside links and code is left alone. */
export function rehypeCardMentions({index,growing=false}={}){
 const lastText=node=>{for(let i=(node.children?.length||0)-1;i>=0;i--){const c=node.children[i];if(c.type==='text'){if(c.value.trim())return c;}else{const found=lastText(c);if(found)return found;}}return null;};
 return tree=>{
  if(!index)return;
  const last=growing?lastText(tree):null;
  const walk=node=>{
   if(!node.children||SKIP.has(node.tagName))return;
   node.children=node.children.flatMap(child=>{
    if(child.type!=='text'){walk(child);return [child];}
    return splitCardMentions(child.value,index,{growing:child===last}).map(part=>typeof part==='string'?{type:'text',value:part}
     :{type:'element',tagName:'span',properties:{dataCardIds:JSON.stringify(part.ids)},children:[{type:'text',value:part.text}]});
   });
  };
  walk(tree);
 };
}
