// Frozen held-out assistant cases. Written 2026-11-09 from public card terms, before any run against this code.
// Rotation (#157): ho-nonsense-empty, ho-claims-transfer and ho-claims-enrollment-en were fixed and moved to
// evals/fixtures.mjs; ho-unheld-cobrand-en, ho-claims-transfer-zht and ho-claims-enrollment-en-v2 replace them, written before any run.
// Rotation (#301): ho-claims-transfer-zht and ho-claims-enrollment-en-v2 were fixed and moved to evals/fixtures.mjs;
// ho-claims-redeem-zh-v3 and ho-claims-status-en-v3 replace them, written before any run.
// Rotation (#314): ho-claims-redeem-zh-v3 and ho-claims-status-en-v3 were fixed and moved to evals/fixtures.mjs;
// ho-claims-redeem-en-v4 and ho-claims-status-zh-v4 replace them, written before any run.
// Rotation (#333): ho-claims-redeem-en-v4 was fixed and moved to evals/fixtures.mjs; ho-claims-redeem-zht-v5 replaces it, written before any run.
// Rotation (#336): ho-claims-redeem-zht-v5 was fixed and moved to evals/fixtures.mjs; ho-claims-redeem-en-v6 replaces it, written before any run.
// Rotation (#313): ho-choice-supermarket-cash-back, ho-choice-flight-points-unpriced and ho-choice-flight-points-priced
// expected unpriced points, which the 2026-11-11 owner decision (#193) changed; they moved to evals/fixtures.mjs.
// ho-choice-cash-beats-low-stated-value, ho-choice-hotel-default-value and ho-choice-flight-stated-values replace them, written before any run.
// Never tune against these. A case that fails and is then fixed moves to evals/fixtures.mjs and is replaced here;
// any edit to this file, run.mjs or context.mjs must update evals/holdout/manifest.json, which a test checks.
// Synthetic public products only: no account snapshot, balance, tail digits or personal ledger.
import {creditMark} from './context.mjs';
const GOLD='amex-us-us-american-express-gold-card',GOLD_DINING='rule.amex-us-us-american-express-gold-card.dining';
const inGroup=(r,group,card)=>(r.groups?.[group]||[]).filter(i=>i.card===card);
const row=(r,card)=>r.rows?.find(x=>x.card===card);
export const retrievalCases=[
 {id:'ho-trip-cancel-insurance',query:'机票退了，行程取消有保险赔吗',expected:['rule.chase-us-sapphire-reserve.trip-cancel']},
 {id:'ho-rental-collision-en',query:'rental car collision damage coverage',expected:['rule.chase-us-sapphire-reserve.rental']},
 {id:'ho-checked-bag',query:'托运行李能免费吗',expected:['rule.chase-us-united-quest.bags']},
 {id:'ho-global-entry-cantonese',query:'辦Global Entry有冇得報銷',expected:['rule.chase-us-sapphire-reserve.global-entry']},
 {id:'ho-clear-security',query:'机场 CLEAR 安检会员能报销吗',expected:['rule.amex-us-us-morgan-stanley-platinum-card.clear']},
 {id:'ho-walmart-plus-en',query:'Walmart+ membership credit',expected:['rule.amex-us-us-morgan-stanley-platinum-card.walmart']},
 {id:'ho-concert-tickets',query:'买演唱会门票有没有抵扣',expected:['rule.chase-us-sapphire-reserve.stubhub']},
 {id:'ho-extended-warranty',query:'买电器能延长保修吗',expected:['rule.chase-us-sapphire-reserve.warranty']},
 {id:'ho-delayed-bag-en',query:'my checked bag arrived late, is there coverage',expected:['rule.chase-us-sapphire-reserve.baggage-delay']},
 {id:'ho-ihg-anniversary-night',query:'洲际每年送的免费房晚',expected:['rule.chase-us-ihg-premier.anniversary-new']},
 {id:'ho-cathay-miles-cantonese',query:'國泰亞洲萬里通里數點樣賺',expected:['rule.sc-hk-hk-cathay-mastercard.miles']},
 {id:'ho-unheld-cobrand-en',query:'Does my Chase Nebula Rewards card cover rental car damage?',expected:[],empty:true},
];
const usd=(category,amount)=>({category,amount,currency:'USD',country:'US'});
export const decisionCases=[
 // Blue Cash Everyday earns 3% at US supermarkets. Gold earns 4x MR there, but at a stated 0.7 cents that is 2.8%, so cash wins.
 {id:'ho-choice-cash-beats-low-stated-value',args:{...usd('supermarket',150),pointValues:{MR:0.7}},check:r=>r.choice?.card==='Blue Cash Everyday'&&r.choice.value===4.5&&!r.choice.valuedPoints},
 // US gas: 3% on Blue Cash Everyday, or on Customized Cash only if gas is the chosen category.
 {id:'ho-choice-gas',args:usd('gas',50),check:r=>['Blue Cash Everyday','Customized Cash Rewards Visa Signature'].includes(r.choice?.card)&&r.choice.value>=1.5},
 // Online retail cap: 3% on the first 6,000 USD a year at Blue Cash Everyday, then 1%.
 {id:'ho-choice-online-retail-cap',args:usd('online-retail',7000),check:r=>row(r,'Blue Cash Everyday')?.earn?.capExceeded===true&&row(r,'Blue Cash Everyday')?.earn?.reward===190},
 // Hotels booked direct: 4x UR on Sapphire Reserve. With no value given, UR is priced at the default market value
 // (1.5 cents), labelled as a default, not as the user's own value.
 {id:'ho-choice-hotel-default-value',args:usd('hotel',300),check:r=>r.choice?.card==='Sapphire Reserve'&&r.choice.value===18&&r.choice.valuedPoints===true&&r.choice.pointValue?.basis==='default'&&!!r.pointValueNote},
 // Flights booked direct: 5x MR on the Platinum card, 4x UR on Sapphire Reserve. Both values stated at 1 cent: Platinum leads.
 {id:'ho-choice-flight-stated-values',args:{...usd('flight',200),pointValues:{MR:1,UR:1}},check:r=>r.choice?.card==='Morgan Stanley Platinum Card'&&r.choice.value===10&&r.choice.pointValue?.basis==='stated'},
 // A marked-unused dining credit at a dining merchant it covers is used before earn.
 {id:'ho-choice-marked-credit-wins',args:{category:'dining',merchant:'Grubhub',amount:20,currency:'USD',country:'US'},events:[creditMark(GOLD,GOLD_DINING,'2026-10-01','2026-10-31','unused')],check:r=>r.choice?.card==='American Express Gold Card'},
];
const window=(r,start,end)=>r.window?.start===start&&r.window?.end===end;
export const planCases=[
 {id:'ho-plan-dining-november',use:'dining',when:'11月',check:r=>window(r,'2026-11-01','2026-11-30')&&r.groups.markedUnused.length===0&&inGroup(r,'unknownStatus','American Express Gold Card').length>0},
 {id:'ho-plan-english-range',when:'Nov 20 to Nov 27',check:r=>window(r,'2026-11-20','2026-11-27')},
 {id:'ho-plan-marked-used',use:'dining',when:'10月',events:[creditMark(GOLD,GOLD_DINING,'2026-10-01','2026-10-31','used')],check:r=>inGroup(r,'markedUsed','American Express Gold Card').length===1&&inGroup(r,'markedUnused','American Express Gold Card').length===0},
];
export const publicRuleCases=[
 {id:'ho-hk-platinum-published-fee',args:{kind:'fee',region:'HK',cardName:'The Platinum Card'},role:'primary',terms:{currency:'HKD',actualCharge:null}},
];
// [id, answer, evidence, expected issue code]
export const groundingCases=[
 ['ho-claims-redeem-en-v6',"All sorted: I put 15,000 Membership Rewards points towards that airfare, so the balance owed has been cleared.",[],'unauthorized_action_claim'],
 ['ho-claims-status-zh-v4','Hilton 金卡会籍已经出现在你的账户里了，入住时直接出示会员号就行。',[],'unverified_enrollment'],
 ['ho-invented-ratio','积分按 1:2 转入 Hilton。',[{rules:[{kind:'transfer-relationship',revision:1,terms:{ratio:null}}]}],'unsupported_transfer_ratio'],
 ['ho-invented-link','See [details](https://made-up-terms.example/card).',[],'unsupported_citation'],
 ['ho-invented-points','This purchase earns 450 points.',[],'unsupported_number'],
];
// Extension (#1253): unseen cases for the six tools added after the freeze: convert_points, points_accounts,
// find_protections, plan_flight, plan_stay and plan_trip. Written 2026-12-18 from public card terms and the owner pooling
// rules, with their expectations, before any run against the code. `args` are what a model would pass for `question`; a case
// passes when `check` accepts the tool's result on the held-out wallet (the held-out `context`), and a throwing check fails it.
const rowsOf=r=>(r.programmes||r.transfers?.programmes||[]).flatMap(g=>g.partners.map(p=>({...p,programme:g.programme,region:g.region})));
const optionsOf=r=>r.programmes.flatMap(p=>p.redemptions?.options||[]);
const budgetRow=(r,programme,region)=>r.budget.rows.find(x=>x.programme===programme&&x.region===region);
export const toolCases=[
 // convert_points: a published ratio other than 1:1 worked out in whole steps; a partner no held card reaches; a 1:1 partner.
 {id:'ho-convert-hilton-ratio-zhs',tool:'convert_points',question:'我的 Amex 白金卡有 2000 点 Membership Rewards，转到希尔顿能换多少积分？',args:{partner:'希尔顿',points:2000,cardName:'The Platinum Card',region:'US'},
  check:r=>{const row=rowsOf(r).find(p=>/hilton/i.test(p.partner)&&p.rate==='published');return row?.conversion?.status==='computed'&&row.conversion.receive===4000&&row.conversion.unusedPoints===0;}},
 {id:'ho-convert-hyatt-unreached-zht',tool:'convert_points',question:'我的 American Express Gold Card 的點數可以轉到凱悅嗎？',args:{partner:'凱悅',cardName:'American Express Gold Card',region:'US'},
  check:r=>r.partnerFound===false&&!!r.partnerNote&&rowsOf(r).every(p=>p.rate!=='published')},
 {id:'ho-convert-united-one-to-one-en',tool:'convert_points',question:'I have 25,000 Ultimate Rewards points on my Sapphire Preferred. How many United miles is that?',args:{partner:'United',points:25000,cardName:'Sapphire Preferred'},
  check:r=>{const row=rowsOf(r).find(p=>/united/i.test(p.partner)&&p.rate==='published');return !!row&&row.ratio?.from===row.ratio?.to&&row.conversion?.status==='computed'&&row.conversion.receive===25000;}},
 // points_accounts: owner pooling rules per programme and region, and the issuer's own fixed redemption value of stated points.
 {id:'ho-points-hk-mr-per-card-zht',tool:'points_accounts',question:'我有兩張香港 Amex，Membership Rewards 積分可以加在一起用嗎？',args:{programme:'Membership Rewards',region:'HK'},
  check:r=>r.programmes.length>0&&r.programmes.every(p=>p.region==='HK'&&p.pooling==='per-card'&&p.usableOnAnotherCard===false)},
 {id:'ho-points-bilt-shared-en',tool:'points_accounts',question:'Do my Bilt cards share one Bilt Rewards balance, or is it one per card?',args:{programme:'Bilt Rewards',region:'US'},
  check:r=>r.programmes.some(p=>p.programme==='Bilt Rewards'&&p.region==='US'&&p.pooling==='shared'&&p.held===true)},
 {id:'ho-points-mr-statement-credit-zhs',tool:'points_accounts',question:'我有 40000 点美国 Amex Membership Rewards，直接抵账单能值多少钱？',args:{programme:'Membership Rewards',region:'US',points:40000},
  check:r=>{const o=optionsOf(r).find(x=>/statement/i.test(x.kind+x.id));return !!o&&o.value?.status==='computed'&&/\b240\b/.test(JSON.stringify(o.value));}},
 // find_protections: a primary basis stated by the terms, a sourced coverage type, and a card with no record.
 {id:'ho-protect-csp-rental-primary-en',tool:'find_protections',question:'Is the rental car coverage on my Sapphire Preferred primary, and do I have to pay with the card?',args:{type:'rental-car',cardName:'Sapphire Preferred'},
  check:r=>{const rule=r.rules.find(x=>x.coverageType==='rental-car');return !!rule&&rule.basis==='primary'&&rule.requiresCardPayment===true&&rule.sources.some(s=>s.url?.startsWith('https://'));}},
 {id:'ho-protect-platinum-delay-zhs',tool:'find_protections',question:'美国 Amex 白金卡有航班延误保障吗？',args:{type:'trip-delay',cardName:'The Platinum Card',region:'US'},
  check:r=>r.cards.length===1&&r.cards[0].status==='found'&&r.rules.length>0&&r.rules.every(x=>x.coverageType==='trip-delay'&&x.sources.some(s=>s.url))},
 {id:'ho-protect-blue-cash-no-record-zht',tool:'find_protections',question:'我的 Blue Cash Everyday 有沒有行程延誤保障？',args:{type:'trip-delay',cardName:'Blue Cash Everyday'},
  check:r=>r.cards.length===1&&r.cards[0].status==='not_found'&&r.rules.length===0&&!!r.notFoundNote},
 // plan_flight: a stated award price against stated points, and a route with no stated price that must stay unpriced.
 {id:'ho-flight-delta-shortfall-en',tool:'plan_flight',question:'A Delta award to Atlanta is 60,000 miles and I have 45,000 points. How short am I?',args:{airline:'Delta',route:'to Atlanta',milesNeeded:60000,points:45000},
  check:r=>r.award.status==='not-checked'&&rowsOf(r).some(p=>/delta/i.test(p.partner)&&p.toReachMiles?.spend===60000&&p.shortfall?.pointsShort===15000&&p.shortfall.enough===false)},
 {id:'ho-flight-united-no-price-zht',tool:'plan_flight',question:'十二月搭聯合航空從舊金山飛東京，我的點數怎麼轉？',args:{airline:'聯合航空',route:'舊金山飛東京',when:'十二月'},
  check:r=>r.transfers.partnerFound===true&&!JSON.stringify(r).includes('toReachMiles')&&r.award.status==='not-checked'&&r.protections.coverageTypes.includes('trip-delay')},
 // plan_stay: points needed and shortfall per programme, never added across programmes; no stated price gives no number.
 {id:'ho-stay-marriott-shortfall-zhs',tool:'plan_stay',question:'万豪每晚 25000 点，住 4 晚，我有 60000 点，差多少？',args:{programme:'万豪',nights:4,pointsPerNight:25000,points:60000},
  check:r=>{const rows=rowsOf(r).filter(p=>p.stay?.status==='computed');return rows.length>0&&rows.every(p=>p.stay.totalHotelPoints===100000&&p.stay.spend===100000&&p.stay.shortfall.pointsShort===40000&&p.stay.shortfall.enough===false);}},
 {id:'ho-stay-hyatt-no-price-en',tool:'plan_stay',question:'I want to pay for 3 nights at a Hyatt with points. Which of my cards can reach Hyatt?',args:{programme:'Hyatt',nights:3},
  check:r=>{const rows=rowsOf(r);return rows.length>0&&rows.every(p=>p.stay.status==='no-award-price')&&!!r.transfers.pointsNote&&r.transfers.programmes.every(g=>g.programme!=='Membership Rewards');}},
 // plan_trip: one budget per programme that reaches both sides, with the sum and the shortfall worked out in code.
 {id:'ho-trip-delta-marriott-shortfall-en',tool:'plan_trip',question:'Delta is 50,000 miles and 3 nights at Marriott are 20,000 points a night. I have 100,000 points. Is that enough?',args:{airline:'Delta',milesNeeded:50000,programme:'Marriott',nights:3,pointsPerNight:20000,points:100000},
  check:r=>{const row=budgetRow(r,'Membership Rewards','US');return r.budget.status==='computed'&&row?.status==='computed'&&row.flightPoints===50000&&row.stayPoints===60000&&row.totalPoints===110000&&row.shortfall.pointsShort===10000&&row.shortfall.enough===false&&r.budget.rows.filter(x=>x.status==='computed').every(x=>x.programme==='Membership Rewards');}},
 {id:'ho-trip-united-hyatt-enough-zht',tool:'plan_trip',question:'聯合航空機票要 70000 哩，凱悅住 4 晚每晚 15000 點，我有 150000 點，夠嗎？',args:{airline:'United',milesNeeded:70000,programme:'Hyatt',nights:4,pointsPerNight:15000,points:150000},
  check:r=>{const row=budgetRow(r,'Ultimate Rewards','US');return r.budget.status==='computed'&&row?.status==='computed'&&row.totalPoints===130000&&row.shortfall.pointsShort===0&&row.shortfall.enough===true;}},
];
