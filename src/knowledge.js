// Public, deterministic knowledge API. No model, network, credentials or account storage.
import manifest from './data/knowledge/manifest.json' with {type:'json'};
import {validateDecisionFields} from './creditApplicability.js';
import taxonomy from './data/knowledge/taxonomy.json' with {type:'json'};
import entities from './data/knowledge/entities.json' with {type:'json'};
import sources from './data/knowledge/sources.json' with {type:'json'};
import storedRules from './data/knowledge/rules.json' with {type:'json'};
import {cardProducts} from './productCatalog.js';
import {validateCoupon} from './couponKnowledge.js';
import {validSwitch} from './feeDate.js';
import earningCategories from './data/earning-categories.json' with {type:'json'};
const copy=value=>structuredClone(value);
// A programme's transfer rule reaches every card the catalogue links to that programme.
const rules=storedRules.map(r=>r.terms?.appliesTo==='linked-products'?{...r,productIds:[...new Set([...r.productIds,...cardProducts.filter(p=>p.transferProgrammeId===r.terms.fromProgrammeId).map(p=>p.id)])]}:r);
export const knowledgeManifest=copy(manifest);
// #956: per product id, what reading the issuer's public page for protections found (outcome, checked date, ref).
export const protectionChecks=copy(manifest.protectionChecks||{});
export const knowledgeTaxonomy=copy(taxonomy);
export const knowledgeEntities=copy(entities);
const isDate=value=>typeof value==='string'&&/^20\d{2}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
function assertDate(value){if(!isDate(value))throw new TypeError('Expected a real YYYY-MM-DD date');}
export function assessKnowledgeRule(rule,{asOf=manifest.asOf}={}){
 assertDate(asOf);const v=rule.validity;
 const temporal=v.effectiveFrom&&asOf<v.effectiveFrom?'not-started':v.effectiveThrough&&asOf>v.effectiveThrough?'expired':v.effectiveFrom?'within-dated-validity':'start-unknown';
 return {asOf,temporal,enrollmentWindow:v.enrollBy?(asOf>v.enrollBy?'closed':'open'):'not-specified',reviewDue:asOf>rule.review.reviewAfter,checkedAt:rule.evidence.checkedAt,eligibility:'not-assessed',conditionsCoverage:rule.conditions.coverage};
}
// Bitemporal selection: what was known then, and what applied on the requested day.
export function resolveRuleRevisions(records,options={}){return selectRuleRevisions(records,options).map(copy);}
// The same selection without copying: the caller filters first and copies only what it returns (a copy of the whole
// corpus per query cost about a second each, and a full hosted dry run makes hundreds).
function selectRuleRevisions(records,{asOf=manifest.asOf,knownAt=asOf,includeInactive=false}={}){
 assertDate(asOf);assertDate(knownAt);if(knownAt>asOf)throw new TypeError('knownAt cannot be later than asOf');
 const groups=new Map();
 for(const rule of records){if(!['published','withdrawn'].includes(rule.status)||rule.evidence.checkedAt>knownAt)continue;(groups.get(rule.id)||groups.set(rule.id,[]).get(rule.id)).push(rule);}
 const selected=[];
 for(const rows of groups.values()){
  const started=rows.filter(r=>!r.validity.effectiveFrom||r.validity.effectiveFrom<=asOf);
  const pool=started.length?started:rows;
  const chosen=pool.toSorted((a,b)=>b.revision-a.revision)[0];
  // A withdrawn revision ends the rule from the day it was recorded; earlier knowledge still sees it.
  if(chosen.status==='withdrawn')continue;
  // Never resurrect an older, apparently perpetual rule after its replacement expired.
  if(includeInactive||!['not-started','expired'].includes(assessKnowledgeRule(chosen,{asOf}).temporal))selected.push(chosen);
 }
 return selected;
}
// The current selections of the built-in rules, which never change while the app runs. Only the last few are kept.
const selections=new Map();
function selectedRules(options){
 const key=[options.asOf,options.knownAt,options.includeInactive].join('|');
 if(!selections.has(key)){if(selections.size>=8)selections.delete(selections.keys().next().value);selections.set(key,selectRuleRevisions(rules,options));}
 return selections.get(key);
}
// Rule text has a language. `original` is written in the official source's language, with short verbatim quotes
// from the cited pages; `content` is the zh-CN text, a translation once `content.translatedFrom` is set.
export const ORIGINAL_LANGUAGES=['en-US','en-HK','en-CA','zh-HK','zh-TW','zh-CN'];
const QUOTE_MAX=320;
const script=lang=>/^en/.test(lang)?'en':/^zh-(?:HK|TW|Hant)/.test(lang)?'zh-Hant':/^zh/.test(lang)?'zh-Hans':lang;
// Hong Kong and Taiwan text share a script, so a zh-HK original serves a zh-TW reader as the same language.
export const sameLanguage=(a,b)=>!!a&&!!b&&script(a)===script(b);
/** The text to show a reader of `language`: the same language first, then zh-CN for any Chinese reader (another
 * script of the same language), then the original, then zh-CN. */
