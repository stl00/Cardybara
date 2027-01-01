// #1611: the user never sees the rejected draft, so the repair request must forbid mentioning it, in all three languages.
import test from 'node:test';
import assert from 'node:assert/strict';
import {repairRequest,runAgentTurn} from '../src/agentSession.js';

const say=content=>({role:'assistant',content});
const tool=(name,args={})=>({role:'assistant',content:'',tool_calls:[{id:'c1',type:'function',function:{name,arguments:JSON.stringify(args)}}]});
const cards=[{id:'a',issuer:'Amex',name:'Synthetic Gold',region:'US'},{id:'b',issuer:'Chase',name:'Synthetic Sapphire',region:'US'}];

test('repair request tells the model the draft was never shown',()=>{
 const text=repairRequest([{code:'unsupported_number',value:'7'}]);
 assert.match(text,/has not seen your earlier draft/);
 assert.match(text,/do not apologise/);
 for(const sample of ['抱歉上一条','抱歉上一則','sorry, my earlier message'])assert.ok(text.includes(sample),sample);
});

for(const [lang,question] of [['zh-CN','我有哪几张卡？'],['zh-TW','我有哪幾張卡？'],['en','Which cards do I have?']]){
 test(`${lang}: the request sent for a repair carries the no-draft instruction`,async()=>{
  const seen=[];
  const steps=[tool('list_cards'),say('You have 7 cards.'),say('You hold two cards.')];
  const request=async({messages})=>{seen.push(messages);return {message:steps.shift()};};
  const r=await runAgentTurn({history:[],question,context:{cards,events:[],day:'2026-10-28'},request});
  assert.equal(r.answer,'You hold two cards.');
  const last=seen.at(-1).at(-1);
  assert.equal(last.role,'user');
  assert.match(last.content,/has not seen your earlier draft/);
 });
}
