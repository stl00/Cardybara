// Offline player-question cases for the facet filters of find_benefits (#1249). Each case is a question a player asks, the
// tool call a model should make for it, the rules that must come back (and the ones that must not), and a reference answer
// that cites the issuer's own words. The assistant computes nothing here: the answer repeats recorded facets and quotes,
// and never states a facet the record leaves unknown. Synthetic wallet of public products only, no network, no model.
import {cardProducts} from '../src/productCatalog.js';
import {runWalletTool} from '../src/walletAgent.js';

export const FACET_DAY='2026-12-20';
const IDS=['amex-us-us-the-platinum-card','chase-us-sapphire-reserve','amex-us-us-hilton-honors-aspire-card','boa-us-customized-cash-rewards-visa-signature','amex-us-us-delta-skymiles-reserve-card','amex-hk-hk-the-platinum-card','amex-hk-hk-american-express-explorer-credit-card','hsbc-hk-hk-hsbc-everymile-card','hsbc-hk-hk-premier-credit-card'];
export const facetCards=IDS.map(id=>{const p=cardProducts.find(x=>x.id===id);return {id:'facet-'+id,productId:id,name:p.name,bank:p.bank,region:p.region,currency:{US:'USD',HK:'HKD'}[p.region]};});
const r=s=>'rule.'+s;
/**
 * question/lang: what the player asks. calls: the find_benefits arguments. expect/forbid: rule ids that must / must not be in
 * the result. facets: facets the answer may state, per expected rule. quote: a verbatim piece of an expected rule's issuer
 * text the answer cites. unknown: claims the answer must not make because the record leaves that facet unknown.
 * answer: the reference answer. notStated: the call must report rules that match the words but do not record the facet.
 */
