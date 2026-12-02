// #480: the hotel half of a trip. Every branch: no route, rate unpublished, points short, enough, dates missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runWalletTool,validateToolCall,stayRows} from '../src/walletAgent.js';
import {runAgentTurn} from '../src/agentSession.js';
import {chatRequest,MAX_MESSAGE_CHARS} from '../src/chatProtocol.js';
const cards=JSON.parse(readFileSync(new URL('./fixtures/wallet-products.json',import.meta.url))).cards;
const ctx={cards,events:[],day:'2026-11-10'};
const call=args=>({id:'c1',type:'function',function:{name:'plan_stay',arguments:JSON.stringify(args)}});
const rows=r=>r.transfers.programmes.flatMap(g=>g.partners);
const published={partner:'Test Hotel',rate:'published',ratio:{from:1,to:1},minimumPoints:1000,incrementPoints:1000,sourceIds:[]};
const group=row=>[{programme:'P',partners:[row]}];

test('plan_stay with a held path and no award price says nothing about points needed and marks availability not checked',()=>{
 const r=runWalletTool(call({programme:'Hyatt',nights:3,when:'Dec 20-27'}),ctx);
 assert.equal(r.kind,'stay-plan');assert.equal(r.availability.status,'not-checked');
 assert.equal(r.dates.start,'2026-12-20');assert.equal(r.dates.end,'2026-12-27');
 assert.ok(r.transfers.partnerFound);assert.match(r.transfers.pointsNote,/No award price/);
 assert.ok(rows(r).every(x=>x.stay.status==='no-award-price'));
 assert.equal(r.protections.scored,false);assert.ok(r.protections.cards.length>0);
});
test('no route: a programme no held card reaches is said so, with no rows',()=>{
 const r=runWalletTool(call({programme:'Nowhere Stays',nights:2}),ctx);
 assert.equal(r.transfers.partnerFound,false);assert.match(r.transfers.partnerNote,/No transfer rule/);assert.equal(rows(r).length,0);
});
test('rate unpublished: a stated nightly price gives no points needed',()=>{
 const r=runWalletTool(call({programme:'Hyatt',nights:3,pointsPerNight:20000,points:10000}),ctx);
 assert.ok(rows(r).length>0);
 for(const x of rows(r)){assert.equal(x.rate,'not-published');assert.equal(x.stay.status,'rate-not-published');assert.equal(x.stay.spend,undefined);}
});
test('points short and enough, from a published rate, rounded to whole transfer steps',()=>{
 const short=stayRows(group(published),{nights:3,pointsPerNight:20500,points:50000})[0].partners[0].stay;
 assert.equal(short.status,'computed');assert.equal(short.totalHotelPoints,61500);assert.equal(short.spend,62000);
 assert.deepEqual(short.shortfall,{statedPoints:50000,pointsShort:12000,enough:false});
 const enough=stayRows(group(published),{nights:3,pointsPerNight:20500,points:70000})[0].partners[0].stay;
 assert.deepEqual(enough.shortfall,{statedPoints:70000,pointsShort:0,enough:true});
 const noPoints=stayRows(group(published),{nights:2,pointsPerNight:10000})[0].partners[0].stay;
 assert.equal(noPoints.spend,20000);assert.equal(noPoints.shortfall,undefined);
});
test('dates missing: no date words, or words that give no window, ask for dates instead of guessing',()=>{
 const none=runWalletTool(call({programme:'Hyatt',nights:3}),ctx);
 assert.equal(none.dates.needsDates,true);assert.equal(none.dates.phrase,null);assert.equal(none.dates.start,undefined);
 const vague=runWalletTool(call({programme:'Hyatt',nights:3,when:'sometime soon'}),ctx);
 assert.deepEqual([vague.dates.needsDates,vague.dates.phrase],[true,'sometime soon']);
 assert.equal(runWalletTool(call({programme:'Hyatt',nights:3,when:'December'}),ctx).dates.start,'2026-12-01');
});
test('arguments: nights and programme are required, nights is a whole number, no unknown keys',()=>{
 assert.throws(()=>validateToolCall(call({programme:'Hyatt'})),/invalid_arguments/);
 assert.throws(()=>validateToolCall(call({nights:2})),/invalid_arguments/);
 assert.throws(()=>validateToolCall(call({programme:'Hyatt',nights:2.5})),/invalid_arguments/);
 assert.throws(()=>validateToolCall(call({programme:'Hyatt',nights:0})),/invalid_arguments/);
 assert.throws(()=>validateToolCall(call({programme:'Hyatt',nights:2,cashFare:5})),/invalid_arguments/);
 assert.equal(validateToolCall(call({programme:'Hyatt',nights:2,pointsPerNight:15000})).name,'plan_stay');
});

// #709: the per-card lists that only repeat a name are listed once by name, so a wallet of many cards stays sendable.
test('plan_stay lists cards with no protection or transfer record by name only, and matchedCards only when narrowed',()=>{
 const r=runWalletTool(call({programme:'Hyatt',nights:3,when:'Dec 20-27'}),ctx);
 assert.ok(r.protections.cards.every(c=>c.status==='found'&&c.coverage.length));
 assert.ok(r.protections.cards.some(c=>c.name==='Sapphire Reserve'));
 assert.ok(r.protections.notFound.length>0&&r.protections.notFound.every(x=>typeof x==='string'&&/\((US|HK|CA)\)$/.test(x)));
 assert.match(r.protections.note,/not proof they have no coverage/);
 assert.ok(r.transfers.cardsWithoutTransferRecord.every(x=>typeof x==='string'));
 assert.equal(r.transfers.matchedCards,undefined);assert.equal(r.transfers.allHeldCards,cards.length);
 const one=runWalletTool(call({programme:'Hyatt',nights:3,cardName:'Sapphire Reserve'}),ctx);
 assert.deepEqual(one.transfers.matchedCards,['Sapphire Reserve']);
});
// #709: whatever a tool returns, a result longer than one chat message must not fail the turn. The model is told to narrow.
test('a tool result over the message limit reaches the model as result_too_large, and the turn still answers',async()=>{
 const big={kind:'stay-plan',filler:'x'.repeat(MAX_MESSAGE_CHARS+10)};
 const message={role:'assistant',content:'',tool_calls:[call({programme:'Hyatt',nights:3})]};
 const seen=[];
 const request=async payload=>{chatRequest(payload);seen.push(payload.messages);return {message:{role:'assistant',content:'这次查询涉及的卡太多，请告诉我要看哪张卡或哪个地区。'}};};
 const r=await runAgentTurn({history:[],question:'凯悦积分住 3 晚够吗？',context:ctx,request,remoteTools:new Set(['plan_stay']),rounds:[{message,results:{c1:big}}]});
 const tool=seen[0].find(m=>m.role==='tool');
 assert.equal(JSON.parse(tool.content).error,'result_too_large');assert.ok(!tool.content.includes('xxxx'));
 assert.ok(r.answer.includes('哪张卡'));
 assert.equal(r.trace.find(t=>t.type==='tool').tooLarge,true);
});
