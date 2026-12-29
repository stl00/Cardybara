import {searchBenefitKnowledge} from './benefitSearch.js';
import {benefitCatalogue,ruleIdOf,FULL_RULES,NAMED_CARD_RULES,MAX_RULE_IDS,CATALOGUE_CHARS} from './benefitCatalogue.js';
import {heldCards,closedCards} from './heldCards.js';
import {chooseCard,pointValueFor,PURCHASE_CATEGORIES,PURCHASE_CHANNELS,POINT_VALUE_NAMES} from './cardDecision.js';
import {matchCardProduct} from './productCatalog.js';
import {knowledgeSources,queryKnowledge,knowledgeEntities,ruleText,COVERAGE_TYPES,protectionChecks} from './knowledge.js';
import {queryCredits,queryCreditLedger,CREDIT_USES,LEDGER_BASIS_CHOICES,LEDGER_PERIOD_CHOICES} from './creditQuery.js';
import {transferOptions,pointsToReach,transferProgrammes,partnerMatches} from './transferRoutes.js';
import {boundPlanLeg,boundTripLegs,fitFlightPlan,fitConvertPoints,fitPointsAccounts,fitProtections,PLAN_BOUNDS} from './planBounds.js';
import {valuationFor,resolvePointValue} from './pointValues.js';
import {cardProgramme,poolingRules,poolingExplanation,pointsReach} from './pointsPooling.js';
import {redemptionOptions,heldProductIdsOf} from './redemptionOptions.js';
import {FIXED_REDEMPTION_PROGRAMMES} from './fixedRedemptions.js';
import {gatedJudge,judgeTopRules} from './benefitAnswerJudge.js';
import {biltHousingPoints} from './biltHousing.js';
const BILT_HOUSING_PRODUCTS=['bilt-us-bilt-blue-card','bilt-us-bilt-obsidian-card','bilt-us-bilt-palladium-card'];
export const agentTools=[
 {type:'function',function:{name:'choose_card',description:'Rent, a mortgage or HOA dues billed with them (房租, 房貸, 房贷, mortgage, rent) use category housing, never other; a car or equipment rental is not housing. For housing code returns no rate and no confirmed reward for any card: never state a multiplier or points total for it. Decide which held card to use for a purchase. Code compares every held card using earning rules, usable credits, caps, known costs and a value per point (the user\'s own, else the default market valuation), and returns the choice with the value and its basis. Answer with what the user gave: every field is optional except what you can read from the question. Do not ask first. Never guess MCC: use categorySource inferred if the user did not say the category. If the user asks whether a cost is covered, offset or reimbursed, or what perks apply, also call find_benefits in the same round. Read only.',parameters:{type:'object',properties:{category:{type:'string',enum:PURCHASE_CATEGORIES,description:'housing: rent, mortgage or HOA dues billed with them (房租, 房贷, 房貸, rent, mortgage). Not car rental, equipment rental or Rent the Runway.'},categorySource:{type:'string',enum:['stated','inferred']},alternateCategory:{type:'string',enum:PURCHASE_CATEGORIES,description:'Only for a merchant that may code either way, such as a warehouse club or big-box store.'},merchant:{type:'string',minLength:1,maxLength:120},amount:{type:'number',minimum:0.01,maximum:1e8},currency:{type:'string',pattern:'^[A-Z]{3}$',description:'ISO code of a currency the user named: 美元, US dollars or USD is USD, 港币 is HKD, 日元 is JPY. A bare $ or 元 with no country named is not a currency.'},country:{type:'string',pattern:'^[A-Z]{2}$',description:'Where the purchase happens, only if the user stated it.'},channel:{type:'string',enum:PURCHASE_CHANNELS,description:'direct, portal (issuer travel portal) or wallet, only if stated.'},portal:{type:'string',minLength:2,maxLength:60,description:'The portal named by the user, such as Chase Travel or Amex Travel.'},when:{type:'string',minLength:1,maxLength:80,description:'Only the date words as the user said them, if the purchase is not today.'},nights:{type:'number',minimum:1,maximum:60,description:'Whole number of hotel or rental nights, only if the user stated it.'},pointValues:{type:'object',description:'Only values the user stated this conversation, as cents per point by programme, such as {"MR":1.5}. A bare MR or UR is the US programme; write MR HK for Hong Kong. Never supply your own: code already applies the user\'s saved values and the default market valuations, and returns which was used.'}},additionalProperties:false}}},
 {type:'function',function:{name:'find_benefits',description:'Search public benefits applicable to held cards, with official sources. Does not prove enrollment or usage. Most benefit records have the issuer\'s official text in its source language (English for current US, Hong Kong and Canadian cards) and a Simplified Chinese translation, and some have only the Chinese text; every language a record has is searched. Set the closest scenarioId or category whenever the question points to a use, even loosely, and write query as short keywords: the user\'s own words plus Simplified Chinese or English keywords, such as "rental car 租车 保障". For a whole card or all benefits, leave scenarioId and category empty, put the card in cardName and ask for its benefits. With more than 12 matches, catalogue lists every match by card (id, title, summary), and rules holds only the best 3 when cardName is set, else nothing: cover every card in it, one short line each. To explain how one works, or its conditions, call again with its id in ruleIds for the full rule. possiblyRelated holds matches outside your filters: use only those that fit the question. If suggestions are returned, the filters found no matching words: search one suggested scenario before saying nothing applies. If unheldProduct or unknownSubject is returned, the user\'s cards have nothing for it: say so plainly and do not search other cards or scenarios to fill the answer. Keep answering in the user\'s language.',parameters:{type:'object',properties:{query:{type:'string',minLength:1,maxLength:500,description:'Short keywords: the user\'s own words plus Simplified Chinese or English keywords; keep brand names as written.'},scenarioId:{type:'string',description:'Set whenever the question points to a scenario. Flights, bags and in-flight are travel or airport; rentals and rides are ground-transport.',enum:['travel','hotel-stay','dining','entertainment','ground-transport','airport','shopping','reward-redemption','card-ownership','fitness']},category:{type:'string',description:'Insurance and purchase protection are protection; statement credits are credit; elite status is membership.',enum:['credit','promo','membership','lounge','hotel-service','spend-unlock','protection']},programme:{type:'string',minLength:1,maxLength:80,description:'A hotel, airline or partner programme, by name or alias in any language, such as Marriott, 万豪 or Bonvoy. It never replaces region and cardName: when the user also names a card (my Hong Kong Platinum Card for Hilton status), set programme, region and cardName together.'},region:{type:'string',enum:['US','CA','HK'],description:'Restrict to the held card issuance region, not the travel destination. Use when user specifies a regional card.'},ruleIds:{type:'array',minItems:1,maxItems:MAX_RULE_IDS,items:{type:'string'},description:'Ids copied from catalogue or possiblyRelated in this turn, to read those rules in full. The other filters are then ignored.'},cardName:{type:'string',minLength:1,maxLength:160,description:'Optional product name to restrict this search to a particular card. Use the full product name, copied exactly as list_cards shows it (for example the whole "The Platinum Card", not just "Platinum"); a shorter word also matches other products, so never shorten a listed name. A shorter substring is only for when you did not call list_cards.'}},required:['query'],additionalProperties:false}}},
 {type:'function',function:{name:'get_card_rules',description:'Read sourced public fees (annual fees and foreign transaction fees, terms.period foreign-transaction with rate in percent), earning rates or points-transfer relationships for held products. For what a held card earns on a category (how many points or what multiple, 几倍, 多少分, 幾倍), call this with kind earning-rate and the card\'s cardName: each rule gives terms.multiplier and terms.unit per spend category with its conditions; state the multiple of the category asked, with its conditions, and a held card with no earning-rate rule is unknown, never 1x. Which card to use for a purchase is choose_card. For whether a card charges a foreign transaction fee, call this with kind fee; a held card with no foreign-transaction rule is unknown, never no fee. Published fees are not actual charges or waivers; how to get a fee waived is a benefit, so also call find_benefits for waiver questions. For transfer rates and converting a number of points, use convert_points. Null transfer ratios and account linkage remain unknown; no conversion or transfer action. Narrow by issuance region/card name if truncated.',parameters:{type:'object',properties:{kind:{type:'string',enum:['fee','earning-rate','transfer-relationship']},region:{type:'string',enum:['US','CA','HK']},cardName:{type:'string',minLength:1,maxLength:160,description:'Held product name or substring from list_cards; use region for same-name products.'},programme:{type:'string',minLength:1,maxLength:80,description:'Only with kind transfer-relationship: optional destination programme name substring, e.g. Hilton or Aeroplan. Use English names returned in evidence. Ignored for other kinds.'}},required:['kind'],additionalProperties:false}}},
 {type:'function',function:{name:'convert_points',description:'Which partners the points of held cards can transfer to, the published transfer rate for each card, and how many partner miles or points a stated number of points converts to. Code reads verified rules and does the maths, in whole transfer steps; leftover points are never rounded up. A rate is given only where a rule lists that card: rate not-published or card-not-listed means no number is known, so give none. One call without partner already returns every recorded partner of the card, so answer from it and never call again partner by partner. Pass points only when the user stated a number; never a balance you assume, and never add cards together. A card row with through reaches that rate only by pooling or combining into the named card: say so. Whether points pool or combine is points_accounts. Public rules only: no award availability, no transfer is made. Read only.',parameters:{type:'object',properties:{partner:{type:'string',minLength:1,maxLength:80,description:'Optional airline or hotel programme, by name or alias in any language, such as Hyatt, 凯悦 or Asia Miles.'},points:{type:'number',minimum:1,maximum:1e9,description:'A whole number of points the user stated, to convert.'},cardName:{type:'string',minLength:1,maxLength:160,description:'Held product name or substring from list_cards.'},region:{type:'string',enum:['US','CA','HK'],description:'Card issuance region.'}},additionalProperties:false}}},
 {type:'function',function:{name:'query_credits',description:'The only source for whether credits were used, which are left, and credits for given dates. Whether a card has a credit for something, or how a credit works, is a find_benefits question (category credit); so are memberships, lounges, elite status and general benefit questions, and "what hotel credits do I have" or "訂酒店有什麼抵扣" when no used, left or dates are asked: call find_benefits first. Add this tool when status or dates also matter. If findBenefitsHint is returned, follow it. Code resolves dates, overlaps benefit cycles, reads manual marks and joins terms, returning explicit groups. Without when it reads the current cycle. Unknown means not confirmed, never unused. A credit counted in uses carries usesRecorded and usesLeft (null means not recorded, never 0 used); a one-off credit marked used or skipped is in markedUsed and is not offered again; lockedUntilSpend means not available yet. Read only.',parameters:{type:'object',properties:{when:{type:'string',minLength:1,maxLength:80,description:'Only the date words exactly as the user said them, such as 12月, 聖誕, Dec 20-27 or 1月, with no other words from the sentence. Do not convert them or calculate dates. Omit for the current cycle.'},reuseRememberedDates:{type:'boolean',description:'True to reuse the remembered dates when the user changes only the use, card or destination. Omit when with this.'},use:{type:'string',enum:CREDIT_USES,description:'Optional use, such as hotel. Omit to read all credits.'},cardName:{type:'string',minLength:1,maxLength:160,description:'Held product name or substring from list_cards.'},region:{type:'string',enum:['US','CA','HK'],description:'Card issuance region, not the travel destination.'},destination:{type:'string',pattern:'^[A-Z]{2}$',description:'Optional ISO country code of the travel destination, only if the user named one. Not the card region.'},yearBasis:{type:'string',enum:LEDGER_BASIS_CHOICES,description:'Set only when the user asks how much a card\'s credits returned or were used over a year: card-year for the card year (from the annual fee date), calendar-year for January to December. Returns per-card totals from the credit ledger instead of cycle groups, plus walletTotals per currency: for a wallet-wide question report walletTotals exactly as given and do no maths, never add cards or currencies yourself; the offCycle line on a card is four-year or one-off credits used in the period, separate from returned; omit when and use with it. A card\'s earlierProduct line is credits used under its earlier card type before a product change: they are part of the used total, never credits still available on the card.'},yearPeriod:{type:'string',enum:LEDGER_PERIOD_CHOICES,description:'Only with yearBasis. previous only when the user asks about last year, the previous card year or the previous calendar year (去年, 上一个卡年, 上個卡年度, last year); omit for this year. Code works out the dates and returns them in each card\'s period: never compute dates yourself.'}},additionalProperties:false}}},
 {type:'function',function:{name:'find_protections',description:'Which held cards list an insurance or protection benefit, such as rental car coverage, trip delay or purchase protection, from sourced public terms. For each card it returns the coverage type, primary or secondary only where the terms state it, any exclusions the terms state, whether the terms require paying with the card, and the source. A card with no record is not_found: say no record is held for it, never that it has no coverage. In the answer, say the card\'s guide to benefits controls and this is not insurance advice. Call find_benefits (category protection) in the same round as well: benefit records may hold protections this list does not. Read only.',parameters:{type:'object',properties:{type:{type:'string',enum:COVERAGE_TYPES,description:'The kind of protection asked about. Omit to list every protection of the selected cards.'},cardName:{type:'string',minLength:1,maxLength:160,description:'Held product name or substring from list_cards.'},region:{type:'string',enum:['US','CA','HK'],description:'Card issuance region, not the travel destination.'}},additionalProperties:false}}},
 {type:'function',function:{name:'plan_flight',description:'Plan paying for a flight with points, cash or both, for a route and airline the user named. Code reads the published transfer path from each held card to the airline programme, works out how many points reach the award miles the user stated and the shortfall against points the user stated, reads airline credits for the dates, and lists the booking protections the held cards list for a flight (trip cancellation, trip delay, baggage, travel insurance) as protections: report them after the plan, say the card guide to benefits controls, never call a not_found card uncovered, and do not call find_protections again for the same cards. No award search is connected: award seats, award prices and their freshness are not checked, so say so. Pass numbers only when the user stated them; never a balance or award price you assume. Returns the value per point of each programme (the user\'s own, else the default market valuation) with its basis. With a stated cash fare it also returns payCash (which held card to pay that cash fare with, as choose_card ranks it for a flight; name it for the cash side and do no maths; payCash.protections lists which booking protections that card lists itself and which another held card lists only when it is the card paid with: after the cash choice name that trade-off, say the card\'s guide to benefits controls and this is not insurance advice, never call the chosen card covered for a type it does not list) and cashComparison: code works out, per programme, the points spent, what they are worth at that value, cents per mile against the fare and which side is cheaper; report that verdict as given and do no maths of your own. Read only.',parameters:{type:'object',properties:{airline:{type:'string',minLength:1,maxLength:80,description:'The airline or its programme, by name or alias in any language, such as Delta, 达美, ANA or Flying Blue.'},route:{type:'string',minLength:1,maxLength:80,description:'The route as the user said it, such as JFK to LAX or 纽约飞洛杉矶. Repeated back, not looked up.'},when:{type:'string',minLength:1,maxLength:80,description:'Only the date words exactly as the user said them, such as 12月 or Dec 20-27. Do not convert them. Omit if no date was named.'},milesNeeded:{type:'number',minimum:1,maximum:1e8,description:'The award price in airline miles, only if the user stated it; per traveller unless pricesStatedAs is total.'},points:{type:'number',minimum:1,maximum:1e9,description:'A whole number of points the user said they have, only if stated.'},cardName:{type:'string',minLength:1,maxLength:160,description:'Held product name or substring from list_cards.'},region:{type:'string',enum:['US','CA','HK'],description:'Card issuance region, not the travel destination.'},destination:{type:'string',pattern:'^[A-Z]{2}$',description:'ISO country code of where the flight lands, only if the user named it.'},pointValues:{type:'object',description:'Only values the user stated this conversation, as cents per point by programme, such as {"MR":2}. Never supply your own: code applies the user\'s saved values and the default market valuations.'},cashFare:{type:'number',minimum:0.01,maximum:1e7,description:'The cash fare for the same trip, only if the user stated it; per traveller unless pricesStatedAs is total. Never a fare you assume, look up or estimate.'},cashFareCurrency:{type:'string',pattern:'^[A-Z]{3}$',description:'ISO currency of the stated cash fare, such as USD. Required with cashFare.'},taxesAndFees:{type:'number',minimum:0,maximum:1e7,description:'Taxes and fees the user said they would pay in cash on the award ticket, in the cash fare currency, per traveller unless pricesStatedAs is total. Only if stated.'},travellers:{type:'number',minimum:1,maximum:9,description:'Whole number of people flying, only if the user stated it. With it, milesNeeded, cashFare and taxesAndFees are per traveller unless pricesStatedAs is total; code multiplies them, so never multiply yourself.'},pricesStatedAs:{type:'string',enum:['per-traveller','total'],description:'Only with travellers: whether the award price, cash fare and taxes the user stated are per traveller (the default) or already the total for everyone. If the user gave a count but it is unclear which, ask before calling.'}},required:['airline'],additionalProperties:false}}},
 {type:'function',function:{name:'plan_stay',description:'Plan paying for a hotel stay with the points of a hotel programme, for the programme and number of nights the user named. Code reads the published transfer path from each held card to that hotel programme, works out how many points reach the stated points per night times the nights and the shortfall against points the user stated, lists hotel credits and free-night benefits for the dates, and the booking protections the held cards list for a hotel stay. No availability or price lookup is connected: room availability, nightly award prices and cash rates are not checked, so say so. Pass pointsPerNight and points only when the user stated them; never a balance or award price you assume. Stated points are never added across programmes. Only with a nightly cash rate and its currency the user stated does it return valuation (the value per point of each programme, the user\'s own, else the default market valuation, with its basis) and cashComparison: code works out, per programme, the points spent for all the nights, what they are worth at that value, the cash total (rate times nights plus stated taxes), cents per point the award yields and which side is cheaper, with hotel credits marked unused netted as a possible saving; report that verdict as given and do no maths of your own. With that stated rate it also returns payCash (which held card to pay the stay in cash with, as choose_card ranks it for a hotel; name it for the cash side and do no maths; payCash.protections lists which booking protections that card lists itself and which another held card lists only when it is the card paid with: after the cash choice name that trade-off, say the card\'s guide to benefits controls and this is not insurance advice, never call the chosen card covered for a type it does not list), net of a foreign transaction fee when destination is abroad). Never pass a cash rate you assume, look up or estimate. Read only.',parameters:{type:'object',properties:{programme:{type:'string',minLength:1,maxLength:80,description:'The hotel programme, by name or alias in any language, such as Hyatt, 凯悦, Marriott or IHG.'},nights:{type:'number',minimum:1,maximum:60,description:'Whole number of nights the user said they will stay.'},when:{type:'string',minLength:1,maxLength:80,description:'Only the date words exactly as the user said them, such as 12月 or Dec 20-27. Do not convert them. Omit if no date was named.'},pointsPerNight:{type:'number',minimum:1,maximum:1e7,description:'The award price per night in the hotel programme\'s points, only if the user stated it; per room unless pricesStatedAs is total.'},points:{type:'number',minimum:1,maximum:1e9,description:'A whole number of points the user said they have, only if stated.'},cardName:{type:'string',minLength:1,maxLength:160,description:'Held product name or substring from list_cards.'},region:{type:'string',enum:['US','CA','HK'],description:'Card issuance region, not the travel destination.'},destination:{type:'string',pattern:'^[A-Z]{2}$',description:'ISO country code of where the stay is, only if the user named it.'},pointValues:{type:'object',description:'Only values the user stated this conversation, as cents per point by programme, such as {"MR":2}. Never supply your own: code applies the user\'s saved values and the default market valuations.'},cashRatePerNight:{type:'number',minimum:0.01,maximum:1e7,description:'The cash rate per night for the same stay, only if the user stated it. Never a rate you assume, look up or estimate.'},cashRateCurrency:{type:'string',pattern:'^[A-Z]{3}$',description:'ISO currency of the stated cash rate, such as USD. Required with cashRatePerNight.'},taxesAndFees:{type:'number',minimum:0,maximum:1e7,description:'Taxes and fees the user said the cash rate adds for the whole stay, in the cash rate currency, per room unless pricesStatedAs is total. Only if stated.'},rooms:{type:'number',minimum:1,maximum:9,description:'Whole number of rooms, only if the user stated it. With it, pointsPerNight, cashRatePerNight and taxesAndFees are per room unless pricesStatedAs is total; code multiplies them, so never multiply yourself. The stated points are a balance and are never multiplied.'},pricesStatedAs:{type:'string',enum:['per-room','total'],description:'Only with rooms: whether the award price, cash rate and taxes the user stated are per room (the default) or already the total for all rooms. If the user gave a count but it is unclear which, ask before calling.'}},required:['programme','nights'],additionalProperties:false}}},
 {type:'function',function:{name:'plan_trip',description:'Plan a whole trip paid with points on both sides: a flight with airline miles and a hotel stay with the points of a hotel programme the user named. Use it instead of plan_flight and query_credits only when the user names points to pay the hotel with (hotel points, a points price per night or a points balance for the stay); naming only the hotel or its chain (住凯悦, stay at a Hyatt) is not naming hotel points, and a whole-trip question that asks how to pay without hotel points keeps the plan_flight route: plan_flight, query_credits with use hotel and find_protections, never plan_trip. Code runs the flight plan and the stay plan once each on the same date words, and returns budget: per source programme and region, the points the flight needs, the points the stay needs, their sum and the shortfall against the points the user stated. Programmes or regions are never added together; where no one programme reaches both the airline and the hotel, budget says so and gives no combined figure. Without a stated award price on either side there is no sum, and budget says which price is missing. Report budget as given and do no maths of your own. With a cash fare or a nightly cash rate the user stated for a leg, that leg returns its own cashComparison and payCash exactly as plan_flight or plan_stay does (payCash.protections names which booking protections the card to pay with lists and which another held card lists only when paid with it: say that trade-off after the cash choice, the card\'s guide to benefits controls it, not insurance advice): code works out per leg which side is cheaper; report the verdict of each leg as given, never add the cash of the two legs and do no maths of your own. Award seats, room availability and prices are not checked, so say so. Booking protections other than each leg\'s payCash.protections are not in this result: call find_protections in the same round when the user asks what covers the trip. Pass numbers only when the user stated them. Read only.',parameters:{type:'object',properties:{airline:{type:'string',minLength:1,maxLength:80,description:'The airline or its programme, by name or alias in any language, such as Delta, 达美, ANA or Flying Blue.'},route:{type:'string',minLength:1,maxLength:80,description:'The route as the user said it, such as JFK to LAX or 纽约飞洛杉矶. Repeated back, not looked up.'},destination:{type:'string',pattern:'^[A-Z]{2}$',description:'ISO country code of where the flight lands and the hotel is, only if the user named it; it also sets the foreign transaction fee of the stay.'},milesNeeded:{type:'number',minimum:1,maximum:1e8,description:'The flight award price in airline miles, only if the user stated it; per traveller unless pricesStatedAs is total.'},travellers:{type:'number',minimum:1,maximum:9,description:'Whole number of people flying, only if the user stated it. With it, the flight milesNeeded is per traveller unless pricesStatedAs is total; code multiplies them, so never multiply yourself.'},pricesStatedAs:{type:'string',enum:['per-traveller','total'],description:'Only with travellers: whether the flight award price the user stated is per traveller (the default) or already the total for everyone. If the user gave a count but it is unclear which, ask before calling.'},programme:{type:'string',minLength:1,maxLength:80,description:'The hotel programme, by name or alias in any language, such as Hyatt, 凯悦, Marriott or IHG.'},nights:{type:'number',minimum:1,maximum:60,description:'Whole number of nights the user said they will stay.'},pointsPerNight:{type:'number',minimum:1,maximum:1e7,description:'The award price per night in the hotel programme\'s points, only if the user stated it; per room unless roomPricesStatedAs is total.'},rooms:{type:'number',minimum:1,maximum:9,description:'Whole number of hotel rooms, only if the user stated it. With it, the stay pointsPerNight is per room unless roomPricesStatedAs is total; code multiplies it, so never multiply yourself.'},roomPricesStatedAs:{type:'string',enum:['per-room','total'],description:'Only with rooms: whether the hotel award price the user stated is per room (the default) or already the total for all rooms. If the user gave a count but it is unclear which, ask before calling.'},when:{type:'string',minLength:1,maxLength:80,description:'Only the date words of the trip exactly as the user said them, such as 12月 or Dec 20-27; used for both the flight and the stay. Omit if no date was named.'},points:{type:'number',minimum:1,maximum:1e9,description:'A whole number of points the user said they have for the trip, only if stated.'},cardName:{type:'string',minLength:1,maxLength:160,description:'Held product name or substring from list_cards.'},region:{type:'string',enum:['US','CA','HK'],description:'Card issuance region, not the travel destination.'},pointValues:{type:'object',description:'Only values the user stated this conversation, as cents per point by programme, such as {"MR":2}. Never supply your own: code applies the user\'s saved values and the default market valuations.'},cashFare:{type:'number',minimum:0.01,maximum:1e7,description:'The cash fare for the same flight, only if the user stated it; per traveller unless pricesStatedAs is total. Never a fare you assume, look up or estimate.'},cashFareCurrency:{type:'string',pattern:'^[A-Z]{3}$',description:'ISO currency of the stated cash fare, such as USD. Required with cashFare.'},flightTaxesAndFees:{type:'number',minimum:0,maximum:1e7,description:'Taxes and fees the user said they would pay in cash on the award ticket, in the cash fare currency, per traveller unless pricesStatedAs is total. Only if stated, and only with cashFare.'},cashRatePerNight:{type:'number',minimum:0.01,maximum:1e7,description:'The cash rate per night for the same stay, only if the user stated it; per room unless roomPricesStatedAs is total. Never a rate you assume, look up or estimate.'},cashRateCurrency:{type:'string',pattern:'^[A-Z]{3}$',description:'ISO currency of the stated cash rate, such as USD. Required with cashRatePerNight.'},stayTaxesAndFees:{type:'number',minimum:0,maximum:1e7,description:'Taxes and fees the user said the cash rate adds for the whole stay, in the cash rate currency, per room unless roomPricesStatedAs is total. Only if stated, and only with cashRatePerNight.'}},required:['airline','programme','nights'],additionalProperties:false}}},
 {type:'function',function:{name:'points_accounts',description:'How the points accounts of held cards relate, per programme and region: one shared pool (count the balance once), one account per card (add balances up; never usable on another card), or one account per card that can be combined (add up; transfer partners are the union of the holder\'s cards). Use for whether points of several cards add up, can be combined or used together, or can reach another card\'s transfer partners, such as 我的 HK MR 能合起来用吗 or can my Freedom points go to Hyatt. A follow-up that names another programme or region than an earlier call is a new call: pass the programme and region the user means now, both together (Ultimate Rewards and Bilt Rewards are US only, 香港 is Membership Rewards HK), and never repeat the earlier call\'s arguments. Returns the rule, its caveats and sources, and each programme\'s closure terms (what happens to the points when a card or the last card is closed or product-changed, and whether they expire, with sources and check date); a topic marked not-recorded or terms-do-not-say is unknown: report it as \"the terms do not say\", never as kept or lost, and invent no grace period; rules marked ownerOverride were stated by the cardholder and win over general knowledge. For US Membership Rewards and Ultimate Rewards each programme also carries the issuer\'s own redemptions (cash back, statement credit, deposit, gift cards, issuer travel): kind, value per point or varies or unknown, condition, source, and, when points is passed, the value of those points computed in code. Use it for what points are worth as cash or statement credit versus transfer. No bank balance is read. A balance the user typed in comes back as enteredBalances with its date, so also call this when they ask how many US Membership Rewards or Ultimate Rewards points they have. Otherwise pass points only when the user stated a number. Read only.',parameters:{type:'object',properties:{programme:{type:'string',enum:['Membership Rewards','Ultimate Rewards','Bilt Rewards'],description:'Optional programme.'},region:{type:'string',enum:['US','HK'],description:'Card issuance region, such as HK for 香港 Amex.'},cardName:{type:'string',minLength:1,maxLength:160,description:'Held product name or substring from list_cards.'},points:{type:'number',minimum:1,maximum:1e9,description:'A whole number of points the user stated, to value at each issuer redemption. Never a balance you assume.'}},additionalProperties:false}}},
 {type:'function',function:{name:'bilt_housing_points',description:'Bilt Points on rent or a mortgage paid through Bilt in one billing cycle, for the Bilt Blue, Obsidian and Palladium cards: the Housing-only option (ratio of everyday spend to the housing payment, tier, points, and the extra spend and points for the next tier), the Flexible Bilt Cash option (Bilt Cash earned, used, points unlocked, Bilt Cash left over), and which option gives more housing points. Pass only the numbers the user stated, in US dollars; code does all the arithmetic, so never calculate, estimate or round anything yourself. housingPayments: each Bilt housing payment posted in the cycle (two payments are two entries). everydaySpend: card spend in the cycle excluding the housing payments. If the payment or the everyday spend is missing, do not call with a guess: ask the user for it (a result with status needs-input also means ask). option, accountOpenedOn and legacyElection only if stated; without the opening date the answer applies only where the Flexible option is still available. Say in the answer that everyday spend must post within the billing cycle and that the result assumes the payment goes through Bilt and the account is in good standing. Report the gap to the next tier as a fact; never suggest spending more to reach it. Leftover Bilt Cash has no dollar or point value. Read only.',parameters:{type:'object',properties:{housingPayments:{type:'array',description:'Each Bilt housing payment (rent or mortgage) in the billing cycle, in dollars.',items:{type:'number'},minItems:1,maxItems:6},everydaySpend:{type:'number',minimum:0,maximum:1e8,description:'Everyday spend posted in the same billing cycle, in dollars, not counting the housing payments. 0 only if the user said so.'},option:{type:'string',enum:['housing-only','flexible'],description:'The rewards option the user said the account uses.'},accountOpenedOn:{type:'string',pattern:'^\\d{4}-\\d{2}-\\d{2}$',description:'The date the Bilt account was opened (YYYY-MM-DD), only if stated.'},legacyElection:{type:'boolean',description:'Whether the user said they made a Legacy Election, only if stated.'},cardName:{type:'string',minLength:1,maxLength:120,description:'The Bilt card named by the user, if more than one is held.'}},additionalProperties:false}}},
 {type:'function',function:{name:'closed_cards',description:'Cards the user closed and kept on record as closed (not held): product name, issuer, region and the dates they set (opened, closed, welcome bonus received). Use for when a closed card could earn a welcome bonus again, whether a closed card can be reopened for the bonus, how many cards were opened in the last 24 months (Chase 5/24), and which cards were closed. Never for questions about held cards, whose list is list_cards: a closed card is not held. Eligibility rules are not recorded yet, so the result has eligibility status unknown: give the recorded dates, say the rule is not recorded, and never work out a date, a count or a rule yourself or from memory. A date shown as null is unknown: say so and ask the user to set it on the card. No balances, identifiers or card numbers. Read only.',parameters:{type:'object',properties:{cardName:{type:'string',minLength:1,maxLength:160,description:'Optional closed product name or substring.'}},additionalProperties:false}}},
 {type:'function',function:{name:'list_cards',description:'Read held product names, region and currency. No balances, identifiers or card numbers.',parameters:{type:'object',properties:{},additionalProperties:false}}}
];
export function validateToolCall(call){
 const tool=agentTools.find(t=>t.function.name===call?.function?.name);if(!tool||typeof call.id!=='string'||!call.id.trim()||call.id.length>128||typeof call.function.arguments!=='string'||call.function.arguments.length>4000)throw Error('invalid_tool');
 // Unparseable arguments get the same code as invalid ones, so a malformed call fails the same way on every path.
 let args;try{args=JSON.parse(call.function.arguments||'{}');}catch{throw Error('invalid_arguments');}
 const schema=tool.function.parameters;
 if(!args||Array.isArray(args)||typeof args!=='object'||Object.keys(args).some(k=>!Object.hasOwn(schema.properties,k))||(schema.required||[]).some(k=>!Object.hasOwn(args,k)))throw Error('invalid_arguments');
 for(const [k,v] of Object.entries(args)){const p=schema.properties[k];if(k==='ruleIds'){// Too many ids, none, or a revision string copied from a full rule is a slip fullRules handles, not a reason to end the turn.
 if(!Array.isArray(v)||v.length>200||v.some(id=>typeof id!=='string'||!/^[a-z0-9.@-]{1,200}$/.test(id.trim())))throw Error('invalid_arguments');continue;}if(k==='housingPayments'){if(!Array.isArray(v)||v.length<p.minItems||v.length>p.maxItems||v.some(n=>typeof n!=='number'||!Number.isFinite(n)||n<=0||n>1e8))throw Error('invalid_arguments');continue;}if(k==='pointValues'){// Keys are programme names from a fixed list, so free text can't reach the prompt through memory.
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length>6||Object.entries(v).some(([name,cents])=>!POINT_VALUE_NAMES.has(name.normalize('NFKC').toLowerCase().trim().replace(/\s+(?:us|hk|ca)$/,''))||!Number.isFinite(cents)||cents<=0||cents>100))throw Error('invalid_arguments');continue;}if(typeof v!==p.type||p.enum&&!p.enum.includes(v)||p.minLength&&v.trim().length<p.minLength||p.maxLength&&v.length>p.maxLength||p.minimum!=null&&(!Number.isFinite(v)||v<p.minimum||v>p.maximum)||p.pattern&&!new RegExp(p.pattern).test(v))throw Error('invalid_arguments');}
 if(args.cardName!==undefined&&!/[\p{L}\p{N}]/u.test(args.cardName))throw Error('invalid_arguments');
 if(args.yearPeriod!==undefined&&args.yearBasis===undefined)throw Error('invalid_arguments');
 if(args.cashFare!==undefined&&args.cashFareCurrency===undefined||args.cashFareCurrency!==undefined&&args.cashFare===undefined)throw Error('invalid_arguments');
 if(args.cashRatePerNight!==undefined&&args.cashRateCurrency===undefined||args.cashRateCurrency!==undefined&&args.cashRatePerNight===undefined)throw Error('invalid_arguments');
 if(args.taxesAndFees!==undefined&&args.cashFare===undefined&&args.cashRatePerNight===undefined)throw Error('invalid_arguments');
 // #872: plan_trip names each leg's taxes apart, and each needs its own leg's cash price.
 if(args.flightTaxesAndFees!==undefined&&args.cashFare===undefined||args.stayTaxesAndFees!==undefined&&args.cashRatePerNight===undefined)throw Error('invalid_arguments');
 if(args.nights!==undefined&&!Number.isSafeInteger(args.nights)||args.pointsPerNight!==undefined&&!Number.isSafeInteger(args.pointsPerNight))throw Error('invalid_arguments');
 if(args.travellers!==undefined&&!Number.isSafeInteger(args.travellers)||args.pricesStatedAs!==undefined&&args[schema.properties.travellers?'travellers':'rooms']===undefined)throw Error('invalid_arguments');
 // #871: rooms on plan_stay and plan_trip, the same rule as travellers; plan_trip's own basis for the stay is roomPricesStatedAs.
 if(args.rooms!==undefined&&!Number.isSafeInteger(args.rooms)||args.roomPricesStatedAs!==undefined&&args.rooms===undefined)throw Error('invalid_arguments');
 if(args.points!==undefined&&!Number.isSafeInteger(args.points)||args.milesNeeded!==undefined&&!Number.isSafeInteger(args.milesNeeded))throw Error('invalid_arguments');
 return {name:tool.function.name,args};
}
const normalized=s=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
// A card is found by its displayed name, the name its bank page showed, or its catalogue product's name, so any of
// these wordings, or a chat from before a language switch, reaches it.
// #1330: a shortened cardName ("Platinum") matches several held cards and silently widens the search. When no matched card
// carries exactly that name, say so and list the names, so the model repeats the call with the one listed name.
const ambiguousCardName=(args,selected)=>args.cardName&&selected.length>1&&!selected.some(c=>normalized(c.name)===normalized(args.cardName))
 ?{ambiguousCardName:{named:args.cardName,matchedCards:selected.map(c=>c.name),note:'This cardName matches more than one held card, so the results cover all of them. If the user means one card, call find_benefits again with that card\'s full name copied exactly as list_cards shows it.'}}:{};
