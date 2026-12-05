// Regression for stl00/Cardybara#447 (part): the three Delta SkyMiles business cards carry the protections their public
// americanexpress.com "explore benefits" pages stated on 2026-12-05, each quoted from that official page, summary-level only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=f=>JSON.parse(readFileSync(new URL('../src/data/knowledge/'+f,import.meta.url),'utf8'));
const rules=read('rules.json'),sources=read('sources.json');
const latest=new Map();for(const r of rules)if(!latest.has(r.id)||latest.get(r.id).revision<r.revision)latest.set(r.id,r);
const EXPECTED={
 'amex-us-us-delta-skymiles-gold-business-card':['purchase-protection','extended-warranty','rental','lost-luggage'],
 'amex-us-us-delta-skymiles-platinum-business-card':['purchase-protection','extended-warranty','rental','lost-luggage','trip-delay'],
 'amex-us-us-delta-skymiles-reserve-business-card':['purchase-protection','extended-warranty','rental','lost-luggage','trip-cancel','trip-delay','return-protection'],
};
const get=(pid,key)=>latest.get(`rule.${pid}.${key}`);
test('each Delta business card has the protections its benefits page states, cited to that page',()=>{
 for(const [pid,keys] of Object.entries(EXPECTED)){
  const src=sources.find(s=>s.id===`card-${pid}-benefits`);
  assert.ok(src,pid+' source');
  assert.match(src.url,/^https:\/\/www\.americanexpress\.com\/en-us\/account\/get-started\/delta\w+business\/explore-benefits$/);
  assert.equal(src.authority,'official');assert.equal(src.checkedAt,'2026-12-05');
  for(const key of keys){
   const r=get(pid,key);assert.ok(r,`${pid}.${key}`);
   assert.equal(r.status,'published');assert.equal(r.category,'protection');
   assert.deepEqual(r.evidence.sourceIds,[src.id]);assert.equal(r.evidence.checkedAt,'2026-12-05');
   assert.equal(r.evidence.verification,'official-summary');assert.equal(r.evidence.fullTermsReviewed,false);
   assert.equal(r.terms.amount,null);
   assert.ok(r.original.quotes.length>0&&r.original.quotes.every(q=>q.sourceId===src.id));
  }
 }
});
test('limits differ by card as the pages state',()=>{
 const g='amex-us-us-delta-skymiles-gold-business-card',p='amex-us-us-delta-skymiles-platinum-business-card',v='amex-us-us-delta-skymiles-reserve-business-card';
 const quotes=r=>r.original.quotes.map(q=>q.text).join(' | ');
 assert.match(quotes(get(g,'purchase-protection')),/Up to \$1,000 per Covered Purchase/);
 assert.match(quotes(get(v,'purchase-protection')),/Up to \$10,000 per Covered Purchase/);
 assert.match(quotes(get(p,'trip-delay')),/more than 12 hours/);
 assert.match(quotes(get(v,'trip-delay')),/more than 6 hours/);
 for(const pid of [g,p,v])assert.equal(get(pid,'rental').terms.coverage.basis,'secondary');
});
test('cards not readable on 2026-12-05 stay unknown and cell phone protection is left to #323',()=>{
 for(const pid of Object.keys(EXPECTED))assert.equal(get(pid,'cell-phone'),undefined);
 for(const pid of ['amex-us-us-business-gold-card','amex-us-us-blue-business-plus-credit-card','amex-us-us-hilton-honors-business-card','amex-us-us-marriott-bonvoy-business-card'])
  assert.equal([...latest.values()].some(r=>r.status==='published'&&r.category==='protection'&&r.productIds.includes(pid)),false,pid);
});
