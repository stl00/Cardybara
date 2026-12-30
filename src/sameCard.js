import {matchCardProduct} from './productCatalog.js';
// The one rule for "these last digits name the same card" (stl00/Cardybara#580, #1614). Sources differ in how many digits
// they show: Plaid's mask has four, some bank pages show five. Equal digits match, and four digits match the last four of
// five. Two five-digit tails that differ are two cards. The rule knows digit lengths only, never an issuer or a card.
export const sameDigits=(a,b)=>typeof a==='string'&&typeof b==='string'&&!!a&&!!b
 &&(a===b||(a.length!==b.length&&Math.min(a.length,b.length)===4&&Math.max(a.length,b.length)===5&&a.slice(-4)===b.slice(-4)));
/** Whether a card as shown has these digits: its own, or the bank's reading under the user's correction. */
export const hasDigits=(card,tail)=>[card.tail,card.detected?.tail].some(t=>sameDigits(t,tail));
export const isBankPage=c=>c.identitySource==='bank-page';
/** A bank-page row stored with four digits whose page now shows five: the merge treats it as the row that joins. */
export const isShortPage=(old,page)=>isBankPage(old)&&isBankPage(page)&&old.tail?.length===4&&page.tail?.length===5;
/** The product a card is, by the user's choice or by recognition; null when neither names exactly one. */
export function productOf(card,choices=[]){
 const picked=choices.find(c=>c.cardId===card.id)?.productId;
 if(picked)return picked;
 const m=matchCardProduct({...card,productId:undefined});
 return m.status==='matched'?m.product.id:null;
}
/** A pair the user said is two cards (`cardMerges.declined`), in either order. */
export const isDeclined=(a,b,declined=[])=>declined.some(d=>(d.manualId===a.id&&d.bankId===b.id)||(d.manualId===b.id&&d.bankId===a.id));
/**
 * "The same card" among `cards`: same bank, same digits, not declined. Four digits against five is weaker evidence than
 * equal digits, so there two different known products are two cards, and four digits that fit two different five-digit
 * tails of the list fit neither: which one it is, is the user's to say.
 */
export function cardMatcher(cards,{choices=[],declined=[]}={}){
 const fits=(a,b)=>{
  if(a.bank!==b.bank||!sameDigits(a.tail,b.tail)||isDeclined(a,b,declined))return false;
  if(a.tail===b.tail)return true;
  const pa=productOf(a,choices),pb=productOf(b,choices);
  return !pa||!pb||pa===pb;
 };
 return (a,b)=>{
  if(!fits(a,b))return false;
  if(a.tail===b.tail)return true;
  const [four,five]=a.tail.length===4?[a,b]:[b,a];
  return !cards.some(c=>c?.tail?.length===5&&c.tail!==five.tail&&fits(four,c));
 };
}
