// #958: Capital One US pages read signed out on 2026-12-07. Only Savor Rewards for Students names a recordable
// protection; the other eleven cards stay not_found with a dated names-none check, never "no coverage".
import test from 'node:test';
import assert from 'node:assert/strict';
import {queryKnowledge,protectionChecks} from '../src/knowledge.js';
import {runWalletTool} from '../src/walletAgent.js';
const FOUND='capital-one-us-savor-rewards-for-students';
const NONE=['quicksilver-rewards-for-students','quicksilver-rewards-for-good-credit','rei-co-op-mastercard','bj-s-one-mastercard','bj-s-one-plus-mastercard','key-rewards-visa-card','pottery-barn-key-rewards-visa-card','williams-sonoma-key-rewards-visa-card','west-elm-key-rewards-visa-card','cabela-s-club-card','bass-pro-shops-club-card'].map(s=>'capital-one-us-'+s);
test('Savor Rewards for Students records only the extended warranty its issuer page names (#958)',()=>{
 const rules=queryKnowledge({productId:FOUND,category:'protection'}).rules;
 assert.deepEqual(rules.map(r=>r.terms.coverage.type),['extended-warranty']);
 assert.equal(rules[0].terms.amount,null);assert.equal(rules[0].terms.coverage.basis,null);
 assert.equal(protectionChecks[FOUND],undefined);
});
test('the other eleven cards have no protection rule and a dated names-none check (#958)',()=>{
 for(const id of NONE){
  assert.equal(queryKnowledge({productId:id,category:'protection'}).count,0,id);
  assert.deepEqual(protectionChecks[id],{outcome:'names-none',checked:'2026-12-07',ref:'#958'},id);
 }
});
test('find_protections on a synthetic wallet cites the issuer page and keeps the REI card not_found (#958)',()=>{
 const held=[{id:'sav',name:'Savor Rewards for Students',bank:'Capital One',region:'US',currency:'USD'},{id:'rei',name:'REI Co-op Mastercard',bank:'Capital One',region:'US',currency:'USD'}];
 const result=runWalletTool({id:'p1',type:'function',function:{name:'find_protections',arguments:'{}'}},{cards:held,events:[],day:'2026-12-07',language:'en'});
 const card=n=>result.cards.find(c=>c.name===n);
 assert.deepEqual(card(held[0].name).coverageTypes,['extended-warranty']);
 assert.equal(card(held[1].name).status,'not_found');
 assert.deepEqual(card(held[1].name).checked,{outcome:'names-none',date:'2026-12-07'});
 assert.ok(result.rules.length&&result.rules.every(r=>r.sources.every(s=>s.url==='https://www.capitalone.com/credit-cards/savor-student/')));
});
