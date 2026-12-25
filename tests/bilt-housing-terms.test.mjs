// #1385: Bilt housing rewards as structured terms. Everything is read through what the app resolves (queryKnowledge at
// manifest.asOf), not rules.json, so a revision the app ignores (#1376) fails here. Synthetic cards only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {queryKnowledge,validateKnowledge,validateHousingTerms,knowledgeManifest,ruleText} from '../src/knowledge.js';
import rules from '../src/data/knowledge/rules.json' with {type:'json'};
import {searchBenefitKnowledge} from '../src/benefitSearch.js';
import {cardProducts} from '../src/productCatalog.js';

const IDS=['bilt-us-bilt-blue-card','bilt-us-bilt-obsidian-card','bilt-us-bilt-palladium-card'];
const resolved=id=>queryKnowledge({productId:id}).rules.find(r=>r.id===`rule.${id}.housing-points`);
const card=productId=>{const p=cardProducts.find(x=>x.id===productId);return {id:productId,productId,name:p.name,bank:p.bank,region:p.region,currency:'USD'};};
const clone=r=>structuredClone(r);
const mutate=(fn)=>{const r=clone(resolved(IDS[0]));fn(r.terms.housing);return validateHousingTerms(r);};

for(const id of IDS)test(`${id}: the resolved rule carries the housing terms as data`,()=>{
 const r=resolved(id),h=r.terms.housing;
 assert.equal(r.revision,3);assert.ok(r.evidence.checkedAt<=knowledgeManifest.asOf);
 assert.deepEqual(h.housingOnly.tiers.map(t=>[t.minRatio,t.maxRatio,t.pointsPerDollar]),[[0,0.25,0],[0.25,0.5,0.5],[0.5,0.75,0.75],[0.75,1,1],[1,null,1.25]]);
 assert.deepEqual(h.housingOnly.floor,{points:250,per:'billing-cycle',scope:'account',appliesBelowRatio:0.25});
 assert.equal(h.housingOnly.isDefault,true);assert.equal(h.housingOnly.everydayBiltCashRate,0);
 assert.deepEqual(h.housingOnly.cap,{monthlyPoints:null,annualPoints:null,stated:'no-cap'});
 assert.equal(h.flexibleBiltCash.everydayBiltCashRate,0.04);
 assert.deepEqual(h.flexibleBiltCash.unlock,{cashCents:300,points:100});
 assert.equal(h.flexibleBiltCash.maxPointsPerDollarOfPayment,1);
 assert.deepEqual(h.flexibleBiltCash.minRedemption,{cashCents:3,points:1});
 assert.equal(h.flexibleBiltCash.tiers,null);
 assert.equal(h.changingOption.freeSwitchDays,7);assert.equal(h.changingOption.afterwards,'next-billing-cycle');
 assert.equal(h.from2027.tiersOnlyForOpenedOnOrAfter,'2027-01-01');assert.equal(h.from2027.exceptWithLegacyElection,true);
 const le=h.legacyElection;
 assert.equal(le.onlyWhileOption,'flexibleBiltCash');assert.equal(le.keepsOption,'flexibleBiltCash');assert.equal(le.keepsEarlierCredits,true);
 assert.equal(le.laterMoveToNewStructure.permanent,true);
 assert.equal(h.definitions.everydaySpendExcludes,'bilt-housing-payments');
 // issuer quotes are stored and cite the terms page
 const q=r.original.quotes.filter(x=>x.sourceId===`card-${id}-terms`).map(x=>x.text).join(' ');
 for(const re of [/250 Bilt Points/,/\$3 of Bilt Cash redeemed unlocks 100/,/Legacy Election/,/Card Anniversary Date|one year anniversary/])assert.match(q,re);
 assert.ok(r.original.quotes.every(x=>x.text.length<=320));
});

test('the knowledge base validates, and the validator rejects broken housing terms',()=>{
 assert.deepEqual(validateKnowledge().errors,[]);
 assert.deepEqual(mutate(()=>{}),[]);
 assert.match(mutate(h=>{h.housingOnly.tiers[2].minRatio=0.4;}).join(),/overlap/);
 assert.match(mutate(h=>{h.housingOnly.tiers[2].minRatio=0.6;}).join(),/gap between tiers 1 and 2/);
 assert.match(mutate(h=>{h.housingOnly.tiers.shift();}).join(),/start at 0/);
 assert.match(mutate(h=>{h.housingOnly.tiers[4].maxRatio=2;}).join(),/open-ended/);
 assert.match(mutate(h=>{h.housingOnly.tiers[1].maxRatio=null;}).join(),/open-ended before the last/);
 assert.match(mutate(h=>{h.housingOnly.tiers.pop();h.housingOnly.tiers[3].maxRatio=1;}).join(),/open-ended/);
 assert.match(mutate(h=>{h.housingOnly.tiers[1].pointsPerDollar='0.5';}).join(),/malformed/);
 assert.match(mutate(h=>{h.housingOnly.floor.points=0;}).join(),/floor/);
 assert.match(mutate(h=>{h.flexibleBiltCash.unlock={cashCents:3,points:100};}).join(),/minimum redemption must be at the unlock rate/);
 assert.match(mutate(h=>{h.flexibleBiltCash.unlock={cashCents:300.5,points:100};}).join(),/unlock rate/);
 assert.match(mutate(h=>{h.flexibleBiltCash.unlock={cashCents:300};}).join(),/unlock rate/);
 assert.match(mutate(h=>{h.flexibleBiltCash.tiers=[];}).join(),/no tiers/);
 assert.match(mutate(h=>{delete h.legacyElection;}).join(),/legacyElection/);
 // through the whole validator: a record with a hole fails, and a latest revision that drops the terms fails
 const broken=clone(rules);broken.at(-1).terms.housing.housingOnly.tiers[1].minRatio=0.2;
 assert.match(validateKnowledge(broken).errors.join(),/housing: tiers 0 and 1 overlap/);
 const dropped=clone(rules);delete dropped.at(-1).terms.housing;
 assert.match(validateKnowledge(dropped).errors.join(),/has no housing terms/);
});

const wallet=IDS.map(card);
for(const [lang,queries] of [['en',['Legacy Election','Flexible Bilt Cash']],['zh-CN',['Legacy Election 是什么','Flexible Bilt Cash 灵活方式']],['zh-TW',['Legacy Election 是什麼','Flexible Bilt Cash 靈活方式']]])
 for(const q of queries)test(`${lang}: "${q}" returns the housing rule first`,()=>{
  const found=searchBenefitKnowledge(q,wallet,knowledgeManifest.asOf);
  assert.ok(found.rules.length>0);
  assert.ok(found.rules[0].id.endsWith('.housing-points'),found.rules.slice(0,3).map(r=>r.id).join());
  assert.equal(found.rules[0].revision,3);
 });

test('the summary reads in all three languages',()=>{
 const r=resolved(IDS[2]);
 assert.match(ruleText(r,'en').summary,/Legacy Election/);
 assert.match(ruleText(r,'zh-CN').summary,/Legacy Election/);
 assert.match(ruleText(r,'zh-TW').summary,/Flexible Bilt Cash/);
});
