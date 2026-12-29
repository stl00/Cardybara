// The one credit query. Code filters, overlaps cycles with the dates, reads manual marks and joins terms; the model only explains the result.
import {queryKnowledge,knowledgeSources,ruleSources,ruleText,isListedBenefit,isSpendUnlock,countQuota} from './knowledge.js';
import {benefitPeriod,profileForCard} from './benefitRules.js';
import {matchCardProduct} from './productCatalog.js';
import {taskMark,isUnlockedMark,dismissedKeys,dismissKey,offCycleStatus,latestOf,ONE_OFF_PERIODS} from './personalBenefits.js';
import {usesUsed} from './creditFacts.js';
import {resolveTripDates,addDays,isRealDate} from './tripDates.js';
import {CREDIT_CATEGORIES,creditCategoriesForRule} from './creditCategories.js';
import {creditApplicability} from './creditApplicability.js';
import {creditLedger,hasCalendarFigures,LEDGER_BASES} from './creditLedger.js';
import {cleanFeeDate,switchPeriod,neverApplies,cycleAfterSwitch} from './feeDate.js';
import {translations} from './i18n/index.js';
const MAX_ITEMS=30;
// One-off credits the wallet marks used or skipped by themselves (a row with no cycle). per-stay and per-trip are standing perks (#1368).
const ONE_OFF_MARKED=new Set([...ONE_OFF_PERIODS].filter(p=>p!=='per-stay'&&p!=='per-trip'));
const NO_FIXED_CYCLE=new Set(['ongoing','per-stay','per-trip','event-based']);
const UNKNOWN_CYCLE_REASON={'account-anniversary':'anniversary-date-unknown','fee-month-year':'anniversary-date-unknown','activation-based':'activation-date-unknown','rolling-four-years':'last-use-date-unknown','earned-year-plus-next':'earning-year-unknown','fixed-date':'promotion-dates-unverified','promotion-period':'promotion-dates-unverified'};
// A general travel credit may also pay for a hotel, but its terms may not say so; matchKind flags that for the answer.
const travelWideForHotel=(rule,use)=>use==='hotel'&&Number.isFinite(rule.terms.amount)&&creditCategoriesForRule(rule).includes('travel');
const relevant=(rule,use)=>(isListedBenefit(rule)||rule.category==='hotel-service'&&Number.isFinite(rule.terms.amount))&&(!use||creditCategoriesForRule(rule).includes(use)||travelWideForHotel(rule,use));
function ruleLookup(){
 const cache=new Map();
 const list=(productId,asOf,includeInactive)=>{const key=[productId,asOf,includeInactive].join('|');if(!cache.has(key))cache.set(key,queryKnowledge({productId,kind:'benefit',asOf,includeInactive}).rules);return cache.get(key);};
 return {list,active:(productId,id,day)=>list(productId,day,false).find(r=>r.id===id)||null,any:(productId,id,day)=>list(productId,day,true).find(r=>r.id===id)||null};
}
const switchRule=rule=>({period:rule.terms.period,anniversarySwitch:rule.validity.anniversarySwitch});
/** One row per cycle overlapping the dates, using the rule revision in force on the first overlapping day. */
function tripRows(lookup,productId,id,win,card){
 const rows=[];let day=win.start;
 while(day<=win.end){
  const rule=lookup.active(productId,id,day);
  if(!rule){
   const latest=lookup.any(productId,id,day);if(!latest)break; // A withdrawn rule has no published revision to report.
   const from=latest.validity.effectiveFrom;
   if(from&&from>day&&from<=win.end){rows.push({rule:latest,outside:'rule-not-started',from:day,through:addDays(from,-1)});day=from;continue;}
   rows.push({rule:latest,outside:from&&from>day?'rule-not-started':'rule-expired',from:day,through:win.end});break;
  }
  const span=benefitPeriod(rule.terms,day,{feeDate:card.feeDate});
  if(!span){if(neverApplies(switchRule(rule),card.feeDate,day))break;rows.push({rule});break;}
  // A rule that changes at a card anniversary has no row for the days its side does not cover (#1183).
  const period=switchPeriod(switchRule(rule),span,card.feeDate);
  if(!period||period.end<day){day=addDays(span.end,1);continue;}
  rows.push({rule,span,period,overlap:{start:day,end:period.end<win.end?period.end:win.end}});
  day=addDays(span.end,1);
 }
 return rows;
}
function enrollmentOf(rule){
 if(rule.terms.requiresEnrollment===true)return 'required';
 if(rule.terms.coupon?.enrollment)return rule.terms.coupon.enrollment;
 return rule.terms.requiresEnrollment===false?'not-required':'unknown';
}
function publicLimit(rule,asOf){
 const value=rule.terms.monthlyAmounts?.[Number(asOf.slice(5,7))-1]??rule.terms.amount;
 if(!Number.isFinite(value))return null; // A missing amount stays unknown, never zero.
 return rule.terms.quantity?value*rule.terms.quantity:value;
}
// Other-language titles: the rule's own text in that language (its English original, say), then the dictionary.
const titlesOf=rule=>{const zh=rule.content.title,en=ruleText(rule,'en-US'),tw=ruleText(rule,'zh-TW');return {'zh-TW':tw.lang!=='zh-CN'&&tw.lang!=='en-US'?tw.title:translations['zh-TW']?.[zh]||zh,en:en.lang==='en-US'?en.title:translations['en-US']?.[zh]||null};};
function describe(card,row,destination,asOf,use,brief,purchase,evidence){
 const {rule}=row,coupon=rule.terms.coupon,posting=coupon?.posting,zh=rule.content.title;
 const countries=coupon?.eligibleCountries||[];
 return {
  card:card.name,cardRegion:card.region,title:zh,titles:titlesOf(rule),
  publicLimit:publicLimit(rule,asOf),currency:rule.terms.currency||card.currency,
  ...(rule.terms.perTransactionCap?{perTransactionCap:rule.terms.perTransactionCap}:{}),
  ...(rule.terms.spendThreshold?{spendThreshold:rule.terms.spendThreshold}:{}),
  ...(countQuota(rule)?{uses:countQuota(rule)}:{}),
  periodType:rule.terms.period,condition:rule.content.summary,
  enrollment:enrollmentOf(rule),...(rule.validity.enrollBy?{enrollBy:rule.validity.enrollBy}:{}),
  channels:coupon?.eligibleChannels?.length?coupon.eligibleChannels:null,
  ...(!brief&&coupon?.excludedPurchases?.length?{excluded:coupon.excludedPurchases}:{}),
  ...(coupon?.minimumNights?{minimumNights:coupon.minimumNights}:{}),
  ...(countries.length?{eligibleCountries:countries,...(destination?{destinationCheck:countries.includes(destination)?'listed':'not-listed'}:{})}:{}),
  // Posting facts come only from rule data; a null field is simply not recorded.
  ...(posting&&(posting.maximumDays!=null||posting.timingBasis&&posting.timingBasis!=='unknown')?{posting:{maximumDays:posting.maximumDays,timingBasis:posting.timingBasis,deadlineTimeZone:posting.deadlineTimeZone}}:{}),
  ...(!brief&&coupon?.refundPolicy?{refundPolicy:coupon.refundPolicy}:{}),
  ...(!brief&&coupon?{coupon:{delivery:coupon.delivery,capScope:coupon.capScope,eligibleMerchants:coupon.eligibleMerchants,conditionalPurchases:coupon.conditionalPurchases,redemption:coupon.redemption,carryover:coupon.carryover,additionalCards:coupon.additionalCards,unresolved:coupon.review.unresolved}}:{}),
  ...(travelWideForHotel(rule,use)&&!creditCategoriesForRule(rule).includes('hotel')?{matchKind:'travel-wide'}:{}),
  // Decided from sourced fields only; without a purchase, channel and nights stay as needs.
  decision:creditApplicability(rule,purchase||{}),
  reviewDue:rule.assessment.reviewDue,...(brief&&!evidence?{}:{sources:knowledgeSources(rule.evidence.sourceIds).map(s=>({title:s.title,url:s.url}))}),...(evidence?{checkedAt:rule.evidence.checkedAt}:{})
 };
}
/**
 * Uses recorded and left this cycle for a credit counted in uses (#1415), from the wallet's own usesUsed. Without a mark both are
 * null: never 0 used or all left. A partial mark with no count recorded has no count to report either.
 */
