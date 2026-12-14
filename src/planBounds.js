// #995: on a wallet holding many cards a plan's card lists and credit lists grew past one chat message
// (chatProtocol MAX_MESSAGE_CHARS), and the agent loop then had to drop the whole result, budget included. These helpers
// bound only the long lists of a plan leg: the transfer rows, their maths and every count stay as computed, and each cut
// list says how many entries were left out and how to see them. Nothing omitted is described as absent.

const cut=(list,max)=>Array.isArray(list)&&list.length>max?{shown:list.slice(0,max),omitted:list.length-max}:null;

/** A credit listing cut to `max` items across its groups, in the groups' own order (marked unused first). */
export function boundCredits(credits,max,{use}={}){
 if(!credits?.groups)return credits;
 const total=Object.values(credits.groups).reduce((n,g)=>n+g.length,0);
 if(total<=max)return credits;
 let room=max;const groups={};
 for(const [key,list] of Object.entries(credits.groups)){groups[key]=list.slice(0,Math.max(room,0));room-=groups[key].length;}
 const omitted=(credits.totalItems??total)-max;
 return {...credits,groups,truncated:true,shownItems:max,omittedItems:omitted,
  omittedNote:`Only ${max} of ${credits.totalItems??total} credits are listed here (groupCounts has every group's full count); ${omitted} more are not shown, which is not proof they do not apply. Say that the list was cut and how many were left out. To see them, call query_credits${use?' with use '+use:''} and the same dates, narrowed by cardName or region.`};
}

/** A plan leg's transfer section with its card name lists cut to `max` each; programmes and partner rows are kept whole. */
export function boundTransferCards(transfers,max){
 if(!transfers)return transfers;
 const lists=['matchedCards','cardsWithoutTransferRecord','cardsWithoutTransferCard'],out={...transfers};
 // A list cut once already (a plan_trip leg is a plan_flight or plan_stay result) keeps counting what it left out before.
 const before=transfers.omittedCards||{},omitted={...before};
 for(const key of lists){const c=cut(transfers[key],max);if(c){out[key]=c.shown;omitted[key]=(before[key]||0)+c.omitted;}}
 // Each programme's member cards: its partner rows stay whole, and the cut list counts what it left out.
 if(Array.isArray(transfers.programmes)&&transfers.programmes.some(g=>g.cards?.length>max)){
  out.programmes=transfers.programmes.map(g=>{const c=cut(g.cards,max);return c?{...g,cards:c.shown,omittedCards:(g.omittedCards||0)+c.omitted}:g;});
  omitted.programmeCards=out.programmes.reduce((n,g)=>n+(g.omittedCards||0),0);
 }
 if(!Object.keys(omitted).length)return transfers;
 return {...out,omittedCards:omitted,
  omittedCardsNote:'These card lists are cut: omittedCards gives how many names each one leaves out (programmeCards: from the programmes\' own card lists, each of which has its own omittedCards). The transfer rows, rates and points maths above cover every held card. Say the lists were cut; to list the cards, the user can narrow by cardName or region.'};
}

/** A leg's payCash with its ranked rows cut to `max` (as stayPayCash already does, #709) and its point values cut to the
 * programmes the choice and the kept rows earn. The choice is choose_card's whatever the cut. */
export function boundPayCash(payCash,max){
 if(!Array.isArray(payCash?.rows))return payCash;
 const cutRows=payCash.rows.length>max,rows=cutRows?payCash.rows.slice(0,max):payCash.rows;
 const used=new Set([payCash.choice?.pointValue?.programme,...rows.map(r=>r.earn?.programme)].filter(Boolean));
 // A short list of values is left whole, so on a small wallet the leg is the single-leg tool's payCash unchanged.
 const values=Array.isArray(payCash.pointValues)&&payCash.pointValues.length>2*max?payCash.pointValues.filter(v=>used.has(v.programme)):payCash.pointValues,cutValues=values?.length!==payCash.pointValues?.length;
 if(!cutRows&&!cutValues)return payCash;
 return {...payCash,rows,...(cutValues?{pointValues:values,pointValuesNote:'Only the point values of the programmes the choice and these rows earn are listed.'}:{}),
  ...(cutRows?{rowsNote:`Only the top ${max} of ${payCash.rows.length} cards as choose_card ranks them; call choose_card for the full list.`}:{})};
}

/** One leg of a plan with its long lists bounded. */
export const boundPlanLeg=(leg,{credits,cards,payCashRows,use})=>({...leg,transfers:boundTransferCards(leg.transfers,cards),credits:boundCredits(leg.credits,credits,{use}),...(payCashRows&&leg.payCash?{payCash:boundPayCash(leg.payCash,payCashRows)}:{})});

/** plan_flight and plan_stay on their own: at most this many credits, and this many names in each transfer card list. */
export const PLAN_BOUNDS={credits:12,cards:24};
/** Per leg of plan_trip, tightest last: at most this many credits, this many names in each transfer card list and, at the
 * last step only, this many payCash rows. The first step whose two legs fit TRIP_LEGS_CHARS is used, so a small wallet's legs
 * are the single-leg tools' results unchanged. */
export const TRIP_LEG_BOUNDS=[{credits:8,cards:12},{credits:4,cards:12,payCashRows:3}];
export const TRIP_LEGS_CHARS=52000;
export function boundTripLegs(flight,stay){
 let legs;
 for(const bounds of TRIP_LEG_BOUNDS){
  legs={flight:boundPlanLeg(flight,{...bounds,use:'airline'}),stay:boundPlanLeg(stay,{...bounds,use:'hotel'})};
  if(JSON.stringify(legs).length<=TRIP_LEGS_CHARS)break;
 }
 return legs;
}

// #1108: plan_flight on its own lists booking protections per held card and, with a stated fare, ranks every card in
// payCash; on a wallet of many cards that alone passed the message limit. Only a plan over FLIGHT_PLAN_CHARS is cut, so a
// smaller wallet's result is unchanged, and every figure is worked out before the cut.
export const FLIGHT_PLAN_CHARS=45000;
export const FLIGHT_BOUNDS={found:12,notFound:12,payCashRows:3};
/** A protections section listing at most `found` cards with a record and `notFound` cards without, in wallet order. */
export function boundProtectionCards(protections,{found,notFound}){
 const cards=protections?.cards;
 if(!cards)return protections;
 const room={found,not_found:notFound},omitted={found:0,not_found:0};
 const shown=cards.filter(c=>{if(room[c.status]-->0)return true;omitted[c.status]++;return false;});
 if(shown.length===cards.length)return protections;
 return {...protections,cards:shown,omittedCards:{found:omitted.found,notFound:omitted.not_found},
  omittedCardsNote:`Only ${shown.length} of ${cards.length} cards are listed here: omittedCards gives how many with a protection record (found) and how many without (notFound) were left out. A card left out is not shown, which says nothing about its coverage, and it may list types the shown cards do not. Say the list was cut; to see those cards, call find_protections narrowed by cardName or region.`};
}
export function fitFlightPlan(plan){
 if(JSON.stringify(plan).length<=FLIGHT_PLAN_CHARS)return plan;
 return {...plan,protections:boundProtectionCards(plan.protections,FLIGHT_BOUNDS),...(plan.payCash?{payCash:boundPayCash(plan.payCash,FLIGHT_BOUNDS.payCashRows)}:{})};
}
