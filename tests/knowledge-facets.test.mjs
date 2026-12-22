import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validateKnowledge,validateFacets,ruleRevisions} from '../src/knowledge.js';
const taxonomy=JSON.parse(readFileSync(new URL('../src/data/knowledge/taxonomy.json',import.meta.url)));
const schema=JSON.parse(readFileSync(new URL('../docs/knowledge/rule.schema.json',import.meta.url)));
const {facets:_backfilled,...base}=ruleRevisions('rule.amex-us-us-american-express-gold-card.dining').at(-1);
const withFacets=facets=>structuredClone({...base,facets});
const gold={form:'statement-credit',unlock:{type:'enrollment'},scope:{channels:['direct'],basis:'merchant-name',geography:{kind:'countries',countries:['US']},cardholders:'all-cards-share-cap'},quota:{uses:12,period:'calendar-month'},stacking:{creditedSpendEarns:null,stacksWithMerchantOffers:null},requiresChoice:{what:'unknown',frequency:'unknown'}};
test('every form derives exactly one existing category',()=>{
 const forms=taxonomy.facets.form.filter(f=>f!=='unknown'),ids=new Set(taxonomy.categories.map(c=>c.id));
 assert.deepEqual(Object.keys(taxonomy.formToCategory).sort(),[...forms].sort());
 for(const f of forms)assert.ok(ids.has(taxonomy.formToCategory[f]),f);
 assert.ok(taxonomy.facets.form.includes('unknown'));
});
test('schema enums stay in step with the taxonomy',()=>{
 const f=schema.properties.facets.properties,e=x=>x.enum;
 assert.deepEqual(e(f.form),taxonomy.facets.form);
 assert.deepEqual(e(f.unlock.properties.type),taxonomy.facets.unlock);
 assert.deepEqual(e(f.scope.properties.channels.items),taxonomy.facets.scopeChannels);
 assert.deepEqual(e(f.scope.properties.basis),taxonomy.facets.scopeBasis);
 assert.deepEqual(e(f.scope.properties.geography.properties.kind),taxonomy.facets.scopeGeography);
 assert.deepEqual(e(f.scope.properties.cardholders),taxonomy.facets.scopeCardholders);
 assert.deepEqual(f.quota.properties.period.enum,taxonomy.facets.quotaPeriods);
 assert.deepEqual(e(f.requiresChoice.properties.what),taxonomy.facets.choiceWhat);
 assert.deepEqual(e(f.requiresChoice.properties.frequency),taxonomy.facets.choiceFrequency);
 assert.ok(!schema.required.includes('facets'),'facets stay optional until backfill');
});
test('missing facets are allowed; a complete facet block validates',()=>{
 assert.equal(base.facets,undefined);
 assert.deepEqual(validateFacets(base),[]);
 assert.deepEqual(validateFacets(withFacets(gold)),[]);
 assert.equal(validateKnowledge([withFacets(gold)]).errors.filter(e=>e.includes('facets')).length,0);
});
test('unknown enum values and inconsistent facets are rejected',()=>{
 const bad=(patch)=>validateFacets(withFacets({...gold,...patch}));
 for(const patch of [{form:'voucher'},{unlock:{type:'magic'}},{scope:{channels:['nowhere']}},{scope:{merchants:['no-such-merchant']}},{scope:{basis:'vibes'}},{scope:{geography:{kind:'moon'}}},{scope:{cardholders:'everyone'}},{quota:{uses:0,period:'calendar-month'}},{quota:{uses:1,period:'sometimes'}},{stacking:{creditedSpendEarns:'yes'}},{requiresChoice:{what:'colour',frequency:'once'}},{extra:1}])assert.ok(bad(patch).length>0,JSON.stringify(patch));
 assert.ok(bad({form:'access'}).some(e=>e.includes('does not match')),'category must follow form');
 assert.ok(bad({unlock:{type:'automatic',amount:5}}).length>0,'amount only with spend-threshold');
 assert.ok(validateKnowledge([withFacets({...gold,form:'voucher'})]).errors.some(e=>e.includes('facets')));
 assert.deepEqual(bad({form:'unknown',unlock:{type:'unknown'}}),[]);
 assert.deepEqual(bad({unlock:{type:'spend-threshold',amount:5000,currency:'USD',window:'calendar-year'}}),[]);
 assert.deepEqual(bad({scope:{merchants:['delta']}}),[]);
});