function usesFacts(rule,status,marked){
 const total=countQuota(rule);if(!total)return {};
 const mark=marked.changed?null:marked.mark,known=status==='used'||status==='unused'||status==='partial'&&Number.isInteger(mark?.uses);
 if(!known)return {usesRecorded:null,usesLeft:null};
 const used=status==='unused'?0:usesUsed({uses:total},status,mark);
 return {usesRecorded:used,usesLeft:total-used};
}
/** What the user's own data says when a credit has no computable cycle: a missing fee date to ask for, or a four-year last-use date. */
function unknownCycleFacts(period,card,ruleId,events,revisionId){
 if(period==='account-anniversary'||period==='fee-month-year')return {needsFeeDate:true,nextStep:'The card has no annual fee date. Ask the user to set it on the card; do not guess the card year or fall back to the calendar year.'};
 if(period==='rolling-four-years'){
  const status=offCycleStatus({state:'four-year',key:JSON.stringify([card.id,ruleId,'four-year']),ruleId,revisionId},events);
  if(status.changed)return {fourYear:{lastUsedOn:null,nextEligible:null,markedBeforeTermsChanged:{lastUsedOn:status.mark.usedOn}},reason:'marked-before-terms-changed',nextStep:'The user recorded a last-use date before the credit\'s amount, currency, quantity or period changed. Ask the user to confirm it; do not treat the old date as current.'};
  return {fourYear:status.status==='used'?{lastUsedOn:status.usedOn,nextEligible:status.nextEligible}:{lastUsedOn:null,nextEligible:null},nextStep:status.status==='used'?'Next eligible is four years after the recorded last-use date.':'No last-use date is recorded, so the next eligible date is unknown. Ask the user for the date they last used it; do not guess it.'};
 }
 return {};
}
// A mark made before the terms changed is reported as unknown with this reason and the earlier mark, never as used (#771).
const earlierMark=m=>({status:m.status,markedAt:m.at,...(m.usage?{usedAmount:m.usage.amount,currency:m.usage.currency}:{})});
/** Every name a held card's credits go by, so a claim about one the lookup didn't return can still be checked. */
export function creditNamesForCards(cards,day){
 const names=new Map();
 for(const card of cards){
  const match=matchCardProduct(card);if(match.status!=='matched'||!match.product?.id||!isRealDate(day))continue;
  for(const rule of queryKnowledge({productId:match.product.id,kind:'benefit',asOf:day,includeInactive:true}).rules)if(relevant(rule)){const zh=rule.content.title;names.set(zh,{title:zh,titles:titlesOf(rule)});}
 }
 return [...names.values()];
}
export const CREDIT_USES=CREDIT_CATEGORIES.map(c=>c.id);
// `evidence` (an outside agent, toolContract.js) keeps each credit's sources in a brief listing and adds its check date.
export function queryCredits({use,when,destination,reuseRememberedDates},{cards,events=[],day,trip,brief=false,purchase=null,evidence=false}){
 if(!isRealDate(day))throw TypeError('queryCredits needs the wallet day');
 // Without dates the question is about today, which is one day inside each current cycle.
 // Remembered dates keep their precision, so dates the user never stated are still reported as assumed.
 const remembered=reuseRememberedDates&&!when?trip?{ok:true,start:trip.start,end:trip.end,precision:trip.precision,assumptions:trip.precision==='days'&&!trip.assumed?['dates-remembered-from-earlier-turn']:['dates-remembered-from-earlier-turn','dates-were-assumed-earlier'],phrase:null}:{ok:false,reason:'no_remembered_dates'}:null;
 const window=remembered||(when?resolveTripDates(when,day):{ok:true,start:day,end:day,precision:'current-cycle',assumptions:[],phrase:null});
 if(!window.ok)return {tool:'query_credits',today:day,needsDates:true,reason:window.reason,phrase:when,instruction:'The date phrase could not be resolved. Ask the user for the dates; do not guess them.'};
 // dismissedByUser comes last, so a long list drops it first.
 const groups={markedUnused:[],markedUsed:[],unknownStatus:[],noFixedCycle:[],cycleUnknown:[],outsideDates:[],dismissedByUser:[]},unmatchedCards=[],boundaries=new Set();
 const lookup=ruleLookup(),dismissed=dismissedKeys(events);
 for(const card of cards){
  const match=matchCardProduct(card);
  if(match.status!=='matched'||!match.product?.id){unmatchedCards.push(card.name);continue;}
  const productId=match.product.id,profile=profileForCard(card);
  const ids=new Set([...lookup.list(productId,window.start,true),...lookup.list(productId,window.end,true)].filter(r=>relevant(r,use)).map(r=>r.id));
  for(const id of ids){
   const rows=tripRows(lookup,productId,id,window,card),base=profile?.benefits.find(b=>b.knowledgeRuleId===id);
   // The user asked to stop hearing about it: one row, no cycle and no status, so it can be neither used nor unused.
   if(dismissed.has(dismissKey(card.id,id))){
    const row=rows.find(r=>!r.outside)||rows[0];
    if(row){const {publicLimit:_,perTransactionCap:_c,spendThreshold:_s,...item}=describe(card,{rule:row.rule},destination,row.overlap?.start||window.start,use,brief,purchase,evidence);groups.dismissedByUser.push({...item,status:'dismissed-by-user'});}
    continue;
   }
   const statusOf=(period,span)=>{const task={key:JSON.stringify([card.id,id,span.start,span.end]),ruleId:id,revisionId:base?.revisionId,period},marked=taskMark(task,events,day);return {task,status:marked.status,marked};};
   const unverified=row=>row.rule.terms.applicability||profile?.coverage==='variant-unconfirmed';
   const cycleRows=rows.filter(r=>r.period&&!unverified(r));
   // An unverified product version has no usable cycle, so one row says so however many cycles the dates cross.
   const firstUnverified=rows.find(r=>!r.outside&&unverified(r));
   for(const row of rows.filter(r=>r.outside||!unverified(r)||r===firstUnverified)){
    const item=describe(card,row,destination,row.overlap?.start||row.from||window.start,use,brief,purchase,evidence);
    if(row.outside){groups.outsideDates.push({...item,reason:row.outside,datesOutside:{start:row.from,end:row.through},status:'not-applicable'});continue;}
    if(unverified(row)){groups.cycleUnknown.push({...item,reason:row.rule.terms.applicability?'account-version-unverified':'product-variant-unconfirmed',cycle:null,status:'unknown'});continue;}
    if(!row.period){
     const period=row.rule.terms.period;
     if(NO_FIXED_CYCLE.has(period))groups.noFixedCycle.push({...item,cycle:null,status:'unknown'});
     else if(ONE_OFF_MARKED.has(period)){
      // Read the mark the way the wallet does: used and skipped are done, a mark made before the terms changed needs confirming, no mark stays unknown.
      const key=JSON.stringify([card.id,id,'one-off']),st=offCycleStatus({state:'one-off',key,ruleId:id,revisionId:base?.revisionId},events);
      const locked=isSpendUnlock(row.rule)&&!isUnlockedMark(latestOf(events,key))?{lockedUntilSpend:true}:{};
      if(st.changed)groups.cycleUnknown.push({...item,...locked,reason:'marked-before-terms-changed',markedBeforeTermsChanged:earlierMark(st.mark),cycle:null,status:'unknown'});
      else if(['used','skipped'].includes(st.status))groups.markedUsed.push({...item,...locked,cycle:null,status:st.status});
      else groups.cycleUnknown.push({...item,...locked,reason:UNKNOWN_CYCLE_REASON[period],cycle:null,status:'unknown'});
     }
     else groups.cycleUnknown.push({...item,reason:UNKNOWN_CYCLE_REASON[period]||(period==null?'cycle-not-stated':'cycle-dates-unknown'),cycle:null,status:'unknown',...unknownCycleFacts(period,card,id,events,base?.revisionId)});
     continue;
    }
    const {status,marked}=statusOf(row.period,row.span),endsWithinDates=row.period.end<=window.end;
    const after=cycleAfterSwitch(switchRule(row.rule),row.period,card.feeDate); // no certain next cycle, no reset day (#1183)
    if(endsWithinDates)boundaries.add(addDays(row.period.end,1));
    const entry={...item,...(isSpendUnlock(row.rule)&&!isUnlockedMark(marked.mark)?{lockedUntilSpend:true}:{}),cycle:{start:row.period.start,end:row.period.end},...(after==='none'?{endsForGood:true}:after==='unknown'?{needsFeeDate:true,endsAtFirstAnniversaryFrom:row.rule.validity.anniversarySwitch.date,nextStep:'This credit ends at the first card anniversary on or after endsAtFirstAnniversaryFrom, even in the middle of a cycle, and the unused part then expires. The card has no annual fee date, so the day is unknown. Say so and ask the user to set it; do not guess it.'}:{resetsOn:addDays(row.period.end,1)}),datesInCycle:row.overlap,status,...usesFacts(row.rule,status,marked),...(endsWithinDates?{cycleEndsWithinDates:true,...(after?{}:{nextCycleStarts:addDays(row.period.end,1)})}:{})};
    if(['used','skipped'].includes(status))groups.markedUsed.push(entry);
    else if(status==='unknown')groups.unknownStatus.push(marked.changed?{...entry,reason:'marked-before-terms-changed',markedBeforeTermsChanged:earlierMark(marked.mark)}:entry);
    else{
     const usage=marked.mark?.usage||null;
     groups.markedUnused.push({...entry,...(usage&&Number.isFinite(entry.publicLimit)&&usage.currency===entry.currency?{usedByMark:usage.amount,remainingByMark:entry.publicLimit-usage.amount}:{})});
    }
   }
   // A credit whose current cycle closes before the dates does not carry over to them. Monthly cycles always reset, so saying so adds only noise.
   const nowRule=lookup.active(productId,id,day),nowSpan=nowRule&&benefitPeriod(nowRule.terms,day,{feeDate:card.feeDate}),nowPeriod=nowSpan&&switchPeriod(switchRule(nowRule),nowSpan,card.feeDate),current=nowPeriod&&nowPeriod.end>=day?nowPeriod:null;
   if(current&&current.end<window.start&&cycleRows.length&&nowRule.terms.period!=='calendar-month')groups.outsideDates.push({...describe(card,{rule:nowRule},destination,day,use,brief,purchase,evidence),reason:'current-cycle-ends-before-dates',cycle:{start:current.start,end:current.end},status:statusOf(current,nowSpan).status,datesCycleStarts:cycleRows[0].period.start});
  }
 }
 const conditions=[...groups.markedUnused,...groups.unknownStatus,...groups.noFixedCycle,...groups.cycleUnknown].filter(x=>['required','link-card'].includes(x.enrollment)||x.channels||x.decision?.needs).map(x=>({card:x.card,cardRegion:x.cardRegion,title:x.title,enrollment:x.enrollment,channels:x.channels,...(x.minimumNights?{minimumNights:x.minimumNights}:{}),...(x.decision?.needs?{needs:x.decision.needs}:{})}));
 const counts=Object.fromEntries(Object.entries(groups).map(([k,v])=>[k,v.length]));
 let room=MAX_ITEMS,truncated=false;
 // Cutting dismissed credits hides nothing the user still tracks, so it doesn't mark the answer truncated.
 let dismissedTruncated=false;
 for(const key of Object.keys(groups)){if(groups[key].length>room){if(key==='dismissedByUser')dismissedTruncated=true;else truncated=true;groups[key]=groups[key].slice(0,room);}room-=groups[key].length;}
 return {
  tool:'query_credits',today:day,...(use?{use}:{}),...(destination?{destination}:{}),...(brief?{brief:true}:{}),
  window:{start:window.start,end:window.end,precision:window.precision,assumptions:window.assumptions,phrase:window.phrase},
  ...(Object.values(groups).some(g=>g.some(x=>x.lockedUntilSpend))?{lockedMeaning:'lockedUntilSpend: the credit unlocks only after a spend threshold and the user has not marked it unlocked. Do not present it as available money.'}:{}),
  ...(Object.values(groups).some(g=>g.some(x=>x.endsForGood))?{endsForGoodMeaning:'endsForGood: the card stops having this credit after cycle.end, its first card anniversary on or after the change date, and the unused part expires. There is no next cycle of it; another credit in the results may take its place. The day is worked out from the fee date, so it is an estimate, and it assumes the user made no Legacy Election.'}:{}),
  statusMeaning:{unknown:'No manual mark exists. Not confirmed used or unused.',unused:'The user marked it unused.',partial:'The user marked part of it used.',used:'The user marked it used up.',skipped:'The user chose not to use it this cycle.','dismissed-by-user':'The user chose to stop reminders for this credit. It is neither used nor unused; its value is not counted.'},
  ...([...groups.unknownStatus,...groups.cycleUnknown].some(x=>x.reason==='marked-before-terms-changed')?{reasonMeaning:{'marked-before-terms-changed':'The user marked this cycle before the credit\'s amount, currency, quantity or period changed (markedBeforeTermsChanged shows that mark). It needs confirming and is not used.'}}:{}),
  ...(Object.values(groups).some(g=>g.some(x=>'usesRecorded' in x))?{usesMeaning:'uses is how many uses the credit has each cycle. usesRecorded and usesLeft are the uses the user recorded and the uses left this cycle, worked out in code; report them as given. null means no count is recorded: say it is not confirmed, never say 0 used or all left.'}:{}),
  ...(Object.values(groups).some(g=>g.some(x=>x.cycle===null&&ONE_OFF_MARKED.has(x.periodType)))?{oneOffMeaning:'A one-off credit (promotion, activation or fixed-date period) has no cycle. status used or skipped, in markedUsed, means the user marked it done: do not offer it as available. status unknown means no mark: not confirmed unused.'}:{}),
  coverage:'Status comes only from manual marks; banks are not read for benefit use. Public limits are not remaining balances. Enrollment and account eligibility are not known. Cycles are assigned from the dates asked about; where posting.timingBasis is merchant-reported-date, the date the merchant reports decides the cycle. Not an exhaustive benefit inventory.',
  groups,groupCounts:counts,totalItems:Object.values(counts).reduce((a,b)=>a+b,0),truncated,...(dismissedTruncated?{dismissedTruncated:true}:{}),needsEnrollmentOrChannel:conditions,
  dateSensitivity:{exactDatesCouldChangeAnswer:!['days','current-cycle'].includes(window.precision)&&boundaries.size>0,cycleBoundaries:[...boundaries].sort()},
  unmatchedCards
 };
}

