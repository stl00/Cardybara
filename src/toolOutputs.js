// What an outside agent may receive from each tool (stl00/Cardybara#1396): an allow-list, field by field. A field that is not
// here is never sent, so a field added to a tool result stays in the wallet until someone lists it on purpose, and
// tests/tool-contract.test.mjs fails until it is either listed or named in WITHHELD.
//
// Never listed: last digits, balances (the points a user typed in included), statement amounts, transactions, Plaid data,
// hidden cards, card ids, and the notes that tell our own model how to answer.
//
// A shape is `V` (a plain value or a list of plain values; anything nested under it is dropped), an object of shapes, or one of
// the two markers below. Lists are transparent: a shape describes each item.
const V=true;
/** An object whose keys are data (a language, "outcome date"): every value has the given shape. */
export const anyKey=shape=>({'*':shape});
/** A part copied whole from the rules shipped with the app (src/data/knowledge): public, never from a wallet. */
export const PUBLIC='public';

const fields=(...names)=>Object.fromEntries(names.map(n=>[n,V]));
const source=fields('id','title','name','url','checkedAt','authority');
const card=fields('name','region');
const scope=fields('region','cardName','partner','points','programme','type');
const checked=fields('outcome','date');
const pointValue={...fields('programmeId','programme','cents','currency','unit','basis','defaultCents'),source};
const foreignFee=fields('status','rate','applies');
const cap=fields('amount','currency','period');
const fee=fields('kind','amount','currency','perPoint','maximum','charge','exempt');
const time=fields('value','unit','qualifier');
const shortfall=fields('statedPoints','pointsShort','enough');
const period=fields('start','end');

const facets={...fields('form','unlock','scenario','minimumNights','uses','quotaPeriod','requiresChoice','valueBasis'),stacking:fields('creditedSpendEarns','stacksWithMerchantOffers'),spendUnlock:fields('amount','currency','window'),channels:V};
const rule={facets,...fields('kind','title','summary','howToUse','textLanguage','textIsTranslation','conditions','revision','checkedAt','coverageType','basis','basisScope','requiresCardPayment','exclusions'),
 cards:card,original:fields('lang','title','summary','quotes'),terms:PUBLIC,validity:PUBLIC,sources:source,
 assessment:fields('asOf','temporal','enrollmentWindow','reviewDue','checkedAt','eligibility','conditionsCoverage')};

const protectionCards={...fields('name','region','status'),checked,coverage:{...fields('type','title','basis','requiresCardPayment'),sources:source}};
const protections={...fields('coverageTypes','notFound'),cards:protectionCards,notFoundChecked:anyKey(V),omittedCards:fields('found','notFound')};

const purchase=fields('category','date','merchant','amount','country','currency','channel','portal','nights');
const choice={...fields('kind','card','cardRegion','basis','value','currency','valuedPoints','certainty','reasons','reason','holdsAboveCentsPerPoint'),pointValue,foreignFee,
 options:{...fields('currency','card','cardRegion','rate','unit','netPercentAfterForeignFee'),pointValue,foreignFee}};
const choiceRow={...fields('card','cardRegion','currency','foreign','certainty','reasons','valueAtPointValue','centsPerPoint','percentAtPointValue','netPercentAfterForeignFee','valueAfterForeignFee'),
 earn:{...fields('rate','unit','reward','isCash','nonCash','rewardCurrency','capExceeded','afterCapRate','programme','spendCategory','via'),cap},
 credits:{...fields('title','status','applies','value','currency','merchantListed','enrollment','channels','minimumNights','condition','cycleEnd','counted','needs','unmet','via'),titles:anyKey(V)},
 countedCredit:fields('title','value'),optional:fields('rate','unit','spendCategory','needs','via'),foreignFee,pointValue,sources:source};
const payCash={...fields('kind'),purchase,choice,rows:choiceRow,pointValues:pointValue,
 protections:{...fields('coverageTypes','notFound','notFoundOmitted','otherCardsOmitted'),chosen:{...fields('name','region','status','types'),checked},otherCards:fields('name','region','needsThisCard'),notFoundChecked:anyKey(V)}};