// #1330: the live model filters find_benefits by programme alone (Hilton) and drops the card it was asked about. When the
// question names exactly one held card (by name, narrowed by a region word), code adds the missing cardName and region.
const REGION_WORDS={HK:/hong\s*kong|hongkong|\bhk\b|香港|港卡/i,CA:/canad|\bca\b|加拿大/i,US:/\bus\b|\busa\b|united\s*states|美国|美國|美卡/i};
const bareName=s=>normalized(String(s||'').replace(/^the\s+/i,''));
export function completeBenefitScope(args,question,cards){
 if(!args||!args.programme||args.cardName&&args.region||typeof question!=='string')return args;
 const q=normalized(question);
 let hits=heldCards(cards).filter(c=>[c.name,c.pageName,matchCardProduct(c).product?.name].some(n=>{const b=bareName(n);return b.length>=4&&q.includes(b);}));
 if(args.region)hits=hits.filter(c=>c.region===args.region);
 // Region words only tell apart cards that share one name; two different cards named in one question stay ambiguous (a comparison, or a passing mention).
 if(hits.length>1&&new Set(hits.map(c=>bareName(c.name))).size===1){const said=Object.entries(REGION_WORDS).filter(([,re])=>re.test(question)).map(([r])=>r);if(said.length===1)hits=hits.filter(c=>c.region===said[0]);}
 // Cards that share a product name differ only by region, so one name with one region is a single card.
 if(hits.length!==1)return args;
 const card=hits[0];
 return {...args,...(args.cardName?{}:{cardName:card.name}),...(args.region?{}:{region:card.region})};
}
const selectedCards=(cards,args)=>cards.filter(c=>(!args.cardName||[c.name,c.pageName,matchCardProduct(c).product?.name].some(n=>n&&normalized(n).includes(normalized(args.cardName))))&&(!args.region||c.region===args.region));
const programmeName=id=>knowledgeEntities.programmes.find(p=>p.id===id)?.name||null;
// Text in the reader's language when the rule has it; the official original always rides along, with its quotes,
// so the model can quote the terms rather than a translation of them.
function publicRule(r,cards,language){
 const {fromProgrammeId,toProgrammeId,...terms}=r.terms,text=ruleText(r,language),o=r.original;
 return {cards:cards.filter(c=>r.productIds.includes(matchCardProduct(c).product?.id)).map(c=>({name:c.name,region:c.region})),kind:r.kind,title:text.title,summary:text.summary,howToUse:text.howToUse,textLanguage:text.lang,...(text.translated?{textIsTranslation:true}:{}),...(o?{original:{lang:o.lang,...(text.lang===o.lang?{}:{title:o.title,summary:o.summary}),quotes:o.quotes.map(q=>q.text)}}:{}),terms:{...terms,...(fromProgrammeId?{fromProgramme:programmeName(fromProgrammeId)}:{}),...(toProgrammeId?{toProgramme:programmeName(toProgrammeId)}:{})},validity:r.validity,conditions:r.conditions.unparsedText,revision:r.revisionId,sources:knowledgeSources(r.evidence.sourceIds),checkedAt:r.evidence.checkedAt,assessment:r.assessment,...(r.retrieval?{retrieval:r.retrieval}:{})};
}
// A foreign transaction fee is a fee rule (terms.period foreign-transaction, #659), not a benefit, so a benefit search
// never finds it. A question about it gets each held card's fee rule, or no-record: unknown, never zero.
export const FOREIGN_FEE_WORDS=/foreign[\s-]*(?:transaction|currency|exchange|purchase)?[\s-]*(?:fee|charge)s?|\bftf\b|(?:外币|外幣|境外|海外|国外|國外|出国|出國|跨境|货币转换|貨幣轉換)(?:刷卡|消费|消費|交易|用卡|购物|購物|付款|支付|有|会|會|要|收|的|时|時)*(?:手续费|手續費|收费|收費|费率|費率|交易费|交易費|转换费|轉換費)/gi;
// What a question asks besides the fee, such as 出国 lounge 外币手续费: the fee words, card names and filler removed.
const FEE_FILLER=/\b(?:does|do|did|my|the|a|an|any|card|cards|charge|charges|charged|have|has|is|are|there|which|what|of|on|for|with|abroad|overseas|when|use|using|pay|paying|i|me)\b|我的|我|有没有|有沒有|没有|沒有|有|吗|嗎|么|麼|呢|哪张|哪張|哪些|卡|会|會|不收|收|是否|请问|請問|刷卡|用|多少|几|幾|要/gi;
const restOfQuery=(query,cards)=>{let q=String(query).replace(FOREIGN_FEE_WORDS,' ');for(const c of cards)for(const n of [c.name,c.pageName,c.bank])if(n)for(const w of String(n).split(/\s+/))if(w.length>1)q=q.split(w).join(' ');return q.replace(FEE_FILLER,' ').replace(/[\p{P}\p{S}\d]+/gu,' ').replace(/\s+/g,' ').trim();};
const asksAnythingElse=rest=>/[a-z]{3,}/i.test(rest)||/\p{Script=Han}{2,}/u.test(rest);
// A full rule per card is about 1,400 characters, so 30 cards of them fill most of a message before any benefit (#1529). Past
// FULL_FEE_CARDS each card has its rate, check date and source link, and on a very large wallet the link goes too.
const FULL_FEE_CARDS=6,FEE_CHARS=16000;
function foreignFeeRecords(selected,{day,language}){
 const rows=queryKnowledge({kind:'fee',asOf:day}).rules.filter(r=>r.terms.period==='foreign-transaction');
 const found=selected.map(c=>{const id=matchCardProduct(c).product?.id;return [c,rows.find(r=>r.productIds.includes(id))];});
 const list=detail=>found.map(([c,rule])=>rule?{name:c.name,region:c.region,status:'recorded',rate:rule.terms.rate,...detail(rule,c)}:{name:c.name,region:c.region,status:'no-record'});
 const source=rule=>({checkedAt:rule.evidence.checkedAt,url:knowledgeSources(rule.evidence.sourceIds).find(x=>x.url)?.url||null}),short=selected.length>FULL_FEE_CARDS;
 let cards=list(short?source:(rule,c)=>({rule:publicRule(rule,[c],language)}));
 if(short&&JSON.stringify(cards).length>FEE_CHARS)cards=list(()=>({}));
 return {cards,note:'Each held card\'s published foreign transaction fee in percent of the purchase (rate 0 means the issuer states none). no-record means it is not recorded: say unknown, never that the card has none. Published terms, not what was charged.'+(short?' Shortened for many cards: get_card_rules with kind fee and cardName has one card\'s full terms.':'')};
}
// #956: what a not_found card's issuer page check said, from the shipped protectionChecks data: outcome and date only, no URL.
// A product with no entry was never read. The date is null for never-read.
const checkedOf=id=>{const e=protectionChecks[id];return e?{outcome:e.outcome,date:e.checked||null}:{outcome:'never-read',date:null};};
const CHECKED_NOTE='Each not_found card carries checked {outcome,date}. names-none: say the issuer\'s public product page, read on that date, lists no protection, and the card\'s guide to benefits controls and may still list coverage. names-only-unrecordable or not-readable-signed-out: say the page was read on that date but this kind of protection or page could not be recorded here, so no record is held. never-read: say no record is held and this card\'s page has not been checked. Do not state or imply that a not_found card lacks protection.';
// Compact for long notFound lists: "outcome date" -> positions in that list. A position in no group was never read.
const checkedByPosition=list=>{const g={};list.forEach((c,i)=>{if(c.checked.outcome!=='never-read')(g[c.checked.outcome+' '+c.checked.date]||=[]).push(i);});return g;};
// Per held card: its sourced protection records, or not_found. Unknown basis or payment stays not-stated, never "no".
function protectionRecords(selected,{type,types,day,language}){
 const products=new Set(selected.map(c=>matchCardProduct(c).product?.id).filter(Boolean)),wanted=t=>type?t===type:types?types.includes(t):true;
 const rows=queryKnowledge({kind:'benefit',category:'protection',asOf:day}).rules.filter(r=>r.productIds.some(id=>products.has(id))&&wanted(r.terms.coverage?.type));
 const view=r=>{const c=r.terms.coverage||{},rule=publicRule(r,selected,language);return {...rule,coverageType:c.type||null,basis:c.basis||'not-stated',...(c.basisScope?{basisScope:c.basisScope}:{}),requiresCardPayment:c.requiresCardPayment===true?true:'not-stated',exclusions:c.exclusions?.length?c.exclusions:'none-stated'};};
 const rules=rows.map(view);
 const cards=selected.map(c=>{const id=matchCardProduct(c).product?.id,own=rules.filter((r,i)=>rows[i].productIds.includes(id));return {name:c.name,region:c.region,status:own.length?'found':'not_found',...(own.length?{}:{checked:checkedOf(id)}),coverageTypes:[...new Set(own.map(r=>r.coverageType))],own};});
 return {rules,cards:cards.map(({own,...c})=>c),byCard:cards};
}
// #184: a travel booking also shows which compared card lists trip protections. Facts beside the choice, never scored:
// insurance has no cash value here, so the ranking is computed first and left as it is.
const BOOKING_PROTECTIONS={flight:['trip-cancellation','trip-delay','baggage-delay','lost-luggage','travel-insurance','emergency-evacuation'],hotel:['trip-cancellation','trip-delay','travel-insurance'],'vacation-rental':['trip-cancellation','trip-delay','travel-insurance'],travel:['trip-cancellation','trip-delay','baggage-delay','lost-luggage','travel-insurance','emergency-evacuation'],'car-rental':['rental-car']};
export function withBookingProtections(result,{cards,day,language}){
 const types=BOOKING_PROTECTIONS[result?.purchase?.category];
 if(!types||!result.rows?.length)return result;
 const seen=new Set(),compared=[];
 for(const row of [...result.rows,...(result.pointsAlternatives||[])]){const key=row.card+'|'+(row.cardRegion||'');if(seen.has(key))continue;seen.add(key);const held=cards.find(c=>c.name===row.card&&(!row.cardRegion||c.region===row.cardRegion));if(held)compared.push(held);}
 if(!compared.length)return result;
 const found=protectionRecords(compared,{types,day,language});
 return {...result,bookingProtections:{scored:false,coverageTypes:types,
  note:'Separate facts, not part of the ranking: no cash value is given to insurance. Name them after the choice, say the card\'s guide to benefits controls and this is not insurance advice. Coverage usually requires paying with the card where requiresCardPayment is true. A card marked not_found has no record held, which is not proof it has no coverage; never call it uncovered. '+CHECKED_NOTE,
  cards:found.byCard.map(c=>({name:c.name,region:c.region,status:c.status,...(c.checked?{checked:c.checked}:{}),coverage:c.own.map(r=>({type:r.coverageType,title:r.title,basis:r.basis,requiresCardPayment:r.requiresCardPayment,sources:r.sources}))}))}};
}
// #193: what a point of each programme on the path is worth, the user's own value first, else the default market valuation.
const REGION_CURRENCY={US:'USD',HK:'HKD',CA:'CAD',UK:'GBP'};
function flightValuation(groups,{stated,pointValues,marketDefaults}){
 const programmes=groups.map(g=>{
  const tp=transferProgrammes.find(p=>p.label===g.programme&&p.region===g.region),name=tp&&knowledgeEntities.programmes.find(p=>p.id===tp.id)?.name||g.programme;
  const entry=valuationFor({programme:name,region:g.region,currency:REGION_CURRENCY[g.region]});
  // A value said in this chat comes first, as in choose_card.
  const said=pointValueFor(name,'',g.region,stated);
  const key=g.programme+'|'+g.region;
  if(said!=null)return {group:key,...(entry?{programmeId:entry.id}:{}),programme:entry?.name||name,cents:said,currency:REGION_CURRENCY[g.region],basis:'stated'};
  const found=resolvePointValue(entry,pointValues,{marketDefaults});return found&&{group:key,...found};
 }).filter(Boolean);
 return {programmes,note:programmes.length
  ?'Value per point of each programme, in cents of its currency. Points spent times this value is what they would be worth used elsewhere; compare with a cash fare only one the user stated, and say paying cash keeps the points. basis user is the value the user set in settings; default is a published market valuation, not the user\'s view: say so and that it can be changed in settings. basis stated is the value the user said in this chat. Use no other value.'
  :'No value per point is known for these programmes. Compare points with cash only with a value the user states, and say paying cash keeps the points.'};
}
// #479: a stated cash fare against each programme's award, every number from code. The award side is the points spent at the
// programme's value per point plus stated taxes; cents per mile is what the fare yields per award mile after those taxes.
// No published rate, no award price, no value or a different currency gives no result and a note, never a guess.
const CENT=100,money=c=>Math.round(c)/CENT;
// #812: a stated number of travellers. The award price, cash fare and taxes the user stated are per traveller unless they said
// a total; code multiplies them (fares in whole cents) so the transfer maths, shortfall and cash comparison all see the trip total.
// One traveller, or none stated, leaves the arguments as they were.
export function flightParty(args){
 const count=args.travellers;
 if(count==null)return {args,travellers:null};
 const basis=args.pricesStatedAs||'per-traveller',times=basis==='total'?1:count;
 const mul=v=>v==null?undefined:Math.round(v*CENT)*times/CENT;
 const stated={...(args.milesNeeded!=null?{milesNeeded:args.milesNeeded}:{}),...(args.cashFare!=null?{cashFare:args.cashFare}:{}),...(args.taxesAndFees!=null?{taxesAndFees:args.taxesAndFees}:{})};
 const total={...(args.milesNeeded!=null?{milesNeeded:args.milesNeeded*times}:{}),...(args.cashFare!=null?{cashFare:mul(args.cashFare)}:{}),...(args.taxesAndFees!=null?{taxesAndFees:mul(args.taxesAndFees)}:{})};
 return {args:{...args,...total},travellers:{count,pricesStatedAs:basis,...(basis==='per-traveller'?{perTraveller:stated}:{}),total,
  note:basis==='per-traveller'
   ?'The prices the user stated are per traveller; code multiplied them by '+count+' before the points needed, the shortfall and the cash comparison, which are all for everyone. Say the count, that the figures are for all '+count+' travellers, and quote only the numbers here; never multiply yourself.'
   :'The user stated the prices as the total for all '+count+' travellers, so nothing was multiplied; the points needed, the shortfall and the cash comparison are for everyone. Never divide or multiply them yourself.'}};
}
// #871: a stated number of rooms, the hotel side of flightParty. The award price per night, cash rate per night and taxes the
// user stated are per room unless they said a total; code multiplies them (cash in whole cents) before the points needed, the
// shortfall and the cash comparison. Stated points are a balance and never multiplied. One room, or none stated, leaves them as they were.
export function stayParty(args){
 const count=args.rooms;
 if(count==null)return {args,rooms:null};
 const basis=args.pricesStatedAs||'per-room',times=basis==='total'?1:count;
 const mul=v=>v==null?undefined:Math.round(v*CENT)*times/CENT;
 const keys=['pointsPerNight','cashRatePerNight','taxesAndFees'].filter(k=>args[k]!=null);
 const stated=Object.fromEntries(keys.map(k=>[k,args[k]]));
 const total=Object.fromEntries(keys.map(k=>[k,k==='pointsPerNight'?args[k]*times:mul(args[k])]));
 return {args:{...args,...total},rooms:{count,pricesStatedAs:basis,...(basis==='per-room'?{perRoom:stated}:{}),total,
  note:basis==='per-room'
   ?'The prices the user stated are per room; code multiplied them by '+count+' before the points needed, the shortfall and the cash comparison, which are all for the '+count+' rooms. Say the count, that the figures are for all '+count+' rooms, and quote only the numbers here; never multiply yourself. The stated points are a balance and were not multiplied.'
   :'The user stated the prices as the total for all '+count+' rooms, so nothing was multiplied; the points needed, the shortfall and the cash comparison are for all the rooms. Never divide or multiply them yourself.'}};
}
// Credits the user marked unused for the dates, in the currency of the stated cash price only; never converted.
const unusedCreditCents=(credits,cur)=>(credits?.groups?.markedUnused||[]).filter(i=>i.publicLimit>0&&i.currency===cur).reduce((n,i)=>n+Math.round(i.publicLimit*CENT),0);
export function flightCashComparison({args,programmes,valuation,credits}){
 const fare=args.cashFare,cur=args.cashFareCurrency,taxes=args.taxesAndFees||0;
 const creditTotal=unusedCreditCents(credits,cur);
 const rows=[];
 for(const g of programmes)for(const row of g.partners){
  const base={programme:g.programme,region:g.region,partner:row.partner};
  if(args.milesNeeded==null){rows.push({...base,status:'no-award-price',note:'No award price was stated, so nothing is compared. Ask for it.'});continue;}
  if(row.rate!=='published'||row.toReachMiles?.status!=='computed'){rows.push({...base,status:'rate-not-published',note:'No published transfer rate, so the points spent are unknown and nothing is compared. Do not guess one.'});continue;}
  const point=valuation.programmes.find(v=>v.group===g.programme+'|'+g.region);
  if(!point){rows.push({...base,status:'no-point-value',note:'No value per point is known for this programme, so no cash equivalent is worked out.'});continue;}
  if(point.currency!==cur){rows.push({...base,status:'currency-mismatch',pointValueCurrency:point.currency,cashFareCurrency:cur,note:'The points are valued in '+point.currency+' and the fare is in '+cur+'. Say the currencies differ and that no exchange rate is available here, so nothing is compared; do not convert.'});continue;}
  const spend=row.toReachMiles.spend,awardCents=Math.round(spend*point.cents+taxes*CENT),fareCents=Math.round(fare*CENT),taxCents=Math.round(taxes*CENT);
  const side=(cash)=>awardCents<cash?'award-cheaper':awardCents>cash?'cash-cheaper':'equal';
  const net=Math.max(fareCents-creditTotal,0);
  rows.push({...base,status:'computed',pointsSpent:spend,pointValue:{cents:point.cents,basis:point.basis},
   pointsCashEquivalent:money(Math.round(spend*point.cents)),awardTotal:money(awardCents),
   centsPerMile:fareCents>taxCents?Math.round((fareCents-taxCents)/args.milesNeeded*100)/100:null,
   cheaper:side(fareCents),
   ...(creditTotal?{withUnusedCredit:{unusedCredit:money(creditTotal),cashSide:money(net),cheaper:side(net),note:'Credits the user marked unused, netted against the cash side. Many airline credits cover fees, not fares, so this is a possible saving, not a certain one.'}}:{})});
 }
 return {status:rows.some(r=>r.status==='computed')?'computed':'not-computed',cashFare:{amount:fare,currency:cur},taxesAndFees:taxes,milesNeeded:args.milesNeeded??null,rows,
  note:'Computed in code from the fare and taxes the user stated. awardTotal is points at their value per point plus taxes; cheaper compares it with the cash fare. Say which side is cheaper as given, that points valued this way are not cash out of pocket, and that award seats and prices were not checked. Transfer fees are not included.'};
}
// #756: the hotel half of #479. A stated nightly cash rate against each programme's award for all the nights, every number
// from code. The award side is the points spent at the programme's value per point (hotel awards here carry no cash part);
// the cash side is the rate times the nights plus stated taxes. The cash total per hotel point and per card point spent is
// what the award yields.
// Same statuses as flightCashComparison: no award price, no published rate, no value or a different currency compare nothing.
export function stayCashComparison({args,programmes,valuation,credits}){
 const rate=args.cashRatePerNight,cur=args.cashRateCurrency,nights=args.nights,taxes=args.taxesAndFees||0;
 const cashCents=Math.round(rate*CENT)*nights+Math.round(taxes*CENT),creditTotal=unusedCreditCents(credits,cur);
 const rows=[];
 for(const g of programmes)for(const row of g.partners){
  const base={programme:g.programme,region:g.region,partner:row.partner};
  if(args.pointsPerNight==null){rows.push({...base,status:'no-award-price',note:'No award price per night was stated, so nothing is compared. Ask for it.'});continue;}
  if(row.rate!=='published'||row.stay?.status!=='computed'){rows.push({...base,status:'rate-not-published',...(row.rate==='published'&&row.stay?.status?{transferStatus:row.stay.status}:{}),note:'No published transfer rate reaches this award, so the points spent are unknown and nothing is compared. Do not guess one.'});continue;}
  const point=valuation.programmes.find(v=>v.group===g.programme+'|'+g.region);
  if(!point){rows.push({...base,status:'no-point-value',note:'No value per point is known for this programme, so no cash equivalent is worked out.'});continue;}
  if(point.currency!==cur){rows.push({...base,status:'currency-mismatch',pointValueCurrency:point.currency,cashRateCurrency:cur,note:'The points are valued in '+point.currency+' and the cash rate is in '+cur+'. Say the currencies differ and that no exchange rate is available here, so nothing is compared; do not convert.'});continue;}
  const spend=row.stay.spend,awardCents=Math.round(spend*point.cents),total=row.stay.totalHotelPoints;
  const side=cash=>awardCents<cash?'award-cheaper':awardCents>cash?'cash-cheaper':'equal';
  const net=Math.max(cashCents-creditTotal,0);
  rows.push({...base,status:'computed',nights,hotelPoints:total,pointsSpent:spend,pointValue:{cents:point.cents,basis:point.basis},
   pointsCashEquivalent:money(awardCents),awardTotal:money(awardCents),cashTotal:money(cashCents),
   centsPerHotelPoint:Math.round(cashCents/total*100)/100,centsPerPointSpent:Math.round(cashCents/spend*100)/100,
   cheaper:side(cashCents),
   ...(creditTotal?{withUnusedCredit:{unusedCredit:money(creditTotal),cashSide:money(net),cheaper:side(net),note:'Hotel credits the user marked unused, netted against the cash side. A credit may need a set booking channel, hotel or minimum stay, so this is a possible saving, not a certain one.'}}:{})});
 }
 return {status:rows.some(r=>r.status==='computed')?'computed':'not-computed',cashRatePerNight:{amount:rate,currency:cur},nights,taxesAndFees:taxes,cashTotal:money(cashCents),pointsPerNight:args.pointsPerNight??null,rows,
  note:'Computed in code from the nightly cash rate, nights and taxes the user stated. awardTotal is the points spent at their value per point; cashTotal is the rate times the nights plus stated taxes; cheaper compares the two. centsPerHotelPoint is the cash total per hotel point the award needs; centsPerPointSpent is the same per card point transferred, the figure to set beside the value per point. Say which side is cheaper as given, that points valued this way are not cash out of pocket and paying cash keeps the points, and that room availability and prices were not checked. Transfer fees and resort fees not stated are not included.'};
}
// #480: the hotel half of a trip. Per transfer row: the points the stated nightly award price needs, and the stated points
// against it. Pure, so each branch (rate unpublished, short, enough, no award price) can be tested on its own.
// #531: with a stated fare, which selected card to pay it with. The ranking is choose_card's own (flight, the stated amount and
// currency, the same point values); a separate fact that never changes the cashComparison verdict. #757: plan_stay shares it.
// #932: beside the choice, which booking protections the chosen card lists and which another held card lists only when it is
// the card paid with (requiresCardPayment true). Facts after the ranking, never scored; names and types only (#709).
const PAY_CASH_OTHER_CARDS=5;
function payCashProtections(choice,category,{cards,day,language}){
 const types=BOOKING_PROTECTIONS[category];
 if(!types||choice?.kind!=='use-card'||!cards?.length)return null;
 const chosen=cards.find(c=>c.name===choice.card&&(!choice.cardRegion||c.region===choice.cardRegion));
 if(!chosen)return null;
 const found=protectionRecords(cards,{types,day,language}),own=found.byCard.find(c=>c.name===chosen.name&&c.region===chosen.region)||found.byCard[cards.indexOf(chosen)];
 const ownTypes=own.coverageTypes;
 const others=found.byCard.filter(c=>c!==own&&c.status==='found').map(c=>({name:c.name,region:c.region,needsThisCard:[...new Set(c.own.filter(r=>r.requiresCardPayment===true&&!ownTypes.includes(r.coverageType)).map(r=>r.coverageType))]})).filter(c=>c.needsThisCard.length);
 const notFoundCards=found.byCard.filter(c=>c!==own&&c.status==='not_found'),notFound=notFoundCards.map(cardLabel);
 return {scored:false,coverageTypes:types,
  note:'Separate facts, not part of the cash choice: no cash value is given to insurance, and the choice and the cash comparison are unchanged. chosen is what the card paid with lists itself (status not_found means no record is held, never that it has no coverage). otherCards lists, per other held card, the protection types it lists only when that card is the one paid with, which paying with the chosen card would not meet. After the cash choice name this trade-off, say the card\'s guide to benefits controls the terms and this is not insurance advice. Never call the chosen card covered for a type it does not list. '+CHECKED_NOTE+' notFoundChecked groups the notFound positions by "outcome date"; a notFound card in no group was never read.',
  chosen:{name:chosen.name,region:chosen.region,status:own.status,...(own.checked?{checked:own.checked}:{}),types:ownTypes},
  ...(others.length?{otherCards:others.slice(0,PAY_CASH_OTHER_CARDS),...(others.length>PAY_CASH_OTHER_CARDS?{otherCardsOmitted:others.length-PAY_CASH_OTHER_CARDS}:{})}:{}),
  ...(notFound.length?{notFound:notFound.slice(0,PAY_CASH_OTHER_CARDS),notFoundChecked:checkedByPosition(notFoundCards.slice(0,PAY_CASH_OTHER_CARDS)),...(notFound.length>PAY_CASH_OTHER_CARDS?{notFoundOmitted:notFound.length-PAY_CASH_OTHER_CARDS}:{})}:{})};
}
function payCashCard({category,amount,currency,nights,country,args,note},{cards,events,day,pointValues,marketDefaults,language}){
 const r=chooseCard({category,amount,currency,...(nights!=null?{nights}:{}),...(country?{country}:{}),...(args.pointValues?{pointValues:args.pointValues}:{})},{cards,events,day,pointValues,marketDefaults});
 const protections=payCashProtections(r.choice,category,{cards,day,language});
 return {kind:'pay-cash-card',purchase:r.purchase,choice:r.choice,...(protections?{protections}:{}),rows:r.rows,...(r.pointValues?{pointValues:r.pointValues,pointValueNote:r.pointValueNote}:{}),...(r.foreignFeeNote?{foreignFeeNote:r.foreignFeeNote}:{}),note};
}
export function flightPayCash({args,cards,events,day,pointValues,marketDefaults,language}){
 return payCashCard({category:'flight',amount:args.cashFare,currency:args.cashFareCurrency,args,
  note:'What earning on this card returns if the cash fare is paid with it, from choose_card for category flight at the stated fare and currency. It is a separate fact and does not change the award-or-cash verdict in cashComparison. The fare was stated by the user, not looked up.'},{cards,events,day,pointValues,marketDefaults,language});
}
// #757: the hotel side. The amount is the stay's cash total (rate times nights plus stated taxes, the same cents maths as
// stayCashComparison), category hotel, nights passed through. Rows past the top three are left out so the plan stays under the per-message limit (#709); the choice is choose_card's whatever the trim.
export const STAY_PAY_CASH_ROWS=3;
export function stayPayCash({args,cards,events,day,pointValues,marketDefaults,language}){
 const cents=Math.round(args.cashRatePerNight*CENT)*args.nights+Math.round((args.taxesAndFees||0)*CENT);
 const r=payCashCard({category:'hotel',amount:cents/CENT,currency:args.cashRateCurrency,nights:args.nights,...(args.destination?{country:args.destination}:{}),args,
  note:'What earning on this card returns if the stay is paid in cash with it, from choose_card for category hotel at the stated nightly rate times the nights plus stated taxes, in the stated currency. It is a separate fact and does not change the award-or-cash verdict in cashComparison. The rate was stated by the user, not looked up.'},{cards,events,day,pointValues,marketDefaults,language});
 return r.rows.length>STAY_PAY_CASH_ROWS?{...r,rows:r.rows.slice(0,STAY_PAY_CASH_ROWS),rowsNote:'Only the top '+STAY_PAY_CASH_ROWS+' cards as choose_card ranks them; call choose_card for the full list.'}:r;
}
// #709: plan_stay reads every selected card three times over: which cards were matched, which have no transfer record and
// which have no protection record. On a wallet of many cards those per-card lists pushed the result past the chat's
// per-message limit (chatProtocol MAX_MESSAGE_CHARS) and the whole turn failed. A card that adds nothing but its name is
// listed once as "name (region)", and matchedCards is left out unless cardName or region narrowed the cards.
const cardLabel=c=>c.name+(c.region?' ('+c.region+')':'');
function stayProtectionCards(cover){
 const listed=cover.byCard.filter(c=>c.status!=='not_found'),notFound=cover.byCard.filter(c=>c.status==='not_found');
 return {cards:listed.map(c=>({name:c.name,region:c.region,status:c.status,coverage:c.own.map(r=>({type:r.coverageType,title:r.title,basis:r.basis,requiresCardPayment:r.requiresCardPayment,sources:r.sources}))})),
  ...(notFound.length?{notFound:notFound.map(cardLabel),notFoundChecked:checkedByPosition(notFound)}:{})};
}
export function stayRows(programmes,{nights,pointsPerNight,points}){
 const total=pointsPerNight!=null?pointsPerNight*nights:null;
 return programmes.map(g=>({...g,partners:g.partners.map(({sourceIds,...row})=>{
  const sources=knowledgeSources(sourceIds);
  if(total==null)return {...row,sources,stay:{status:'no-award-price',note:'No award price per night was stated, so no points needed or shortfall can be worked out. Ask for it if the user wants it.'}};
  // #1318: the hotel points the stated price adds up to need no transfer rate; the card points to spend do.
  if(row.rate!=='published')return {...row,sources,stay:{status:'rate-not-published',totalHotelPoints:total,note:'No published transfer rate, so the card points to transfer are unknown. totalHotelPoints is the stated price times the nights, in hotel points; give no card-point number.'}};
  const reach=pointsToReach(total,row);
  if(reach.status!=='computed')return {...row,sources,stay:{...reach,totalHotelPoints:total}};
  const shortfall=points!=null?{statedPoints:points,pointsShort:Math.max(reach.spend-points,0),enough:points>=reach.spend}:null;
  return {...row,sources,stay:{status:'computed',nights,pointsPerNight,totalHotelPoints:total,...reach,...(shortfall?{shortfall}:{})}};
 })}));
}
// With no match, the scenarios where the same query, or else the held cards, do have benefits. Counts, not rules: the model searches again.
function suggestScenarios(args,cards,day){
 if(!cards.length)return null;
 const dropped=['scenarioId','category','programme'].filter(k=>args[k]);
 const loose=dropped.length?searchBenefitKnowledge(args.query,cards,day,{}).rules:[];
 const pool=loose.length?loose:queryKnowledge({kind:'benefit',asOf:day}).rules.filter(r=>r.productIds.some(id=>cards.some(c=>matchCardProduct(c).product?.id===id)));
 const counts={};for(const r of pool)for(const s of r.scenarioIds)counts[s]=(counts[s]||0)+1;
 return {basis:loose.length?'same query without '+dropped.join(', '):'held cards, any query',scenarios:Object.entries(counts).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,4).map(([scenarioId,matches])=>({scenarioId,matches}))};
}
// #811: the trip's points budget. Per source programme and region (never across either): the fewest points that reach the
// flight award and the stay award, their sum and the shortfall against the stated points. A programme that reaches only
// one side, a missing award price or an unpublished rate gives no sum, with a note saying why.
const budgetSpend=(partners,of)=>partners.reduce((best,p)=>{const r=of(p);return r?.status==='computed'&&(!best||r.spend<best.spend)?{spend:r.spend,partner:p.partner}:best;},null);
export function tripBudget(flight,stay,{points=null,milesNeeded=null,pointsPerNight=null}={}){
 const key=g=>g.programme+'|'+g.region,flights=new Map(flight.transfers.programmes.map(g=>[key(g),g])),stays=new Map(stay.transfers.programmes.map(g=>[key(g),g]));
 const missing=[...(milesNeeded==null?['flight']:[]),...(pointsPerNight==null?['stay']:[])];
 const rows=[...new Set([...flights.keys(),...stays.keys()])].map(k=>{
  const f=flights.get(k),s=stays.get(k),g=f||s,base={programme:g.programme,region:g.region};
  const fb=f&&budgetSpend(f.partners,p=>p.toReachMiles),sb=s&&budgetSpend(s.partners,p=>p.stay);
  const sides={...(fb?{flightPoints:fb.spend,flightPartner:fb.partner}:{}),...(sb?{stayPoints:sb.spend,stayPartner:sb.partner}:{})};
  if(!f||!s)return {...base,status:f?'flight-only':'stay-only',...sides,note:'This programme reaches only the '+(f?'flight':'stay')+', so nothing is added for it.'};
  if(missing.length)return {...base,status:'no-award-price',missing,...sides,note:'No sum: the award price of the '+missing.join(' and the ')+' was not stated.'};
  if(!fb||!sb)return {...base,status:'not-computed',...sides,note:'No published transfer rate reaches the '+[...(fb?[]:['flight']),...(sb?[]:['stay'])].join(' and the ')+' award from this programme, so no sum. Give no number for it.'};
  const total=fb.spend+sb.spend;
  return {...base,status:'computed',...sides,totalPoints:total,...(points!=null?{shortfall:{statedPoints:points,pointsShort:Math.max(total-points,0),enough:points>=total}}:{})};
 });
 const computed=rows.filter(r=>r.status==='computed'),both=rows.some(r=>!['flight-only','stay-only'].includes(r.status));
 const status=missing.length?'no-award-price':computed.length?'computed':!both&&flights.size&&stays.size?'different-programmes':'not-computed';
 const notes={
  'no-award-price':'No sum for the trip: the award price of the '+missing.join(' and the ')+' was not stated. Ask for it; never assume one.',
  computed:'Computed in code: per programme, the points the flight needs plus the points the stay needs. Say the sum and shortfall as given; a programme marked flight-only or stay-only reaches one side only.',
  'different-programmes':'The flight and the stay are reached from different programmes, so no combined figure is given. Say so, and give each side on its own.',
  'not-computed':'No programme gives a published path to both the flight and the stay award, so no combined figure is given.'};
 return {status,...(missing.length?{missing}:{}),statedPoints:points,rows,note:notes[status],
  ...(points!=null&&computed.length>1?{pointsNote:'The stated points were compared with each programme separately; ask which programme holds them. Never add programmes together.'}:{})};
}
// #872: what the answer may say about cash on a trip. Each leg's cashComparison stands on its own; the legs are never added,
// and legs in different currencies are never converted.
function tripCashNote(legs,args){
 const one=legs.length===1,mismatch=!one&&args.cashFareCurrency!==args.cashRateCurrency;
 return one?'Only the '+legs[0]+' has a stated cash price, so only '+legs[0]+'.cashComparison exists; the '+(legs[0]==='flight'?'stay':'flight')+' has none. Report that verdict as given and give no cash figure for the other leg.'
  :'Each leg\'s cash comparison is computed in code on its own: flight.cashComparison and stay.cashComparison. Report each verdict as given. No combined cash figure is given; never add the two legs\' cash or points value yourself'+(mismatch?', and the fare is in '+args.cashFareCurrency+' while the rate is in '+args.cashRateCurrency+': do not convert either.':'.');
}
// #1003: protection questions run find_benefits beside find_protections, so an empty protection search must carry the same
// "no record is not no coverage" rule; the usual empty-result wording and scenario suggestions read as "this card has none".
const protectionSearch=args=>args?.category==='protection';
const NO_PROTECTION_RECORD='No protection record matched this search. That says nothing about what the card covers: say no record was found and that the card\'s guide to benefits controls and may still list coverage. Never say the card has no coverage or does not cover it.';
const noSubjectNote=args=>protectionSearch(args)?NO_PROTECTION_RECORD:'No benefit record of the held cards is about this. Tell the user none of their cards lists a benefit for it; do not offer unrelated benefits.';
// #1529: past FULL_RULES matches every match is listed, short, by card; the model reads the ones it needs with ruleIds.
// A filter the model picked too narrowly (hotel-service leaves out free nights) hides whole cards from a wallet-wide question,
// so what the same words match outside it is listed apart, never mixed with the matches.
const CATALOGUE_NOTE='Every match is listed, by card. Name every card here that fits the question, and say so if you leave any out. needs holds only recorded conditions: a missing needs does not mean there are none. Read a rule in full with ruleIds before explaining how to use it or its conditions. Never show an id.';
const COUNTS_NOTE='Too many matches to list, so each card has only its count. Name the cards, say the list is by count only, and offer to narrow by use or card.';
const FILTER_ONLY_NOTE='No word of the query matched here: this is everything under the scenarioId or category you chose, and may not be about the question. Use only what answers it, look in possiblyRelated and suggestions, and never present this list as the matches. Never show an id.';
const RELATED_NOTE='These matched the words but not the scenarioId or category you chose. Use only those that answer the question, and leave out the rest.';
function catalogueLayers(found,args,cards,{day,language,sink}){
 const matches=found.matches||[],all=matches.length>FULL_RULES;
 let related=[];
 if((args.scenarioId||args.category)&&!args.cardName){
  const seen=new Set([...(all?matches:[]),...found.rules].map(r=>r.id)),wide=searchBenefitKnowledge(args.query,cards,day,{...args,scenarioId:undefined,category:undefined});
  related=(wide.matches||[]).filter(r=>r.retrieval.strong&&!seen.has(r.id));
  if(sink)sink.related=related;
 }
 const out=benefitCatalogue({matches:all?matches:null,related},cards,{language,...(all?{}:{budget:CATALOGUE_CHARS/2})});
 if(out.catalogue)out.catalogue.note=!found.wordMatches?FILTER_ONLY_NOTE:out.catalogue.level==='counts'?COUNTS_NOTE:CATALOGUE_NOTE;
 if(out.possiblyRelated)out.possiblyRelated.note=RELATED_NOTE;
 return out;
}
function fullRules(ids,cards,{day,language}){
 const asked=[...new Set(ids.map(ruleIdOf))],wanted=asked.slice(0,MAX_RULE_IDS),notRead=asked.slice(MAX_RULE_IDS).map(id=>id.slice('rule.'.length)),products=new Set(cards.map(c=>matchCardProduct(c).product?.id).filter(Boolean));
 const held=new Map(queryKnowledge({kind:'benefit',asOf:day}).rules.filter(r=>r.productIds.some(id=>products.has(id))).map(r=>[r.id,r]));
 const rules=wanted.map(id=>held.get(id)).filter(Boolean),missing=wanted.filter(id=>!held.has(id)).map(id=>id.slice('rule.'.length));
 return {coverage:'Public eligibility does not confirm enrollment; not an exhaustive benefit inventory.',asOf:day,matchedCards:[...new Set(rules.flatMap(r=>cards.filter(c=>r.productIds.includes(matchCardProduct(c).product?.id)).map(c=>c.name)))],totalMatches:rules.length,truncated:false,rules:rules.map(r=>publicRule(r,cards,language)),
  ...(notRead.length?{notReadRuleIds:notRead,notReadNote:`Only ${MAX_RULE_IDS} rules are read per call. Call again for the rest, or say which were not covered.`}:{}),
  ...(missing.length?{unknownRuleIds:missing,unknownRuleIdsNote:'No held card has a current rule with these ids. Copy ids exactly from this turn\'s catalogue, or search again with cardName and keywords.'}:{})};
}
export function runWalletTool(call,ctx){return runTool(call,ctx,{});}
// Async path (#295): find_benefits may ask an answer judge (ctx.judge={question,complete,maxCalls,used}) when the search is weak. Every other tool, and a strong match, is the synchronous result.
// A judge that rejects every top rule empties the list as an unknownSubject, the shape the assistant already reads as "no held card lists this". Any judge failure keeps the rules (fail open).
export async function runWalletToolAsync(call,ctx){
 const sink={},result=runTool(call,ctx,sink),found=sink.found,judge=ctx.judge;
 if(!judge||!found||!(result.rules?.length||result.catalogue)||(judge.used||0)>=(judge.maxCalls??2))return result;
 try{
  let asked=false;
  const out=await gatedJudge(judge.question||call.function&&JSON.parse(call.function.arguments||'{}').query,found.rules,async m=>{asked=true;return judge.complete(m);});
  if(asked)judge.used=(judge.used||0)+1;
  // The judge read only the matches, so its no does not cover what the same words found outside the filter (#1529): it reads
  // those too, within the same cap, and only a clear yes keeps them.
  if(out.judged&&out.rules.length===0&&sink.related?.length&&(judge.used||0)<(judge.maxCalls??2)){
   judge.used=(judge.used||0)+1;
   const other=await judgeTopRules(judge.question||JSON.parse(call.function.arguments).query,sink.related,judge.complete);
   if(other.judged&&other.answers)return {...result,totalMatches:0,truncated:false,rules:[],catalogue:undefined,suggestions:undefined};
  }
  if(out.judged&&out.rules.length===0)return {...result,totalMatches:0,truncated:false,rules:[],suggestions:undefined,catalogue:undefined,possiblyRelated:undefined,unknownSubject:{named:String(judge.question||'').slice(0,120),note:noSubjectNote(JSON.parse(call.function.arguments))}};
 }catch(error){if(error?.name==='AbortError'||ctx.signal?.aborted)throw error;}
 return result;
}
// Point balances the user typed in (#775), never bank readings. ctx.balances is set only where the wallet is: the
// local agent, and the extension or web wallet running a points tool for the hosted agent (#1034, src/cloudChat.js).
function enteredBalances(balances,ruleIds,cards){
 const rows=(balances||[]).flatMap(b=>{
  const rule=poolingRules.find(r=>r.programmeId===b.programmeId),card=b.card?cards.find(c=>c.id===b.card):null;
  if(!rule||!ruleIds.includes(rule.id)||(b.card&&!card))return [];
  return [{programme:rule.label,region:rule.region,...(card?{cardName:card.name}:{scope:'shared pool'}),points:b.amount,source:'manual',enteredOn:b.enteredAt}];
 });
 return rows.length?{enteredBalances:rows,enteredBalancesNote:'The user typed these balances into the wallet on the dates shown; they are not bank readings. Say entered by you with the date. This is not a programme total: balances read from a bank are not included. You may use one as points when the user asks about their own balance.'}:{};
}
// One statement per topic, keyed as points-pooling.json records it (#1068). The first three are reported for every
// recorded programme; the other two only where the data has them (moving points, or closing one card of several).
const CLOSURE_TOPICS=[['lastCardClosed','last-card-closed'],['productChange','product-change'],['expiry','expiry'],['closeWithOtherLinked','close-with-other-linked'],['movePoints','move-points']];
const CORE_CLOSURE_KEYS=['lastCardClosed','productChange','expiry'];
/** The recorded closure / change / expiry statements of one programme (#1070, data from #1068), for the products the user means.
 * A topic with no statement, or one the terms do not make, is unknown: never kept or lost. A statement that names products
 * is returned only when one of them is among `productIds`; it is never widened to the whole programme. */