export function ruleText(rule,language='zh-CN'){
 const o=rule.original,zh={lang:'zh-CN',title:rule.content.title,summary:rule.content.summary,howToUse:rule.content.howToUse,translated:!!rule.content.translatedFrom};
 const pick=t=>({lang:t.lang,title:t.title,summary:t.summary,howToUse:t.howToUse,translated:!!t.translated});
 if(o&&sameLanguage(o.lang,language))return pick(o);
 const shown=Object.entries(rule.translations||{}).find(([lang])=>sameLanguage(lang,language));if(shown)return pick({...shown[1],lang:shown[0],translated:true});
 if(/^zh/.test(language)||!o)return pick(zh);
 return pick(o);
}
/** Category/scenario/programme are controlled IDs, not guesses extracted from prose. */
export function queryKnowledge({productId,kind,category,scenarioId,programmeId,issuer,country,requiresEnrollment,text='',asOf=manifest.asOf,knownAt=asOf,includeInactive=false}={}){
 assertDate(asOf);assertDate(knownAt);
 if(knownAt>asOf)throw new TypeError('knownAt cannot be later than asOf');
 for(const [value,list] of [[kind,taxonomy.ruleKinds],[category,taxonomy.categories.map(x=>x.id)],[scenarioId,taxonomy.scenarios.map(x=>x.id)],[programmeId,entities.programmes.map(x=>x.id)]])if(value&&!list.includes(value))throw new TypeError(`Unknown taxonomy/entity ID: ${value}`);
 if(productId&&!cardProducts.some(p=>p.id===productId))throw new TypeError(`Unknown product ID: ${productId}`);
 if(requiresEnrollment!==undefined&&typeof requiresEnrollment!=='boolean')throw new TypeError('requiresEnrollment must be boolean');
 const needle=String(text).normalize('NFKC').toLowerCase();
 const result=selectedRules({asOf,knownAt,includeInactive:!!includeInactive}).filter(r=>(!productId||r.productIds.includes(productId))&&(!kind||r.kind===kind)&&(!category||r.category===category)&&(!scenarioId||r.scenarioIds.includes(scenarioId))&&(!programmeId||r.programmeIds.includes(programmeId))&&(!issuer||r.market.issuer===issuer)&&(!country||r.market.country===country)&&(requiresEnrollment===undefined||r.terms.requiresEnrollment===requiresEnrollment)&&(!needle||[r.id,r.content.title,r.content.summary,...r.content.howToUse,...r.programmeIds.map(id=>entities.programmes.find(p=>p.id===id)?.name||'')].some(v=>v.toLowerCase().includes(needle)))).sort((a,b)=>a.id.localeCompare(b.id));
 return {snapshotId:manifest.snapshotId,asOf,knownAt,count:result.length,rules:result.map(r=>({...copy(r),assessment:assessKnowledgeRule(r,{asOf})}))};
}
export function getKnowledgeRule(id,options={}){return queryKnowledge({...options,includeInactive:true}).rules.find(r=>r.id===id)||null;}
export function ruleRevisions(id){return copy(rules.filter(r=>r.id===id).sort((a,b)=>a.revision-b.revision));}
export function knowledgeSources(ids){return copy(sources.filter(s=>ids.includes(s.id)));}
/** The sources behind these rules' latest revisions, once each. */
export function ruleSources(ids){
 const wanted=new Set(ids),latest=new Map();
 for(const r of rules)if(wanted.has(r.id)&&!(latest.get(r.id)?.revision>r.revision))latest.set(r.id,r);
 return knowledgeSources([...latest.values()].flatMap(r=>r.evidence.sourceIds));
}
/** The recorded source at this address, with its check date, or null. */
export function knowledgeSourceByUrl(url){return copy(sources.find(s=>s.url===url)||null);}
export function groupKnowledge(result,by='category'){
 if(!['category','scenario','programme','kind'].includes(by))throw new TypeError('Unsupported grouping');
 const groups={};for(const r of result.rules){const keys=by==='scenario'?r.scenarioIds:by==='programme'?r.programmeIds:[r[by]];for(const key of keys){(groups[key]??=[]).push(copy(r));}}
 return groups;
}
/** Missing context and unparsed conditions are explicit; this never authorizes an action. */
export function inspectRuleRequirements(id,context={},options={}){
 const rule=getKnowledgeRule(id,options);if(!rule)return null;
 const get=path=>path.split('.').reduce((o,k)=>o&&Object.hasOwn(o,k)?o[k]:undefined,context);
 const checks=rule.conditions.all.map(c=>{const value=get(c.field);return {...c,result:value===undefined||value===null?'unknown':c.op==='eq'?(value===c.value?'satisfied':'not-satisfied'):typeof value!=='number'||!Number.isFinite(value)?'unknown':value>=c.value?'satisfied':'not-satisfied'};});
 // Partial conditions, unknown personal state and historical spend timing forbid a positive eligibility claim.
 return {ruleId:rule.id,revisionId:rule.revisionId,checks,unparsedText:rule.conditions.unparsedText,result:checks.some(c=>c.result==='not-satisfied')?'requirements-not-met':'needs-verification',remainingQuestions:['是否满足原文中的全部适用条件？','个人登记、有效期及使用进度是否有银行证据？'],actionsAuthorized:false};
}
// Compatibility view for the existing wallet. Canonical facts live only in knowledge/*.json.
export function benefitProfileView({asOf=manifest.asOf}={}){
 const position=new Map();rules.forEach((r,i)=>{if(!position.has(r.revisionId))position.set(r.revisionId,i);});
 return (manifest.profileProductIds||manifest.pilotProductIds).map(productId=>{
  const rows=queryKnowledge({productId,includeInactive:true,asOf}).rules,meta=manifest.profileMetadata[productId],fee=role=>rows.find(r=>r.kind==='fee'&&r.terms.cardholderRole===role);
  return {productId,...copy(meta),fees:{currency:fee('primary')?.terms.currency||null,primaryAnnual:fee('primary')?.terms.amount??null,additionalAnnual:fee('additional')?.terms.amount??null,scope:'published-standard-fees-not-actual-account-charge',sourceIds:fee('primary')?.evidence.sourceIds||[]},
   earningRates:rows.filter(r=>r.kind==='earning-rate').map(r=>({label:r.terms.spendCategory,multiplier:r.terms.multiplier,...(r.terms.unit!=='points-per-USD'?{unit:r.terms.unit}:{}),...(productId!=='chase-us-sapphire-reserve'?{condition:r.content.summary}:{}),sourceIds:r.evidence.sourceIds})),
   benefits:rows.filter(r=>r.kind==='benefit').sort((a,b)=>position.get(a.revisionId)-position.get(b.revisionId)).map(r=>({id:r.id.split('.').at(-1),...copy(r.terms),title:r.content.title,condition:r.content.summary,sourceIds:r.evidence.sourceIds,checkedAt:r.evidence.checkedAt,accountState:'unverified',...(r.facets?{facets:copy(r.facets)}:{}),scenarioIds:[...r.scenarioIds],...(r.validity.effectiveFrom?{validFrom:r.validity.effectiveFrom}:{}),...(r.validity.effectiveThrough?{validThrough:r.validity.effectiveThrough}:{}),...(r.validity.enrollBy?{enrollBy:r.validity.enrollBy}:{}),...(r.validity.anniversarySwitch?{anniversarySwitch:{...r.validity.anniversarySwitch}}:{}),...(r.evidence.verification==='summary-only'?{verification:'summary-only'}:{}),knowledgeRuleId:r.id,revisionId:r.revisionId,howToUse:copy(r.content.howToUse),...(r.original?{original:{lang:r.original.lang,title:r.original.title,summary:r.original.summary,howToUse:copy(r.original.howToUse)}}:{}),...(r.translations?{translations:copy(r.translations)}:{})})),
   transferPartners:rows.filter(r=>r.kind==='transfer-relationship').map(r=>{const p=entities.programmes.find(p=>p.id===r.terms.toProgrammeId);return {category:p.kind,programme:p.name,relationship:r.terms.relationship,ratio:r.transferRate?.rate??null,ratioCondition:r.transferRate?.condition??null,ratesReviewed:!!r.transferRate,accountLinked:'unverified',sourceIds:r.evidence.sourceIds};})};
 });
}
export const benefitSourceView=Object.fromEntries(sources.map(s=>[s.id,copy(s)]));
export const hsbcRewardCashView={...copy(manifest.hsbcRewardCash),capabilities:queryKnowledge({kind:'channel-capability',includeInactive:true}).rules.map(r=>({feature:r.content.title,channel:r.terms.channel,finding:r.content.summary,sourceIds:r.evidence.sourceIds}))};
// What a protection benefit covers, held to its own quotes: a stated basis, payment requirement or exclusion must be
// in the official text, and anything the text does not say stays null rather than read as "no".
export const COVERAGE_TYPES=['rental-car','trip-cancellation','trip-delay','baggage-delay','lost-luggage','emergency-evacuation','roadside','purchase-protection','return-protection','extended-warranty','travel-insurance'];
export function validateCoverage(r){
 const c=r.terms.coverage,errors=[];if(!c||typeof c!=='object')return ['protection benefit needs terms.coverage'];
 const quotes=(r.original?.quotes||[]).map(q=>q.text.replace(/[\u2018\u2019]/g,"'")),said=re=>quotes.some(q=>re.test(q));
 if(Object.keys(c).some(k=>!['type','basis','basisScope','requiresCardPayment','exclusions'].includes(k)))errors.push('unknown field');
 if(!COVERAGE_TYPES.includes(c.type))errors.push('unknown type');
 if(![null,'primary','secondary'].includes(c.basis))errors.push('basis must be primary, secondary or null');
 else if(c.basis&&!said(new RegExp('\\b'+c.basis+'\\b','i')))errors.push('basis not stated in a quote');
 if(c.basisScope!==undefined&&(!c.basis||typeof c.basisScope!=='string'||!quotes.some(q=>q.includes(c.basisScope))))errors.push('basisScope must quote the source');
 if(![null,true].includes(c.requiresCardPayment))errors.push('requiresCardPayment must be true or null');
 else if(c.requiresCardPayment&&!said(/\b(?:charge|pay)\b[^.]*\bcard\b/i))errors.push('card payment requirement not stated in a quote');
 if(!Array.isArray(c.exclusions)||c.exclusions.some(e=>typeof e!=='string'||!quotes.some(q=>q.includes(e))))errors.push('exclusions must quote the source');
 return errors;
}
// A foreign transaction fee is a percent the issuer's own wording states; 0 only where it says there is none
// (or, in a Hong Kong fee table, that it is waived).
export function validateForeignTransactionFee(r){
 const {rate,amount,cardholderRole}=r.terms,errors=[],quotes=(r.original?.quotes||[]).map(q=>q.text);
 if(r.kind!=='fee'||r.category!=='fee')errors.push('must be a fee rule in category fee');
 if(cardholderRole!==undefined)errors.push('cardholderRole belongs to annual fees');
 if(amount!==null)errors.push('amount must be null');
 if(!(typeof rate==='number'&&Number.isFinite(rate)&&rate>=0&&rate<10))errors.push('rate must be a percent');
 else if(!quotes.some(q=>rate===0?/\bnone\b|\bno foreign transaction fee|foreign currency\b.*:\s*waived\b|\bforeign transaction fee:\s*0%/i.test(q):new RegExp('(?<![\\d.])'+String(rate).replace('.','\\.')+'%').test(q)))errors.push('rate not stated in a quote');
 return errors;
}
// Benefit facets (#1244): optional, closed enums from taxonomy.facets. category must equal the derived value of form.
export function validateFacets(r){
 const f=r.facets;if(f===undefined)return [];
 const errors=[],T=taxonomy.facets,isObj=v=>v&&typeof v==='object'&&!Array.isArray(v),inList=(v,list)=>list.includes(v);
 if(!isObj(f))return ['facets must be an object'];
 for(const k of Object.keys(f))if(!['form','unlock','scope','quota','stacking','requiresChoice','groupId','valueBasis'].includes(k))errors.push('unknown facet: '+k);
 if(f.form!==undefined){
  if(!inList(f.form,T.form))errors.push('unknown form: '+f.form);
  else if(f.form!=='unknown'&&r.category!==taxonomy.formToCategory[f.form])errors.push(`category ${r.category} does not match form ${f.form}`);
 }
 if(f.unlock!==undefined){
  const u=f.unlock;
  if(!isObj(u)||!inList(u.type,T.unlock))errors.push('unknown unlock type');
  else{
   if(u.amount!=null&&!(typeof u.amount==='number'&&u.amount>0))errors.push('unlock amount must be positive');
   if(u.type!=='spend-threshold'&&(u.amount!=null||u.currency!=null||u.window!=null&&u.type!=='enrollment'))errors.push('unlock amount, currency and window belong to spend-threshold (window also to enrollment)');
   if(u.window!=null&&(typeof u.window!=='string'||!u.window))errors.push('unlock window must be text');
   if(u.currency!=null&&!/^[A-Z]{3}$/.test(u.currency))errors.push('unlock currency must be ISO 4217');
  }
 }
 if(f.scope!==undefined){
  const s=f.scope;
  if(!isObj(s))errors.push('scope must be an object');
  else{
   for(const k of Object.keys(s))if(!['channels','merchants','basis','geography','cardholders','currencies','minSingleTransaction'].includes(k))errors.push('unknown scope key: '+k);
   if(s.channels!==undefined&&(!Array.isArray(s.channels)||s.channels.some(c=>!inList(c,T.scopeChannels))||new Set(s.channels).size!==s.channels.length))errors.push('unknown scope channel');
   if(s.merchants!==undefined&&(!Array.isArray(s.merchants)||s.merchants.some(m=>!Object.hasOwn(earningCategories.merchantGroups,m))))errors.push('unknown scope merchant');
   if(s.basis!==undefined&&!inList(s.basis,T.scopeBasis))errors.push('unknown scope basis');
   if(s.cardholders!==undefined&&!inList(s.cardholders,T.scopeCardholders))errors.push('unknown scope cardholders');
   if(s.currencies!==undefined&&(!Array.isArray(s.currencies)||!s.currencies.length||new Set(s.currencies).size!==s.currencies.length||s.currencies.some(c=>!/^[A-Z]{3}$/.test(c))))errors.push('scope currencies must be unique ISO 4217 codes');
   if(s.minSingleTransaction!==undefined){const m=s.minSingleTransaction;if(!isObj(m)||Object.keys(m).some(k=>!['amount','currency'].includes(k))||!(typeof m.amount==='number'&&m.amount>0)||!/^[A-Z]{3}$/.test(m.currency||''))errors.push('minSingleTransaction needs a positive amount and an ISO 4217 currency');}
   if(s.geography!==undefined){
    const g=s.geography;
    if(!isObj(g)||!inList(g.kind,T.scopeGeography))errors.push('unknown scope geography');
    else if(g.kind==='countries'){if(!Array.isArray(g.countries)||!g.countries.length||g.countries.some(c=>!/^[A-Z]{2}$/.test(c)))errors.push('geography countries must be ISO 3166 codes');}
    else if(g.countries!==undefined)errors.push('countries only with geography kind countries');
   }
  }
 }
 if(f.quota!==undefined){
  const q=f.quota;
  if(!isObj(q)||!Number.isInteger(q.uses)||q.uses<1||!inList(q.period,T.quotaPeriods))errors.push('quota needs positive integer uses and a known period');
 }
 if(f.stacking!==undefined){
  const s=f.stacking;
  if(!isObj(s)||Object.entries(s).some(([k,v])=>!['creditedSpendEarns','stacksWithMerchantOffers'].includes(k)||![true,false,null].includes(v)))errors.push('stacking values must be true, false or null');
 }
 if(f.groupId!==undefined&&(typeof f.groupId!=='string'||!f.groupId))errors.push('groupId must be a non-empty string');
 if(f.valueBasis!==undefined&&!inList(f.valueBasis,T.valueBasis))errors.push('unknown valueBasis: '+f.valueBasis);
 if(f.requiresChoice!==undefined){
  const c=f.requiresChoice;
  if(!isObj(c)||!inList(c.what,T.choiceWhat)||!inList(c.frequency,T.choiceFrequency))errors.push('unknown requiresChoice');
 }
 return errors;
}
// Bilt housing rewards (#1385): tiers that cover every ratio exactly once, a floor, an unlock rate and the election terms.
// Ratios are fractions (0.25 = 25%), money is in cents, so nothing here is a float comparison of dollars.
export function validateHousingTerms(r){
 const h=r.terms.housing,errors=[],isObj=v=>v&&typeof v==='object'&&!Array.isArray(v),posInt=v=>Number.isInteger(v)&&v>0,num=v=>typeof v==='number'&&Number.isFinite(v);
 if(!isObj(h))return ['housing must be an object'];
 const ho=h.housingOnly,fx=h.flexibleBiltCash;
 if(!isObj(ho)||!isObj(fx))return ['housing needs housingOnly and flexibleBiltCash'];
 const t=ho.tiers;
 if(!Array.isArray(t)||t.length<2)errors.push('tiers missing');
 else{
  t.forEach((x,i)=>{
   if(!isObj(x)||!num(x.minRatio)||x.minRatio<0||!num(x.pointsPerDollar)||x.pointsPerDollar<0||(x.maxRatio!==null&&!num(x.maxRatio)))errors.push(`tier ${i} malformed`);
  });
  if(!errors.length){
   if(t[0].minRatio!==0)errors.push('tiers must start at 0 (a gap below the first tier)');
   t.forEach((x,i)=>{
    if(i<t.length-1){
     if(x.maxRatio===null||x.maxRatio<=x.minRatio)errors.push(`tier ${i} is empty or open-ended before the last`);
     else if(t[i+1].minRatio<x.maxRatio)errors.push(`tiers ${i} and ${i+1} overlap`);
     else if(t[i+1].minRatio>x.maxRatio)errors.push(`gap between tiers ${i} and ${i+1}`);
    }else if(x.maxRatio!==null)errors.push('last tier must be open-ended');
    if(i>0&&x.pointsPerDollar<t[i-1].pointsPerDollar)errors.push(`tier ${i} pays less than the tier below`);
   });
  }
 }
 const fl=ho.floor;
 if(!isObj(fl)||!posInt(fl.points)||fl.per!=='billing-cycle'||fl.scope!=='account')errors.push('floor needs positive points per billing-cycle for the account');
 else if(Array.isArray(t)&&t.length&&fl.appliesBelowRatio!==t.find(x=>x.pointsPerDollar>0)?.minRatio)errors.push('floor must apply below the first paying tier');
 if(!isObj(ho.cap)||![ho.cap.monthlyPoints,ho.cap.annualPoints].every(v=>v===null||posInt(v)))errors.push('cap must be null or positive points');
 if(ho.everydayBiltCashRate!==0)errors.push('housing-only earns no Bilt Cash on everyday spend');
 if(!num(fx.everydayBiltCashRate)||fx.everydayBiltCashRate<=0||fx.everydayBiltCashRate>=1)errors.push('Bilt Cash rate must be a fraction');
 const u=fx.unlock,m=fx.minRedemption;
 if(!isObj(u)||!posInt(u.cashCents)||!posInt(u.points))errors.push('unlock rate needs positive whole cents and points');
 if(!isObj(m)||!posInt(m.cashCents)||!posInt(m.points))errors.push('minimum redemption needs positive whole cents and points');
 else if(isObj(u)&&posInt(u.cashCents)&&posInt(u.points)&&m.cashCents*u.points!==u.cashCents*m.points)errors.push('minimum redemption must be at the unlock rate');
 if(!num(fx.maxPointsPerDollarOfPayment)||fx.maxPointsPerDollarOfPayment<=0)errors.push('maximum points per dollar of payment must be positive');
 if(fx.tiers!==null)errors.push('flexible option has no tiers');
 if(!isObj(h.changingOption)||!posInt(h.changingOption.freeSwitchDays)||h.changingOption.afterwards!=='next-billing-cycle')errors.push('changingOption malformed');
 if(!isObj(h.from2027)||!isDate(h.from2027.tiersOnlyForOpenedOnOrAfter)||typeof h.from2027.exceptWithLegacyElection!=='boolean')errors.push('from2027 malformed');
 const le=h.legacyElection;
 if(!isObj(le)||le.onlyWhileOption!=='flexibleBiltCash'||le.keepsOption!=='flexibleBiltCash'||typeof le.keepsEarlierCredits!=='boolean'||!isObj(le.laterMoveToNewStructure))errors.push('legacyElection malformed');
 if(!isObj(h.definitions)||!h.definitions.everydaySpendExcludes||!h.definitions.cardAnniversaryDate)errors.push('definitions missing');
 return errors;
}
// #1218: welcome-bonus eligibility. `clock` says which date starts the lookback; `unknown` carries no number (never guessed).
export const BONUS_CLOCKS=taxonomy.bonusClocks;
/** zh-CN source text of each clock, a key in src/i18n/knowledge.json. */
export const BONUS_CLOCK_LABELS={lifetime:'终身一次','since-bonus':'自上次拿到红利起算','since-opened':'自开卡日起算','since-closed':'自销卡日起算','while-held':'持有期间不可再申请',unknown:'公开页面没有写明'};
function validateEligibility(r){
 const e=[],t=r.terms,isApp=r.kind==='application-rule';
 if(r.category!=='eligibility')e.push('category must be eligibility');
 if(r.kind==='bonus-eligibility'){
  if(!['card','family'].includes(t.scope?.type)||(t.scope.type==='family'&&!t.scope.familyId))e.push('scope must be one card or a named family');
  if(!BONUS_CLOCKS.includes(t.clock))e.push('unknown clock');
  else if(['since-bonus','since-opened','since-closed'].includes(t.clock)){if(!Number.isInteger(t.months)||t.months<1)e.push('clock needs whole months');}
  else if(t.months!==null)e.push('this clock carries no months');
  if(!Array.isArray(t.crossCard))e.push('crossCard must be a list');
  if(typeof t.alsoBlockedWhileHeld!=='boolean')e.push('alsoBlockedWhileHeld must be true or false');
  if(!r.productIds.length)e.push('needs products');
 }else if(isApp){
  if(!t.rule)e.push('application rule needs a name');
  for(const k of ['maxCards','windowMonths'])if(t[k]!==null&&!(Number.isInteger(t[k])&&t[k]>0))e.push(`${k} must be null or positive`);
 }
 // A number may only be stated when a quote supports it; an unknown rule states none.
 const quoted=(r.original?.quotes||[]).map(q=>q.text).join(' ');
 if(r.kind==='bonus-eligibility'&&t.clock==='unknown'&&t.months!==null)e.push('unknown clock states no months');
 if(r.kind==='bonus-eligibility'&&t.months!==null&&!quoted)e.push('months need a quote');
 if(r.kind==='bonus-eligibility'&&t.months===60&&!/five years/i.test(quoted)&&!/60 months/i.test(quoted))e.push('60 months not in quote');
 if(r.kind==='bonus-eligibility'&&t.months&&t.months!==60&&!quoted.includes(String(t.months)))e.push('months not in quote');
 if(r.status==='published'&&!r.evidence.sourceIds.length)e.push('needs a source');
 return e;
}
const SWITCH_PERIODS=new Set(['account-anniversary','calendar-year','calendar-half-year','calendar-quarter','calendar-month']);
export function validateKnowledge(records=rules){
 const errors=[],ids=new Map(),revIds=new Set(),sourceIds=new Set(sources.map(s=>s.id)),productIds=new Set(cardProducts.map(p=>p.id)),programmeIds=new Set(entities.programmes.map(p=>p.id));
 for(const r of records){
  const fail=m=>errors.push(`${r.revisionId}: ${m}`);
  if(revIds.has(r.revisionId))fail('duplicate revision ID');revIds.add(r.revisionId);
  if(!Number.isInteger(r.revision)||r.revision<1)fail('invalid revision');
  if(!r.id.startsWith('rule.')||!r.revisionId.startsWith(r.id+'@'))fail('unstable ID');
  (ids.get(r.id)||ids.set(r.id,[]).get(r.id)).push(r);
  if(!taxonomy.ruleKinds.includes(r.kind)||!taxonomy.categories.some(c=>c.id===r.category))fail('invalid kind/category');
  if(r.productIds.some(id=>!productIds.has(id))||r.programmeIds.some(id=>!programmeIds.has(id)))fail('dangling product/programme');
  if(r.scenarioIds.some(id=>!taxonomy.scenarios.some(s=>s.id===id)))fail('unknown scenario');
  if(!r.evidence.sourceIds.length||r.evidence.sourceIds.some(id=>!sourceIds.has(id)))fail('missing source');
  if(r.status==='published'&&!r.evidence.sourceIds.some(id=>sources.find(s=>s.id===id)?.authority==='official'))fail('published fact requires official source');
  if(!isDate(r.evidence.checkedAt)||!isDate(r.review.reviewAfter)||r.review.reviewAfter<r.evidence.checkedAt)fail('invalid review dates');
  for(const key of ['effectiveFrom','effectiveThrough','enrollBy'])if(r.validity[key]!==null&&!isDate(r.validity[key]))fail('invalid validity date');
  if(r.validity.effectiveFrom&&r.validity.effectiveThrough&&r.validity.effectiveFrom>r.validity.effectiveThrough)fail('reversed validity');
  // #1183: per-account change at the first card anniversary on or after a date. Only a credit cycle can carry it.
  if(r.validity.anniversarySwitch!==undefined){
   if(!validSwitch(r.validity.anniversarySwitch))fail('invalid anniversarySwitch');
   else if(r.kind!=='benefit'||!SWITCH_PERIODS.has(r.terms.period))fail('anniversarySwitch needs a benefit with a calendar or card-year cycle');
   else if(r.validity.anniversarySwitch.side==='after'&&r.terms.period!=='account-anniversary')fail('anniversarySwitch side after needs a card-year cycle');
  }
  // Fee periods are not credit cycles, so only a fee rule may use one.
  if(r.terms.period&&!taxonomy.periods.includes(r.terms.period)&&!(r.kind==='fee'&&taxonomy.feePeriods.includes(r.terms.period)))fail('unknown period');
  if(r.terms.period==='foreign-transaction')for(const error of validateForeignTransactionFee(r))fail('foreign transaction fee: '+error);
  if(r.kind==='earning-rate'&&!taxonomy.rateUnits.includes(r.terms.unit))fail('unknown earning unit');
  if(!r.content.title||!r.content.summary||!r.content.howToUse.length)fail('missing explanation');
  if(r.original){
   const o=r.original,text=v=>typeof v==='string'&&v.trim().length>0;
   if(!ORIGINAL_LANGUAGES.includes(o.lang))fail('original: unknown language');
   if(!text(o.title)||!text(o.summary)||!Array.isArray(o.howToUse)||!o.howToUse.length||!o.howToUse.every(text))fail('original: missing text');
   if(!Array.isArray(o.quotes)||!o.quotes.length)fail('original: needs a quote from the source');
   for(const q of o.quotes||[]){if(!r.evidence.sourceIds.includes(q.sourceId))fail('original: quote from a source the rule does not cite');if(!text(q.text)||q.text.length>QUOTE_MAX)fail('original: quotes are short key sentences');}
   if(r.content.translatedFrom!==o.lang)fail('original: zh-CN content must be marked as translated from the original');
  }else if(r.content.translatedFrom)fail('translated content without an original');
  for(const [lang,t] of Object.entries(r.translations||{}))if(!ORIGINAL_LANGUAGES.includes(lang)||sameLanguage(lang,r.original?.lang)||sameLanguage(lang,'zh-CN')||!t.title||!t.summary||!t.howToUse?.length)fail('invalid display translation');
  for(const error of validateDecisionFields(r))fail(error);
  for(const error of validateFacets(r))fail('facets: '+error);
  if(r.conditions.coverage!=='partial'||!r.conditions.unparsedText)fail('conditions must preserve unresolved text');
  for(const c of r.conditions.all)if(!taxonomy.conditionOps.includes(c.op)||!taxonomy.conditionFields.includes(c.field))fail('unsupported condition');
  if(r.personalState!=='not-in-public-knowledge')fail('personal state in public knowledge');
  if(r.kind==='transfer-relationship'&&r.status==='published'){
   const ratio=r.transferRate?.rate??null;
   if(r.terms.ratio!==null)fail('rates belong in transferRate until the assistant can tell cards apart');
   if(ratio!==null&&!(Number.isInteger(ratio?.from)&&Number.isInteger(ratio?.to)&&ratio.from>0&&ratio.to>0))fail('transfer rate must be null or positive whole numbers');
   if(r.terms.fromProgrammeId&&!r.programmeIds.includes(r.terms.fromProgrammeId))fail('transfer source programme not linked');
   if(!r.productIds.length)fail('transfer rule without products');
   for(const key of ['minimumPoints','incrementPoints','maximumPoints'])if(r.terms[key]!==undefined&&r.terms[key]!==null&&!(Number.isInteger(r.terms[key])&&r.terms[key]>0))fail(`invalid ${key}`);
  }
  if(r.status==='withdrawn'){const next=records.find(x=>x.id===r.terms.replacedByRuleId);if(!next||r.productIds.some(id=>!next.productIds.includes(id)))fail('withdrawn rule must name a replacement covering its cards');}
  if(r.kind==='bonus-eligibility'||r.kind==='application-rule'||r.category==='eligibility')for(const error of validateEligibility(r))fail('eligibility: '+error);
  if(r.kind==='benefit'&&r.category==='protection')for(const error of validateCoverage(r))fail('coverage: '+error);
  if(r.terms.housing!==undefined)for(const error of validateHousingTerms(r))fail('housing: '+error);
 if(r.terms.coupon){
   for(const error of validateCoupon(r.terms.coupon,r.terms,[...sourceIds]))fail('coupon: '+error);
   if(r.kind!=='benefit'||!isListedBenefit(r))fail('coupon outside benefit credit/promo');
   if(r.terms.coupon.review?.checkedAt!==r.evidence.checkedAt||(!Array.isArray(r.terms.coupon.review?.sourceIds)||r.terms.coupon.review.sourceIds.some(id=>!r.evidence.sourceIds.includes(id))))fail('coupon evidence mismatch');
  }
 }
 for(const p of cardProducts)if(p.transferProgrammeId){const market=records.find(r=>r.kind==='transfer-relationship'&&r.status==='published'&&r.terms.fromProgrammeId===p.transferProgrammeId)?.market;if(!programmeIds.has(p.transferProgrammeId))errors.push(`${p.id}: unknown transfer programme`);else if(market&&(market.issuer!==p.bank||market.country!==p.region))errors.push(`${p.id}: transfer programme from another issuer or market`);}
 for(const [id,rows] of ids){if(id.endsWith('.housing-points')&&!rows.toSorted((a,b)=>b.revision-a.revision)[0].terms.housing)errors.push(`${id}: latest revision has no housing terms`);rows.sort((a,b)=>a.revision-b.revision);for(let i=0;i<rows.length;i++){if(i===0&&rows[i].supersedes!==null)errors.push(`${id}: missing root revision`);if(i>0&&(rows[i].revision<=rows[i-1].revision||rows[i].supersedes!==rows[i-1].revisionId||rows[i].evidence.checkedAt<rows[i-1].evidence.checkedAt))errors.push(`${id}: broken revision chain`);}}
 return {valid:errors.length===0,errors,rules:records.length,uniqueRules:ids.size,programmes:entities.programmes.length,sources:sources.length};
}
// Which benefit rules are money or counted uses the wallet tracks, decided by value form, not by category (#1246).
// Accepts a raw rule (amount under terms) or a profile benefit (terms spread onto it).
const MONEY_FORMS=new Set(['statement-credit','wallet-credit','checkout-discount']);
// A discount or voucher with a published dollar figure was already tracked with that figure, and stays tracked.
const PRICED_FORMS=new Set(['percent-discount','certificate']);
const PERK_CATEGORIES=['credit','promo'];
const termsOf=rule=>rule.terms||rule;
const hasAmount=rule=>{const t=termsOf(rule);return t.amount>0||!!t.monthlyAmounts?.some(n=>n>0);};
const isPerkCategory=rule=>PERK_CATEGORIES.includes(rule.category);
export function isTrackableCredit(rule){
 const facets=rule?.facets,form=facets?.form;
 if(facets?.quota)return true;
 if(!form||form==='unknown')return !!rule&&isPerkCategory(rule); // not classified: as before facets
 return MONEY_FORMS.has(form)||PRICED_FORMS.has(form)&&isPerkCategory(rule)&&hasAmount(rule);
}
/** Trackable, or a perk the credit list has always shown to read (discounts, vouchers without a figure). */
export const isListedBenefit=rule=>isTrackableCredit(rule)||isPerkCategory(rule);
/** Number of uses for a benefit counted in uses with no dollar figure, else null. */
export const countQuota=rule=>rule.facets?.quota&&!hasAmount(rule)?rule.facets.quota.uses:null;
/**
 * Which screen a benefit rule belongs on (#1368), decided in one place: 'checklist' (a cycle, four-year, promotion or fixed window,
 * count quota or single grant: the user marks it), 'perk' (a standing right read, never marked: per stay, per trip, ongoing, or
 * an elite status, subscription, access, service, protection or uncapped discount) or null (earning, fee and account-feature rules).
 * A count quota always makes it a checklist item. Accepts a raw rule or a profile benefit.
 */
