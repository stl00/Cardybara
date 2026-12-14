// Regression for stl00/Cardybara#447: the Amex US business cards carry the protections their public americanexpress.com
// application terms pages named on 2026-12-14, each quoted from that page, with no limit because the page states none.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=f=>JSON.parse(readFileSync(new URL('../src/data/knowledge/'+f,import.meta.url),'utf8'));
const rules=read('rules.json'),sources=read('sources.json'),manifest=read('manifest.json');
const latest=new Map();for(const r of rules)if(!latest.has(r.id)||latest.get(r.id).revision<r.revision)latest.set(r.id,r);
const THREE=['rental','purchase-protection','extended-warranty'],FOUR=['lost-luggage',...THREE];
const EXPECTED={
 'business-platinum-card':['trip-cancel','trip-delay','lost-luggage','purchase-protection','extended-warranty'],
 'business-gold-card':['trip-delay',...FOUR],
 'blue-business-plus-credit-card':THREE,
 'blue-business-cash-card':THREE,
 'business-green-rewards-card':FOUR,
 'graphite-business-cash-unlimited-card':[...THREE,'return-protection'],
 'hilton-honors-business-card':FOUR,
 'marriott-bonvoy-business-card':FOUR,
};
test('each business card records exactly what its terms page names, cited to that page',()=>{
 for(const [card,keys] of Object.entries(EXPECTED)){
  const pid='amex-us-us-'+card,sid=`card-${pid}-protection-terms`,src=sources.find(s=>s.id===sid);
  assert.ok(src,pid+' source');assert.equal(src.authority,'official');assert.equal(src.checkedAt,'2026-12-14');
  assert.match(src.url,/^https:\/\/www\.americanexpress\.com\/(us|en-us)\/credit-cards\/.*terms\//);
  const cited=[...latest.values()].filter(r=>r.status==='published'&&r.evidence.sourceIds.includes(sid));
  assert.deepEqual(cited.map(r=>r.id).sort(),keys.map(k=>`rule.${pid}.${k}`).sort(),pid);
  for(const r of cited){
   assert.equal(r.category,'protection');assert.equal(r.evidence.verification,'official-summary');
   assert.equal(r.evidence.fullTermsReviewed,false);assert.equal(r.terms.amount,null);
   assert.equal(r.terms.coverage.requiresCardPayment,null);
   // Only the two New Hampshire Insurance trip benefits are stated to be secondary.
   assert.equal(r.terms.coverage.basis,/\.trip-(delay|cancel)$/.test(r.id)?'secondary':null,r.id);
   assert.ok(r.original.quotes.length>0&&r.original.quotes.every(q=>q.sourceId===sid));
  }
  assert.equal(manifest.protectionChecks[pid],undefined,pid);
 }
});
test('cell phone protection stays with #323 and personal Green stays unknown',()=>{
 for(const card of Object.keys(EXPECTED))assert.equal(latest.get(`rule.amex-us-us-${card}.cell-phone`),undefined);
 assert.deepEqual(manifest.protectionChecks['amex-us-us-green-card'],{outcome:'not-readable-signed-out',checked:'2026-12-14',ref:'#447'});
});