function closureTerms(rule,productIds){
 const block=rule.closure;
 const topics=CLOSURE_TOPICS.filter(([key])=>!block||block[key]||CORE_CLOSURE_KEYS.includes(key)).map(([key,topic])=>{
  const s=block?.[key],narrow=s?.productIds?.length?s.productIds:null,applies=s&&(!narrow||narrow.some(id=>productIds.includes(id)));
  if(!applies)return {topic,status:'not-recorded',answer:'The terms do not say.',...(s?{namesOtherProductsOnly:true}:{})};
  const known=s.status==='stated';
  return {topic,status:known?'recorded':'terms-do-not-say',...(known?{summary:s.summaryEn||s.summary}:{reason:s.reason||null,answer:'The terms do not say.'}),
   ...(narrow?{onlyForProducts:narrow}:{}),sources:knowledgeSources(s.sourceIds||[]),checkedAt:s.checkedAt||block.checkedAt||null};
 });
 return {note:'Recorded issuer terms on what happens to the points when a card is closed or changed, and whether they expire. Report only these, within the scope each summary states. For a topic that is not-recorded or terms-do-not-say, say "the terms do not say": never that the points are kept, lost or granted a grace period, and never from another programme or from memory. Quote the source and the check date. A statement with onlyForProducts holds for those products alone.',topics};
}
/** The closed cards the user kept on record (#1216), as the assistant may see them: name, issuer, region and the three dates, never an id or tail. */
export function closedCardsResult(closed,{cardName,day}={}){
 const needle=typeof cardName==='string'?cardName.normalize('NFKC').toLowerCase().trim():'';
 const rows=(Array.isArray(closed)?closed:[]).filter(c=>!needle||String(c.name||'').normalize('NFKC').toLowerCase().includes(needle)).map(c=>{
  const openedOn=c.openedOn||null,closedOn=c.closed?.on||null,bonusOn=c.bonusOn||null;
  return {name:c.name,issuer:c.bank||null,region:c.region||null,openedOn,closedOn,bonusOn,
   missing:[...(openedOn?[]:['openedOn']),...(closedOn?[]:['closed.on']),...(bonusOn?[]:['bonusOn'])]};
 });
 return {tool:'closed_cards',kind:'closed-cards',...(day?{asOf:day}:{}),count:rows.length,cards:rows,
  eligibility:{status:'unknown',reason:'rules-not-recorded',answer:'The issuer\'s bonus rule and the Chase 5/24 count are not recorded yet.'},
  note:'Closed cards are not held: they are not in list_cards. Report only these dates. Eligibility for a new welcome bonus is unknown because no issuer rule is recorded: say so, never give a date or a count, and never state a rule from memory. A null date is unknown: say "unknown: set <that date> on the card" and name which date. Never invent an opening, closing or bonus date.'};
}
function runTool(call,ctx,sink){
 const closedAll=ctx.closed||closedCards(ctx.cards);
 let {cards,events,day,trip,language,question,pointValues=[],marketDefaults=true}=ctx;
 cards=heldCards(cards); // a hidden card is not held: no tool sees it
 const {name,args}=validateToolCall(call);const nameOf=id=>cards.find(c=>c.id===id)?.name||'Unidentified card';
 if(name==='bilt_housing_points'){
  // Public terms (#1385) through code (#1386). The held Bilt card names the rule; with none held the public Palladium rule is read.
  const bilt=cards.filter(c=>BILT_HOUSING_PRODUCTS.includes(matchCardProduct(c).product?.id)),named=args.cardName?selectedCards(bilt,args):bilt;
  const held=named[0],id=held?matchCardProduct(held).product.id:BILT_HOUSING_PRODUCTS[2];
  const rule=queryKnowledge({productId:id,...(day?{asOf:day}:{})}).rules.find(r=>r.id===`rule.${id}.housing-points`);
  if(!rule?.terms?.housing)return {tool:'bilt_housing_points',status:'terms-not-found',note:'The recorded housing terms are not available; say so and give no points.'};
  return {tool:'bilt_housing_points',card:held?.name||null,rule:rule.id,termsCheckedAt:rule.evidence?.checkedAt||null,...biltHousingPoints(rule.terms.housing,{...args,today:day})};
 }
 if(name==='closed_cards')return closedCardsResult(closedAll,{cardName:args.cardName,day});
 if(name==='list_cards')return cards.map(c=>({name:c.name,region:c.region,currency:c.currency}));
 if(name==='points_accounts'){
  // Rules of the held cards' programmes; a named programme or region with no held card still gets its public rule.
  const selected=selectedCards(cards,args),reach=pointsReach(cards).filter(m=>selected.includes(m.card));
  const wanted=r=>(!args.programme||r.label===args.programme)&&(!args.region||r.region===args.region);
  const held=poolingRules.filter(r=>wanted(r)&&reach.some(m=>m.rule.id===r.id));
  const named=args.cardName?[]:poolingRules.filter(r=>wanted(r)&&!held.includes(r)&&(args.programme||args.region));
  const heldIds=heldProductIdsOf(cards),redemptions=rule=>FIXED_REDEMPTION_PROGRAMMES.includes(rule.programmeId)?{redemptions:{coverage:'The issuer\'s own fixed-value redemptions, from official pages. Quote a value per point or a dollar value only where value.status is rate-only or computed; for varies, unknown, needs-card or above-annual-cap give none. A pointsBoost.heldCards list holds "up to" ceilings stated by the held cards\' own pages: give one only as "up to" with its source and never turn it into a dollar amount for the stated points. Compare with transfers only by what convert_points returns; no value is known for a transferred point.',statedPoints:args.points??null,options:redemptionOptions(rule.programmeId,{points:args.points??null,heldProductIds:heldIds})}}:{};
  const view=(rule,isHeld)=>({...poolingExplanation(rule),held:isHeld,closure:closureTerms(rule,isHeld?[...new Set(reach.filter(m=>m.rule.id===rule.id).map(m=>m.productId))]:[]),...redemptions(rule),...(isHeld?{cards:reach.filter(m=>m.rule.id===rule.id).map(m=>({name:m.card.name,region:m.card.region,ownTransferPartners:m.ownTransfer,...(m.ownTransfer?{}:{transfersThrough:m.via.map(c=>c.name)})}))}:{})});
  return fitPointsAccounts({kind:'points-accounts',asOf:day,scope:{programme:args.programme||null,region:args.region||null,cardName:args.cardName||null,points:args.points??null},matchedCards:selected.map(c=>c.name),
   coverage:'How the cardholder\'s points accounts relate, by programme and region. Explain the rule in plain words, then each caveat with its source. No balances are read here; never invent one. Combining, linking and transfers are done by the user with the bank; nothing is done here.',
   programmes:[...held.map(r=>view(r,true)),...named.map(r=>view(r,false))],
   ...enteredBalances(ctx.balances,held.map(r=>r.id),selected),
   ...(selected.some(c=>!cardProgramme(c))?{cardsOutside:selected.filter(c=>!cardProgramme(c)).map(c=>({name:c.name,region:c.region})),outsideNote:'No pooling rule covers these cards: say whether their points pool is not recorded, rather than guessing.'}:{})});
 }
 if(name==='convert_points'){
  const selected=selectedCards(cards,args),found=transferOptions(selected,args,{asOf:day,held:cards});
  const programmes=found.programmes.map(g=>({...g,partners:g.partners.map(({sourceIds,...row})=>({...row,sources:knowledgeSources(sourceIds)}))}));
  // A card with no rate rule can still have recorded transfer partners without rates, read by get_card_rules (Amex CA,
  // #357). "No transfer record" would then be wrong, so point to that read instead.
  const relationshipProducts=new Set(queryKnowledge({kind:'transfer-relationship',asOf:day}).rules.filter(r=>partnerMatches(r.terms.toProgrammeId,args.partner)).flatMap(r=>r.productIds));
  const withRelationships=found.cardsWithoutTransferRecord.filter(w=>selected.some(c=>c.name===w.name&&c.region===w.region&&relationshipProducts.has(matchCardProduct(c).product?.id)));
  const relationshipHint=withRelationships.length?{transferRelationshipHint:{cards:withRelationships,note:'No rate rule lists these cards, but their transfer partners are recorded without rates. Before answering, call get_card_rules with kind transfer-relationship and each card\'s cardName and region (and programme, in English, if the user named one). Give no rate for them.'}}:{};
  const withoutRecord=found.cardsWithoutTransferRecord.length>withRelationships.length;
  return fitConvertPoints({...enteredBalances(ctx.balances,pointsReach(cards).filter(m=>selected.includes(m.card)).map(m=>m.rule.id),selected),kind:'transfer-options',coverage:'Published transfer rules only. Rates and minimums are public terms, not proof that an account is linked or that a transfer will succeed. No award availability or point valuation.',asOf:day,scope:{region:args.region||null,cardName:args.cardName||null,partner:args.partner||null,points:args.points??null},matchedCards:selected.map(c=>c.name),...found,programmes,
   ...(found.cardsWithoutTransferCard?{withoutTransferCardNote:'These cards earn the programme\'s points but no held card of the programme transfers them to partners, so no rate reaches them now. That is not proof the card can never transfer; points_accounts explains how the programme pools.'}:{}),...(withoutRecord?{withoutRecordNote:'No transfer rule lists these cards. That is not proof they cannot transfer: say no transfer record is held for them and give no rate.'}:{}),...relationshipHint,
   ...(found.partnerFound||withRelationships.length?{}:{partnerNote:'No transfer rule of the held cards reaches this partner. Say so; do not offer other partners as if they were it.'})});
 }
 if(name==='plan_flight'){
  // Every step from code (#82): the transfer path and its maths from verified rules, credits from query_credits,
  // and award data marked not checked rather than guessed. Stated points are never pooled across programmes.
  // #812: a stated number of travellers multiplies the stated per-traveller prices here, before any other maths.
  const party=flightParty(args),fa=party.args;
  const selected=selectedCards(cards,fa),found=transferOptions(selected,{partner:fa.airline},{asOf:day,held:cards});
  // A programme with no route to this airline adds nothing to the plan.
  const reaching=found.programmes.filter(g=>g.partners.length),shared=reaching.length>1&&fa.points!=null;
  const programmes=reaching.map(g=>({...g,partners:g.partners.map(({sourceIds,...row})=>{
   const reach=fa.milesNeeded!=null&&row.rate==='published'?pointsToReach(fa.milesNeeded,row):null;
   const shortfall=reach?.status==='computed'&&fa.points!=null?{statedPoints:fa.points,pointsShort:Math.max(reach.spend-fa.points,0),enough:fa.points>=reach.spend}:null;
   return {...row,sources:knowledgeSources(sourceIds),...(reach?{toReachMiles:{milesNeeded:fa.milesNeeded,...reach}}:{}),...(shortfall?{shortfall}:{})};
  })}));
  const credits=queryCredits({use:'airline',when:fa.when,destination:fa.destination},{cards:selected,events,day,trip});
  const cover=protectionRecords(selected,{types:BOOKING_PROTECTIONS.flight,day,language});
  const valuation=flightValuation(reaching,{stated:fa.pointValues||null,pointValues,marketDefaults});
  // #995: the long card and credit lists are bounded after every figure above is worked out on all of them.
  const plan=boundPlanLeg({kind:'flight-plan',asOf:day,
   coverage:'Published transfer rules, verified airline credits and manual credit marks only. Award seats, award prices and taxes are not checked; no transfer or booking is made.',
   route:{stated:fa.route||null,note:fa.route?'Repeated as the user said it; not looked up.':'No route was named: ask for it if it matters.'},
   dates:credits.needsDates?{needsDates:true,phrase:fa.when}:credits.window,
   ...(party.travellers?{travellers:party.travellers}:{}),
   award:{status:'not-checked',reason:'No award search is connected, so award seats, award prices and how fresh they are cannot be checked. Say so, and use only an award price the user stated.'},
   transfers:{kind:'transfer-options',airline:fa.airline,matchedCards:selected.map(c=>c.name),...found,programmes,
    ...(found.partnerFound?{}:{partnerNote:'No transfer rule of the held cards reaches this airline. Say so; do not offer other airlines as if they were it.'}),
    ...(found.cardsWithoutTransferCard?{withoutTransferCardNote:'These cards earn the programme\'s points but no held card of the programme transfers them to partners, so no rate reaches them now. That is not proof the card can never transfer; points_accounts explains how the programme pools.'}:{}),...(found.cardsWithoutTransferRecord.length?{withoutRecordNote:'No transfer rule lists these cards. That is not proof they cannot transfer: say no transfer record is held for them and give no rate.'}:{}),
    ...(fa.milesNeeded==null?{milesNote:'No award price was stated, so no points needed or shortfall can be worked out. Ask for the award price if the user wants it.'}:{}),
    ...(shared?{pointsNote:'The stated points were compared with each programme separately; ask which programme holds them. Never add programmes together.'}:{})},
   credits,
   valuation,
   ...(fa.cashFare!=null?{cashComparison:flightCashComparison({args:fa,programmes,valuation,credits})}:{}),
   ...(fa.cashFare!=null&&fa.cashFareCurrency!=null?{payCash:flightPayCash({args:fa,cards:selected,events,day,pointValues,marketDefaults,language})}:{}),
   protections:{scored:false,coverageTypes:BOOKING_PROTECTIONS.flight,note:'Separate facts, never part of the transfer, credit or cash comparison. The card\'s guide to benefits controls; this is not insurance advice. A card marked not_found has no record held, which is not proof it has no coverage. '+CHECKED_NOTE,cards:cover.byCard.map(c=>({name:c.name,region:c.region,status:c.status,...(c.checked?{checked:c.checked}:{}),coverage:c.own.map(r=>({type:r.coverageType,title:r.title,basis:r.basis,requiresCardPayment:r.requiresCardPayment,sources:r.sources}))}))}},{...PLAN_BOUNDS,use:'airline'});
  // #1108: a plan_trip leg drops the protections and is bounded with the other leg, so only a plan on its own is fitted.
  return ctx.tripLeg?plan:fitFlightPlan(plan);
 }
 if(name==='plan_stay'){
  // #480: same rules as plan_flight. Transfer path and maths from verified rules, hotel credits from query_credits, booking
  // protections from the records; availability and prices are marked not checked. Stated points are never pooled.
  // #871: a stated number of rooms multiplies the stated per-room prices here, before any other maths.
  const party=stayParty(args),sa=party.args;
  const selected=selectedCards(cards,sa),found=transferOptions(selected,{partner:sa.programme},{asOf:day,held:cards});
  const reaching=found.programmes.filter(g=>g.partners.length),shared=reaching.length>1&&sa.points!=null;
  const programmes=stayRows(reaching,{nights:sa.nights,pointsPerNight:sa.pointsPerNight,points:sa.points});
  const credits=queryCredits({use:'hotel',when:sa.when},{cards:selected,events,day,trip});
  const cover=protectionRecords(selected,{types:BOOKING_PROTECTIONS.hotel,day,language});
  // #756: only with a cash rate the user stated does the plan value points and compare; without one, neither is returned.
  const statedRate=sa.cashRatePerNight!=null&&sa.cashRateCurrency!=null;
  const valuation=statedRate?flightValuation(reaching,{stated:sa.pointValues||null,pointValues,marketDefaults}):null;
  return boundPlanLeg({kind:'stay-plan',asOf:day,
   coverage:'Published transfer rules, verified hotel credits, manual credit marks and public protection summaries only. Room availability, nightly award prices and cash rates are not checked; no transfer or booking is made.',
   stay:{programme:sa.programme,nights:sa.nights,note:'Repeated as the user said it; no hotel is looked up.'},
   // No date words: the credit read falls back to today, which is not a stay window, so ask for the dates instead.
   dates:credits.needsDates||!sa.when?{needsDates:true,phrase:sa.when||null,note:'No usable dates: ask for the stay dates before saying which hotel credits fall in them.'}:credits.window,
   ...(party.rooms?{rooms:party.rooms}:{}),
   availability:{status:'not-checked',reason:'No hotel search is connected, so availability, award prices per night and cash rates cannot be checked. Say so, and use only a price the user stated.'},
   transfers:{kind:'transfer-options',programme:sa.programme,...(sa.cardName||sa.region?{matchedCards:selected.map(c=>c.name)}:{allHeldCards:selected.length}),...found,cardsWithoutTransferRecord:found.cardsWithoutTransferRecord.map(cardLabel),programmes,
    ...(found.partnerFound?{}:{partnerNote:'No transfer rule of the held cards reaches this hotel programme. Say so; do not offer other programmes as if they were it.'}),
    ...(found.cardsWithoutTransferCard?{withoutTransferCardNote:'These cards earn the programme\'s points but no held card of the programme transfers them to partners, so no rate reaches them now.'}:{}),...(found.cardsWithoutTransferRecord.length?{withoutRecordNote:'No transfer rule lists these cards. That is not proof they cannot transfer: say no transfer record is held for them and give no rate.'}:{}),
    ...(sa.pointsPerNight==null?{pointsNote:'No award price per night was stated, so no points needed or shortfall can be worked out.'}:shared?{pointsNote:'The stated points were compared with each programme separately; ask which programme holds them. Never add programmes together.'}:{})},
   credits,
   ...(statedRate?{valuation,cashComparison:stayCashComparison({args:sa,programmes,valuation,credits}),payCash:stayPayCash({args:sa,cards:selected,events,day,pointValues,marketDefaults,language})}:{}),
   protections:{scored:false,coverageTypes:BOOKING_PROTECTIONS.hotel,note:'Separate facts. The card\'s guide to benefits controls; this is not insurance advice. Cards in notFound have no record held (status not_found), which is not proof they have no coverage: call them not found, never uncovered. '+CHECKED_NOTE+' notFoundChecked groups the notFound positions by "outcome date"; a notFound card in no group was never read.',...stayProtectionCards(cover)}},{...PLAN_BOUNDS,use:'hotel'});
 }
 if(name==='plan_trip'){
  // #811: one points budget across the flight and the stay. Each half is the plan_flight / plan_stay result itself, run
  // once on the shared date words; the stated points go only to the budget, which adds the two needs per programme.
  const shared={...(args.when?{when:args.when}:{}),...(args.cardName?{cardName:args.cardName}:{}),...(args.region?{region:args.region}:{}),...(args.pointValues?{pointValues:args.pointValues}:{})};
  const pick=keys=>Object.fromEntries(keys.filter(k=>args[k]!==undefined).map(k=>[k,args[k]]));
  const sub=(tool,a)=>runTool({id:'plan_trip_'+tool,type:'function',function:{name:tool,arguments:JSON.stringify(a)}},{...ctx,cards,tripLeg:true},{});
  // #872: each leg's stated cash goes to its own sub-call unchanged, so each half compares cash exactly as the single-leg
  // tool does. No cash figure is ever combined across the legs.
  const {protections:flightCover,...flight}=sub('plan_flight',{...pick(['airline','route','destination','milesNeeded','travellers','pricesStatedAs','cashFare','cashFareCurrency']),...(args.flightTaxesAndFees!==undefined?{taxesAndFees:args.flightTaxesAndFees}:{}),...shared});
  const {protections:stayCover,...stay}=sub('plan_stay',{...pick(['programme','nights','destination','pointsPerNight','rooms','cashRatePerNight','cashRateCurrency']),...(args.stayTaxesAndFees!==undefined?{taxesAndFees:args.stayTaxesAndFees}:{}),...(args.roomPricesStatedAs?{pricesStatedAs:args.roomPricesStatedAs}:{}),...shared});
  const cashLegs=[...(flight.cashComparison?['flight']:[]),...(stay.cashComparison?['stay']:[])];
  return {kind:'trip-plan',asOf:day,
   coverage:'The flight and stay plans as plan_flight and plan_stay return them, without booking protections (find_protections reads those), and one points budget computed in code. Award seats, room availability and prices are not checked; no transfer or booking is made.',
   // #995: the budget is worked out on the whole legs; only then are their long card and credit lists bounded, so on a
   // wallet of many cards the plan still fits one chat message.
   ...boundTripLegs(flight,stay),budget:tripBudget(flight,stay,{points:args.points??null,milesNeeded:flight.travellers?.total.milesNeeded??args.milesNeeded??null,pointsPerNight:stay.rooms?.total.pointsPerNight??args.pointsPerNight??null}),
   ...(cashLegs.length?{cashNote:tripCashNote(cashLegs,args)}:{})};
 }
 if(name==='find_protections'){
  const selected=selectedCards(cards,args),found=protectionRecords(selected,{type:args.type,day,language}),rules=found.rules;
  return fitProtections({kind:'protections',coverage:'Public summaries of protection benefits. The card\'s guide to benefits controls; this is not insurance advice. A missing record means no record is held, not that the card has no coverage.',asOf:day,scope:{type:args.type||null,region:args.region||null,cardName:args.cardName||null},matchedCards:selected.map(c=>c.name),
   cards:found.cards,
   totalMatches:rules.length,truncated:rules.length>24,rules:rules.slice(0,24),
   ...(found.cards.some(c=>c.status==='not_found')?{notFoundNote:'For cards marked not_found, say no protection record is held for them and that their guide to benefits may still list coverage. Never say they have no coverage. '+CHECKED_NOTE}:{})});
 }
 if(name==='query_credits'){
  if(args.yearBasis)return {...queryCreditLedger({basis:args.yearBasis,yearPeriod:args.yearPeriod||'current'},{cards:selectedCards(cards,args),events,day}),scope:{region:args.region||null,cardName:args.cardName||null}};
  const selected=selectedCards(cards,args),result=queryCredits(args,{cards:selected,events,day,trip,brief:!args.use&&!args.cardName});
  // Benefit-flavoured credit questions (#131): a status listing that is empty or cut short cannot say whether a card has
  // a credit for something, so point to find_benefits rather than let the answer read as "no such credit".
  const hint=!result.needsDates&&(result.totalItems===0||result.truncated)?{findBenefitsHint:result.totalItems===0?'No credit matched here. To check whether a held card has a credit for this, call find_benefits with category credit before saying none applies.':'This listing was cut short. To check whether a held card has a credit for something specific, call find_benefits with category credit and the user\'s keywords.'}:{};
  return {...result,...hint,scope:{region:args.region||null,cardName:args.cardName||null},matchedCards:selected.map(c=>c.name)};
 }
 if(name==='find_benefits'||name==='get_card_rules'){
  const selected=selectedCards(cards,args),scope={region:args.region||null,cardName:args.cardName||null};
  if(name==='find_benefits'){
   if(args.ruleIds?.length)return fullRules(args.ruleIds,cards,{day,language});
   const found=searchBenefitKnowledge(args.query,selected,day,args);sink.found=found;
   FOREIGN_FEE_WORDS.lastIndex=0;const fees=FOREIGN_FEE_WORDS.test(args.query)&&selected.length?{foreignTransactionFees:foreignFeeRecords(selected,{day,language})}:{};FOREIGN_FEE_WORDS.lastIndex=0;
   // A named product the wallet doesn't hold, or a cardName no held card has: say so, and offer no other cards' rules or searches.
   const unheld=found.unheldProduct||(args.cardName&&!selected.length?{named:args.cardName,catalogued:null}:null);
   const empty={coverage:'Public eligibility does not confirm enrollment; not an exhaustive benefit inventory.',asOf:day,scope,matchedCards:selected.map(c=>c.name),totalMatches:0,truncated:false,retrievalMethod:found.method,rules:[]};
   if(unheld)return {...empty,unheldProduct:{named:unheld.named,...(unheld.catalogued!=null?{catalogued:unheld.catalogued}:{}),note:'No held card is this product. Tell the user it is not among their cards; do not list other cards\' benefits instead. If they may mean a held card under another name, list_cards shows the names.'}};
   // Nothing in any benefit record is about the thing asked: say so rather than offer benefits that only share a word like "annual".
   if(fees.foreignTransactionFees){const rest=restOfQuery(args.query,selected),other=asksAnythingElse(rest)||args.scenarioId||args.category?searchBenefitKnowledge(rest||args.query,selected,day,args):null,layers=other?.wordMatches?catalogueLayers(other,{...args,query:rest||args.query},selected,{day,language}):{},kept=other?.wordMatches&&!layers.catalogue?other.rules:[];return {...empty,totalMatches:other?.wordMatches?other.total:0,rules:kept.map(r=>publicRule(r,selected,language)),...layers,...fees};}
   if(found.unknownSubject)return {...empty,unknownSubject:{named:found.unknownSubject.named,note:noSubjectNote(args)}};
   if(!found.rules.length&&protectionSearch(args))return {...empty,notFoundNote:NO_PROTECTION_RECORD};
   // No rule, or rules kept only by the filters with no word of the query in them: suggest where the query does match.
   const layers=catalogueLayers(found,args,selected,{day,language,sink}),full=layers.catalogue?args.cardName?found.rules.slice(0,NAMED_CARD_RULES):[]:found.rules;
   return {coverage:'Public eligibility does not confirm enrollment; not an exhaustive benefit inventory.',asOf:day,scope,matchedCards:selected.map(c=>c.name),totalMatches:found.total,truncated:false,retrievalMethod:found.method,rules:full.map(r=>publicRule(r,selected,language)),...layers,...ambiguousCardName(args,selected),...(found.wordMatches?{}:{suggestions:suggestScenarios(args,selected,day)})};
  }
  const products=new Set(selected.map(c=>matchCardProduct(c).product?.id).filter(Boolean));
  const rows=queryKnowledge({kind:args.kind,asOf:day}).rules.filter(r=>r.productIds.some(id=>products.has(id))&&(!args.programme||args.kind!=='transfer-relationship'||String(programmeName(r.terms.toProgrammeId)||'').toLowerCase().includes(args.programme.toLowerCase().trim())));
  return {coverage:'Public product rules only; actual fees, waivers, earning, transfer ratios and linked accounts require personal evidence. Missing records do not establish no fee, no earning rate or no transfer relationship.',asOf:day,scope,matchedCards:selected.map(c=>c.name),totalMatches:rows.length,truncated:rows.length>24,rules:rows.slice(0,24).map(r=>publicRule(r,selected,language))};
 }
 return withBookingProtections(chooseCard(args,{cards,events,day,pointValues,marketDefaults,question}),{cards,day,language});
}
