// Which card for this purchase. Code compares every held card; the model only collects the facts and explains the result.
import {heldCards} from './heldCards.js';
// Points are valued at the user's own value (said in the chat, or set in settings), else a published default (#193);
// the basis rides along with every value. Nothing here is per-card code: new cards join through their earning rules.
import data from './data/earning-categories.json' with {type:'json'};
import {queryKnowledge,knowledgeEntities,knowledgeSources} from './knowledge.js';
import {matchCardProduct} from './productCatalog.js';
import {queryCredits} from './creditQuery.js';
import {resolveTripDates,isRealDate} from './tripDates.js';
import {valuationFor,resolvePointValue} from './pointValues.js';
export const PURCHASE_CATEGORIES=['dining','supermarket','wholesale','gas','ev-charging','online-retail','drugstore','flight','hotel','vacation-rental','car-rental','transit','streaming','entertainment','travel','utilities','telecom','office','advertising','shipping','fitness','housing','other'];
// Rent, a mortgage or HOA dues billed with them. Never priced at a card's everyday rate (#1384): the payment goes through a
// landlord or servicer whose card acceptance and fee are unknown, and Bilt's housing earning has its own rule.
const HOUSING_WORDS=/房租|租金|交租|付租|租房|房贷|房貸|按揭|月供|供楼|供樓|物业费|物業費|管理费|管理費|\b(?:rent|rents|mortgages?|hoa|landlord|housing payments?)\b/i;
// A rented car, tool or dress is a rental, not a housing payment.
const NOT_HOUSING=/租车|租車|租设备|租設備|租衣|租赁车|租賃車|rent(?:ing|s)?\s+(?:a|an|the|my)?\s*(?:car|cars|truck|van|bike|scooter|equipment|tools?|dress|gown|suit|tux|movie|jet|boat|rv|camper)\b|rent the runway|rent-a-|car rentals?|equipment rentals?|rental cars?|\bhertz\b|\bavis\b|\benterprise rent/i;
export function looksLikeHousing(...texts){const t=norm(texts.filter(Boolean).join(' \n '));return !!t&&HOUSING_WORDS.test(t)&&!NOT_HOUSING.test(t);}
export const PURCHASE_CHANNELS=['direct','portal','wallet'];
const MAX_ROWS=8;
const CREDIT_USE={dining:'dining',supermarket:'shopping',wholesale:'shopping','online-retail':'shopping',drugstore:'shopping',flight:'airline',hotel:'hotel','vacation-rental':'hotel','car-rental':'travel',transit:'ride-share',travel:'travel',streaming:'entertainment',entertainment:'entertainment',fitness:'fitness'};
const norm=s=>String(s||'').normalize('NFKC').toLowerCase();
const clausesFor=rule=>data.spendCategories[rule.terms.spendCategory]||null;
export const earningClauses=clausesFor;
const expandUses=uses=>(uses||[]).flatMap(u=>u==='any-travel'?data.travelUses:[u]);
export function merchantGroupsFor(merchant){const m=norm(merchant);return m?Object.entries(data.merchantGroups).filter(([,g])=>g.aliases.some(a=>m.includes(a))).map(([name])=>name):[];}
const unitCurrency=unit=>unit==='HKD-per-mile'?'HKD':unit.match(/-per-([A-Z]{3})$/)?.[1]||null;
// Per unit of spend on one scale, since HKD-per-mile runs the other way.
const effectiveRate=terms=>terms.unit==='HKD-per-mile'?1/terms.multiplier:terms.multiplier;
function capOf(terms){
 const spend=terms.spendCap;
 if(spend&&Number.isFinite(spend.amount))return {amount:spend.amount,currency:spend.currency||null,period:spend.period||null};
 if(Number.isFinite(terms.annualSpendCap))return {amount:terms.annualSpendCap,currency:terms.capCurrency||null,period:'calendar-year'};
 if(Number.isFinite(terms.sharedQuarterlySpendCap))return {amount:terms.sharedQuarterlySpendCap,currency:terms.capCurrency||null,period:'calendar-quarter'};
 if(Number.isFinite(terms.monthlySpendCap))return {amount:terms.monthlySpendCap,currency:terms.capCurrency||null,period:'calendar-month'};
 return null;
}
function programmeOf(rule,product){
 const id=rule.programmeIds?.[0]||product.transferProgrammeId,named=id&&knowledgeEntities.programmes.find(p=>p.id===id)?.name;
 return named||product.rewardPrograms?.[0]||null;
}
/** A clause is live, needs something the purchase didn't state, or doesn't apply. */
function matchClause(clause,purchase,card){
 const groups=merchantGroupsFor(purchase.merchant),foreign=isForeign(purchase,card),needs=[];
 // With no country, home is assumed only for the card's own currency: paying in another one is not a US supermarket.
 if(clause.country&&(purchase.country||(purchase.currency&&purchase.currency!==card.currency?null:card.region))!==clause.country)return null;
 if(clause.country&&!purchase.country)needs.push('country-assumed-domestic');
 if(clause.foreign&&!foreign)return null;
 if(clause.minAmount&&!(Number.isFinite(purchase.amount)&&purchase.currency===unitOrCard(card)&&purchase.amount>=clause.minAmount))return null;
 if(clause.merchants&&!clause.merchants.some(m=>groups.includes(m)))return null;
 if(clause.uses&&!expandUses(clause.uses).includes(purchase.category))return null;
 if(clause.channel&&purchase.channel&&clause.channel!==purchase.channel)return null;
 // A portal rate is the issuer's own portal: booking on another bank's portal doesn't earn it.
 if(clause.channel==='portal'&&!(purchase.channel==='portal'&&samePortal(purchase.portal,clause.via)))return {needs:[...needs,'booked-through-portal'],via:clause.via,optional:true};
 if(clause.channel==='direct'&&!purchase.channel)needs.push('direct-assumed');
 if(clause.condition)return {needs:[...needs,clause.condition],optional:true};
 if(!clause.base&&!clause.minAmount&&!clause.foreign&&!clause.merchants)needs.push('merchant-coding-not-guaranteed');
 return {needs,via:clause.via,optional:false,base:!!clause.base};
}
const unitOrCard=card=>card.currency;
// A portal is named by its issuer, not by a word every portal shares, so "Travel" alone matches none.
const PORTAL_WORDS=new Set(['travel','business','portal','the','and','com','hotels','cars','resorts','entertainment','one']);
const portalTokens=name=>norm(name).replace(/\.com\b/g,' ').replace(/travel/g,' ').split(/[^a-z0-9]+/).filter(w=>w.length>=3&&!PORTAL_WORDS.has(w));
const samePortal=(named,via)=>{const a=portalTokens(named),b=new Set(portalTokens(via));return a.some(w=>b.has(w));};
const isForeign=(purchase,card)=>!!(purchase.country&&purchase.country!==card.region||purchase.currency&&purchase.currency!==card.currency);
function earnFor(rule,purchase,card,spend,baseRate){
 const {multiplier,unit}=rule.terms,currency=unitCurrency(unit),amountKnown=Number.isFinite(spend)&&purchase.currency&&(unit==='cashback-percent'?purchase.currency===card.currency:purchase.currency===currency);
 const cap=capOf(rule.terms);
 const compute=(amount,rate)=>unit==='cashback-percent'?amount*rate/100:unit==='HKD-per-mile'?amount/rate:amount*rate;
 const after=Number.isFinite(rule.terms.afterCapPercent)?rule.terms.afterCapPercent:baseRate;
 const capExceeded=!!cap&&amountKnown&&(!cap.currency||cap.currency===purchase.currency)&&spend>cap.amount;
 let reward=null;
 if(amountKnown){
  if(capExceeded)reward=after==null?null:compute(cap.amount,multiplier)+compute(spend-cap.amount,after);
  else reward=compute(spend,multiplier);
 }
 const rounded=reward==null?null:unit==='cashback-percent'?Math.round(reward*100)/100:Math.floor(reward);
 // A percent paid in a restricted reward currency (#245) is not cash back: it is named and never ranked as cash.
 const named=rule.terms.rewardCurrency||null,nonCash=named?.cash===false;
 return {rate:multiplier,unit,reward:rounded,isCash:unit==='cashback-percent'&&!nonCash,...(named?{rewardCurrency:named.name,nonCash}:{}),cap,capExceeded,...(cap?{afterCapRate:after}:{})};
}
// The user's merchant must appear in a listed name as a whole word, so "a" or "Ub" never matches.
function merchantListed(merchant,names){
 const m=merchant.trim().replace(/^the /,'');if(!m||m.length<3&&!/[\u3400-\u9fff]{2}/.test(m))return false;
 const latin=/^[\x00-\x7f]+$/.test(m),pattern=latin?new RegExp('(?<![a-z0-9])'+m.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?![a-z0-9])'):null;
 // It must also be most of the listed name, so "Factory" doesn't stand for The Cheesecake Factory.
 // A bracketed alias, as in Grubhub（含Seamless）, is a name of its own.
 const candidates=names.flatMap(n=>[n.replace(/[（(][^)）]*[)）]/g,''),...[...n.matchAll(/[（(](?:含|incl\.?\s*)?([^)）]+)[)）]/g)].map(x=>x[1])]).map(n=>norm(n).trim().replace(/^the /,'')).filter(Boolean);
 return candidates.some(name=>(latin?pattern.test(name):name.includes(m))&&m.length>=name.length*0.5);
}
function creditsFor(card,purchase,day,events){
 const use=CREDIT_USE[purchase.category];if(!use)return [];
 const result=queryCredits({use,when:purchase.date},{cards:[card],events,day,purchase});if(!result.groups)return [];
 const merchant=norm(purchase.merchant);
 return [...result.groups.markedUnused,...result.groups.unknownStatus].filter(i=>!purchase.currency||i.currency===purchase.currency).map(i=>{
  const listed=merchantListed(merchant,i.coupon?.eligibleMerchants||[]);
  // A partly used credit with no recorded amount has an unknown remainder, so it can't be counted.
  const remaining=i.status==='partial'?i.remainingByMark??null:i.remainingByMark??i.publicLimit,perUse=i.perTransactionCap||i.coupon?.redemption?.perCouponAmount||null;
  const room=[remaining,perUse].filter(Number.isFinite);
  const value=Number.isFinite(purchase.amount)&&room.length?Math.min(purchase.amount,...room):null;
  // A credit its own sourced fields rule out is never counted, whatever the merchant list says.
  const applies=i.decision?.status||'conditional';
  return {title:i.title,titles:i.titles,status:i.status,applies,...(i.decision?.unmet?{notApplicableBecause:i.decision.unmet}:{}),...(i.decision?.needs?{needs:i.decision.needs}:{}),value,currency:i.currency,merchantListed:listed,enrollment:i.enrollment,channels:i.channels,minimumNights:i.minimumNights,condition:i.condition,cycleEnd:i.cycle?.end||null,counted:listed&&applies!=='not-applicable'&&['unused','partial'].includes(i.status)&&value!=null};
 });
}
const round2=n=>Math.round(n*100)/100;
const round4=n=>Math.round(n*1e4)/1e4;
/**
 * The card's own foreign transaction fee for a purchase in another currency or abroad (#661), else null. No rule means
 * unknown, never zero. A recorded fee is charged when the purchase currency differs from the billing currency, or when
 * it is abroad with no currency given (local currency assumed). Abroad in the billing currency, a non-zero fee may or
 * may not be charged, so it is shown and not subtracted.
 */
