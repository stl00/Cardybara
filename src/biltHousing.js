// #1386: Bilt housing points for one billing cycle, as a pure function of the terms recorded in #1385 (terms.housing of the
// `housing-points` rule). The model passes only the numbers the user stated; every figure here is computed in code.
// Money is handled in whole cents. Nothing here reads a bank page or guesses a missing number.
const cents=dollars=>Math.round(dollars*100);
const dollarsOf=c=>c/100;
const pct=(n,d)=>Math.round(n/d*1000)/10;
const isDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&!Number.isNaN(Date.parse(v+'T00:00:00Z'));
const addDays=(date,n)=>new Date(Date.parse(date+'T00:00:00Z')+n*864e5).toISOString().slice(0,10);
// How many days either side of the estimated anniversary the answer is too close to call: the Card Anniversary Date counts
// from the first day of the first billing cycle after opening, which the wallet does not know.
const ANNIVERSARY_MARGIN_DAYS=45;

export const HOUSING_NOTES=Object.freeze({
 cycle:'Everyday spend counts only if it posts within the same billing cycle as the housing payment(s). Everyday spend excludes Bilt Housing Payments.',
 assumptions:'The result assumes the housing payment is made through Bilt and the account is in good standing.',
 leftover:'Leftover Bilt Cash is listed on its own: it is not counted in the comparison and is given no dollar or point value here.',
 rounding:'Points are rounded down to whole points; the terms do not state a rounding rule.',
 noAdvice:'The gap to the next tier is stated, not recommended: do not suggest spending more to reach it.',
 flexibleUnknown:'Whether the Flexible option is still available for this account is not known, so the comparison applies only where the option is still available.',
});

/** Is the Flexible option still open to this account? 'available' | 'unavailable' | 'unknown', with the reason.
 * Opened on or after 2027-01-01: never. Opened earlier: until its first Card Anniversary Date on or after 2027-01-01, unless a
 * Legacy Election was made. The anniversary is estimated from the opening date, so a date close to it is 'unknown'. */
export function flexibleAvailability(h,{accountOpenedOn,legacyElection,today}={}){
 const cutoff=h.from2027.tiersOnlyForOpenedOnOrAfter;
 if(accountOpenedOn===undefined||!isDate(accountOpenedOn))return {status:'unknown',reason:'account-opened-date-not-given'};
 if(accountOpenedOn>=cutoff)return {status:'unavailable',reason:'opened-on-or-after-'+cutoff};
 if(legacyElection===true)return {status:'available',reason:'legacy-election'};
 // First anniversary on or after the cutoff, estimated at the opening day and month in the cutoff's year (or later).
 const year=Number(cutoff.slice(0,4));let anniversary=year+accountOpenedOn.slice(4);
 if(anniversary<cutoff)anniversary=(year+1)+accountOpenedOn.slice(4);
 if(!isDate(today))return {status:'unknown',reason:'today-not-known'};
 if(today<addDays(anniversary,-ANNIVERSARY_MARGIN_DAYS))return {status:'available',reason:'before-2027-anniversary'};
 if(today<=addDays(anniversary,ANNIVERSARY_MARGIN_DAYS))return {status:'unknown',reason:'close-to-2027-anniversary'};
 if(legacyElection===false)return {status:'unavailable',reason:'past-2027-anniversary-without-legacy-election'};
 return {status:'unknown',reason:'past-2027-anniversary-legacy-election-not-given'};
}

/** Housing-only: the tier the ratio falls in, the points, and the gap to the next tier. */
function housingOnly(ho,paymentCents,spendCents){
 const tiers=ho.tiers,i=tiers.findLastIndex(t=>spendCents>=t.minRatio*paymentCents),tier=tiers[i],next=tiers[i+1]||null;
 const pointsAt=t=>Math.floor(paymentCents*t.pointsPerDollar/100);
 const atFloor=tier.pointsPerDollar===0,points=atFloor?ho.floor.points:pointsAt(tier);
 const out={ratioPercent:pct(spendCents,paymentCents),tier:{fromPercent:tier.minRatio*100,toPercent:tier.maxRatio==null?null:tier.maxRatio*100,multiplier:tier.pointsPerDollar},points,
  ...(atFloor?{basis:'floor-per-cycle'}:{basis:'multiplier-on-housing-payments'})};
 if(!next)return {...out,nextTier:null};
 const needCents=Math.ceil(next.minRatio*paymentCents),nextPoints=pointsAt(next);
 return {...out,nextTier:{multiplier:next.pointsPerDollar,atRatioPercent:next.minRatio*100,extraSpend:dollarsOf(needCents-spendCents),spendNeeded:dollarsOf(needCents),points:nextPoints,extraPoints:nextPoints-points}};
}

