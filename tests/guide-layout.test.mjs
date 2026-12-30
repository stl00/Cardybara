// Real headless Chrome over a synthetic page: no extension install and no bank contact (#1596).
import test from 'node:test';
import assert from 'node:assert/strict';
import {measure,SCENARIOS} from '../scripts/guide-layout.mjs';

test('the reading guide says whose turn it is, stays off the sign-in form and lets the page through',async()=>{
 const results=await measure();assert.equal(results.length,SCENARIOS.length);
 const by=Object.fromEntries(results.map(r=>[r.name,r]));
 for(const r of results){
  assert.ok(r.inside,r.name+': the bar or the capybara is cut off');assert.ok(!r.overflow,r.name+': the bar overflows');
  assert.ok(!r.coversForm,r.name+': covers the sign-in form');assert.ok(r.through,r.name+': blocks clicks on the page');
  if(!r.name.endsWith('folded'))assert.equal(r.titleLines,1,r.name+': the title wraps');
  assert.ok(r.buttons.filter(b=>!/^[–+✕]$/.test(b)).length<=2,r.name+': more than two buttons');
 }
 for(const [name,state,mood] of [['signin','signin','sit'],['reading','reading','walk'],['done','done','happy'],['notfound','problem','puzzled']])for(const lang of ['zh-CN','zh-TW','en-US']){const r=by[`${name} ${lang} 1280`];assert.deepEqual([r.state,r.mood],[state,mood],r.name);}
 assert.deepEqual(by['signin zh-CN 1280'].buttons,['停止','–'],'signing in needs no other click');
 assert.ok(by['reading zh-CN 1280'].moving.includes('stroll'),'the capybara walks while it reads');
 assert.deepEqual(by['reading reduced motion'].moving,[],'nothing moves when the user asked for less motion');
 assert.equal(by['done after expiry'].title,'读完啦，5 张卡已更新','a result replaces the expired note');
 assert.deepEqual([by['reading past the limit'].state,by['reading past the limit'].buttons[0]],['reading','停止'],'a read under way can still be stopped after the limit');
 assert.equal(by['stop while a read starts'].title,'已经停下来了','the late answer does not bring the read back');assert.ok(by['stop while a read starts'].sent.includes('guide-stop'));
 assert.deepEqual(by['reading folded'].buttons,['+']);
});