function foreignFeeOf(productId,purchase,card){
 if(!isForeign(purchase,card))return null;
 const rule=queryKnowledge({productId,kind:'fee',asOf:purchase.date}).rules.find(r=>r.terms.period==='foreign-transaction');
 if(!rule)return {status:'unknown'};
 const rate=rule.terms.rate,sameCurrency=purchase.currency===card.currency;
 return {status:'recorded',rate,applies:rate===0||!sameCurrency?'yes':'unconfirmed',...(rate>0&&!purchase.currency?{currencyAssumed:true}:{}),reviewDue:rule.assessment.reviewDue,sources:knowledgeSources(rule.evidence.sourceIds).map(s=>({title:s.title,url:s.url}))};
}
function evaluateCard(card,purchase,{day,events}){
 const match=matchCardProduct(card);
 if(match.status!=='matched'||!match.product?.id)return {excluded:{card:card.name,cardRegion:card.region,reason:'product-unmatched'}};
 const rules=queryKnowledge({productId:match.product.id,kind:'earning-rate',asOf:purchase.date}).rules;
 if(!rules.length)return {excluded:{card:card.name,cardRegion:card.region,reason:'no-earning-rules'}};
 const unclassified=rules.filter(r=>!clausesFor(r)).map(r=>r.id);
 const live=[],optional=[];
 for(const rule of rules){
  for(const clause of clausesFor(rule)||[]){
   const hit=matchClause(clause,purchase,card);if(!hit)continue;
   (hit.optional?optional:live).push({rule,...hit});
  }
 }
 const best=rows=>[...rows].sort((a,b)=>effectiveRate(b.rule.terms)-effectiveRate(a.rule.terms))[0]||null;
 const chosen=best(live);
 if(!chosen)return {excluded:{card:card.name,cardRegion:card.region,reason:'no-rule-for-this-purchase',unclassified}};
 const base=best(live.filter(x=>x.base));
 const credits=creditsFor(card,purchase,day,events),counted=credits.find(c=>c.counted)||null;
 const creditValue=counted?counted.value:0;
 const spend=Number.isFinite(purchase.amount)?purchase.amount-(chosen.rule.terms.creditedSpendMayNotEarn?creditValue:0):null;
 const earn=earnFor(chosen.rule,purchase,card,spend,base?base.rule.terms.multiplier:null);
 const reasons=[...new Set(chosen.needs)];
 if(earn.cap)reasons.push('remaining-cap-unknown');
 if(earn.capExceeded)reasons.push('cap-exceeded');
 const foreign=isForeign(purchase,card);
 const fee=foreignFeeOf(match.product.id,purchase,card),{reviewDue:feeReviewDue,sources:feeSources=[],...foreignFee}=fee||{};
 if(fee?.status==='unknown')reasons.push('foreign-fee-unknown');
 if(fee?.applies==='unconfirmed')reasons.push('foreign-fee-may-apply');
 if(fee?.currencyAssumed)reasons.push('foreign-currency-assumed');
 if(chosen.rule.assessment.reviewDue||feeReviewDue)reasons.push('rule-due-for-review');
 if(counted&&counted.enrollment!=='not-required')reasons.push('credit-enrollment-unconfirmed');
 const programme=earn.isCash?null:earn.rewardCurrency||programmeOf(chosen.rule,match.product);
 return {row:{
  card:card.name,cardRegion:card.region,currency:card.currency,foreign,...(fee?{foreignFee}:{}),
  earn:{...earn,programme,spendCategory:chosen.rule.terms.spendCategory,...(chosen.via?{via:chosen.via}:{})},
  ...(chosen.rule.terms.creditedSpendMayNotEarn&&counted?{creditedSpendMayNotEarn:true}:{}),
  credits,countedCredit:counted?{title:counted.title,value:counted.value}:null,
  certainty:reasons.length?'conditional':'confirmed',reasons,
  optional:optional.map(o=>({rate:o.rule.terms.multiplier,unit:o.rule.terms.unit,spendCategory:o.rule.terms.spendCategory,needs:o.needs,...(o.via?{via:o.via}:{})})),
  sources:[...knowledgeSources(chosen.rule.evidence.sourceIds).map(s=>({title:s.title,url:s.url})),...feeSources],
  unclassified,_baseRate:base?base.rule.terms:null
 }};
}
const programmeAliases={'membership rewards':['mr','membership rewards'],'ultimate rewards':['ur','ultimate rewards'],'thankyou':['ty','thankyou','thank you'],'cathay':['asia miles','cathay']};
// Only these run separately per region, so only they need the region named.
const REGIONAL=['membership rewards','ultimate rewards','thankyou'];
const REGION_TOKEN=/(?:^|\s)(us|hk|ca)$/;
/** A value is in cents of the card's own currency. A bare MR or UR means the US programme; another region must be named. */
export function pointValueFor(programme,card,region,values){
 if(!values)return null;
 // A co-brand card with no recorded programme can still be valued by the name on the card.
 const name=norm(programme||card),nameRegion=name.match(REGION_TOKEN)?.[1]||region.toLowerCase();
 for(const [key,cents] of Object.entries(values)){
  const k=norm(key).trim(),keyRegion=k.match(REGION_TOKEN)?.[1]||'us',base=k.replace(REGION_TOKEN,'').trim();
  if(REGIONAL.some(full=>name.includes(full))&&keyRegion!==nameRegion)continue;
  if(base&&(name.includes(base)||Object.entries(programmeAliases).some(([full,aliases])=>name.includes(full)&&aliases.includes(base))))return cents;
 }
 return null;
}
export const POINT_VALUE_NAMES=new Set([...Object.values(programmeAliases).flat(),...knowledgeEntities.programmes.map(p=>norm(p.name)),...Object.keys(data.merchantGroups),'membership rewards','ultimate rewards','hilton honors','marriott bonvoy','world of hyatt','ihg one rewards','asia miles','avios','aeroplan','atmos','skymiles','mileageplus','rapid rewards','aadvantage','venture','capital one','bilt']);
/** The programmes a held card earns points into, by its earning rules; cash back is left out. */
export function cardEarnings(card,asOf){
 const match=matchCardProduct(card);if(match.status!=='matched')return [];
 const seen=new Map();
 for(const rule of queryKnowledge({productId:match.product.id,kind:'earning-rate',asOf}).rules){if(rule.terms.unit==='cashback-percent')continue;const programme=programmeOf(rule,match.product);seen.set(programme+'|'+rule.terms.unit,{programme,unit:rule.terms.unit});}
 return [...seen.values()];
}
/** The value per point a row is compared at: said in the chat, else the user's setting, else the default, else none. */
function pointValueOf(row,{stated,overrides,marketDefaults}){
 const entry=valuationFor({programme:row.earn.programme,card:row.card,region:row.cardRegion,currency:row.currency,unit:row.earn.unit});
 const said=pointValueFor(row.earn.programme,row.card,row.cardRegion,stated);
 if(said!=null)return {...(entry?{programmeId:entry.id,programme:entry.name}:{programme:row.earn.programme||row.card}),cents:said,currency:row.currency,basis:'stated'};
 return resolvePointValue(entry,overrides,{marketDefaults});
}
/** Cash a row is sure of, and points at the value resolved for them. */
function valueOf(row,values){
 const credit=row.countedCredit?.value||0,earn=row.earn;
 if(earn.isCash)return {value:earn.reward==null?null:round2(earn.reward+credit),valued:false};
 const pointValue=pointValueOf(row,values),cents=pointValue?.cents;
 if(cents!=null&&earn.reward!=null)return {value:round2(earn.reward*cents/100+credit),valued:true,centsPerPoint:cents,pointValue};
 // No amount: a valued programme still compares as a percent of spend.
 if(cents!=null)return {value:credit||null,valued:true,centsPerPoint:cents,pointValue,valuedRate:earn.unit==='HKD-per-mile'?cents/earn.rate:earn.rate*cents};
 return {value:credit||(earn.reward==null?null:0),valued:false};
}
/** The fee a row is sure to be charged, in percent; null when there is none to subtract or it is not known. */
export const chargedFee=row=>row.foreignFee?.applies==='yes'?row.foreignFee.rate:null;
// US dollars per unit, as a range wide enough to hold for years (HKD: its official 7.75-7.85 band). Only for telling
// whether an amount is surely within or past a spend cap; never a rate to convert or show money with.
const USD_RANGE={USD:[1,1],HKD:[1/7.85,1/7.75],CAD:[0.55,1.15],GBP:[1,2.2]};
function capRange(cap,cardCurrency,currency){
 const from=USD_RANGE[cap.currency||cardCurrency],to=USD_RANGE[currency];
 return from&&to?{sure:cap.amount*from[0]/to[1],most:cap.amount*from[1]/to[0]}:null;
}
/**
 * A card billed in another currency beside home cards: its reward is a share of spend, so what is left after its own
 * foreign transaction fee is that share of the stated amount. Past the part surely within a spend cap only the
 * after-cap rate counts (none recorded: nothing), so a capped rate is never overstated.
 */
