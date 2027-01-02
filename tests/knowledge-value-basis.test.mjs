// stl00/Cardybara#1248: every credit says how restricted its value is (a description, never a dollar valuation).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validateFacets,ruleRevisions} from '../src/knowledge.js';
const read=p=>JSON.parse(readFileSync(new URL(p,import.meta.url),'utf8'));
const taxonomy=read('../src/data/knowledge/taxonomy.json'),schema=read('../docs/knowledge/rule.schema.json'),all=read('../src/data/knowledge/rules.json');
const latest=new Map();for(const r of all)if(!latest.has(r.id)||latest.get(r.id).revision<r.revision)latest.set(r.id,r);
const current=[...latest.values()].filter(r=>r.status==='published');
const needs=r=>r.category==='credit'||r.category==='promo'&&['bogo','certificate','checkout-discount','cash-bonus'].includes(r.facets?.form);
test('valueBasis enum stays in step between taxonomy and schema',()=>{
 assert.deepEqual(schema.properties.facets.properties.valueBasis.enum,taxonomy.facets.valueBasis);
 assert.deepEqual(taxonomy.facets.valueBasis,['cash-like','broad-category','single-merchant','portal-priced','variable']);
});
test('every current credit, certificate, BOGO, checkout discount and cash bonus has a valueBasis',()=>{
 const missing=current.filter(r=>needs(r)&&!r.facets?.valueBasis).map(r=>r.id);
 assert.deepEqual(missing,[]);
 assert.ok(current.filter(r=>r.facets?.valueBasis).length>=200);
});
test('an unknown valueBasis is rejected, a known one passes',()=>{
 const base=structuredClone(ruleRevisions('rule.amex-us-us-american-express-gold-card.dining').at(-1));
 assert.deepEqual(validateFacets(base),[]);
 assert.ok(validateFacets({...base,facets:{...base.facets,valueBasis:'worth-a-lot'}}).length>0);
});
test('sample classes match what the issuer text restricts (synthetic expectations)',()=>{
 const basis=id=>latest.get('rule.'+id).facets.valueBasis;
 assert.equal(basis('amex-us-us-morgan-stanley-platinum-card.oura'),'single-merchant');
 assert.equal(basis('amex-us-us-the-platinum-card.hotel-credit'),'portal-priced');
 assert.equal(basis('chase-us-sapphire-reserve.travel'),'broad-category');
 assert.equal(basis('amex-us-us-graphite-business-cash-unlimited-card.one-ap'),'cash-like');
 assert.equal(basis('chase-us-world-of-hyatt-credit-card.anniversary-free-night'),'variable');
 for(const r of current)if(r.facets?.form==='certificate'&&r.category==='promo')assert.equal(r.facets.valueBasis,'variable',r.id);
});
test('Platinum Uber Cash schedule sums to the stated total with the December bonus',()=>{
 const m=latest.get('rule.amex-us-us-the-platinum-card.uber-cash').terms.monthlyAmounts;
 assert.equal(m.length,12);assert.equal(m[11],35);assert.equal(m.reduce((a,b)=>a+b,0),200);
});
// #1248: a credit that depends on the user's pick says so; the wallet never guesses the pick.
test('credits that depend on a pick carry requiresChoice (synthetic expectations)',()=>{
 for(const id of ['citi-us-citi-strata-elite-card.splurge','citi-us-citi-aadvantage-globe-card.brand-credit'])assert.deepEqual(latest.get('rule.'+id).facets.requiresChoice,{what:'merchant',frequency:'unknown'},id);
 for(const id of ['amex-us-us-the-platinum-card.airline-fee','amex-us-us-business-platinum-card.airline-fee','amex-us-us-morgan-stanley-platinum-card.airline-fee'])assert.equal(latest.get('rule.'+id).facets.requiresChoice.what,'airline',id);
 for(const r of current)if(r.facets?.requiresChoice)assert.deepEqual(validateFacets(r),[],r.id);
});
