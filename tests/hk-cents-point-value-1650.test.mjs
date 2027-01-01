import test from 'node:test';
import assert from 'node:assert/strict';
import {referenceCards as cards} from '../evals/fixtures.mjs';
import {chooseCard} from '../src/cardDecision.js';
import {choiceIssues} from '../src/creditClaims.js';

// #1650: a correct Hong Kong answer was rejected because "3 分" (points earned) or "300 分相当于 1 港元" was read as a
// value in cents, and 仙 alone was not read as HK cents. Synthetic wallet, the tool's own output as evidence.
const result=chooseCard({category:'groceries',amount:500,currency:'HKD',country:'HK'},{cards,events:[],day:'2026-11-05',marketDefaults:true});
const evidence=[{tool:'choose_card',...result}];
const codes=answer=>choiceIssues(answer,evidence).map(i=>i.code).filter(c=>c!=='choice_not_first');
const lead=result.choice.card;

test('values the tool returned pass written as 港仙, 仙, HK cents or 分, with points counts beside them',()=>{
 for(const tail of [
  '按默认市场估值每里 10 港仙，Amex 积分每分 0.3333 港仙，要每分 0.67 港仙以上才超过。',
  // The wording quoted in #1650 from the one traced turn.
  '按默认市场估值每里数 10 港仙，每分 0.3333 港仙，每分 0.67 港仙以上。',
  '按默认市场估值每里 10 仙，Amex 积分每分 0.3333 仙。',
  '按默认市场估值每里 10 港仙，Amex 每 1 港元赚 3 分，每分 0.3333 港仙。',
  'Amex 300 分相当于 1 港元，即每分 0.3333 港仙。',
  '按默认市場估值每里 10 港仙，Amex 每 1 港元賺 3 分，每分 0.3333 港仙，要每分 0.67 港仙以上才超過。',
  'Asia Miles are worth 10 HK cents each at the default market valuation; Amex points 0.3333 HK cents.',
 ])assert.deepEqual(codes(`${lead}。${tail}`),[],tail);
});

test('a value or earn rate the tool did not return is still refused in the same units',()=>{
 for(const tail of [
  '按默认市场估值每里 12 港仙。',
  '积分每分 1 仙。',
  '按默认市场估值每里 7 HK cents。',
  'Amex 每 1 港元赚 9 分，每分 0.3333 港仙。',
  '每 1 美元赚 3 分。',
 ])assert.ok(codes(`${lead}。${tail}`).length>0,tail);
});