function netOfFee(s,{amount,currency}){
 const earn=s.row.earn,percent=earn.isCash?earn.rate:s.valuedRate;
 if(percent==null||!currency||!Number.isFinite(amount)||amount<=0)return s;
 let reward=percent*amount/100,row=s.row;
 if(earn.cap){
  const range=capRange(earn.cap,row.currency,currency),within=Math.min(amount,range?.sure??0);
  const after=earn.afterCapRate==null?0:percent*effectiveRate({unit:earn.unit,multiplier:earn.afterCapRate})/effectiveRate({unit:earn.unit,multiplier:earn.rate});
  reward=(percent*within+after*(amount-within))/100;
  if(range&&amount>range.most)row={...row,earn:{...earn,capExceeded:true},reasons:[...new Set([...row.reasons,'cap-exceeded'])]};
 }
 const net=reward-chargedFee(row)*amount/100,value=round2(net);
 return {...s,row,value,foreignValue:value,foreignPercent:round2(net/amount*100)};
}
function compare(rows,values,purchase){
 // A card billed in another currency joins the home cards once its fee is recorded and sure to be charged (or none).
 // With the fee unknown it stays outside: beside cards with no fee, an unknown one is not taken as zero.
 const currency=purchase.currency,home=rows.some(r=>!r.foreign),pool=home?rows.filter(r=>!r.foreign||chargedFee(r)!=null):rows;
 const scored=pool.map(row=>({row,currency,...valueOf(row,values)})).map(s=>home&&s.row.foreign?netOfFee(s,purchase):s);
 const moneyBasis=scored.some(s=>s.value!=null)&&scored.filter(s=>s.row.earn.isCash).every(s=>s.value!=null);
 // Without an amount, or across currencies, only cash rates can be compared.
 const gross=s=>moneyBasis?(s.value??-1):s.row.earn.isCash?s.row.earn.rate:s.valuedRate??-1;
 // A rate comparison is net of the foreign transaction fee. An unvalued row stays unvalued: there is nothing to net.
 const valuedRow=s=>s.row.earn.isCash||s.valuedRate!=null;
 const rank=s=>!moneyBasis&&valuedRow(s)?round4(gross(s)-(chargedFee(s.row)||0)):gross(s);
 // In another currency an unrecorded fee is not zero: a card whose return is known to cover its fee comes first,
 // then cards whose fee is unknown, then cards known to cost more than they return. Home rows are all one tier.
 // Beside home cards, a foreign card that keeps nothing after its fee comes last.
 const tier=s=>home?(s.row.foreign&&!(valuedRow(s)&&rank(s)>0)?-1:0):!s.row.foreignFee||s.row.currency===s.currency?0:!valuedRow(s)?-2:s.row.foreignFee.status==='unknown'?0:rank(s)>=0?1:-1;
 // On a tie, cash wins: a cash amount is certain, a value per point is an estimate. Then the smaller known fee.
 const feeOrder=s=>!s.row.foreignFee?0:s.row.foreignFee.rate??Infinity;
 const sorted=[...scored].sort((a,b)=>tier(b)-tier(a)||rank(b)-rank(a)||Number(!!b.row.earn.isCash)-Number(!!a.row.earn.isCash)||(feeOrder(a)===feeOrder(b)?0:feeOrder(a)<feeOrder(b)?-1:1));
 const lead=sorted.find(s=>home&&tier(s)<0?false:moneyBasis?s.value>0:s.row.earn.isCash||s.valuedRate!=null)||null;
 return {sorted,lead,moneyBasis,pool,gross,rank,outside:rows.filter(r=>!pool.includes(r))};
}
function decide(purchase,context,values){
 const rows=[],excluded=[],unclassified=[];
 for(const card of context.cards){
  const result=evaluateCard(card,purchase,context);
  if(result.excluded){excluded.push(result.excluded);unclassified.push(...(result.excluded.unclassified||[]));continue;}
  rows.push(result.row);unclassified.push(...result.row.unclassified);
 }
 return {rows,excluded,unclassified:[...new Set(unclassified)],...compare(rows,values,purchase)};
}
function resolvePurchase(raw,day,question){
 const assumptions=[],groups=merchantGroupsFor(raw.merchant);
 let date=day;
 if(raw.when){const when=resolveTripDates(raw.when,day);if(!when.ok)return {needsDates:true,reason:when.reason};date=when.start;}
 let category=raw.category||null;
 if(!category&&groups.length){category=data.merchantGroups[groups[0]].category;assumptions.push('category-from-merchant');}
 if((!category||category==='other')&&looksLikeHousing(raw.merchant,question)){category='housing';assumptions.push('category-housing-from-words');}
 if(!category){category='other';assumptions.push('category-unknown-base-rates-used');}
 if(!raw.channel)assumptions.push('channel-assumed-direct');
 if(!raw.country)assumptions.push('country-assumed-domestic-for-each-card');
 if(raw.categorySource==='inferred')assumptions.push('category-inferred-not-stated');
 if(Number.isFinite(raw.amount)&&!raw.currency)assumptions.push('amount-has-no-currency-so-rates-compared');
 if(raw.channel==='portal'&&!raw.portal)assumptions.push('portal-not-named');
 return {purchase:{category,date,merchant:raw.merchant||null,amount:Number.isFinite(raw.amount)?raw.amount:null,country:raw.country||null,currency:raw.currency||null,channel:raw.channel||null,portal:raw.portal||null,nights:Number.isInteger(raw.nights)?raw.nights:null},assumptions};
}
// Rounded up, so at the shown value the lead still holds.
const ceil2=n=>Math.ceil(Math.round(n*1e6)/1e4)/100;
const publicRow=({_baseRate,unclassified,...row})=>row;
const POINT_VALUE_NOTE='Points were compared at pointValue.cents per point, in cents of pointValue.currency. Say which value was used for each programme: basis stated is the value the user said in this chat; user is the value the user set in settings; default is a published market valuation, not the user\'s view, so say it is the default market valuation and that the user can change it in settings. Never present a default as the user\'s value, and never use any other value.';
const NON_CASH_NOTE='A row with earn.nonCash earns a restricted reward currency, named in earn.rewardCurrency, not cash back. Name that currency when you mention the card; never call it cash back, never add it to cash and never compare it with cash as if it were cash. It was ranked as cash only if a pointValue is shown for it.';
const FOREIGN_FEE_NOTE='A row with foreignFee is a purchase abroad or in another currency. status recorded: rate is that card\'s published foreign transaction fee in percent; applies yes means it was subtracted (netPercentAfterForeignFee is the earn minus the fee, in percent of spend) and 0 means the issuer says there is none; applies unconfirmed means the payment is in the card\'s own currency abroad, so whether it is charged is not confirmed and nothing was subtracted; currencyAssumed means no currency was given and the local one was assumed. status unknown: no fee is recorded for that card, so it is unknown and not zero. Say the fee, or that it is unknown, for the chosen card.';
const UNMATCHED_NOTE='Cards in excluded with reason product-unmatched were not compared: their card type is unknown. Name them, say that choosing the card type in the wallet includes them, and give them no rate, reward or benefit.';
/** A row's return net of a fee it is charged, in percent of spend; null when the row has no percent to net. */
function netAfterFee(row,percent){
 const fee=chargedFee(row),gross=row.earn.isCash?row.earn.rate:percent;
 return fee==null||gross==null?null:round2(gross-fee);
}
const whoLeads=d=>d.lead?.row||null;
const HOUSING_NOTE='A housing payment (rent, a mortgage, HOA dues billed with them) is not priced at any card\'s everyday rate. No multiplier, points total or cash-back amount is given for it and none may be stated or calculated. For a card with housingRule, the points depend on the card\'s rewards option and the everyday spend in the billing cycle: say so and point to that housing-points rule (get_card_rules or find_benefits shows it); do not give a rate or a total If the user gives the housing payment and the everyday spend in the cycle, bilt_housing_points calculates the points; only its numbers may be stated. For every other card, whether the landlord or servicer accepts cards, and any fee, are unknown: say there is no confirmed reward, not zero.';
/** Rent and mortgage payments: no everyday rate, no confirmed reward, for any card (#1384). */
function housingResult(purchase,assumptions,cards,day){
 const perCard=cards.map(card=>{
  const id=matchCardProduct(card).product?.id,rule=id?queryKnowledge({productId:id,asOf:day}).rules.find(r=>r.id===`rule.${id}.housing-points`):null;
  return rule?{card:card.name,cardRegion:card.region,status:'points-depend-on-rewards-option-and-cycle-spend',housingRule:rule.id}:{card:card.name,cardRegion:card.region,status:'acceptance-and-fee-unknown'};
 }).sort((a,b)=>Number(!!b.housingRule)-Number(!!a.housingRule)).slice(0,MAX_ROWS);
 return {tool:'choose_card',today:day,purchase,assumptions,choice:{kind:'none',reason:'housing-not-priced'},housing:{cards:perCard,note:HOUSING_NOTE},rows:[],totalRows:0,otherCurrencyCards:[],pointsAlternatives:[],couldChange:[],excluded:[],unclassifiedRules:[],limits:HOUSING_NOTE};
}
/**
 * pointValues are the user's own values from settings. marketDefaults false leaves programmes the user has not valued
 * unvalued, as before #193; tests of the comparison mechanics use it so they don't depend on the valuation table.
 */