export const LEDGER_BASIS_CHOICES=LEDGER_BASES;
export const LEDGER_PERIOD_CHOICES=['current','previous'];
/**
 * One card's ledger row for the tool. Credits the user marked used under the card's earlier product (#806, after a
 * product change or a different card type chosen for the same card) are already inside the ledger's used total; they
 * are listed on their own line so the answer can name them and the total still reconciles with the credits listed.
 * They add nothing to available, unused, notCaptured or open: the card no longer has them.
 */
export function ledgerRow(base,l){
 const earlier=l.earlierProduct?.count>0?{earlierProduct:{used:l.earlierProduct.used,count:l.earlierProduct.count,underEarlierCardType:true,
  credits:(l.earlierProduct.credits||[]).map(c=>({title:c.title,cycle:c.cycle,used:c.used}))}}:{};
 return {...base,period:l.period,annualFee:l.annualFee,
  returned:{available:l.available,used:l.used,unused:l.unused,skipped:l.skipped,notCaptured:l.notCaptured,open:l.open},
  netOfFee:l.netOfFee,
  credits:l.credits.map(c=>({title:c.title,cycle:c.cycle,cycles:c.cycles,available:c.available,used:c.used,unused:c.unused,skipped:c.skipped,notCaptured:c.notCaptured,open:c.open})),
  ...earlier,
  // Four-year and one-off credits used in the period (#341): a separate line on the wallet's ledger card, not part of returned.
  ...(l.offCycle?.count>0?{offCycle:{used:l.offCycle.used,count:l.offCycle.count,credits:l.offCycle.credits.map(c=>({title:c.title,kind:c.kind,usedOn:c.usedOn}))}}:{}),
  ...(l.needsFeeDate?{needsFeeDate:true,cardYearCreditsLeftOut:l.excluded.cardYearCredits,nextStep:'Credits tied to the card year are left out of these totals because the card has no annual fee date. Ask the user to set it on the card.'}:{})};
}
/**
 * How much a card's credits returned in the card year or the calendar year (#288), from the per-card ledger. Amounts are
 * the user's own marks: a past cycle with no mark is notCaptured (the wallet does not know), never used. A card year
 * without a fee date has no totals at all, so zeros cannot pass for "nothing returned".
 * yearPeriod 'previous' (#893) reads the card year or calendar year before the current one; its dates come from code.
 * A previous card year, or a calendar year, from before the card was opened (the year on its fee date) has no ledger
 * (beforeCard); a calendar year the card was opened in leaves out the cycles that ended before the opening day (#985).
 */
