// What an answer shows besides its text (stl00/Cardybara#1644): the comparison a wallet tool worked out on this device.
// Every figure comes from the tool's result, never from the model's words. A result is kept with the turn on this device
// only; nothing here is sent anywhere.
import {choiceView} from './purchaseChoice.js';
import {PURCHASE_CATEGORIES} from './cardDecision.js';
import {toolCardName} from './walletSummary.js';
import {splitCardMentions} from './cardMentions.js';

export const MAX_RESULTS=3;
const MAX_BYTES=12000,MAX_CREDITS=8;
// Credits still open in the cycle asked about. Whether one is used is not kept: it is read again from the marks when drawn.
function creditsOf(result){
 const items=[...(result?.groups?.markedUnused||[]),...(result?.groups?.unknownStatus||[])].filter(x=>x.cycle?.end&&!x.lockedUntilSpend)
  .map(x=>({card:x.card,cardRegion:x.cardRegion||null,title:x.title,names:[x.title,...Object.values(x.titles||{})].filter(n=>typeof n==='string'),limit:x.uses??x.publicLimit??null,...(x.uses?{uses:true}:{}),currency:x.currency||null,end:x.cycle.end}));
 return items.length?{type:'credits',v:1,items}:null;
}
/** The part of a wallet tool's result worth drawing, or null: a card choice that names a card, or open credits. */
export function resultOf(name,result){
 if(name==='query_credits')return creditsOf(result);
 if(name!=='choose_card'||result?.choice?.kind!=='use-card')return null;
 const {category,amount,currency,merchant,channel,portal,country}=result.purchase,view=choiceView(result),short=v=>v?String(v).slice(0,80):null;
 return view.earn?{type:'choice',v:1,purchase:{category,amount:amount??null,currency:currency||null,merchant:short(merchant),channel:channel||null,portal:short(portal),country:short(country)},compared:result.totalRows,view}:null;
}
const about=r=>r.type==='credits'?r.type:JSON.stringify([r.type,...['category','amount','currency','merchant','channel','portal','country'].map(k=>r.purchase[k]??null)]).toLowerCase();
const same=(a,b)=>a.card===b.card&&a.cardRegion===b.cardRegion&&a.title===b.title&&a.end===b.end;
/** Adds a result. Two credit lookups are one list. Asked again about the same purchase, the later result replaces the earlier one in its place. */
export function addResult(list,result){
 const at=list.findIndex(r=>about(r)===about(result));
 if(at>=0&&result.type==='credits')result={...result,items:[...list[at].items.filter(i=>!result.items.some(n=>same(i,n))),...result.items]};
 return at<0?[...list,result].slice(-MAX_RESULTS):list.map((r,i)=>i===at?result:r);
}
/** The held card a result names: results use the tools' names, the wallet its own. */
export const heldFor=(cards,name,region)=>cards.find(c=>toolCardName(c)===name&&(!region||c.region===region))||null;
// Words that turn an answer away from the card named in the same sentence: "Your Gold cap is used up, so use …", "改用".
const AWAY=/used up|maxed|hit (?:the|its|your) (?:cap|limit)|(?:reached|over|past) (?:the|its|your) (?:cap|limit)|exhausted|\b(?:skip|avoid)\b|instead(?! of)|don['’]?t use|do not use|not use|用完|用尽|用盡|用满|用滿|到上限|达到上限|達到上限|超过上限|超過上限|改用|换用|換用|不要用|别用|別用|不建议|不建議|跳过|跳過|已满|已滿|capped out/i;
// A cap said as a condition ("until the cap is used up") is part of recommending the card.
const CONDITION=/\b(?:if|unless|until|once|as long as|provided|assuming|after|not (?:yet )?(?:reached|used))\b|haven['’]?t|如果|若|假如|除非|只要|前提|直到|还没|還沒|未用|没有用完|沒有用完|之前|之后|之後/i;
/** The one held card a result names, or null when two held cards answer to it: a mark must never land on the other one. */
export const onlyHeld=(cards,name,region)=>{const found=cards.filter(c=>toolCardName(c)===name&&(!region||c.region===region));return found.length===1?found[0]:null;};
// Character by character, so positions stay those of the text shown.
const plain=s=>s.replace(/[^\x00-\x7f]/g,c=>{const n=/[‘’]/.test(c)?"'":c.normalize('NFKC');return n.length===1?n:c;}).toLowerCase();
/** Where a text says a credit's title, with or without the year's total an English one opens with. */
function* saidAt(names,text){
 const low=plain(text);
 for(const full of new Set(names.map(plain))){
  const name=full.replace(/^\$[\d,]+ /,'');if(name.length<(/\p{Script=Han}/u.test(name)?3:5))continue;
  for(let at=low.indexOf(name);at>=0;at=low.indexOf(name,at+1))if(!/[a-z0-9]/.test(name[0])||!/[a-z0-9]/.test(low[at-1]||'')){if(!/[a-z0-9]/.test(name.at(-1))||!/[a-z0-9]/.test(low[at+name.length]||''))yield at;}
 }
}
const TIER=/\b(?:platinum|gold|green|reserve|preferred|business|unlimited|flex|explorer|quest|plat|aspire|surpass|brilliant|bevy|venture)\b|白金|金卡|商务|商務/gi,BULLET=/^\s*(?:[-*•+]\s|\d+[.)、]\s|\|)/;
/**
 * The card each part of an answer is about, for tying a credit to it. A sentence that names one held card is about that one;
 * with two it is about neither. One that names none belongs to the nearest line above that names a card (a heading, or a
 * bullet it is indented under), and to none when that line names a card this wallet does not hold or a bare tier.
 */
function cardOf(answer,parts,cards){
 const mentions=[];let pos=0;for(const p of parts){const size=(p.text??p).length;if(p.ids)mentions.push({from:pos,to:pos+size,ids:p.ids});pos+=size;}
 const inside=(from,to)=>[...new Set(mentions.filter(m=>m.from>=from&&m.from<to).map(m=>m.ids.length===1?m.ids[0]:null))];
 // The words of a stretch of text that are not part of a held card's name.
 const rest=(from,to)=>{let out='',at=from;for(const m of mentions)if(m.from>=from&&m.from<to){out+=answer.slice(at,m.from)+' ';at=m.to;}return out+answer.slice(at,to);};
 const lines=[];let start=0;for(const text of answer.split('\n')){lines.push({from:start,to:start+text.length,text,indent:/^\s*/.exec(text)[0].length});start+=text.length+1;}
 const tierOf=w=>/金卡/.test(w)?'gold':/白金|^plat$/i.test(w)?'platinum':/商[务務]/.test(w)?'business':w.toLowerCase();
 // A bare tier may repeat the card it is about ("add your Gold to Uber"), but not when another held card has that tier too.
 const agrees=(id,words)=>(words.match(TIER)||[]).every(w=>{const has=cards.filter(c=>c.name.toLowerCase().includes(tierOf(w)));return has.length===1&&has[0].id===id;})&&!/\b(?:other|another|second) (?:\w+ )?card\b|另一张|另一張|别的卡|別的卡|其他卡/i.test(words);
 return at=>{
  const n=lines.findIndex(l=>at>=l.from&&at<=l.to),line=lines[n],stops=[...line.text.matchAll(/[。！？!?；;]|\.(?=\s)/g)].map(m=>line.from+m.index);
  const from=(stops.findLast(e=>e<at)??line.from-1)+1,to=stops.find(e=>e>=at)??line.to,here=inside(from,to);
  let id=here.length===1?here[0]:null;const passed=[];if(here.length>1)return null;
  if(!here.length)for(const l of [{...line,to:from},...lines.slice(0,n).reverse()]){
   if(l.to<=l.from)continue;
   const bullet=BULLET.test(l.text),named=inside(l.from,l.to);
   if(bullet&&l.from!==line.from&&l.indent>=line.indent){passed.push(l);continue;}
   if(named.length){id=named.length===1?named[0]:null;break;}
   if(/\bcard\b|卡/i.test(rest(l.from,l.to))||rest(l.from,l.to).match(TIER))return null;
  }
  // A row passed on the way up that is about another card may be the real heading.
  return id&&agrees(id,rest(from,to))&&passed.every(l=>inside(l.from,l.to).every(x=>x===id)&&agrees(id,rest(l.from,l.to)))?id:null;
 };
}
/** The credits an answer names, each said of the card that has it. */
function creditsSaid(items,answer,parts,cards){
 const about=cardOf(answer,parts,cards);
 return items.filter(i=>{const id=onlyHeld(cards,i.card,i.cardRegion)?.id;return id&&[...saidAt(i.names,answer)].some(at=>about(at)===id);});
}
/** The results shown while the text is still being written: a card choice is the answer itself; a list of credits waits for the text to say which matter. */
export const early=results=>results.filter(r=>r.type==='choice');
/**
 * The results an answer may stand beside: the credits it names, with their card, and the choices it agrees with. The card an
 * answer recommends is the first held one it names, so a comparison is drawn only when its card comes first ("Reserve rather
 * than Gold" gets no Gold); with several purchases, among the first as many names as there are cards drawn. A name that
 * could mean two held cards says neither, and a sentence that turns away from the card draws nothing. Hiding is the safe error.
 */
export function resultsFor(results,answer,cards,index){
 const choices=early(results),parts=splitCardMentions(answer,index),mentions=parts.filter(p=>p.ids);
 const drawn=choices.map(r=>heldFor(cards,r.view.card,r.view.cardRegion)?.id),named=[...new Set(mentions.map(p=>p.ids.length===1?p.ids[0]:null))].slice(0,new Set(drawn).size);
 const firstSaid=id=>answer.split(/(?<=[。！？!?；;])|(?<=\.)\s+|\n/).find(s=>splitCardMentions(s,index).some(p=>p.ids?.includes(id))),away=id=>{const s=firstSaid(id);return AWAY.test(s)&&!CONDITION.test(s);};
 return results.flatMap(r=>{
  if(r.type==='credits'){const said=creditsSaid(r.items,answer,parts,cards),more=said.length-MAX_CREDITS;return said.length?[{...r,items:said.slice(0,MAX_CREDITS),...(more>0?{more}:{})}]:[];}
  const id=drawn[choices.indexOf(r)];return id&&named.includes(id)&&!away(id)?[r]:[];
 });
}
const text=v=>typeof v==='string',num=v=>typeof v==='number'&&Number.isFinite(v),opt=(ok,v)=>v==null||ok(v),earns=e=>!!e&&num(e.rate)&&text(e.unit);
const validCredits=r=>r.v===1&&opt(Number.isInteger,r.more)&&Array.isArray(r.items)&&r.items.length>0&&r.items.length<=MAX_CREDITS&&r.items.every(i=>text(i?.card)&&opt(text,i.cardRegion)&&text(i.title)&&opt(num,i.limit)&&opt(text,i.currency)&&/^\d{4}-\d{2}-\d{2}$/.test(i.end))&&JSON.stringify(r).length<=MAX_BYTES;
const valid=r=>{if(r?.type==='credits')return validCredits(r);const p=r?.purchase,w=r?.view;return r?.type==='choice'&&r.v===1&&!!p&&PURCHASE_CATEGORIES.includes(p.category)&&opt(num,p.amount)&&['currency','merchant','channel','portal','country'].every(k=>opt(text,p[k]))&&Number.isInteger(r.compared)
 &&w?.kind==='use-card'&&text(w.card)&&opt(text,w.cardRegion)&&earns(w.earn)&&opt(num,w.value)&&opt(num,w.percent)&&['others','points','changes','sources','reasons'].every(k=>Array.isArray(w[k]))
 &&w.others.every(o=>earns(o)&&text(o.card))&&w.changes.every(c=>text(c?.kind))&&w.points.every(x=>text(x?.card))&&w.sources.every(s=>text(s?.title)&&/^https:\/\//.test(s.url))&&JSON.stringify(r).length<=MAX_BYTES;};
/** Results read back from storage. One this build cannot read is dropped; the text of the turn stays. */
export const cleanResults=list=>(Array.isArray(list)?list:[]).filter(r=>{try{return valid(r)}catch{return false}}).slice(0,MAX_RESULTS);

/** What the assistant is doing: finished lookups, and the current step. `now` is a tool's name or a phase. */
export const NO_STEPS={done:[],now:{phase:'connecting'}};
export function nextStep({done,now},{phase,name}){
 // The gateway reports a wallet tool again once it has the result; a step is listed again only with a result of its own.
 const again=now.name&&!now.result&&done.some(d=>d.name===now.name);
 return {done:now.name&&!again?[...done,now]:done,now:name?{name}:{phase}};
}
/** The running tool's result, so its step can say what was compared. */
export const stepResult=({done,now},result)=>({done,now:{...now,result}});
