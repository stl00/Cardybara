// The wallet's "which card" entry: the same engine as the chat's choose_card tool, with no model in between.
import {chooseCard,chargedFee,PURCHASE_CATEGORIES} from './cardDecision.js';
import {matchCardProduct} from './productCatalog.js';

/** The categories offered on the wallet entry, in display order; each is one the engine knows. */
export const QUICK_CATEGORIES=['dining','supermarket','gas','online-retail','flight','hotel','travel','transit','streaming','drugstore','entertainment','other'].filter(c=>PURCHASE_CATEGORIES.includes(c));
const MAX_OTHERS=3,MAX_CHANGES=3;
const SIMPLE_CHANGES=new Set(['credit-if-it-applies','higher-rate-if','if-coded-differently','cap','foreign-fee-unknown','foreign-fee-may-apply']);

/** Billing currencies of the held cards the engine can compare, the one most cards bill in first; ties keep wallet order. */
export function walletCurrencies(cards=[]){
 const counts=new Map();
 for(const pool of [cards.filter(c=>matchCardProduct(c).status==='matched'),cards]){
  for(const c of pool)if(c.currency)counts.set(c.currency,(counts.get(c.currency)||0)+1);
  if(counts.size)break;
 }
 return [...counts].sort((a,b)=>b[1]-a[1]).map(([currency])=>currency);
}
/** ISO 4217 "no currency": a currency no held card bills in, so every card is compared with its foreign fee. */
export const OTHER_CURRENCY='XXX';

/** The purchase as the engine reads it. Blank fields stay out, so the engine states its own assumptions. */
export function purchaseArgs({category,amount,merchant,currency}={}){
 const args={category:PURCHASE_CATEGORIES.includes(category)?category:'other'};
 if(Number.isFinite(amount)&&amount>0)args.amount=amount;
 const name=String(merchant||'').trim().slice(0,80);if(name)args.merchant=name;
 if(currency)args.currency=currency;
 return args;
}

const earnOf=row=>row?{rate:row.earn.rate,unit:row.earn.unit,reward:row.earn.reward??null,programme:row.earn.programme||null,isCash:!!row.earn.isCash,...(row.earn.nonCash?{nonCash:true,rewardCurrency:row.earn.rewardCurrency}:{}),...(row.earn.via?{via:row.earn.via}:{}),...(row.earn.capExceeded?{capExceeded:true}:{}),...(row.creditedSpendMayNotEarn?{creditedSpendMayNotEarn:true}:{})}:null;
const round2=n=>Math.round(n*100)/100;
/**
 * What a row returns per 100 of spend, as the engine valued it: cash at its rate, points at the value per point it
 * used, and null for points with no value. A counted credit is not in it (it is not a rate); a cap the amount runs
 * past blends the rates, and a foreign transaction fee the row is charged is taken off. Display only: the ranking is
 * the engine's.
 */
export function effectivePercent(row,amount){
 const earn=row?.earn;if(!earn)return null;
 if(row.valueAfterForeignFee!=null)return row.netPercentAfterForeignFee;
 // Past a cap whose lower rate is not recorded, no single percentage is true.
 if(earn.capExceeded&&earn.reward==null)return null;
 const cents=earn.isCash?null:row.centsPerPoint??null;
 if(!earn.isCash&&cents==null)return null;
 if(earn.capExceeded&&earn.reward!=null&&Number.isFinite(amount)&&amount>0)return round2((earn.isCash?earn.reward:earn.reward*cents/100)/amount*100);
 const fee=chargedFee(row)||0;
 if(earn.isCash)return fee?round2(earn.rate-fee):earn.rate;
 return round2((earn.unit==='HKD-per-mile'?cents/earn.rate:earn.rate*cents)-fee);
}
/** The money a row comes to on a money basis: cash and counted credit, or points at their value; else null. */
function moneyOf(row){
 if(row.valueAfterForeignFee!=null)return row.valueAfterForeignFee;
 if(row.earn.isCash)return row.earn.reward==null?null:round2(row.earn.reward+(row.countedCredit?.value||0));
 return row.valueAtPointValue??null;
}
const shown=(row,amount,money)=>({card:row.card,cardRegion:row.cardRegion||null,...earnOf(row),percent:effectivePercent(row,amount),value:money?moneyOf(row):null,foreignFee:row.foreignFee||null});

/** Runs chooseCard and keeps what the wallet shows: the choice, a few alternatives and what could change it. */
export function quickChoice(input,{cards=[],events=[],day,pointValues=[],marketDefaults=true}){
 const result=chooseCard(purchaseArgs(input),{cards,events,day,pointValues,marketDefaults});
 if(result.needsDates)return {kind:'none',assumptions:[],others:[],points:[],changes:[],excluded:0,otherCurrency:0};
 return choiceView(result);
}
/** What a screen shows of one chooseCard result; the chat draws a choose_card result with it too (#1644). */
export function choiceView(result){
 const amount=result.purchase.amount??undefined;
 const {choice}=result,lead=choice.kind==='use-card'?result.rows.find(r=>r.card===choice.card&&(!choice.cardRegion||r.cardRegion===choice.cardRegion))||result.rows.find(r=>r.card===choice.card):null;
 return {
  kind:choice.kind,
  card:choice.card||null,
  cardRegion:choice.cardRegion||null,
  basis:choice.basis||null,
  value:choice.value??null,
  currency:choice.currency||lead?.currency||null,
  certainty:choice.certainty||null,
  reasons:choice.reasons||[],
  earn:earnOf(lead),
  percent:lead?effectivePercent(lead,amount):null,
  foreignFee:lead?.foreignFee||null,
  pointValue:choice.pointValue||null,
  holdsAbove:choice.holdsAboveCentsPerPoint??null,
  credit:lead?.countedCredit||null,
  options:choice.options||[],
  others:result.rows.filter(r=>r!==lead).slice(0,MAX_OTHERS).map(r=>shown(r,amount,choice.basis==='money')),
  points:result.pointsAlternatives.slice(0,MAX_OTHERS),
  changes:result.couldChange.filter(c=>SIMPLE_CHANGES.has(c.kind)).slice(0,MAX_CHANGES),
  assumptions:result.assumptions,
  excluded:result.excluded.length,
  otherCurrency:result.otherCurrencyCards.length,
  sources:lead?.sources||[]
 };
}

/**
 * The entry never asks for a currency (owner 2026-12-25): the answer is for the currency most held cards bill in, and
 * `elsewhere` says which card to use when paying in each of the wallet's other currencies and in any other one. Every
 * card is compared net of its own foreign transaction fee. The amount is in the main currency, so elsewhere compares rates.
 */
export function choicesByCurrency(input,context){
 const [main,...rest]=walletCurrencies(context.cards);
 const result=quickChoice({...input,currency:main},context);
 const elsewhere=!main?[]:[...rest,OTHER_CURRENCY].map(currency=>({currency,choice:quickChoice({...input,amount:null,currency},context)})).filter(e=>e.choice.kind==='use-card');
 return {currency:main||null,result,elsewhere};
}
