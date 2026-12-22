// Counts come from the visible, selected bank list. They are never inferred from
// the number of extracted records, and zero counters alone are not empty proof.
export function collectCoverage(previous,observed,cards){
 const map=new Map(previous.map(c=>[c.cardId+'|'+c.view,c]));
 for(const c of observed||[]){
  if(c?.kind!=='offer'||!cards.some(card=>card.id===c.cardId)||!['available','added','all'].includes(c.view)||!Number.isInteger(c.expected)||c.expected<0||c.expected>5000)continue;
  map.set(c.cardId+'|'+c.view,{kind:'offer',cardId:c.cardId,view:c.view,expected:c.expected,confirmedEmpty:c.confirmedEmpty===true});
 }
 return [...map.values()];
}
export function offerCoverage(items,coverage,cards){
 const count=items.filter(i=>i.kind==='offer').length;
 let expected=0,complete=cards.length>0,allCountsKnown=cards.length>0;
 for(const card of cards){
  const all=coverage.find(c=>c.cardId===card.id&&c.view==='all');if(all){expected+=all.expected;const received=new Set(items.filter(i=>i.kind==='offer'&&i.cardId===card.id).map(i=>i.key||i.title)).size;if(all.expected===0&&!all.confirmedEmpty)allCountsKnown=false;if(received!==all.expected||(all.expected===0&&!all.confirmedEmpty))complete=false;continue;}
  for(const view of ['available','added']){
  const entry=coverage.find(c=>c.cardId===card.id&&c.view===view);
  if(!entry){complete=false;allCountsKnown=false;continue;}expected+=entry.expected;
  const received=new Set(items.filter(i=>i.kind==='offer'&&i.cardId===card.id&&i.status===view).map(i=>i.title)).size;
  if(entry.expected===0&&!entry.confirmedEmpty)allCountsKnown=false;
  if(received!==entry.expected||(entry.expected===0&&!entry.confirmedEmpty))complete=false;
 }
 }
 return {count,expected:allCountsKnown?expected:null,complete};
}

// Card offers for the hand-over (#1122), from rule-read items and the bank's own counts. Per card: the rows that
// carry a merchant, a value line and a status, and whether the list was read to its stated end. A row whose value
// cannot be told from the page text is left out and makes the card `partial`, never guessed. `structure_changed`
// means the page states offers but none could be read from it.
const NOT_VALUE=/^(?:expires?|valid (?:until|through)|ends?|registered to card|added to card|available|add to card|add offer|register your card)\b|已儲存至卡中|已储存至卡中|[•*]{2,}\s*\d/i;
const DATES=/\b20\d{2}-\d{2}-\d{2}\b|\b\d{1,2}\/\d{1,2}\/20\d{2}\b/g;
export function offerValueText(item){
 const lines=String(item.evidence||'').replace(/^\[C\d+\]\n/,'').split('\n').map(l=>l.trim()).filter(Boolean);
 const found=new Set();
 for(const line of lines){
  if(line===item.title||NOT_VALUE.test(line))continue;
  const text=line.replace(/\s*\b(?:Expires?|Valid (?:until|through)|Ends?)\b.*$/i,'').replace(DATES,'').replace(/\s+/g,' ').trim();
  if(/\d/.test(text)&&text!==item.title)found.add(text);
 }
 const [only]=[...found];
 return found.size===1&&only.length<=OFFER_VALUE_MAX&&!/[<>\u0000-\u001f]/.test(only)&&!/(?:\d[ -]?){9,}/.test(only)?only:null;
}
const OFFER_VALUE_MAX=60;
export function offerReadings(items,coverage,cards){
 return cards.map(card=>{
  const own=items.filter(i=>i.kind==='offer'&&i.cardId===card.id),rows=[],seen=new Set();
  for(const i of own){const valueText=offerValueText(i);if(!valueText||!i.title||i.title.length>80||(i.status!=='added'&&i.status!=='available'))continue;const key=i.status+'|'+i.title+'|'+valueText;if(seen.has(key))continue;seen.add(key);rows.push({merchant:i.title,valueText,endDate:i.date||null,status:i.status});}
  const stated=coverage.filter(c=>c.cardId===card.id),expected=stated.reduce((n,c)=>n+c.expected,0);
  const complete=offerCoverage(own,coverage,[card]).complete&&rows.length===own.length;
  const outcome=complete?'complete':!rows.length&&expected>0?'structure_changed':'partial';
  return {id:card.id,complete,outcome,offers:rows};
 });
}