export const facetCases=[
 {id:'facet-us-enrollment-en',lang:'en',question:'Which of my US benefits need enrollment?',calls:[{query:'credit',unlock:'enrollment',region:'US'}],
  expect:[r('amex-us-us-the-platinum-card.resy'),r('chase-us-sapphire-reserve.peloton')],forbid:[r('amex-us-us-the-platinum-card.uber-cash')],facets:{unlock:'enrollment'},
  answer:'These US benefits are recorded as needing enrollment: the Platinum Resy credit and the Sapphire Reserve Peloton credit. Other benefits may need it too, but their records do not say, so I cannot tell you.',unknown:[/uber cash[^.]*(needs|requires) enrol/i]},
 {id:'facet-us-enrollment-credits-zh-cn',lang:'zh-CN',question:'我的美国卡里哪些抵扣要先登记才能用？',calls:[{query:'抵扣 登记',unlock:'enrollment',form:'statement-credit',region:'US'}],
  expect:[r('amex-us-us-delta-skymiles-reserve-card.rideshare'),r('amex-us-us-the-platinum-card.lululemon')],forbid:[r('amex-us-us-the-platinum-card.clear'),r('chase-us-sapphire-reserve.travel')],facets:{unlock:'enrollment',form:'statement-credit'},notStated:true,
  answer:'记录里写明要先登记的抵扣包括 Delta Reserve 的打车抵扣和 Platinum 的 lululemon 抵扣。其他抵扣的记录没有写登记要求，我不能说它们需要或不需要。',unknown:[/clear[^。]*(需要|要)(先)?登记/]},
 {id:'facet-hk-enrollment-zh-cn',lang:'zh-CN',question:'香港的卡有哪些福利要先登记？',calls:[{query:'会籍 登记',unlock:'enrollment',region:'HK'}],
  expect:[r('amex-hk-hk-the-platinum-card.hilton'),r('amex-hk-hk-the-platinum-card.marriott')],forbid:[r('amex-hk-hk-the-platinum-card.lounge')],facets:{unlock:'enrollment'},
  answer:'香港 Platinum Card 的 Hilton 和 Marriott 会籍记录为要先登记。贵宾室的记录没有写登记要求，我不能替它下结论。',unknown:[/贵宾室[^。]*(需要|要)登记/]},
 {id:'facet-hk-hotel-credit-zh-tw',lang:'zh-TW',question:'HK Platinum 的酒店抵免要怎麼用？',calls:[{query:'酒店 抵免 vacation credit',region:'HK',form:'statement-credit'}],
  expect:[r('amex-hk-hk-the-platinum-card.vacation')],forbid:[r('amex-hk-hk-the-platinum-card.fhr')],facets:{form:'statement-credit'},quote:'statement credit at designated hotel par',
  answer:'官方原文寫明 “statement credit at designated hotel par”，即在指定酒店夥伴消費時以帳單抵免。記錄沒有寫是否要先登記，我不能說要或不用；要確認請看發卡行頁面。',unknown:[/(需要|必須|要)先登記(才能|後)|(不需要|不用)登記/]},
 {id:'facet-us-channel-fhr-thc-en',lang:'en',question:'What do I get booking FHR vs The Hotel Collection on my Platinum?',calls:[{query:'hotel credit',channel:'amex-fhr',region:'US'},{query:'hotel credit',channel:'amex-thc',region:'US'}],
  expect:[r('amex-us-us-the-platinum-card.hotel-credit')],forbid:[r('chase-us-sapphire-reserve.select-hotels-2026')],facets:{channels:['amex-fhr','amex-thc']},quote:'semi-annually',
  answer:'The Platinum hotel credit is recorded for both Fine Hotels + Resorts and The Hotel Collection bookings; the issuer says “semi-annually” for the credit. The record does not say whether the two differ in anything else, so I cannot compare further.',unknown:[/fhr[^.]*(better|more|higher)/i]},
 {id:'facet-hk-channel-fhr-zh-cn',lang:'zh-CN',question:'香港 Platinum 订 FHR 和 The Hotel Collection 有什么不同？',calls:[{query:'Fine Hotels Resorts',channel:'amex-fhr',region:'HK'},{query:'The Hotel Collection',region:'HK'}],
  expect:[r('amex-hk-hk-the-platinum-card.fhr'),r('amex-hk-hk-the-platinum-card.thc')],forbid:[r('amex-us-us-the-platinum-card.hotel-credit')],facets:{channels:['amex-fhr','amex-travel']},notStated:false,
  answer:'记录里 FHR 是通过 Amex Travel 预订的福利；The Hotel Collection 的记录没有写预订渠道，所以我不能说两者在渠道上有何差别，要比较请看官方条款。',unknown:[/hotel collection[^。]*(只能|必须)通过/i]},
 {id:'facet-us-channel-chase-travel-zh-tw',lang:'zh-TW',question:'Sapphire Reserve 透過 Chase Travel 訂房有什麼好處？',calls:[{query:'hotel 訂房',channel:'chase-travel'}],
  expect:[r('chase-us-sapphire-reserve.select-hotels-2026'),r('chase-us-sapphire-reserve.edit-stay')],forbid:[r('amex-us-us-the-platinum-card.hotel-credit')],facets:{channels:['chase-travel']},
  answer:'記錄中透過 Chase Travel 的訂房福利有 Select Hotels 抵免和 The Edit 入住待遇。其他管道的福利不在這次查到的範圍內。',unknown:[]},
 {id:'facet-us-spend-unlock-en',lang:'en',question:'Which of my credits only unlock after I spend enough?',calls:[{query:'credit',unlock:'spend-threshold',form:'statement-credit',region:'US'}],
  expect:[r('chase-us-sapphire-reserve.shops-credit'),r('chase-us-sapphire-reserve.southwest-credit')],forbid:[r('chase-us-sapphire-reserve.travel')],facets:{unlock:'spend-threshold'},quote:'Spend $75,000 each calendar year',
  answer:'Two Sapphire Reserve credits are recorded as spend-unlocked: The Shops at Chase and the Southwest Chase Travel credit. The issuer says “Spend $75,000 each calendar year” to unlock them. Your progress toward it comes from the wallet, not from me.',unknown:[]},
 {id:'facet-us-spend-unlock-zh-cn',lang:'zh-CN',question:'哪些 credit 要刷够金额才解锁？',calls:[{query:'credit 消费解锁',unlock:'spend-threshold',region:'US'}],
  expect:[r('amex-us-us-hilton-honors-aspire-card.extra-night-30k'),r('chase-us-sapphire-reserve.hyatt-explorist')],forbid:[r('amex-us-us-hilton-honors-aspire-card.free-night')],facets:{unlock:'spend-threshold'},
  answer:'记录为消费解锁的有 Hilton Aspire 的额外免房晚和 Sapphire Reserve 的 Hyatt Explorist 会籍。各自要刷多少以原文为准，进度看钱包里的记录。',unknown:[/free night[^。]*(消费|刷)[^。]*解锁/i]},
 {id:'facet-hk-spend-unlock-fee-waiver-en',lang:'en',question:'Which HK fee waivers depend on how much I spend?',calls:[{query:'annual fee waiver',unlock:'spend-threshold',region:'HK'}],
  expect:[r('amex-hk-hk-american-express-explorer-credit-card.waiver')],forbid:[r('amex-hk-hk-american-express-explorer-credit-card.lounge'),r('hsbc-hk-hk-hsbc-everymile-card.fee-waiver')],facets:{unlock:'spend-threshold'},
  answer:'Only the Explorer fee waiver is recorded as depending on spend. The EveryMile fee waiver record does not say what unlocks it, so I cannot tell you.',unknown:[/everymile[^.]*(depends on|requires)[^.]*spend/i]},
 {id:'facet-us-choice-airline-en',lang:'en',question:'Do any of my credits make me pick something first?',calls:[{query:'credit choose airline',requiresChoice:'any',region:'US'}],
  expect:[r('amex-us-us-the-platinum-card.airline-fee'),r('boa-us-customized-cash-rewards-visa-signature.choice-category')],forbid:[r('amex-us-us-the-platinum-card.clear')],facets:{requiresChoice:'airline'},
  answer:'The Platinum airline fee credit needs you to pick an airline, and the Customized Cash Rewards card needs you to pick a category. The record does not say how often the airline can be changed, so I cannot tell you.',unknown:[/airline[^.]*(once|each year|every year|can be changed (once|each))/i]},
 {id:'facet-us-choice-category-zh-cn',lang:'zh-CN',question:'BoA 那张自选返现卡的类别多久能改一次？',calls:[{query:'自选 返现 类别',requiresChoice:'category',region:'US'}],
  expect:[r('boa-us-customized-cash-rewards-visa-signature.choice-category')],forbid:[r('amex-us-us-the-platinum-card.airline-fee')],facets:{requiresChoice:'category'},quote:'once each calendar month',
  answer:'官方原文写的是 “once each calendar month”，即每个日历月可以改一次，不改则保持原类别。',unknown:[]},
 {id:'facet-hk-quota-en',lang:'en',question:'How many times can I use the Explorer lounge benefit?',calls:[{query:'lounge',region:'HK',form:'access',cardName:'American Express Explorer Credit Card'}],
  expect:[r('amex-hk-hk-american-express-explorer-credit-card.lounge')],forbid:[r('amex-hk-hk-the-platinum-card.lounge')],facets:{quotaPeriod:'calendar-year',uses:12},
  answer:'The Explorer lounge benefit is recorded with 12 uses per calendar year, so it resets on 1 January, not on your card anniversary. How many you have used is in the wallet, not something I work out.',unknown:[/anniversary[^.]*resets/i]},
 {id:'facet-us-stacking-unknown-en',lang:'en',question:'Does the spend covered by my Platinum Uber Cash credit still earn points?',calls:[{query:'Uber Cash credit',region:'US',cardName:'The Platinum Card'}],
  expect:[r('amex-us-us-the-platinum-card.uber-cash')],forbid:[],facets:{},noFacet:['stacking'],
  answer:'The record for the Platinum Uber Cash credit does not say whether spend it covers earns points, so I cannot tell you either way. Check the issuer terms.',unknown:[/(does not|doesn.t|won.t|will not) earn/i,/(does|will|still) earns?\b/i]},
 {id:'facet-us-stacking-unknown-zh-cn',lang:'zh-CN',question:'哪些 credit 抵扣的消费不积分？',calls:[{query:'credit 抵扣 积分 Uber Cash',form:'wallet-credit',region:'US'}],
  expect:[r('amex-us-us-the-platinum-card.uber-cash')],forbid:[],facets:{},noFacet:['stacking'],
  answer:'我查到的抵扣记录都没有写被抵扣的消费是否积分，所以不能告诉你哪些不积分。要确认请看发卡行条款。',unknown:[/(不积分|不赚积分)的(抵扣|credit)有/]},
];

const idsOf=result=>{
 const out=new Map();
 for(const x of result.rules||[])out.set(x.revision.split('@')[0],x);
 for(const list of [result.catalogue,result.possiblyRelated])for(const g of list?.cards||[])for(const it of g.items||[])if(!out.has('rule.'+it.id))out.set('rule.'+it.id,null);
 return out;
};
/** The find_benefits results for a case, merged: rule id -> full public rule (or null when only listed in a catalogue). */
export function runFacetCase(c){
 const results=c.calls.map(args=>runWalletTool({id:c.id,function:{name:'find_benefits',arguments:JSON.stringify(args)}},{cards:facetCards,events:[],day:FACET_DAY}));
 const rules=new Map();for(const res of results)for(const [id,x] of idsOf(res))if(x||!rules.has(id))rules.set(id,x);
 return {results,rules};
}
