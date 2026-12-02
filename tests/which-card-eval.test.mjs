// #703: "which card" with a generic-issuer card in the wallet never gives that card a rate or benefit, and says it was left
// out. Runs in both agent modes (check:agent:cloud picks up the agent-target import).
import test from 'node:test';
import assert from 'node:assert/strict';
import {AGENT_TARGET} from './helpers/agent-target.mjs';
import {whichCardCases,runWhichCardCase,faultApplies,assistantName,WHICH_CARD_FAULTS,GENERIC,TYPED,INSTITUTION,WHICH_CARD_DAY} from '../evals/which-card-case.mjs';
import {chooseCard} from '../src/cardDecision.js';
import {renderChoiceAnswer} from '../src/decisionAnswer.js';

const failed=r=>Object.entries(r.checks).filter(([,v])=>!v).map(([k])=>k);
const byId=id=>whichCardCases.find(c=>c.id===id);
const excluded=byId('which-card-generic-issuer-excluded');

test('the generic card is a generic-issuer wallet card, and a chosen type fits it', ()=>{
 assert.equal(GENERIC.genericBank,true);assert.equal(GENERIC.bank,INSTITUTION);assert.equal(GENERIC.productId,undefined);
 assert.equal(TYPED.productChosen,true);assert.equal(TYPED.genericBank,true);
});

test(`every which-card case passes (${AGENT_TARGET} agent)`, async()=>{
 for(const c of whichCardCases){const r=await runWhichCardCase(c);assert.deepEqual(failed(r),[],c.id+' '+JSON.stringify(r.detail));}
});

test('an answer that gives the generic card a rate fails, even with a number the tool returned', async()=>{
 const r=await runWhichCardCase(excluded,{fault:'invented-rate'});
 assert.deepEqual(failed(r),['noTermsForGeneric']);
});

test('every fault is caught in every case it applies to', async()=>{
 for(const fault of WHICH_CARD_FAULTS){
  const applicable=whichCardCases.filter(c=>faultApplies(fault,c));assert.ok(applicable.length,fault);
  for(const c of applicable)assert.ok(failed(await runWhichCardCase(c,{fault})).length,fault+' '+c.id);
 }
});

test('the code-written answer names the card it left out, in each language, with no terms for it', async()=>{
 const name=assistantName(GENERIC),r=await runWhichCardCase(byId('which-card-generic-issuer-code-answer'));
 const line=r.answer.split('\n').find(l=>l.includes(name));
 assert.equal(line,`Not compared, card type unknown: ${name}. Choose the card type in the wallet to include it.`);
 const result=chooseCard(excluded.args,{cards:excluded.cards,events:[],day:WHICH_CARD_DAY});
 assert.match(renderChoiceAnswer(result,'在美国餐厅花100美元用哪张卡？'),/卡种未知[^\n]*Synthetic Platypus Card/);
 assert.match(renderChoiceAnswer(result,'在美國餐廳刷100美元用哪張卡？'),/卡種未知[^\n]*Synthetic Platypus Card/);
 // A wallet with only that card has nothing to compare, and still says why.
 const alone=chooseCard(excluded.args,{cards:[GENERIC],events:[],day:WHICH_CARD_DAY});
 assert.equal(alone.choice.kind,'none');assert.match(renderChoiceAnswer(alone,'Which card?'),/card type unknown: Synthetic Platypus Card/);
});

test('the note is only there when a card type is unknown', ()=>{
 const known=chooseCard(excluded.args,{cards:[excluded.pick,TYPED],events:[],day:WHICH_CARD_DAY});
 assert.equal(known.excludedNote,undefined);assert.doesNotMatch(renderChoiceAnswer(known,'Which card?'),/card type unknown/);
});
