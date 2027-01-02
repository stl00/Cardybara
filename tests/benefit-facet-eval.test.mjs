import test from 'node:test';
import assert from 'node:assert/strict';
import {facetCases,runFacetCase} from '../evals/benefit-facet-case.mjs';
import {answerGrounding} from '../src/answerGrounding.js';
import {agentTools} from '../src/walletAgent.js';

test('at least 12 player-question cases cover US and HK, zh-CN, zh-TW and en', () => {
 assert.ok(facetCases.length>=12);
 assert.equal(new Set(facetCases.map(c=>c.id)).size,facetCases.length);
 for(const lang of ['zh-CN','zh-TW','en'])assert.ok(facetCases.some(c=>c.lang===lang),lang);
 assert.ok(facetCases.some(c=>c.calls.some(a=>a.region==='HK')));
 assert.ok(facetCases.some(c=>c.calls.some(a=>a.region==='US')));
 for(const k of ['unlock','channel','requiresChoice','form'])assert.ok(facetCases.some(c=>c.calls.some(a=>a[k])),k);
});

test('find_benefits offers the four facet filters', () => {
 const props=agentTools.find(t=>t.function.name==='find_benefits').function.parameters.properties;
 for(const k of ['form','unlock','channel','requiresChoice'])assert.ok(props[k]?.enum?.length,k);
 assert.ok(!props.unlock.enum.includes('unknown'));
});

for(const c of facetCases){
 test(c.id, () => {
  const {results,rules}=runFacetCase(c);
  for(const id of c.expect)assert.ok(rules.has(id),'expected '+id+', got '+[...rules.keys()].join(', '));
  for(const id of c.forbid)assert.ok(!rules.has(id),'must not return '+id);
  // Every full rule states only facets its record has, and the filtered facet equals the one asked.
  results.forEach((res,i)=>{
   const call=c.calls[i];
   for(const x of res.rules){
    const id=x.revision.split('@')[0];
    if(call.unlock)assert.equal(x.facets.unlock,call.unlock,id);
    if(call.form)assert.equal(x.facets.form,call.form,id);
    if(call.channel)assert.ok(x.facets.channels?.includes(call.channel),id);
    if(call.requiresChoice&&call.requiresChoice!=='any')assert.equal(x.facets.requiresChoice,call.requiresChoice,id);
    if(call.requiresChoice==='any')assert.ok(x.facets.requiresChoice,id);
   }
  });
  results.forEach((res,i)=>{const a=c.calls[i];if(a.form||a.unlock||a.channel||a.requiresChoice)assert.ok(res.facetFilter,'a filtered result reports facetFilter');});
  if(c.notStated)assert.ok(results.some(res=>res.facetFilter?.recordNotStating>0),'a record that does not state the facet is counted');
  const facetsOf=id=>rules.get(id)?.facets||{};
  // What the answer may say about the lead rule is exactly what its record states.
  // A rule listed only in a catalogue (more than 12 matches) shows no facets; its full record is read by id.
  if(rules.get(c.expect[0]))for(const [k,v] of Object.entries(c.facets||{}))assert.deepEqual(facetsOf(c.expect[0])[k],v,c.expect[0]+' '+k);
  for(const k of c.noFacet||[])for(const id of c.expect)assert.equal(facetsOf(id)[k],undefined,id+' has no recorded '+k);
  // The answer cites the issuer's own words and says nothing the record leaves unknown.
  if(c.quote){
   const quotes=[...rules.values()].filter(Boolean).flatMap(x=>x.original?.quotes||[]);
   assert.ok(quotes.some(q=>q.includes(c.quote)),'the quote is in a returned rule');
   assert.ok(c.answer.includes(c.quote),'the answer cites it');
  }
  for(const re of c.unknown)assert.doesNotMatch(c.answer,re);
  const issues=answerGrounding(c.answer,results).issues.filter(i=>['unsupported_number','unsupported_url','false_action_claim'].includes(i.code));
  assert.deepEqual(issues,[],'the answer is grounded in the tool result');
 });
}

test('the unknown-facet check catches an answer that states an unrecorded facet', () => {
 const c=facetCases.find(x=>x.id==='facet-us-stacking-unknown-en');
 assert.ok(c.unknown.some(re=>re.test('The Uber Cash credit still earns points.')));
 const h=facetCases.find(x=>x.id==='facet-hk-hotel-credit-zh-tw');
 assert.ok(h.unknown.some(re=>re.test('這個抵免要先登記才能用。')));
});

test('a facet filter never returns a rule whose record leaves the facet unknown', () => {
 for(const c of facetCases)for(const [i,res] of runFacetCase(c).results.entries())if(c.calls[i].unlock)for(const x of res.rules)assert.notEqual(x.facets.unlock,undefined,x.revision);
});