const usedMark=fields('status','markedAt','usedAmount','currency');
const credit={...fields('card','cardRegion','title','publicLimit','currency','perTransactionCap','spendThreshold','uses','usesRecorded','usesLeft','periodType','condition','enrollment','enrollBy','channels','excluded','minimumNights','eligibleCountries','destinationCheck','refundPolicy','matchKind','reviewDue','checkedAt',
  'status','reason','resetsOn','endsForGood','needsFeeDate','endsAtFirstAnniversaryFrom','lockedUntilSpend','cycleEndsWithinDates','nextCycleStarts','datesCycleStarts','usedByMark','remainingByMark'),
 titles:anyKey(V),posting:fields('maximumDays','timingBasis','deadlineTimeZone'),
 coupon:{...fields('delivery','capScope','eligibleMerchants','conditionalPurchases','carryover','unresolved'),redemption:PUBLIC,additionalCards:PUBLIC},
 decision:fields('status','unmet','needs','unrecorded','via','minimumNights','excludedPurchases'),sources:source,
 cycle:period,datesInCycle:period,datesOutside:period,fourYear:{...fields('lastUsedOn','nextEligible'),markedBeforeTermsChanged:fields('lastUsedOn')},markedBeforeTermsChanged:usedMark};
const groupNames=['markedUnused','markedUsed','unknownStatus','noFixedCycle','cycleUnknown','outsideDates','dismissedByUser'];
const window=fields('start','end','precision','assumptions','phrase','needsDates');
const credits={...fields('today','use','destination','brief','totalItems','shownItems','omittedItems','truncated','dismissedTruncated','unmatchedCards','matchedCards','needsDates','reason','phrase'),
 window,scope,groups:Object.fromEntries(groupNames.map(n=>[n,credit])),groupCounts:fields(...groupNames),
 needsEnrollmentOrChannel:fields('card','cardRegion','title','enrollment','channels','minimumNights','needs'),
 dateSensitivity:fields('exactDatesCouldChangeAnswer','cycleBoundaries')};
const returned=fields('available','used','unused','skipped','notCaptured','open');
const ledger={...fields('mode','basis','yearPeriod','totalCards'),sources:source,
 cards:{...fields('card','cardRegion','currency','basis','yearPeriod','annualFee','needsFeeDate','cardYearCreditsLeftOut','beforeCard'),period,returned,netOfFee:fields('used','available'),
  credits:fields('title','cycle','cycles',...Object.keys(returned)),offCycle:{...fields('used','count'),credits:fields('title','kind','usedOn')},earlierProduct:{...fields('used','count','underEarlierCardType'),credits:fields('title','cycle','used')}},
 walletTotals:fields('currency','available','used','notCaptured','offCycleUsed','cards')};

const reach={...fields('status','spend','receive','extraMiles','maximumPoints'),fees:fee};
const partner={...fields('partner','partnerKind','rate','ratioCondition','minimumPoints','incrementPoints','maximumPoints','effectiveFrom','checkedAt','reviewDue','omittedCards'),
 cards:fields('name','region','through'),ratio:fields('from','to'),estimatedTime:time,fees:fee,sources:source,
 conversion:{...fields('status','spend','receive','unusedPoints','capped','minimumPoints','maximumPoints'),fees:fee},
 toReachMiles:{...reach,milesNeeded:V},shortfall,stay:{...reach,...fields('nights','pointsPerNight','totalHotelPoints'),shortfall}};
const transfers={...fields('kind','airline','programme','allHeldCards','matchedCards','totalPartners','truncated','partnerFound'),
 programmes:{...fields('programme','region','omittedCards'),pooling:fields('kind','usableOnAnotherCard','transferReach','summary','caveats'),cards:fields('name','region','transfersThrough'),partners:partner},
 // plan_stay names these cards as text, the other tools as rows.
 cardsWithoutTransferRecord:card,cardsWithoutTransferCard:fields('name','region','programme','pooling'),
 omittedCards:fields('matchedCards','cardsWithoutTransferRecord','cardsWithoutTransferCard','programmeCards','partnerCards')};

const cashRow={...fields('programme','region','partner','status','transferStatus','pointValueCurrency','cashFareCurrency','cashRateCurrency','nights','hotelPoints','pointsSpent','pointsCashEquivalent','awardTotal','cashTotal','centsPerMile','centsPerHotelPoint','centsPerPointSpent','cheaper'),
 pointValue,withUnusedCredit:fields('unusedCredit','cashSide','cheaper')};
