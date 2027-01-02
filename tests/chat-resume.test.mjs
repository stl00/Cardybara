// #1582: the remembered chat state and its 30-minute window. Synthetic values only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {RESUME_KEY,RESUME_WINDOW_MS,readResume,writeResume,clearResume,withinWindow} from '../src/chatResume.js';
const store=()=>{const m=new Map();return {m,getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>{m.set(k,String(v))},removeItem:k=>{m.delete(k)}};};
const T0=Date.UTC(2026,11,1);
test('the window is 30 minutes, inclusive; a clock that went backwards does not count',()=>{
 assert.equal(RESUME_WINDOW_MS,30*60*1000);
 const r={at:T0,id:null,failed:''};
 assert.ok(withinWindow(r,T0+29*60000));assert.ok(withinWindow(r,T0+RESUME_WINDOW_MS));
 assert.ok(!withinWindow(r,T0+31*60000));assert.ok(!withinWindow(r,T0-1));assert.ok(!withinWindow(null,T0));
});
test('write, read and clear: an empty new chat, a chat id and an unsent question',()=>{
 const s=store();
 assert.equal(readResume(s),null);
 writeResume({},s,T0);assert.deepEqual(readResume(s),{at:T0,id:null,failed:''});
 writeResume({id:'chat-000001',failed:'Which card for dining?'},s,T0+5);assert.deepEqual(readResume(s),{at:T0+5,id:'chat-000001',failed:'Which card for dining?'});
 clearResume(s);assert.equal(readResume(s),null);assert.ok(!s.m.has(RESUME_KEY));
});
test('garbage and unavailable storage read as nothing and never throw',()=>{
 const s=store();
 for(const bad of ['{','null','{"at":"x","id":null}','{"at":1,"id":5}','{"at":1,"id":null,"failed":7}']){s.setItem(RESUME_KEY,bad);assert.equal(readResume(s),null,bad);}
 const broken={getItem(){throw Error('denied')},setItem(){throw Error('denied')},removeItem(){throw Error('denied')}};
 assert.equal(readResume(broken),null);writeResume({},broken);clearResume(broken);
});
