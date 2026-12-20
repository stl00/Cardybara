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
test('membership holds only elite-status, subscription and access forms; credit only statement-credit and wallet-credit',()=>{
 const credit=new Set(['statement-credit','wallet-credit']);
 // The derivation table itself must keep every other form out of credit and membership.
 for(const [form,cat] of Object.entries(taxonomy.formToCategory)){
  if(cat==='credit')assert.ok(credit.has(form),`${form} derives credit`);
  if(cat==='membership')assert.ok(['elite-status','subscription','access'].includes(form),`${form} derives membership`);
 }
 for(const r of current){
  if(r.category==='membership')assert.ok(['elite-status','subscription'].includes(r.facets.form),`${r.id}: ${r.facets.form}`);
  if(r.category==='credit')assert.ok(credit.has(r.facets.form),`${r.id}: ${r.facets.form}`);
  if(r.facets.form!=='unknown')assert.equal(r.category,taxonomy.formToCategory[r.facets.form],r.id);
 }
});
// A revision must carry every quote of the revision it supersedes, unchanged (same text and fields).
// Returns the quotes that were dropped or edited; empty means the quotes are preserved.
function quoteLosses(rev,prev){
 const kept=(rev.original?.quotes||[]).map(q=>JSON.stringify(q));
 return (prev.original?.quotes||[]).filter(q=>!kept.includes(JSON.stringify(q)));
}
// Earlier revisions already on main before the facet backfill (issuer page re-read, 2026-11-16 to 2026-12-08)
// re-worded or replaced a quote. Revisions are immutable, so they cannot be fixed; each is pinned here to the exact
// quotes it lost, so the list tolerates only those known losses. A new loss, an extra loss on a listed revision, a
// listed revision that carries facets or is dated on or after the backfill, all fail.
const BACKFILL_DATE='2026-12-20';
const REWORDED_BEFORE_BACKFILL=new Map([
 ['rule.amex-us-us-hilton-honors-aspire-card.flight@2026-12-18.3',['coupon-aspire-flight-20261029|However, the total amount of statement credits','coupon-aspire-flight-20261029|Eligible purchases do not include purchases of: charter flights']],
 ['rule.amex-us-us-hilton-honors-aspire-card.resort@2026-12-18.3',['coupon-aspire-resort-20261029|Basic Hilton Honors American Express Aspire Card Members can receive']],
 ['rule.amex-us-us-american-express-gold-card.trip-delay@2026-11-16.2',['card-amex-us-us-american-express-gold-card|Trip Delay Insurance']],
 ['rule.amex-us-us-american-express-gold-card.rental@2026-11-16.2',['card-amex-us-us-american-express-gold-card|Car Rental Loss and Damage Insurance']],
 ['rule.amex-us-us-the-platinum-card.rental@2026-12-02.2',['card-amex-us-us-the-platinum-card|Car Rental Loss and Damage Insurance']],
 ['rule.barclays-us-wyndham-rewards-earner-premier-card.meal-delivery@2026-12-04.2',['card-barclays-us-wyndham-rewards-earner-premier-card|up to $10 per month and $120 in the aggregate per calendar year.']],
 ['rule.barclays-us-jetblue-business-card.foreign-transaction-fee@2026-12-04.2',['ftf-barclays-us-jetblue-business-card|No foreign transaction fees on international purchases.']],
 ['rule.amex-us-us-american-express-gold-card.purchase-protection@2026-12-08.2',['card-amex-us-us-american-express-gold-card-benefits|Coverage Limits Apply']],
]);
// A pin is `sourceId|start of the lost quote text`.
const matchesPin=(q,pin)=>{const i=pin.indexOf('|');return q.sourceId===pin.slice(0,i)&&q.text.startsWith(pin.slice(i+1));};
test('no superseding revision drops or edits a quote of the revision it supersedes',()=>{
 let checked=0;
 for(const r of rules){
  if(!r.supersedes)continue;
  const prev=byRevision.get(r.supersedes);
  assert.ok(prev,r.revisionId+' supersedes an unknown revision');
  const lost=quoteLosses(r,prev);
  const pins=REWORDED_BEFORE_BACKFILL.get(r.revisionId);
  if(pins){
   assert.ok(r.revisionId.split('@')[1]<BACKFILL_DATE&&!r.facets,r.revisionId+' is not an earlier, pre-backfill revision');
   assert.equal(lost.length,pins.length,r.revisionId+': lost quotes differ from the pinned ones');
   for(const pin of pins)assert.ok(lost.some(q=>matchesPin(q,pin)),r.revisionId+': pinned loss not found: '+pin);
  }
  else assert.deepEqual(lost,[],r.revisionId+': quote dropped or edited');
  checked++;
 }
 assert.ok(checked>1000);
});
test('the pinned list of earlier quote losses stays closed',()=>{
 assert.equal(REWORDED_BEFORE_BACKFILL.size,8,'do not add revisions here; a new revision must carry every quote');
});
test('facet backfill revisions carry original, evidence and content verbatim',()=>{
 let checked=0;
 for(const r of rules){
  if(!r.supersedes)continue;
  const prev=byRevision.get(r.supersedes);
  if(!r.facets||prev.facets)continue;
  assert.deepEqual(r.original,prev.original,r.id+': original changed');
  assert.deepEqual(r.evidence,prev.evidence,r.id+': evidence changed');
  assert.deepEqual(r.content,prev.content,r.id+': content changed');
  checked++;
 }
 assert.ok(checked>900);
});
test('the quote check reports a dropped, edited or reworded quote on a real revision',()=>{
 const r=current.find(x=>x.original?.quotes?.length>1);
 const prev=byRevision.get(r.supersedes);
 assert.deepEqual(quoteLosses(r,prev),[],'the real revision is clean');
 const q=r.original.quotes;
 const dropped=quoteLosses({...r,original:{...r.original,quotes:q.slice(1)}},prev);
 assert.deepEqual(dropped,[q[0]]);
 const edited=quoteLosses({...r,original:{...r.original,quotes:[{...q[0],text:q[0].text+' '},...q.slice(1)]}},prev);
 assert.deepEqual(edited,[q[0]]);
 const noOriginal=quoteLosses({...r,original:undefined},prev);
 assert.deepEqual(noOriginal,q);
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