const money=fields('amount','currency');
const cashComparison={...fields('status','taxesAndFees','milesNeeded','nights','cashTotal','pointsPerNight'),cashFare:money,cashRatePerNight:money,rows:cashRow};
const prices=fields('milesNeeded','cashFare','taxesAndFees','pointsPerNight','cashRatePerNight');
const leg={...fields('kind','asOf'),dates:window,transfers,credits,cashComparison,payCash,protections,valuation:{programmes:pointValue}};
const flight={...leg,route:fields('stated'),award:fields('status'),travellers:{...fields('count','pricesStatedAs'),perTraveller:prices,total:prices}};
const stay={...leg,stay:fields('programme','nights'),availability:fields('status'),rooms:{...fields('count','pricesStatedAs'),perRoom:prices,total:prices}};

const catalogue={...fields('level','cardCount'),cards:{...fields('card','region','count'),items:fields('id','title','summary','needs')}};

/** Tool name -> the fields an outside agent receives. */
export const outputs=Object.freeze({
 choose_card:{...fields('today','assumptions','totalRows','needsDates','reason'),purchase,choice,rows:choiceRow,pointValues:pointValue,
  otherCurrencyCards:fields('card','cardRegion','currency','rate','unit','reason'),
  pointsAlternatives:{...fields('card','cardRegion','programme','rate','unit','points','nonCash','rewardCurrency','breakEvenCentsPerPoint','valueAtPointValue'),pointValue,foreignFee},
  couldChange:{...fields('kind','card','cardRegion','rate','unit','spendCategory','needs','via','afterCapRate','capExceeded','title','status','value','currency','merchantListed','wouldChangeChoice','category'),cap},
  excluded:fields('card','cardRegion','reason'),housing:{cards:fields('card','cardRegion','status','housingRule')},bookingProtections:protections},
 find_benefits:{...fields('asOf','matchedCards','totalMatches','truncated','notReadRuleIds','unknownRuleIds'),scope,rules:rule,catalogue,possiblyRelated:catalogue,
  facetFilter:{...fields('note'),applied:fields('form','unlock','channel','requiresChoice'),...fields('recordNotStating')},unheldProduct:fields('named','catalogued'),unknownSubject:fields('named'),suggestions:{...fields('basis'),scenarios:fields('scenarioId','matches')},ambiguousCardName:fields('named','matchedCards'),
  foreignTransactionFees:{cards:{...fields('name','region','status','rate','checkedAt','url'),rule}}},
 get_card_rules:{...fields('asOf','matchedCards','totalMatches','truncated'),scope,rules:rule},
 convert_points:{...transfers,asOf:V,scope},
 query_credits:{...credits,...ledger},
 find_protections:{...fields('kind','asOf','matchedCards','totalMatches','truncated'),scope,cards:{...fields('name','region','status','coverageTypes'),checked},rules:rule,
  omitted:{...fields('matchedCards','rules'),cards:fields('found','notFound')}},
 plan_flight:flight,
 plan_stay:{...stay,transfers:{...transfers,cardsWithoutTransferRecord:V}},
 plan_trip:{...fields('kind','asOf'),flight,stay:{...stay,transfers:{...transfers,cardsWithoutTransferRecord:V}},
  budget:{...fields('status','missing','statedPoints'),rows:{...fields('programme','region','status','missing','flightPoints','flightPartner','stayPoints','stayPartner','totalPoints'),shortfall}}},
 points_accounts:{...fields('kind','asOf','matchedCards','truncated'),scope,cardsOutside:card,omittedCards:fields('matchedCards','cardsOutside','programmeCards'),
  programmes:{...fields('programme','region','bank','pooling','ownerOverride','usableOnAnotherCard','transferReach','summary','checkedAt','held','omittedCards'),sources:source,
   caveats:{...fields('id','summary','since'),sources:source},cards:fields('name','region','ownTransferPartners','transfersThrough'),
   closure:{topics:{...fields('topic','status','summary','reason','answer','namesOtherProductsOnly','onlyForProducts','checkedAt'),sources:source}},
   redemptions:{statedPoints:V,options:{...fields('id','kind','centsPerPoint','condition','eligibility','text','unknownReason','checkedAt'),sources:source,value:fields('status','points','leftoverPoints','cents','dollars'),
    pointsBoost:{heldCards:{...fields('productId','card','upToCentsPerPoint','quote','checkedAt'),source}}}}}},
 bilt_housing_points:{...fields('card','rule','termsCheckedAt','status','missing','housingPaymentsTotal','housingPaymentCount','everydaySpend','statedOption','better','pointsDifference'),
  housingOnly:{...fields('ratioPercent','points','basis'),tier:fields('fromPercent','toPercent','multiplier'),nextTier:fields('multiplier','atRatioPercent','extraSpend','spendNeeded','points','extraPoints')},
  flexible:{...fields('biltCashEarned','biltCashUsed','pointsUnlocked','biltCashLeftOver','maxPointsForThisPayment','limitedBy'),availability:fields('status','reason')}},
 list_cards:fields('name','region','currency'),
 closed_cards:{...fields('kind','asOf','count'),cards:fields('name','issuer','region','openedOn','closedOn','bonusOn','missing'),eligibility:fields('status','reason','answer')},
});

