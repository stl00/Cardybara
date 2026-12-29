// The tool calls of the offline eval with the synthetic wallet each is asked on: {id, tool, args, wallet}. Built from the
// eval's own case lists, so a new case is compared too, plus calls for the results those cases do not reach
// (tests/tool-context.test.mjs, tests/tool-contract.test.mjs).
import * as F from '../../evals/fixtures.mjs';

const BOOKING_DAY='2026-11-16';
// `cards` is a wallet of its own in some lists and only "the whole catalogue" in others, as scripts/eval-agent.mjs reads them.
const heldBy=(c,base)=>Array.isArray(c.cards)?c.cards:(c.cards?F.context:base).cards.filter(x=>(!c.wallet||c.wallet.includes(x.name))&&(!c.only||c.only.includes(x.productId)));
// An eval mark leaves out usage fields the wallet always stores.
const storable=e=>e.usage?{...e,usage:{value:null,title:'Synthetic use',date:JSON.parse(e.key)[2],...e.usage}}:e;
const wallet=(c,base,day)=>({
 cards:heldBy(c,base).map(card=>{const feeDate=c.feeDates?.[card.productId];return feeDate?{...card,feeDate}:card;}),
 events:(c.events||[]).map(storable),day:c.day||day||base.day,...(c.marketDefaults===undefined?{}:{marketDefaults:c.marketDefaults}),
});
const each=(list,tool,{args=c=>c.args,base=F.context,day}={})=>list.filter(c=>tool||c.tool).map(c=>({id:c.id,tool:tool||c.tool,args:args(c),wallet:wallet(c,base,day)}));
const reference={base:F.referenceContext},booking={day:BOOKING_DAY};
export const evalToolCalls=[
 ...each(F.decisionCases,'choose_card',reference),
 ...each(F.publicRuleCases,'get_card_rules'),
 ...each(F.retrievalCases,'find_benefits',{args:c=>({query:c.query})}),
 ...each(F.planCases,'query_credits',{...reference,args:c=>({use:c.use||'hotel',...(c.when?{when:c.when}:{})})}),
 ...each([...F.cycleCases,...F.ledgerCases],'query_credits',reference),
 ...each(F.biltSwitchCases,'query_credits'),
 ...each(F.tripCases,'plan_flight',{...reference,args:c=>({airline:c.airline,when:c.when})}),
 ...each(F.flightProtectionCases,'plan_flight',reference),
 ...each(F.stayCases,null,reference),
 ...each([...F.tripPointsCases,...F.tripCashCases],'plan_trip',booking),
 ...each([...F.payCashProtectionCases,...F.flightCompareCases,...F.currencyCompareCases],'plan_flight',booking),
 ...each(F.stayCompareCases,'plan_stay',booking),
 ...each(F.toolCases,null,{day:F.TOOL_CASE_DAY}),
 ...each(F.biltHousingCases,null,{day:F.BILT_HOUSING_DAY}),
];
/** Arguments that reach what the eval's cases leave out: every tool, a refused search, no dates, an unknown card, party sizes. */
export const extraArgs={
 choose_card:[{},{category:'housing',amount:3000,currency:'USD'},{category:'hotel',amount:900,currency:'USD',nights:3,country:'US',merchant:'Synthetic Hotel'},{category:'flight',channel:'portal',portal:'Chase Travel',amount:500,currency:'USD'},{category:'wholesale',alternateCategory:'supermarket',amount:80,currency:'USD'},{category:'dining',amount:100,currency:'HKD',country:'HK'},{category:'dining',amount:100,currency:'EUR',country:'FR'},{category:'other'}],
 find_benefits:[{query:'benefits'},{query:'lounge',scenarioId:'airport'},{query:'credit',category:'credit'},{query:'外币手续费'},{query:'foreign transaction fee lounge'},{query:'Platinum',cardName:'Platinum'},{query:'rental car 租车 保障',category:'protection'},{query:'unicorn grooming'},{query:'x',cardName:'No Such Synthetic Card'},{query:'read',ruleIds:['amex-us-us-american-express-gold-card.dining','no-such-rule','a.b','a.c','a.d','a.e','a.f','a.g','a.h']},{query:'hotel elite status',programme:'Hilton',region:'US'}],
 get_card_rules:[{kind:'fee'},{kind:'earning-rate'},{kind:'transfer-relationship'},{kind:'transfer-relationship',region:'CA'}],
 convert_points:[{},{points:50000},{partner:'Hyatt',points:1500},{partner:'No Such Airline'},{region:'CA'}],
 query_credits:[{},{use:'dining'},{when:'no such date words'},{when:'Dec 20-27',destination:'JP'},{yearBasis:'card-year'},{yearBasis:'calendar-year',yearPeriod:'previous'}],
 find_protections:[{},{type:'rental-car'},{cardName:'No Such Synthetic Card'}],
 plan_flight:[{airline:'Delta'},{airline:'United',route:'JFK to LAX',milesNeeded:30000,points:20000,travellers:2,cashFare:400,cashFareCurrency:'USD',taxesAndFees:6,when:'Dec 20-27',pointValues:{UR:2}},{airline:'No Such Airline'}],
 plan_stay:[{programme:'Hyatt',nights:3},{programme:'Marriott',nights:2,pointsPerNight:30000,points:40000,rooms:2,when:'Dec 20-27',cashRatePerNight:300,cashRateCurrency:'USD',destination:'JP'},{programme:'No Such Hotel',nights:1}],
 plan_trip:[{airline:'Delta',programme:'Marriott',nights:2},{airline:'United',programme:'Hyatt',nights:3,milesNeeded:30000,pointsPerNight:20000,points:50000,travellers:2,rooms:2,when:'Dec 20-27',cashFare:400,cashFareCurrency:'USD',cashRatePerNight:300,cashRateCurrency:'USD'}],
 points_accounts:[{},{programme:'Membership Rewards',points:50000},{programme:'Ultimate Rewards',points:50000},{region:'HK'}],
 bilt_housing_points:[{housingPayments:[3000,500],everydaySpend:2000,accountOpenedOn:'2026-03-01',legacyElection:false},{housingPayments:[3000],everydaySpend:700,option:'flexible'},{housingPayments:[1500]},{everydaySpend:10}],
 list_cards:[{}],
 closed_cards:[{},{cardName:'Synthetic'}],
};
export const extraToolCalls=Object.entries(extraArgs).flatMap(([tool,list])=>list.map((args,i)=>({id:`${tool}-extra-${i+1}`,tool,args,wallet:wallet({},F.context,'2026-12-25')})));