const cents=n=>Math.round(n*100)/100;
/**
 * Wallet-wide totals per currency over the cards in the answer, same rule as walletLedgerSummary (src/walletLedger.js) for
 * the requested basis: a card joins only when it has figures (a card year with no fee date has none, and a calendar year
 * with no fee date has them only under hasCalendarFigures), and currencies are never added together. Four-year and one-off
 * credits are summed on their own (offCycleUsed), never inside used.
 */
function ledgerWalletTotals(ledgers,cards){
 const dated=new Set(cards.filter(c=>cleanFeeDate(c.feeDate)).map(c=>c.id));
 const by=new Map();
 for(const l of ledgers){
  if(l.beforeCard||(l.basis==='card-year'?l.needsFeeDate:!dated.has(l.cardId)&&!hasCalendarFigures(l)))continue;
  const t=by.get(l.currency)||{currency:l.currency,available:0,used:0,notCaptured:0,offCycleUsed:0,cards:0};
  t.available=cents(t.available+l.available);t.used=cents(t.used+l.used);t.notCaptured=cents(t.notCaptured+l.notCaptured);t.offCycleUsed=cents(t.offCycleUsed+(l.offCycle?.used||0));t.cards++;
  by.set(l.currency,t);
 }
 return [...by.values()];
}
// The public terms behind a ledger's limits, once each: for an outside agent, which gets no other source for them.
const ledgerSources=ledgers=>ruleSources(ledgers.flatMap(l=>[...(l.credits||[]),...(l.offCycle?.credits||[]),...(l.earlierProduct?.credits||[])].map(c=>c.ruleId))).map(({title,url,checkedAt})=>({title,url,checkedAt}));
export function queryCreditLedger({basis,yearPeriod='current'},{cards,events=[],day,evidence=false}){
 if(!isRealDate(day))throw TypeError('queryCreditLedger needs the wallet day');
 if(!LEDGER_BASES.includes(basis))throw TypeError('invalid_ledger_basis');
 if(!LEDGER_PERIOD_CHOICES.includes(yearPeriod))throw TypeError('invalid_ledger_period');
 const previous=yearPeriod==='previous';
 const ledgers=creditLedger(cards,events,day,{basis,previous}),byId=new Map(ledgers.map(l=>[l.cardId,l]));
 const rows=[];
 for(const card of cards){
  const l=byId.get(card.id);if(!l)continue;
  const base={card:card.name,cardRegion:card.region,currency:l.currency,basis,yearPeriod};
  if(l.needsFeeDate&&basis==='card-year'){rows.push({...base,needsFeeDate:true,period:null,returned:null,nextStep:'The card has no annual fee date, so its card year is unknown. Ask the user to set it on the card; do not guess the card year or answer with the calendar year instead.'});continue;}
  if(l.beforeCard){rows.push({...base,beforeCard:true,period:null,returned:null,nextStep:(basis==='card-year'?'The previous card year began before this card was opened':'The requested calendar year ended before this card was opened')+' (the year on its annual fee date), so there is nothing to total for it. Say so plainly; do not answer with zeros or with another year.'});continue;}
  rows.push(ledgerRow(base,l));
 }
 const listed=new Set(rows.map(r=>r.card));
 return {
  tool:'query_credits',mode:'ledger',today:day,basis,yearPeriod,cards:rows,totalCards:rows.length,walletTotals:ledgerWalletTotals(ledgers,cards),
  ...(evidence?{sources:ledgerSources(ledgers)}:{}),
  unmatchedCards:cards.filter(c=>!listed.has(c.name)).map(c=>c.name),
  meaning:{walletTotals:'Code-computed totals per currency over the cards listed (available, used, notCaptured, cards counted, offCycleUsed). Report them as given; never add them to each other, never add currencies, and do no maths. A card with no figures (no fee date for a card year) is not in them.',offCycle:'Four-year and one-off credits the user marked used inside the period, at their public limit. A separate line, the same as in the wallet ledger: not part of returned.used or available, so add nothing from it to those. Name them as additionally used in the period.',used:'Marked used by the user (the marked amount for a partial mark).',notCaptured:'The cycle has ended and the user made no mark. The wallet does not know whether it was used. Never call it used, and never call it missed.',unused:'The user marked it unused, or marked only part of it used, and the cycle has ended.',skipped:'The user chose not to use it that cycle.',open:'The cycle has not ended yet.',beforeCard:'The requested year is from before the card was opened; there is no ledger for it, not zero.',yearPeriod:'current is the card year or calendar year containing today; previous is the one before it. Each card\'s period gives its dates.',available:'Published per-cycle limits summed over every cycle that starts in the period (a monthly credit counts 12). On the calendar year, cycles that ended before the card was opened are left out.',earlierProduct:'Credits the user marked used under an earlier card type of this card, before a product change. Already included in returned.used and netOfFee; not in available, unused, notCaptured or open. Name them as part of what was captured, never as credits still available on the card.'},
  coverage:'Amounts come only from the user\'s manual marks; banks are not read for benefit use. Published limits are not remaining balances. A dismissed credit counts only the cycles the user marked used. Four-year and one-off credits count only in the period they were marked used (offCycle, a separate line); ongoing benefits and credits whose cycle is not stated are not counted. netOfFee is used (or available) minus the published annual fee, not the fee actually charged.'
 };
}