/** Fields known to be in a result and kept back, with why. `a.b` means field b of a. Anything in neither list fails the test. */
const STEERING='tells our own model how to answer',INTERNAL='used inside the wallet only';
export const WITHHELD=Object.freeze({
 enteredBalances:'a points balance the user typed in',
 ...Object.fromEntries(['note','notes','coverage','limits','instruction','nextStep','meaning','statusMeaning','usesMeaning','reasonMeaning','oneOffMeaning','lockedMeaning','endsForGoodMeaning','present','balances','findBenefitsHint','transferRelationshipHint','award.reason','availability.reason',
  'enteredBalancesNote','pointValueNote','pointValuesNote','foreignFeeNote','nonCashNote','excludedNote','rowsNote','cashNote','milesNote','pointsNote','partnerNote','withoutRecordNote','withoutTransferCardNote','outsideNote','notFoundNote','notReadNote','unknownRuleIdsNote','omittedNote','omittedCardsNote','ownerOverrideNote'].map(k=>[k,STEERING])),
 ...Object.fromEntries(['tool','scored','group','retrieval','retrievalMethod','unclassified','unclassifiedRules'].map(k=>[k,INTERNAL])),
});

/** One plain statement per tool of what its data is and is not, in place of the notes written for our own model. */
export const notices=Object.freeze({
 choose_card:'Compares held cards on recorded public earning rules. Merchant coding, network acceptance, remaining caps, enrollment and offers are not known. A card with no recorded foreign transaction fee has an unknown fee.',
 find_benefits:'Public benefit records of the held cards. They do not show enrollment or use, and are not a complete list of benefits.',
 get_card_rules:'Published product rules. Fees actually charged or waived and linked accounts are not known. A missing record is not proof of no fee, no earning rate or no transfer.',
 convert_points:'Published transfer rules. Account linkage and award availability are not checked, and no transfer is made.',
 query_credits:'Use of a credit comes only from marks the user made; banks are not read for it. unknown means no mark, which is neither used nor unused. notCaptured means a past cycle with no mark. Limits are published limits, not remaining balances. brief means a shortened listing.',
 find_protections:'Public summaries of protection benefits. The card\'s guide to benefits controls, and this is not insurance advice. not_found means no record is held here, not that the card has no coverage.',
 plan_flight:'Published transfer rules, public credits and the user\'s own credit marks. Award seats and award prices are not checked; prices are those given in the call. No transfer or booking is made.',
 plan_stay:'Published transfer rules, public credits and the user\'s own credit marks. Rooms and prices are not checked; prices are those given in the call. No transfer or booking is made.',
 plan_trip:'The flight and stay plans and one points budget computed from them. Award seats, rooms and prices are not checked; prices are those given in the call. No transfer or booking is made.',
 points_accounts:'Public rules on how points accounts of the held cards relate. No points balance is included.',
 bilt_housing_points:'Computed from the published terms and the amounts given in the call. It assumes the payment goes through Bilt, everyday spend posts in the same billing cycle and the account is in good standing.',
 list_cards:'Cards the user holds. Last digits, balances and cards the user hid are not included.',
 closed_cards:'Cards the user recorded as closed, with the dates they entered. No issuer rule on earning a welcome bonus again is recorded.',
});
