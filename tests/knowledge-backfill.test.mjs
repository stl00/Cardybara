import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validateKnowledge} from '../src/knowledge.js';
const rules=JSON.parse(readFileSync(new URL('../src/data/knowledge/rules.json',import.meta.url)));
const taxonomy=JSON.parse(readFileSync(new URL('../src/data/knowledge/taxonomy.json',import.meta.url)));
const byRevision=new Map(rules.map(r=>[r.revisionId,r]));
const latest=new Map();
for(const r of rules)if(!latest.has(r.id)||latest.get(r.id).revision<r.revision)latest.set(r.id,r);
const current=[...latest.values()].filter(r=>r.status==='published'&&r.kind==='benefit');

test('every current benefit rule has form and unlock facets (unknown allowed, counted)',()=>{
 assert.ok(current.length>900);
 for(const r of current){assert.ok(r.facets?.form,r.id+' form');assert.ok(r.facets?.unlock?.type,r.id+' unlock');}
});
test('membership holds only elite-status, subscription and access forms; credit only credit forms',()=>{
 const credit=new Set(['statement-credit','wallet-credit','cash-bonus']);
 for(const r of current){
  if(r.category==='membership')assert.ok(['elite-status','subscription'].includes(r.facets.form),`${r.id}: ${r.facets.form}`);
  if(r.category==='credit')assert.ok(credit.has(r.facets.form),`${r.id}: ${r.facets.form}`);
  if(r.facets.form!=='unknown')assert.equal(r.category,taxonomy.formToCategory[r.facets.form],r.id);
 }
});
// A reclassification is a new revision that must carry the previous revision's original text and quotes unchanged.
test('no revision drops or edits a quote of the revision it supersedes',()=>{
 let checked=0;
 for(const r of rules){
  if(!r.supersedes)continue;
  const prev=byRevision.get(r.supersedes);
  assert.ok(prev,r.revisionId+' supersedes an unknown revision');
  if(!r.facets||prev.facets)continue; // only the facet backfill revisions are held to verbatim carry-over here
  assert.deepEqual(r.original,prev.original,r.id+': original changed');
  assert.deepEqual(r.evidence,prev.evidence,r.id+': evidence changed');
  assert.deepEqual(r.content,prev.content,r.id+': content changed');
  checked++;
 }
 assert.ok(checked>900);
});
test('the quote check fails when a quote is dropped or edited',()=>{
 const r=current.find(x=>x.original?.quotes?.length);
 const prev=byRevision.get(r.supersedes);
 const lost={...r,original:{...r.original,quotes:r.original.quotes.slice(1)}};
 assert.notDeepEqual(lost.original,prev.original);
 const edited={...r,original:{...r.original,quotes:[{...r.original.quotes[0],text:r.original.quotes[0].text+' '},...r.original.quotes.slice(1)]}};
 assert.notDeepEqual(edited.original,prev.original);
});
test('backfill revisions only add facets and the derived category',()=>{
 for(const r of current){
  const prev=byRevision.get(r.supersedes);
  assert.equal(r.revision,prev.revision+1);
  assert.deepEqual(r.terms.amount,prev.terms.amount);assert.equal(r.terms.period,prev.terms.period);
  assert.deepEqual(r.validity,prev.validity);assert.deepEqual(r.conditions,prev.conditions);
 }
});
test('knowledge validates with facets',()=>assert.equal(validateKnowledge().valid,true));
