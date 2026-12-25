// The wallet draws nothing until its modules have run, so work done while they load is a blank screen on a phone.
// It once deep-copied every benefit rule for every product at launch (2.5 s on a Mac). This counts copied rules instead
// of measuring time, so a slow machine cannot fail it.
import test from 'node:test';
import assert from 'node:assert/strict';

const real=globalThis.structuredClone;
let copied=0;
const count=value=>{if(Array.isArray(value))value.forEach(count);else if(value?.revisionId&&value.evidence)copied++;};
globalThis.structuredClone=(value,...rest)=>{count(value);return real(value,...rest);};
const {queryKnowledge,ruleRevisions,knowledgeManifest}=await import('../src/knowledge.js');
await import('../src/benefitRules.js');
const atLaunch=copied;

test('loading the benefit data copies each rule at most a few times, not once per product',()=>{
 const total=queryKnowledge({includeInactive:true}).count,products=knowledgeManifest.profileProductIds.length;
 assert.ok(products>100&&total>1000,'the data is large enough for this check to mean something');
 assert.ok(atLaunch<=total*3,`${atLaunch} rule copies at launch for ${total} rules`);
});

test('a query for one product copies only that product\'s rules',()=>{
 const productId=knowledgeManifest.profileProductIds[0];
 copied=0;
 const {count:found}=queryKnowledge({productId});
 assert.ok(found>0);
 assert.equal(copied,found);
});

test('changing a query result changes no later answer',()=>{
 const productId=knowledgeManifest.profileProductIds[0],first=queryKnowledge({productId}).rules[0],title=first.content.title;
 first.content.title='changed';first.productIds.length=0;
 const again=queryKnowledge({productId}).rules.find(r=>r.id===first.id);
 assert.equal(again.content.title,title);
 assert.ok(again.productIds.includes(productId));
 assert.equal(ruleRevisions(first.id).some(r=>r.content.title==='changed'),false);
});
