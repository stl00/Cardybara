// Two levels for benefit results (#1529), like a table of contents and its chapters. A question such as "what hotel benefits
// do I have" has as many answers as the wallet has cards, so no fixed top-k fits it: past FULL_RULES matches, find_benefits
// returns every match as a short catalogue grouped by card, and the model reads the full text of the rules it needs by id.
import {ruleText} from './knowledge.js';
import {matchCardProduct} from './productCatalog.js';
/** Up to this many matches come back as full rules; more become the catalogue. */
export const FULL_RULES=12;
/** With a named card, this many best matches also come in full beside the catalogue: such a question is often about one benefit. */
export const NAMED_CARD_RULES=3;
/** Most characters the catalogue and the possibly related list may take together. */
export const CATALOGUE_CHARS=24000;
export const MAX_RULE_IDS=6;
const PREFIX='rule.';
export const catalogueId=rule=>rule.id.slice(PREFIX.length);
/** A rule id from what a model may copy: a catalogue id, a full id, or a full rule's revision string. */
export const ruleIdOf=raw=>{const id=raw.trim().split('@')[0];return id.startsWith(PREFIX)?id:PREFIX+id;};
// Only recorded conditions are listed. None recorded says nothing, which the note states.
function needsOf(rule){
 const unlock=rule.facets?.unlock,threshold=unlock?.type==='spend-threshold'?unlock.amount:null,needs=[];
 if(rule.terms.requiresEnrollment===true||unlock?.type==='enrollment'||rule.terms.coupon?.enrollment==='required')needs.push('enrollment');
 if(unlock?.type==='link-card'||rule.terms.coupon?.enrollment==='link-card')needs.push('link-card');
 if(unlock?.type==='spend-threshold')needs.push(threshold?`spend ${threshold}${unlock.currency?' '+unlock.currency:''}`:'spend-threshold');
 return needs;
}
// Cards in the order of their best match, each card's rules in ranked order. A rule several held cards share is listed under each.
function groupByCard(rules,cards){
 const groups=new Map();
 for(const rule of rules)for(const card of cards){
  if(!rule.productIds.includes(matchCardProduct(card).product?.id))continue;
  const key=JSON.stringify([card.name,card.region]);
  if(!groups.has(key))groups.set(key,{card:card.name,region:card.region,rules:new Set()});
  groups.get(key).rules.add(rule);
 }
 return [...groups.values()];
}
const RENDER={
 summaries:(group,language)=>({card:group.card,region:group.region,items:[...group.rules].map(rule=>{const text=ruleText(rule,language),needs=needsOf(rule);return {id:catalogueId(rule),title:text.title,summary:text.summary,...(needs.length?{needs}:{})};})}),
 titles:(group,language)=>({card:group.card,region:group.region,items:[...group.rules].map(rule=>{const needs=needsOf(rule);return {id:catalogueId(rule),title:ruleText(rule,language).title,...(needs.length?{needs}:{})};})}),
 counts:group=>({card:group.card,region:group.region,count:group.rules.size}),
};
const list=(groups,level,language)=>({level,cards:groups.map(g=>RENDER[level](g,language))});
// Most detail first. The possibly related list gives way before the matches do; every matching card stays at every step.
const STEPS=[['summaries','summaries'],['summaries','titles'],['summaries','counts'],['titles','counts'],['counts','counts'],['counts',null]];
/**
 * matches: every rule the search kept (null when they went back as full rules); related: wallet-wide matches outside the
 * chosen filter. Returns the result fields {catalogue?, possiblyRelated?}, within `budget` characters.
 */
export function benefitCatalogue({matches=null,related=[]},cards,{language='zh-CN',budget=CATALOGUE_CHARS}={}){
 const main=matches?groupByCard(matches,cards):null,other=groupByCard(related,cards);
 let out={};
 for(const [level,relatedLevel] of STEPS){
  out={...(main?{catalogue:{...list(main,level,language),cardCount:main.length}}:{}),...(other.length?{possiblyRelated:relatedLevel?list(other,relatedLevel,language):{level:'omitted',cardCount:other.length}}:{})};
  if(JSON.stringify(out).length<=budget)break;
 }
 return out;
}
