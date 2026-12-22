// The basic facts of one card, shown without a tap (#1373): published fee, next fee date, earning rates, foreign fee.
// Everything is a published rule in force that day, except the net fee, which only comes from the user's own records.
import data from './data/earning-categories.json' with {type:'json'};
import {queryKnowledge,knowledgeManifest} from './knowledge.js';
import {matchCardProduct} from './productCatalog.js';
import {profileForCard} from './benefitRules.js';
import {anniversaryCredits,walletDay} from './personalBenefits.js';
import {nextFeeDay} from './feeDate.js';
import {actualCost,feeCycles} from './costTracking.js';
import {isClosedCard} from './heldCards.js';

export const SHORT_RATES=4;
// Spend per mile runs the other way: fewer dollars per mile earns more.
const worth=r=>r.unit==='HKD-per-mile'?1/r.multiplier:r.multiplier;
const isBase=r=>!!data.spendCategories[r.label]?.some(c=>c.base);

/** Every rate, best first with the base rate last, and the few to show before "all N". */
export function orderRates(rates){
 const base=rates.filter(isBase),all=[...rates.filter(r=>!isBase(r)).sort((a,b)=>worth(b)-worth(a)),...base];
 return {all,noBase:all.length>0&&!base.length,short:all.length<=SHORT_RATES?all:[...all.slice(0,SHORT_RATES-1),base.length?base.at(-1):all[SHORT_RATES-1]]};
}
/**
 * There are no facts when the product is not known ('unconfirmed', the user can pick it), or when the issuer has several
 * versions of it with different terms ('variant', no choice settles that). In a known product, null means not verified, never zero or none.
 */
export function cardFacts(card,{asOf=walletDay(),costEvents=[]}={}){
 const match=matchCardProduct(card),profile=profileForCard(card);
 if(match.status!=='matched')return {state:'unconfirmed'};
 if(profile?.coverage==='variant-unconfirmed')return {state:'variant'};
 // A clock behind the shipped knowledge must not hide rules checked since.
 const day=asOf<knowledgeManifest.asOf?knowledgeManifest.asOf:asOf;
 const rules=queryKnowledge({productId:match.product.id,asOf:day}).rules,fees=rules.filter(r=>r.kind==='fee');
 const primary=fees.find(r=>r.terms.cardholderRole==='primary'),foreign=fees.find(r=>r.terms.period==='foreign-transaction');
 const amount=primary?.terms.amount??null,resets=anniversaryCredits(card,asOf).length>0;
 const cycle=feeCycles(costEvents,card.id).find(e=>e.value.start<=asOf&&e.value.end>=asOf),paid=actualCost(cycle);
 const next=nextFeeDay(card.feeDate,asOf),dated=!isClosedCard(card)&&(amount!==0||resets);
 return {
  state:'known',
  fee:{amount,currency:primary?.terms.currency||null,paid:paid==null?null:{amount:paid,currency:cycle.value.currency}},
  // Only a card that charges a fee, or whose credits reset on the card year, needs the date.
  feeDate:!dated?null:next?{day:next,resetOnly:amount===0}:amount>0||resets?{day:null,resetOnly:amount===0}:null,
  rates:orderRates(rules.filter(r=>r.kind==='earning-rate').map(r=>({label:r.terms.spendCategory,multiplier:r.terms.multiplier,unit:r.terms.unit,condition:r.content.summary}))),
  foreignFee:foreign?{rate:foreign.terms.rate,condition:foreign.content.summary}:null,
 };
}
// Says nothing about this card; it would bury the caps that do.
const BOILERPLATE='公布赚取比例；类别范围和限额以条款为准。';
/** The conditions behind the rates, each said once with the categories it covers. */
export function rateConditions(rates){
 const groups=new Map();
 for(const r of rates)if(r.condition&&r.condition!==BOILERPLATE)groups.set(r.condition,[...(groups.get(r.condition)||[]),r.label]);
 return [...groups].map(([condition,labels])=>({condition,labels:labels.length===rates.length?[]:labels}));
}
