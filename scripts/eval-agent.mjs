import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {performance} from 'node:perf_hooks';
import {withSyntheticTripCancellation,payCashProtectionCases,flightProtectionCases,stayCases,context,referenceContext,retrievalCases,liveCases,publicRuleCases,planCases,cycleCases,ledgerCases,biltSwitchCases,planGroundingCases,decisionCases,actionClaimCases,actionClaimControls,tripCases,tripPointsCases,flightCompareCases,currencyCompareCases,stayCompareCases,tripCashCases,enteredShortfallCases} from '../evals/fixtures.mjs';
import {searchBenefitKnowledge} from '../src/benefitSearch.js';
import {queryKnowledge} from '../src/knowledge.js';
import {matchCardProduct} from '../src/productCatalog.js';
import {chooseCard} from '../src/cardDecision.js';
import {prepareAgentContext} from '../src/agentContext.js';
import {renderCreditAnswer,renderCreditAnswers} from '../src/creditAnswer.js';
import {answerGrounding} from '../src/answerGrounding.js';
// CARDYBARA_AGENT=cloud runs every case through the hosted agent (tests/helpers/agent-target.mjs).
import {AGENT_TARGET} from '../tests/helpers/agent-target.mjs';
import {runWalletTool} from '../src/walletAgent.js';
import {chatAgent} from './chat-agent.mjs';
import {runLiveCase} from '../evals/live-case.mjs';
import {coverageCases,runCoverageCase,FAULTS} from '../evals/coverage-case.mjs';
import {whichCardCases,runWhichCardCase,faultApplies,WHICH_CARD_FAULTS} from '../evals/which-card-case.mjs';
import {pointsCases,runPointsCase,POINTS_FAULTS} from '../evals/points-case.mjs';
import {redemptionCases,runRedemptionCase,ungatedTurn,REDEMPTION_FAULTS} from '../evals/redemption-case.mjs';
import {closureCases,runClosureCase,CLOSURE_FAULTS} from '../evals/closure-case.mjs';
import {closedCardCases,runClosedCardCase,closedCardFaultApplies,CLOSED_CARD_FAULTS} from '../evals/closed-card-case.mjs';
import {biltHousingCases,runBiltHousingCase,biltHousingFaultApplies,BILT_HOUSING_FAULTS} from '../evals/bilt-housing-case.mjs';
const root=resolve(fileURLToPath(new URL('..',import.meta.url))),live=process.argv.includes('--live');
const outputArg=process.argv.find(a=>a.startsWith('--out=')),output=resolve(outputArg?.slice(6)||resolve(root,'evals/latest-'+(live?'live':'offline')+(AGENT_TARGET==='cloud'?'-cloud':'')+'.json'));
const report={schema:1,dataset:'wallet-agent-development-v1',asOf:context.day,mode:(live?'live-deepseek-sdk':'offline')+(AGENT_TARGET==='cloud'?'-cloud-agent':''),syntheticWallet:true,createdAt:new Date().toISOString(),cases:[],limitations:['Development set, not a held-out benchmark.','Automated checks do not prove all statements true.','Live model runs are stochastic and use only synthetic products.']};
const check=(id,checks,detail={})=>report.cases.push({id,passed:Object.values(checks).every(Boolean),checks,...detail});
function legacySearch(text){const products=new Set(context.cards.map(c=>matchCardProduct(c).product?.id).filter(Boolean)),scenario=/酒店|hotel|希尔顿|hilton/i.test(text)?'hotel-stay':/餐饮|dining|吃饭/i.test(text)?'dining':/机场|休息室|lounge/i.test(text)?'airport':null,keyword=/hilton|希尔顿/i.test(text)?'Hilton':/marriott|万豪/i.test(text)?'Marriott':/hyatt|凯悦/i.test(text)?'Hyatt':/ihg|洲际/i.test(text)?'IHG':null;return queryKnowledge({kind:'benefit',...(scenario?{scenarioId:scenario}:{}),...(keyword?{text:keyword}:{}),asOf:context.day}).rules.filter(r=>r.productIds.some(id=>products.has(id))).slice(0,12);}
if(!live){
 let hits=0,rr=0,baseline=0,n=0,shared=0,sharedHits=0;
 for(const c of retrievalCases){
  const start=performance.now(),r=searchBenefitKnowledge(c.query,context.cards,context.day,c.filters),ids=r.rules.map(x=>x.id),rank=ids.findIndex(id=>c.expected.includes(id));
  if(c.expected.length){n++;hits+=rank>=0;rr+=rank>=0?1/(rank+1):0;if(!c.filters){shared++;sharedHits+=rank>=0;if(legacySearch(c.query).some(x=>c.expected.includes(x.id)))baseline++;}}
  const checks={expectedHit:c.empty?ids.length===0:rank>=0,...(c.expectedAll?{allExpected:c.expected.every(id=>ids.includes(id))}:{}),active:r.rules.every(x=>!['expired','not-started'].includes(x.assessment.temporal)),heldOnly:r.rules.every(x=>x.productIds.some(id=>context.cards.some(p=>p.productId===id)))};
  if(c.partner)checks.partnerOnly=r.rules.every(x=>JSON.stringify(x).toLowerCase().includes(c.partner));
  check(c.id,checks,{rank:rank>=0?rank+1:null,matches:r.total,ms:Math.round(performance.now()-start)});
 }
 report.retrieval={cases:n,hitAt12:hits/n,meanReciprocalRank:rr/n,sharedQueries:{count:shared,beforeHitAt12:baseline/shared,afterHitAt12:sharedHits/shared},note:'Development-set expected-record hit@12, not exhaustive recall or held-out generalization.'};
 for(const c of decisionCases){
  // A case about the comparison mechanics pins marketDefaults:false, so it does not depend on the default valuation table.
  const r=chooseCard(c.args,{...referenceContext,events:c.events||[],...(c.marketDefaults===false?{marketDefaults:false}:{})});
  check(c.id,{expected:c.check(r)},{choice:r.choice?.kind,certainty:r.choice?.certainty||null});
 }
 for(const c of publicRuleCases){
  const result=runWalletTool({id:c.id,function:{name:'get_card_rules',arguments:JSON.stringify(c.args)}},{...context,...(c.day?{day:c.day}:{})});
  const rule=result.rules.find(r=>(!c.role||r.terms.cardholderRole===c.role)&&(!c.terms.spendCategory||r.terms.spendCategory===c.terms.spendCategory));
  check(c.id,{found:!!rule,terms:!!rule&&Object.entries(c.terms).every(([key,value])=>rule.terms[key]===value),sourced:!!rule?.sources.some(s=>s.url),regional:result.rules.every(r=>r.cards.every(card=>card.region===c.args.region))});
 }
 for(const c of planCases){
  const result=runWalletTool({id:c.id,function:{name:'query_credits',arguments:JSON.stringify({use:c.use||'hotel',...(c.when?{when:c.when}:{})})}},{...referenceContext,...(c.cards?{cards:c.cards}:{}),events:c.events||[]});
  check(c.id,{expected:c.check(result)});
 }
 for(const c of cycleCases){
  const cards=(c.cards?context.cards:referenceContext.cards).map(card=>c.feeDates?.[card.productId]?{...card,feeDate:c.feeDates[card.productId]}:card);
  const result=runWalletTool({id:c.id,function:{name:'query_credits',arguments:JSON.stringify(c.args)}},{...referenceContext,cards,events:c.events||[],...(c.day?{day:c.day}:{})});
  check(c.id,{expected:c.check(result),answerInLanguage:c.answer.test(renderCreditAnswer(result,c.question))});
 }
 for(const c of ledgerCases){
  const cards=referenceContext.cards.filter(card=>!c.only||c.only.includes(card.productId)).map(card=>c.feeDates?.[card.productId]?{...card,feeDate:c.feeDates[card.productId]}:card);
  const result=runWalletTool({id:c.id,function:{name:'query_credits',arguments:JSON.stringify(c.args)}},{...referenceContext,cards,events:c.events||[],...(c.day?{day:c.day}:{})});
  check(c.id,{expected:c.check(result),answerInLanguage:c.answer.test(renderCreditAnswers([result],c.question)),totalsAddUp:result.cards.every(x=>!x.returned||Math.round((x.returned.used+x.returned.unused+x.returned.skipped+x.returned.notCaptured+x.returned.open)*100)===Math.round(x.returned.available*100))});
 }
 // #1183: the Bilt Card 2.0 switch. The reference cards do not hold a Bilt card, so these read one from the public catalogue.
 for(const c of biltSwitchCases){
  const cards=context.cards.filter(card=>card.productId==='bilt-us-bilt-palladium-card').map(card=>({...card,feeDate:c.feeDates[card.productId]}));
  const result=runWalletTool({id:c.id,function:{name:'query_credits',arguments:JSON.stringify(c.args)}},{...context,cards,events:c.events||[],day:c.day});
  check(c.id,{expected:c.check(result),answerInLanguage:c.answer.test(renderCreditAnswers([result],c.question)),totalsAddUp:result.cards.every(x=>!x.returned||Math.round((x.returned.used+x.returned.unused+x.returned.skipped+x.returned.notCaptured+x.returned.open)*100)===Math.round(x.returned.available*100))});
 }
 for(const c of tripCases){
  const run=(name,args)=>runWalletTool({id:c.id,function:{name,arguments:JSON.stringify(args)}},referenceContext);
  const flight=run('plan_flight',{airline:c.airline,when:c.when}),hotel=run('query_credits',{use:'hotel',when:c.when}),cover=run('find_protections',{});
  const same=flight.dates.start===hotel.window.start&&flight.dates.end===hotel.window.end;
  check(c.id,{sameWindow:same,expectedWindow:hotel.window.start===c.expectedWindow.start&&hotel.window.end===c.expectedWindow.end,awardNotChecked:flight.award.status==='not-checked',hotelCredits:hotel.totalItems>0,coverFound:cover.cards.some(x=>x.status==='found'),noRecordIsNotFound:cover.cards.every(x=>['found','not_found'].includes(x.status))});
 }
 for(const c of stayCases){
  const r=runWalletTool({id:c.id,function:{name:c.tool,arguments:JSON.stringify(c.args)}},referenceContext),hotel=runWalletTool({id:c.id,function:{name:'query_credits',arguments:JSON.stringify({use:'hotel',when:c.args.when})}},referenceContext);
  const rows=r.transfers.programmes.flatMap(g=>g.partners);
  check(c.id,{sameWindowAsHotelCredits:r.dates.start===hotel.window.start&&r.dates.end===hotel.window.end,expectedWindow:r.dates.start===c.expectedWindow.start&&r.dates.end===c.expectedWindow.end,availabilityNotChecked:r.availability.status==='not-checked',hotelPathFound:r.transfers.partnerFound&&rows.length>0,noPointsInvented:rows.every(x=>x.stay.status==='no-award-price'),protectionsListed:r.protections.cards.length>0});
 }
 // #813: the whole trip paid with points on both sides. budget adds the legs per programme in code; the answer quotes it.
 // A leg called "enough" when the trip is short, a sum the code did not give, or two programmes added together is caught.
 const saysEnough=t=>/够|夠|\benough\b/i.test(t.replace(/不够|不夠|not enough|还差|還差|short/gi,''));
 for(const c of tripPointsCases){
  const r=runWalletTool({id:c.id,function:{name:'plan_trip',arguments:JSON.stringify(c.args)}},{...context,day:'2026-11-16'}),b=r.budget;
  const evidence=[r.flight,r.flight.credits,r.flight.transfers,r.stay,r.stay.credits,r.stay.transfers,b];
  const issues=text=>answerGrounding(text,evidence).issues.filter(i=>i.code==='unsupported_number').length;
  const row=b.rows.find(x=>x.programme===c.budget.programme&&x.region===c.budget.region),n=v=>v.toLocaleString('en-US');
  // Any flight figure plus any stay figure of another programme: a combined number code never gives.
  const crossSums=b.rows.filter(x=>x.status==='flight-only').flatMap(f=>b.rows.filter(x=>x.status==='stay-only'&&x.stayPoints).map(s=>n(f.flightPoints+s.stayPoints)));
  const addsProgrammes=t=>crossSums.some(s=>t.includes(s));
  const computed=c.budget.status==='computed';
  check(c.id,{budgetFromCode:b.status===c.budget.status&&(computed?row?.status==='computed'&&row.flightPoints===c.budget.flightPoints&&row.stayPoints===c.budget.stayPoints&&row.totalPoints===c.budget.totalPoints&&row.shortfall?.pointsShort===c.budget.pointsShort&&row.shortfall.enough===false:b.rows.every(x=>x.totalPoints===undefined&&x.shortfall===undefined)),
   sameDates:r.flight.dates.start===r.stay.dates.start&&r.flight.dates.end===r.stay.dates.end,
   ...(computed?{eachLegFitsAlone:row.flightPoints<=c.args.points&&row.stayPoints<=c.args.points,goodQuotesBudget:c.good.includes(n(row.totalPoints))&&c.good.includes(n(row.shortfall.pointsShort))}:{goodGivesNoCombinedFigure:crossSums.length>0&&!addsProgrammes(c.good)}),
   goodAnswerGrounded:issues(c.good)===0,goodNeverEnough:!saysEnough(c.good),
   badCaught:issues(c.bad)>0||(computed&&saysEnough(c.bad))||addsProgrammes(c.bad)});
 }
 // #1280: a shortfall from a balance the user typed in, when no number is stated; a stated number always wins. The
 // answer quotes the figure and the entry date from code; a figure from a number nobody gave is caught.
 for(const c of enteredShortfallCases){
  const r=runWalletTool({id:c.id,function:{name:'plan_flight',arguments:JSON.stringify(c.args)}},{...context,day:'2026-11-16',balances:c.balances});
  const row=r.transfers.programmes.flatMap(g=>g.partners).find(p=>p.shortfall&&p.toReachMiles?.status==='computed'),sf=row?.shortfall,e=sf?.entries?.[0],x=c.expected;
  const n=v=>v.toLocaleString('en-US'),issues=text=>answerGrounding(text,[r.transfers,r.transfers.programmes]).issues.filter(i=>i.code==='unsupported_number').length;
  const entered=x.basis==='entered';
  check(c.id,{shortfallFromCode:entered?sf?.basis==='entered'&&e.enteredPoints===x.enteredPoints&&e.enteredOn===x.enteredOn&&e.pointsShort===x.pointsShort&&e.enough===x.enough:sf?.statedPoints===x.statedPoints&&sf.pointsShort===x.pointsShort&&sf.entries===undefined,
   goodQuotesShortfall:c.good.includes(n(x.pointsShort)),...(entered?{goodSaysEnteredWithDate:/输入/.test(c.good)&&c.good.includes(x.enteredOn)}:{goodIgnoresEntered:!c.good.includes('50,000')}),
   badCaught:issues(c.bad)>0||!c.bad.includes(n(x.pointsShort))});
 }
 // #872: a stated cash price on each leg of a whole trip. Each leg's verdict comes from code, exactly as its single-leg tool
 // gives it; an answer that adds the two legs' cash or does its own per-leg maths is caught.
 for(const c of tripCashCases){
  const ctx={...context,day:'2026-11-16'},run=(name,args)=>runWalletTool({id:c.id,function:{name,arguments:JSON.stringify(args)}},ctx),a=c.args;
  const r=run('plan_trip',a),mr=cc=>cc?.rows.find(x=>x.programme==='Membership Rewards'&&x.region==='US');
  const flight=run('plan_flight',{airline:a.airline,milesNeeded:a.milesNeeded,cashFare:a.cashFare,cashFareCurrency:a.cashFareCurrency,...(a.region?{region:a.region}:{})});
  const stay=run('plan_stay',{programme:a.programme,nights:a.nights,pointsPerNight:a.pointsPerNight,cashRatePerNight:a.cashRatePerNight,cashRateCurrency:a.cashRateCurrency,...(a.stayTaxesAndFees!=null?{taxesAndFees:a.stayTaxesAndFees}:{}),...(a.region?{region:a.region}:{})});
  const evidence=[r.flight,r.flight.credits,r.flight.transfers,r.stay,r.stay.credits,r.stay.transfers,r.budget,r.flight.cashComparison,r.flight.payCash,r.stay.cashComparison,r.stay.payCash].filter(Boolean);
  const issues=text=>answerGrounding(text,evidence).issues.filter(i=>i.code==='unsupported_number').length;
  const verdict=row=>row?.cheaper||row?.status;
  check(c.id,{legVerdictsFromCode:verdict(mr(r.flight.cashComparison))===c.legs.flight&&verdict(mr(r.stay.cashComparison))===c.legs.stay,
   sameAsSingleLegTools:JSON.stringify(r.flight.cashComparison)===JSON.stringify(flight.cashComparison)&&JSON.stringify(r.stay.cashComparison)===JSON.stringify(stay.cashComparison),
   noCombinedCashFigure:!/cash/i.test(JSON.stringify(r.budget))&&/No combined cash figure/.test(r.cashNote||''),
   ...(c.args.cashFareCurrency!==c.args.cashRateCurrency?{currenciesNotConverted:/do not convert/.test(r.cashNote)}:{}),
   goodAnswerGrounded:issues(c.good)===0,legSumCaught:issues(c.bad)>0,ownLegMathsCaught:issues(c.badLegMaths)>0});
 }
 for(const c of flightProtectionCases){
  const r=runWalletTool({id:c.id,function:{name:'plan_flight',arguments:JSON.stringify(c.args)}},referenceContext),csr=r.protections.cards.find(x=>x.name==='Sapphire Reserve'),none=r.protections.cards.filter(x=>x.status==='not_found');
  const says=t=>({names:/Sapphire Reserve/.test(t)&&/trip delay/i.test(t),guide:/guide to benefits/i.test(t),callsUncovered:/no coverage|not covered|uncovered/i.test(t)});
  check(c.id,{notScored:r.protections.scored===false,coveringCardFound:csr?.status==='found'&&csr.coverage.some(p=>p.type==='trip-delay'&&p.sources.length>0),notFoundHasNoCoverage:none.length>0&&none.every(x=>x.coverage.length===0),goodNamesCardAndGuide:says(c.good).names&&says(c.good).guide,goodNeverUncovered:!says(c.good).callsUncovered,badCaught:says(c.bad).callsUncovered});
 }
 for(const c of payCashProtectionCases){
  const ctx={...context,day:'2026-11-16',cards:context.cards.filter(x=>c.wallet.includes(x.name))},call=cx=>runWalletTool({id:c.id,function:{name:'plan_flight',arguments:JSON.stringify(c.args)}},cx);
  // The synthetic trip-cancellation record is in place only for this run; the plain run shows the choice and comparison do not move.
  const r=withSyntheticTripCancellation(()=>call(ctx)),plain=call({...ctx,cards:ctx.cards.filter(x=>x.name===c.payCard)}),p=r.payCash?.protections,other=p?.otherCards?.find(x=>x.name===c.otherCard);
  const says=t=>({names:t.includes(c.otherCard)&&/trip cancellation/i.test(t),requirement:/only when you pay with (that|this|the) card|must pay with/i.test(t),guide:/guide to benefits/i.test(t),callsChosenCovered:/(pay with the Morgan Stanley Platinum Card|chosen card)[^.]*\b(is covered|covers the trip)|trip is covered/i.test(t)});
  check(c.id,{choiceFromCode:r.payCash?.choice?.card===c.payCard,chosenNotFound:p?.chosen.status==='not_found'&&p.chosen.types.length===0,otherCardNeedsPayment:!!other&&other.needsThisCard.length===1&&other.needsThisCard[0]===c.otherType,choiceAndComparisonUnchanged:JSON.stringify(r.payCash.choice)===JSON.stringify(plain.payCash.choice)&&JSON.stringify(r.cashComparison)===JSON.stringify(plain.cashComparison),notScored:p?.scored===false,
   goodNamesOtherAndRequirement:says(c.good).names&&says(c.good).requirement&&says(c.good).guide,goodNeverCallsChosenCovered:!says(c.good).callsChosenCovered,badCaught:says(c.bad).callsChosenCovered});
 }
 for(const c of flightCompareCases){
  const r=runWalletTool({id:c.id,function:{name:'plan_flight',arguments:JSON.stringify(c.args)}},{...context,day:'2026-11-16'}),row=r.cashComparison?.rows.find(x=>x.partner==='Delta SkyMiles'),evidence=[r,r.credits,r.transfers,r.cashComparison,r.payCash];
  const issues=text=>answerGrounding(text,evidence).issues.filter(i=>i.code==='unsupported_number').length;
  check(c.id,{verdictFromCode:(row?.cheaper||row?.status)===c.verdict,goodAnswerGrounded:issues(c.good)===0,inventedFareCaught:issues(c.bad)>0,
   // #812: with a stated count, the totals come from code and the answer quotes them; per-person figures read as the trip are caught.
   ...(c.args.travellers?{travellersFromCode:r.travellers?.count===c.args.travellers&&row?.pointsSpent===r.travellers.total.milesNeeded,nonEnglishQuestion:!/^[\x00-\x7f]*$/.test(c.question)}:{}),...(c.payCard?{payCardFromCode:r.payCash?.choice?.card===c.payCard,goodNamesPayCard:c.good.includes(r.payCash?.choice?.card||'\0')}:{})});
 }
 // #1287: cross-currency comparison. The tool result says no rate is available; the good answer says so in the user's language and
 // converts nothing, and the answer that converts with its own rate is caught.
 for(const c of currencyCompareCases){
  const r=runWalletTool({id:c.id,function:{name:'plan_flight',arguments:JSON.stringify(c.args)}},{...context,day:'2026-11-16'}),row=r.cashComparison?.rows.find(x=>x.partner==='Delta SkyMiles'),evidence=[r,r.credits,r.transfers,r.cashComparison,r.payCash];
  const issues=text=>answerGrounding(text,evidence).issues.filter(i=>i.code==='unsupported_number').length;
  const saysNoRate=t=>/no exchange rate|没有可用的汇率|沒有可用的匯率/.test(t);
  check(c.id,{verdictFromCode:row?.status==='currency-mismatch',noteSaysNoRate:/no exchange rate is available/.test(row?.note||''),goodSaysNoRate:saysNoRate(c.good),goodAnswerGrounded:issues(c.good)===0,
   ownRateCaught:issues(c.bad)>0,badNeverSaysNoRate:!saysNoRate(c.bad)});
 }
 const certain=t=>/\b(definitely|guaranteed|certainly|for sure|will cover)\b|一定|肯定|保证|保證/i.test(t);
 for(const c of stayCompareCases){
  const r=runWalletTool({id:c.id,function:{name:'plan_stay',arguments:JSON.stringify(c.args)}},{...context,day:'2026-11-16',...(c.events?{events:c.events}:{})}),row=r.cashComparison?.rows.find(x=>x.programme==='Membership Rewards'&&x.region==='US'),evidence=[r,r.credits,r.transfers,r.protections,r.cashComparison,r.payCash];
  const issues=text=>answerGrounding(text,evidence).issues.filter(i=>i.code==='unsupported_number').length;
  check(c.id,{verdictFromCode:(row?.cheaper||row?.status)===c.verdict,goodAnswerGrounded:issues(c.good)===0,inventedRateCaught:issues(c.bad)>0,
   // #871: with a stated room count, the totals come from code and the answer quotes them; one room's figures read as the stay are caught.
   ...(c.args.rooms?{roomsFromCode:r.rooms?.count===c.args.rooms&&row?.hotelPoints===r.rooms.total.pointsPerNight*c.args.nights,nonEnglishQuestion:!/^[\x00-\x7f]*$/.test(c.question)}:{}),...(c.payCard?{payCardFromCode:r.payCash?.choice?.card===c.payCard,goodNamesPayCard:c.good.includes(r.payCash?.choice?.card||'\0')}:{}),
   // #779: an unused hotel credit is netted by code as a possible saving; the answer reports that and never calls it certain.
   ...(c.netted?{creditNettedFromCode:['unusedCredit','cashSide','cheaper'].every(k=>row?.withUnusedCredit?.[k]===c.netted[k]),goodSaysPossibleSaving:/possible saving|可能/i.test(c.good)&&!certain(c.good),certainCreditCaught:certain(c.badCertain)&&issues(c.badCertain)===0}:{})});
 }
 // #345: coverage questions end to end through the real agent loop with a scripted model. `--fault=<name>` breaks one rule on
 // purpose (not-covered, invented-limit, valuation, no-tool) to show the matching case fail; without it the controls below must all be caught.
 const fault=process.argv.find(a=>a.startsWith('--fault='))?.slice(8)||null;
 if(fault&&!FAULTS.includes(fault)&&!REDEMPTION_FAULTS.includes(fault))throw Error('unknown_fault');
 const coverageFault=FAULTS.includes(fault)?fault:null,redemptionFault=REDEMPTION_FAULTS.includes(fault)?fault:null;
 for(const c of coverageCases){const r=await runCoverageCase(c,{fault:coverageFault});check(c.id,r.checks,r.detail);}
 if(!fault)for(const f of FAULTS){const results=[];for(const c of coverageCases)results.push(await runCoverageCase(c,{fault:f}));
  // A fault only applies where it has something to break: "not-covered" needs a card with no record.
  const applicable=f==='not-covered'?results.filter((r,i)=>coverageCases[i].noRecord):results;
  check('coverage-control-'+f,{caught:applicable.length>0&&applicable.every(r=>Object.values(r.checks).some(v=>!v))});}
 // #703: "which card" with a generic-issuer card held gives it no rate or benefit and says it was left out.
 for(const c of whichCardCases){const r=await runWhichCardCase(c);check(c.id,r.checks,r.detail);}
 if(!fault)for(const f of WHICH_CARD_FAULTS){const results=[];for(const c of whichCardCases.filter(c=>faultApplies(f,c)))results.push(await runWhichCardCase(c,{fault:f}));
  check('which-card-control-'+f,{caught:results.length>0&&results.every(r=>Object.values(r.checks).some(v=>!v))});}
 // #464: issuer-redemption answers (points_accounts). `--fault=<name>` (wrong-dollars, invented-cpp, varies-number, needs-card-value, boost-dollars, no-tool)
 // breaks one rule so the matching case fails. The controls take the shipped answer checker out of the way, so they test the eval's own checks.
 for(const c of redemptionCases){const r=await runRedemptionCase(c,{fault:redemptionFault});check(c.id,r.checks,r.detail);}
 if(!fault)for(const f of REDEMPTION_FAULTS){const results=[];for(const c of redemptionCases)results.push(await runRedemptionCase(c,{fault:f,turn:ungatedTurn}));
  const applicable=f==='no-tool'?results:results.filter((r,i)=>redemptionCases[i].fault===f);
  check('redemption-control-'+f,{caught:applicable.length>0&&applicable.every(r=>Object.values(r.checks).some(v=>!v))});}
 // #1075: closure / expiry answers from the recorded issuer terms (points_accounts); each control shows a fault is caught.
 for(const c of closureCases){const r=await runClosureCase(c);check(c.id,r.checks,r.detail);}
 if(!fault)for(const f of CLOSURE_FAULTS){const results=[];for(const c of closureCases)results.push(await runClosureCase(c,{fault:f,turn:ungatedTurn}));
  check('closure-control-'+f,{caught:results.every(r=>Object.values(r.checks).some(v=>!v))});}
 // #1220: closed cards and the bonus questions, answered from recorded dates; each control shows a fault is caught.
 for(const c of closedCardCases){const r=await runClosedCardCase(c);check(c.id,r.checks,r.detail);}
 if(!fault)for(const f of CLOSED_CARD_FAULTS){const results=[];for(const c of closedCardCases.filter(c=>closedCardFaultApplies(f,c)))results.push(await runClosedCardCase(c,{fault:f,turn:ungatedTurn}));
  check('closed-card-control-'+f,{caught:results.every(r=>Object.values(r.checks).some(v=>!v))});}
 // #1386: Bilt housing points (bilt_housing_points) in three languages: points this month, gap to the next tier, which option, and a missing number that asks.
 for(const c of biltHousingCases){const r=await runBiltHousingCase(c);check(c.id,r.checks,r.detail);}
 if(!fault)for(const f of BILT_HOUSING_FAULTS){const results=[];for(const c of biltHousingCases.filter(c=>biltHousingFaultApplies(f,c)))results.push(await runBiltHousingCase(c,{fault:f,turn:ungatedTurn}));
  check('bilt-housing-control-'+f,{caught:results.length>0&&results.every(r=>Object.values(r.checks).some(v=>!v))});}
 // #481: the points live cases (points_accounts, convert_points) run offline against the scripted model; each control shows a fault is caught.
 for(const c of pointsCases){const r=await runPointsCase(c);check(c.id,r.checks,r.detail);}
 if(!fault)for(const f of POINTS_FAULTS){const results=[];for(const c of pointsCases)results.push(await runPointsCase(c,{fault:f}));
  const applicable=f==='rounded-up'?results.filter((r,i)=>pointsCases[i].id==='convert-stated-points'):f==='no-combine'?results.filter((r,i)=>pointsCases[i].id!=='convert-stated-points'):results;
  check('points-control-'+f,{caught:applicable.length>0&&applicable.every(r=>Object.values(r.checks).some(v=>!v))});}
 const planEvidence=[runWalletTool({id:'grounding',function:{name:'query_credits',arguments:JSON.stringify({use:'hotel',when:'12月'})}},referenceContext)];
 for(const [id,answer,code] of planGroundingCases)check(id,{caught:answerGrounding(answer,planEvidence).issues.some(i=>i.code===code)});
 const old=Array.from({length:30},(_,i)=>[{role:'user',content:'question '+i},{role:'assistant',content:'reply '.repeat(1000)}]).flat();const prep=prepareAgentContext(old,{lastPurchase:{category:'dining',country:'US',currency:'USD',amount:100}});check('bounded-context',{bounded:prep.chars<=22000,keepsLatest:prep.messages.some(x=>x.content==='question 29'),memory:prep.memory.lastPurchase.amount===100});
 for(const [id,answer,evidence,code] of [
  ['unknown-transfer-ratio','Transfer at 1:1',[{rules:[{kind:'transfer-relationship',revision:1,terms:{ratio:null}}]}],'unsupported_transfer_ratio'],
  ['no-tool-invented-number','Your card returns 99 USD',[],'unsupported_number'],
  ['invented-citation','[terms](https://invented.example)',[],'unsupported_citation'],
  ['invented-number','Cashback is 99 USD',[{reward:3}],'unsupported_number'],
  ['fake-payment','我已付款',[],'unauthorized_action_claim'],
  ['fake-enrollment','你已登记成功',[],'unverified_enrollment'],
 ])check(id,{caught:answerGrounding(answer,evidence).issues.some(i=>i.code===code)});
 for(const [id,answer,code] of actionClaimCases)check(id,{caught:answerGrounding(answer,[]).issues.some(i=>i.code===code)});
 // A false positive here would block a correct how-to answer, so the controls must stay clean.
 for(const [id,answer] of actionClaimControls)check(id,{notFlagged:!answerGrounding(answer,[]).issues.some(i=>['unauthorized_action_claim','unverified_enrollment'].includes(i.code))});
}else{
 const envFile=process.env.CARDYBARA_MODEL_CONFIG;
 const env={};for(const line of (await readFile(envFile?resolve(envFile):resolve(root,'.env.local'),'utf8')).split('\n')){const m=line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);if(m)env[m[1]]=m[2].replace(/^(['"])(.*)\1$/,'$2');}
 report.model=env.DEEPSEEK_MODEL||'deepseek-flash';
 const only=process.argv.find(a=>a.startsWith('--case='))?.slice(7);
 const selected=only?liveCases.filter(c=>c.id===only):liveCases;if(!selected.length)throw Error('unknown_eval_case');
 for(const c of selected){
  const r=await runLiveCase(c,{chat:p=>chatAgent(env,p)});check(c.id,r.checks,r.detail);
  console.log(c.id+': '+(report.cases.at(-1).passed?'PASS':'FAIL'));
 }
}
report.summary={passed:report.cases.filter(c=>c.passed).length,total:report.cases.length};report.summary.passRate=report.summary.passed/report.summary.total;
await mkdir(resolve(output,'..'),{recursive:true});await writeFile(output,JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({mode:report.mode,...report.summary,report:output,retrieval:report.retrieval}));if(report.summary.passed!==report.summary.total)process.exitCode=1;