/** Flexible: Bilt Cash earned on everyday spend, redeemed at the unlock rate up to the per-dollar limit. */
function flexible(fx,paymentCents,spendCents){
 const {cashCents:unlockCents,points:unlockPoints}=fx.unlock;
 const earned=Math.floor(spendCents*fx.everydayBiltCashRate+1e-9);
 const capPoints=Math.floor(paymentCents*fx.maxPointsPerDollarOfPayment/100);
 const affordable=Math.floor(earned*unlockPoints/unlockCents),points=Math.min(affordable,capPoints);
 const used=Math.ceil(points*unlockCents/unlockPoints);
 return {biltCashEarned:dollarsOf(earned),biltCashUsed:dollarsOf(used),pointsUnlocked:points,biltCashLeftOver:dollarsOf(earned-used),maxPointsForThisPayment:capPoints,limitedBy:points===capPoints&&affordable>capPoints?'points-per-dollar-limit':'bilt-cash-earned'};
}

/** The comparison for one billing cycle. `terms` is `rule.terms.housing`.
 * input: housingPayments (dollars, each payment posted in the cycle), everydaySpend (dollars posted in the cycle), option
 * ('housing-only'|'flexible', as the user stated), accountOpenedOn (YYYY-MM-DD), legacyElection (boolean), today (YYYY-MM-DD). */
export function biltHousingPoints(terms,input={}){
 const {housingPayments,everydaySpend,option,accountOpenedOn,legacyElection,today}=input;
 const payments=Array.isArray(housingPayments)?housingPayments:housingPayments===undefined?[]:[housingPayments];
 const missing=[];
 if(!payments.length||payments.some(p=>!Number.isFinite(p)||p<=0))missing.push('housingPayment');
 if(!Number.isFinite(everydaySpend)||everydaySpend<0)missing.push('everydaySpend');
 if(missing.length)return {status:'needs-input',missing,note:'Ask the user for the missing number. Never guess it, never assume zero.'};
 const paymentCents=payments.reduce((s,p)=>s+cents(p),0),spendCents=cents(everydaySpend);
 const availability=flexibleAvailability(terms,{accountOpenedOn,legacyElection,today});
 const hOnly=housingOnly(terms.housingOnly,paymentCents,spendCents);
 const base={status:'computed',housingPaymentsTotal:dollarsOf(paymentCents),housingPaymentCount:payments.length,everydaySpend:dollarsOf(spendCents),
  ...(option?{statedOption:option}:{}),housingOnly:hOnly};
 if(availability.status==='unavailable')return {...base,flexible:{availability},better:null,
  notes:[HOUSING_NOTES.cycle,HOUSING_NOTES.assumptions,HOUSING_NOTES.rounding,HOUSING_NOTES.noAdvice,'The Flexible option is not available for this account, so only Housing-only is calculated.']};
 const fx=flexible(terms.flexibleBiltCash,paymentCents,spendCents);
 const better=hOnly.points===fx.pointsUnlocked?'same':hOnly.points>fx.pointsUnlocked?'housing-only':'flexible';
 return {...base,flexible:{availability,...fx},better,pointsDifference:Math.abs(hOnly.points-fx.pointsUnlocked),
  notes:[HOUSING_NOTES.cycle,HOUSING_NOTES.assumptions,HOUSING_NOTES.leftover,HOUSING_NOTES.rounding,HOUSING_NOTES.noAdvice,...(availability.status==='unknown'?[HOUSING_NOTES.flexibleUnknown]:[])]};
}