const NOT_BENEFIT_FORMS=new Set(['earning-boost','fee-waiver','fee-refund','account-feature']);
const NOT_BENEFIT_CATEGORIES=new Set(['earning','fee','channel','eligibility']);
const PERK_FORMS=new Set(['elite-status','subscription','access','service','protection']);
const PERK_CATEGORIES_NO_FORM=new Set(['membership','lounge','hotel-service','protection']);
const STANDING_PERIODS=new Set(['per-stay','per-trip','ongoing']);
export function benefitView(rule){
 const form=rule?.facets?.form,category=rule?.category,period=termsOf(rule).period;
 if(NOT_BENEFIT_FORMS.has(form)||NOT_BENEFIT_CATEGORIES.has(category))return null;
 if(countQuota(rule)!=null)return 'checklist';
 if(STANDING_PERIODS.has(period))return 'perk';
 if(PERK_FORMS.has(form)||(form==='percent-discount'||form==='redemption-discount')&&!hasAmount(rule))return 'perk';
 if((!form||form==='unknown')&&PERK_CATEGORIES_NO_FORM.has(category)&&!hasAmount(rule))return 'perk';
 return isListedBenefit(rule)||hasAmount(rule)?'checklist':null;
}
export const isSpendUnlock=rule=>rule.facets?.unlock?.type==='spend-threshold'&&isTrackableCredit(rule);
/** What a credit row says about the rule besides its amount. Only what the data states; unknown is left out. */
export function facetFields(rule){
 const t=termsOf(rule),facets=rule.facets||{},unlock=facets.unlock,uses=countQuota(rule);
 return {
  ...(facets.form&&facets.form!=='unknown'?{form:facets.form}:{}),
  ...(unlock?.type&&unlock.type!=='unknown'?{unlock:unlock.type}:{}),
  ...(isSpendUnlock(rule)?{spendUnlock:{amount:unlock.amount??t.spendThreshold??null,currency:unlock.currency||t.currency||null,window:unlock.window||null}}:{}),
  ...(facets.scope?.channels?.length?{channels:[...facets.scope.channels]}:{}),
  ...(t.coupon?.minimumNights?{minimumNights:t.coupon.minimumNights}:{}),
  ...(uses?{uses}:{}),
  ...(facets.requiresChoice&&facets.requiresChoice.what?{requiresChoice:{...facets.requiresChoice}}:{}),
  ...(facets.valueBasis?{valueBasis:facets.valueBasis}:{}),
  scenario:rule.scenarioIds?.[0]||null
 };
}