export function chooseCard(raw,{cards,events=[],day,pointValues=[],marketDefaults=true,question=''}){
 cards=heldCards(cards);
 if(!isRealDate(day))throw TypeError('chooseCard needs the wallet day');
 const resolved=resolvePurchase(raw,day,question);
 if(resolved.needsDates)return {tool:'choose_card',today:day,needsDates:true,reason:resolved.reason,instruction:'The date phrase could not be resolved. Answer for today or ask for the date; do not guess it.'};
 const {purchase,assumptions}=resolved;
 if(purchase.category==='housing')return housingResult(purchase,assumptions,cards,day);
 const values={stated:raw.pointValues||null,overrides:Array.isArray(pointValues)?pointValues:[],marketDefaults},context={cards,events,day};
 // With cards billed in several currencies and no place or currency given, each currency is its own answer.
 const currencies=[...new Set(cards.filter(c=>matchCardProduct(c).status==='matched').map(c=>c.currency))];
 if(!purchase.country&&!purchase.currency&&currencies.length>1){
  const options=currencies.map(currency=>{const d=decide({...purchase,currency,amount:null},context,values),lead=whoLeads(d);const net=lead?netAfterFee(lead,d.lead.valuedRate):null;return {currency,card:lead?.card||null,cardRegion:lead?.cardRegion||null,rate:lead?.earn.rate??null,unit:lead?.earn.unit||null,...(lead?.foreignFee?{foreignFee:lead.foreignFee}:{}),...(net!=null?{netPercentAfterForeignFee:net}:{}),...(d.lead?.valued?{pointValue:d.lead.pointValue}:{})};});
  return {tool:'choose_card',today:day,purchase,assumptions:[...assumptions,'purchase-currency-not-given'],choice:{kind:'depends-on-currency',options},...(options.some(o=>o.pointValue)?{pointValues:options.filter(o=>o.pointValue).map(o=>o.pointValue),pointValueNote:POINT_VALUE_NOTE}:{}),...(options.some(o=>o.foreignFee)?{foreignFeeNote:FOREIGN_FEE_NOTE}:{}),rows:[],totalRows:0,otherCurrencyCards:[],pointsAlternatives:[],couldChange:[],excluded:[],unclassifiedRules:[],limits:'Cards bill in different currencies and the purchase currency was not given. Give the card and earning rate for each currency with a result, and with it the foreignFee and netPercentAfterForeignFee when present (status unknown: say the fee is unknown), then ask where or in which currency the user is paying. Do not apply the stated amount to any currency or calculate total rewards.'};
 }
 const main=decide(purchase,context,values);
 const lead=whoLeads(main),leadValue=main.lead?.value??null,couldChange=[];
 // What a different fact would do, computed rather than left for the model to reason out.
 const creditChanges=[];
 for(const s of main.sorted){
  for(const credit of s.row.credits.filter(c=>!c.counted&&c.applies!=='not-applicable'&&Number.isFinite(c.value)&&c.value>0)){
   const wouldLead=main.moneyBasis&&(s.value||0)+credit.value>(leadValue||0)&&s.row!==lead;
   creditChanges.push({kind:'credit-if-it-applies',card:s.row.card,title:credit.title,status:credit.status,value:credit.value,currency:credit.currency,merchantListed:credit.merchantListed,wouldChangeChoice:wouldLead});
  }
  // One line per card: its best rate that needs something more.
  const higher=s.row.optional.filter(o=>o.unit===s.row.earn.unit&&effectiveRate({unit:o.unit,multiplier:o.rate})>effectiveRate({unit:s.row.earn.unit,multiplier:s.row.earn.rate})).sort((a,b)=>effectiveRate({unit:b.unit,multiplier:b.rate})-effectiveRate({unit:a.unit,multiplier:a.rate}))[0];
  if(higher)couldChange.push({kind:'higher-rate-if',card:s.row.card,rate:higher.rate,unit:higher.unit,spendCategory:higher.spendCategory,needs:higher.needs,...(higher.via?{via:higher.via}:{})});
  if(s.row.earn.capExceeded||s.row.reasons.includes('remaining-cap-unknown')&&s.row===lead)couldChange.push({kind:'cap',card:s.row.card,cap:s.row.earn.cap,afterCapRate:s.row.earn.afterCapRate??null,capExceeded:s.row.earn.capExceeded});
 }
 if(lead&&lead.reasons.includes('merchant-coding-not-guaranteed')){
  const fallback=decide({...purchase,category:'other',merchant:null},context,values);
  const other=whoLeads(fallback);
  if(other&&(other.card!==lead.card||other.cardRegion!==lead.cardRegion))couldChange.push({kind:'if-coded-differently',card:other.card,cardRegion:other.cardRegion});
 }
 if(lead?.foreignFee?.status==='unknown')couldChange.push({kind:'foreign-fee-unknown',card:lead.card});
 else if(lead?.foreignFee){
  if(lead.foreignFee.applies==='unconfirmed')couldChange.push({kind:'foreign-fee-may-apply',card:lead.card,rate:lead.foreignFee.rate});
  // An unrecorded fee could be small or none: name the best such card that earns more than the lead keeps.
  const hidden=main.moneyBasis?null:main.sorted.filter(s=>s.row.foreignFee?.status==='unknown'&&main.gross(s)>main.rank(main.lead)).sort((a,b)=>main.gross(b)-main.gross(a))[0];
  if(hidden)couldChange.push({kind:'foreign-fee-unknown',card:hidden.row.card});
 }
 if(raw.alternateCategory&&raw.alternateCategory!==purchase.category){
  const other=whoLeads(decide({...purchase,category:raw.alternateCategory},context,values));
  couldChange.push({kind:'if-category-is',category:raw.alternateCategory,card:other?.card||null,wouldChangeChoice:!!other&&other.card!==lead?.card});
 }
 // Credits that would change the choice come first; the list stays short.
 couldChange.push(...creditChanges.sort((a,b)=>Number(b.wouldChangeChoice)-Number(a.wouldChangeChoice)||b.value-a.value).slice(0,4));
 // Points against the lead: the value per point at which each programme overtakes it, whatever value it was compared at.
 const pointsAlternatives=[];
 for(const s of main.sorted.filter(s=>!s.row.earn.isCash&&s.row!==lead)){
  const credit=s.row.countedCredit?.value||0,points=s.row.earn.reward,gap=main.moneyBasis&&leadValue!=null?leadValue-credit:null;
  const nonCash=!!s.row.earn.nonCash;
  pointsAlternatives.push({card:s.row.card,cardRegion:s.row.cardRegion,programme:s.row.earn.programme,rate:s.row.earn.rate,unit:s.row.earn.unit,points,...(s.row.foreignFee?{foreignFee:s.row.foreignFee}:{}),...(nonCash?{nonCash,rewardCurrency:s.row.earn.rewardCurrency}:{}),...(gap!=null&&points>0&&!nonCash?{breakEvenCentsPerPoint:round2(Math.max(gap,0)/points*100)}:{}),...(s.valued?{pointValue:s.pointValue,...(main.moneyBasis&&s.value!=null?{valueAtPointValue:s.value}:{})}:{})});
 }
 // A points lead holds down to the value per point at which the next card would catch it.
 const leadPoints=main.lead?.valued&&main.moneyBasis&&lead.earn.reward>0?lead.earn.reward:null;
 // A runner-up valued in the same programme moves with the same value, so it can't set the threshold.
 const sameProgramme=s=>s.valued&&s.pointValue.programme===main.lead.pointValue.programme&&s.pointValue.currency===main.lead.pointValue.currency;
 const runnerUp=leadPoints?Math.max(0,...main.sorted.filter(s=>s!==main.lead&&s.value!=null&&!sameProgramme(s)).map(s=>s.value)):null;
 const choice=lead
  ?{kind:'use-card',card:lead.card,cardRegion:lead.cardRegion,basis:main.moneyBasis?'money':lead.earn.isCash?'cash-rate':'rate-at-point-value',value:main.moneyBasis?leadValue:null,currency:purchase.currency,valuedPoints:!!main.lead.valued,...(main.lead.valued?{pointValue:main.lead.pointValue,...(leadPoints?{holdsAboveCentsPerPoint:ceil2(Math.max(runnerUp-(lead.countedCredit?.value||0),0)/leadPoints*100)}:{})}:{}),certainty:lead.certainty,reasons:lead.reasons,...(lead.foreignFee?{foreignFee:lead.foreignFee}:{})}
  :main.rows.length?{kind:'points-depends',reason:'no-cash-card-and-no-point-value'}:{kind:'none',reason:'no-eligible-card'};
 // Every value used, once, with whose number it is: the answer must say so and never call a default the user's.
 const used=new Map();for(const s of main.sorted)if(s.valued)used.set(s.pointValue.programme+'|'+s.pointValue.basis,s.pointValue);
 return {
  tool:'choose_card',today:day,purchase,assumptions,choice,
  rows:main.sorted.slice(0,MAX_ROWS).map(s=>({...publicRow(s.row),...((s.foreignPercent??netAfterFee(s.row,s.valuedRate))!=null?{netPercentAfterForeignFee:s.foreignPercent??netAfterFee(s.row,s.valuedRate)}:{}),...(s.foreignValue!=null?{valueAfterForeignFee:s.foreignValue}:{}),...(s.valued?{valueAtPointValue:s.value,centsPerPoint:s.centsPerPoint,pointValue:s.pointValue,...(s.valuedRate!=null?{percentAtPointValue:round2(s.valuedRate)}:{})}:{})})),totalRows:main.sorted.length,
  ...(used.size?{pointValues:[...used.values()],pointValueNote:POINT_VALUE_NOTE}:{}),
  ...(main.sorted.some(s=>s.row.earn.nonCash)?{nonCashNote:NON_CASH_NOTE}:{}),
  ...(main.sorted.some(s=>s.row.foreignFee)?{foreignFeeNote:FOREIGN_FEE_NOTE}:{}),
  otherCurrencyCards:main.outside.map(r=>({card:r.card,cardRegion:r.cardRegion,currency:r.currency,rate:r.earn.rate,unit:r.earn.unit,reason:'foreign-fee-unknown-or-unconfirmed-so-not-compared'})),
  pointsAlternatives:pointsAlternatives.slice(0,MAX_ROWS),couldChange:couldChange.slice(0,20),excluded:main.excluded,...(main.excluded.some(e=>e.reason==='product-unmatched')?{excludedNote:UNMATCHED_NOTE}:{}),unclassifiedRules:main.unclassified,
  limits:'Merchant coding, network acceptance, remaining caps and enrollment are not known. Foreign transaction fees are recorded for some cards only (foreignFee on a row): for a card without one the fee is unknown and not zero, and merchant, ATM or currency-conversion charges are not included. Offers are not included. Never a global best: this compares held cards on recorded rules.'
 };
}
