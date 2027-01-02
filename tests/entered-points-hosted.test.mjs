// A points balance the user typed in reaches the hosted agent only inside the result of a points tool call
// (stl00/Cardybara#1034). The extension's client against the gateway route on in-memory bindings with a scripted
// provider. Synthetic wallet, amounts and keys only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {cloudGateway,ORIGIN} from './helpers/agent-target.mjs';
import {runCloudTurn} from '../src/cloudChat.js';
import {buildWalletSummary} from '../src/walletSummary.js';
import {setManualBalance,applyManualBalances,readManualBalances,standingManualBalances} from '../src/manualBalances.js';
import {rewardAccounts} from '../src/rewardAccounts.js';
import {sseEvents} from '../src/cloudProtocol.js';
import {postAgent,GATEWAY_ORIGIN} from '../extension-next/model-client.js';

const DAY='2026-10-28',NOW=()=>Date.parse(DAY+'T12:00:00Z');
const products=JSON.parse(readFileSync(new URL('./fixtures/wallet-products.json',import.meta.url))).cards;
const cards=products.map((c,i)=>({...c,id:'synthetic-card-'+i,balance:4321.98,tail:'7319'}));
const amexUs=cards.find(c=>c.bank==='Amex US'&&c.region==='US');
const TYPED=73519,BANK_READ=86420;
const PROGRAMME='programme.amex-membership-rewards-us';
const memoryStorage=()=>{const m=new Map();return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,String(v))};};
// What main.jsx gives the assistant: the standing entries of the wallet's reward accounts.
function balancesWith(observations=[],amount=TYPED){
 const storage=memoryStorage();
 if(amount!=null)setManualBalance(storage,{cardIds:[amexUs.id],programmeId:PROGRAMME,amount},Date.parse('2026-10-20T08:00:00Z'));
 return standingManualBalances(rewardAccounts(applyManualBalances({cards,rewards:[],rewardObservations:observations},readManualBalances(storage))));
}
const context=balances=>({cards,events:[],day:DAY,language:'en-US',balances});
const call=(name,args={},id='c1')=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
const tools=(...calls)=>({message:{role:'assistant',content:'',tool_calls:calls}});
const say=content=>({message:{role:'assistant',content}});
const toolResults=payload=>payload.messages.filter(m=>m.role==='tool').map(m=>JSON.parse(m.content));
async function gateway(steps,now=NOW){
 let n=0;const payloads=[],urls=[];
 const g=await cloudGateway({now,request:async payload=>{payloads.push(payload);const step=steps[n++];assert.ok(step,'the agent asked the model more often than scripted');return step;}});
 const post=async(body,options={})=>{urls.push(options.enteredPoints===true);return g.post(body,options);};
 return {...g,payloads,post,flags:urls,turn:args=>runCloudTurn({...args,post}).catch(e=>{throw g.thrown()||e;})};
}

for(const name of ['points_accounts','convert_points'])test(name+': the typed balance travels only in that tool result, entered by the user with its date',async()=>{
 const balances=balancesWith();
 assert.deepEqual(balances.map(b=>b.amount),[TYPED]);
 const g=await gateway([tools(call(name,{region:'US'})),say('You have '+TYPED+' points, entered by you on 2026-10-20.')]);
 const r=await g.turn({question:'How many US MR points do I have?',context:context(balances)});
 assert.match(r.answer,/entered by you/);
 assert.equal(g.agentRequests.length,2,'the tool ran in the extension');
 assert.deepEqual(g.flags,[true,true]);
 const [first,second]=g.agentRequests;
 assert.ok(!JSON.stringify(first).includes(String(TYPED)),'not in the question, history, memory or summary');
 assert.ok(!JSON.stringify({...second,rounds:undefined}).includes(String(TYPED)),'the continuation carries it only in a tool result');
 const sent=second.rounds[0].results.c1;
 assert.deepEqual(sent.enteredBalances.map(x=>[x.points,x.source,x.enteredOn]),[[TYPED,'manual','2026-10-20']]);
 assert.match(sent.enteredBalancesNote,/entered by you/);
 assert.deepEqual(toolResults(g.payloads.at(-1))[0].enteredBalances,sent.enteredBalances,'the model reads it');
 const wire=JSON.stringify(g.agentRequests);
 assert.ok(!wire.includes('4321.98')&&!wire.includes('7319')&&!wire.includes('synthetic-card-'),'no bank figure, tail or wallet id');
});

test('a points lookup on a very large wallet is bounded to fit and asks to narrow it instead of failing the turn (#1186)',async()=>{
 const many=[0,1,2,3,4,5].flatMap(k=>cards.map(c=>({...c,id:c.id+'-'+k,tail:String(1000+k)})));
 const g=await gateway([tools(call('convert_points')),say('Which card or region should I look at?')]);
 const r=await g.turn({question:'Where can my points transfer?',context:{...context(balancesWith()),cards:many}});
 assert.match(r.answer,/Which card/);
 const sent=g.agentRequests[1].rounds[0].results.c1;
 assert.equal(sent.error,undefined,'the bounded result fits, so it is sent rather than replaced');
 assert.equal(sent.truncated,true);assert.match(sent.omittedCardsNote,/cardName, partner, programme or region/);
 // The typed balance may travel, but only inside the points tool result, never in the request around it.
 assert.ok(!JSON.stringify({...g.agentRequests[1],rounds:undefined}).includes(String(TYPED)));
});

test('a balance read from a bank is never sent: a newer reading of the pool replaces the typed figure',async()=>{
 const balances=balancesWith([{id:'read',card:amexUs.id,bank:'Amex US',region:'US',label:'Membership Rewards',amount:BANK_READ,unit:'points',date:'2026-10-27',capturedAt:'2026-10-27T08:00:00.000Z'}]);
 assert.deepEqual(balances,[]);
 const g=await gateway([tools(call('points_accounts',{region:'US'})),say('I have no balance for that.')]);
 await g.turn({question:'How many US MR points do I have?',context:context(balances)});
 assert.equal(g.agentRequests.length,1,'nothing typed stands, so the tool runs on the gateway as before');
 assert.deepEqual(g.flags,[false]);
 assert.ok(!JSON.stringify([g.agentRequests,g.payloads]).includes(String(BANK_READ)));
 assert.equal(toolResults(g.payloads.at(-1))[0].enteredBalances,undefined);
});

test('a turn that asks nothing about points sends no typed balance',async()=>{
 const g=await gateway([tools(call('list_cards')),say('Here are your cards.')]);
 await g.turn({question:'Which cards do I hold?',context:context(balancesWith())});
 assert.ok(!JSON.stringify([g.agentRequests,g.payloads]).includes(String(TYPED)));
});

test('an older cached client, which sends no flag, still has the points tools run on the gateway',async()=>{
 const g=await gateway([tools(call('points_accounts',{region:'US'})),say('I do not have your balance.')]);
 const body={question:'How many US MR points do I have?',history:[],memory:{},summary:buildWalletSummary({cards,day:DAY,language:'en-US'})};
 const response=await g.handle(new Request('https://gateway.test/v1/chat',{method:'POST',headers:{Origin:ORIGIN,'Content-Type':'application/json'},body:JSON.stringify(body)}));
 const events=[];for await(const e of sseEvents(response.body))events.push(e);
 assert.equal(events.at(-1).type,'done');
 assert.ok(!events.some(e=>e.type==='tool_request'));
});

test('without the flag the gateway refuses a points result posted by a client',async()=>{
 const g=await gateway([tools(call('points_accounts',{region:'US'}))]);
 let turnBody=null;
 const stop=async(body,options)=>{if(body.rounds){turnBody=body;throw Error('stop');}return g.post(body,options);};
 await assert.rejects(()=>runCloudTurn({question:'How many US MR points do I have?',context:context(balancesWith()),post:stop}),/stop/);
 await assert.rejects(()=>g.post(turnBody,{}),e=>e.gatewayCode==='bad_request');
});

test('the client asks for this with a query parameter, which an older gateway ignores',async()=>{
 const urls=[],before={chrome:globalThis.chrome,fetch:globalThis.fetch};
 globalThis.chrome={storage:{local:{get:async()=>({}),set:async()=>{}}}};
 globalThis.fetch=async url=>{urls.push(new URL(url));return new Response('data: {}\n\n',{status:200,headers:{'Content-Type':'text/event-stream'}});};
 try{for(const options of [{enteredPoints:true},{}])await new Response(await postAgent({},options)).text();}
 finally{globalThis.chrome=before.chrome;globalThis.fetch=before.fetch;}
 assert.deepEqual(urls.map(u=>[u.origin+u.pathname,u.searchParams.get('points')]),[[GATEWAY_ORIGIN+'/v1/chat','entered'],[GATEWAY_ORIGIN+'/v1/chat',null]]);
});

// The Membership Rewards path to Delta is in force on this day, so the planner has a published rate to work from.
const PLAN_DAY='2026-11-16',PLAN_NOW=()=>Date.parse(PLAN_DAY+'T12:00:00Z');
// #1280: the planners run in the wallet with the typed balance too, and work the shortfall out from it.
test('plan_flight on the hosted path: the shortfall comes from the typed balance with its date, and the balance is only in that result',async()=>{
 const balances=balancesWith();
 const g=await gateway([tools(call('plan_flight',{airline:'Delta',milesNeeded:80000})),say('Award seats were not checked. From the balance you entered on 2026-10-20, see the shortfall given.'),say('Award seats were not checked. From the balance you entered on 2026-10-20, see the shortfall given.')],PLAN_NOW);
 await g.turn({question:'Do I have enough for Delta?',context:{...context(balances),day:PLAN_DAY}});
 assert.equal(g.agentRequests.length,2,'the planner ran in the extension');
 const [first,second]=g.agentRequests,sent=second.rounds[0].results.c1;
 assert.ok(!JSON.stringify(first).includes(String(TYPED)),'not in the question, history, memory or summary');
 assert.ok(!JSON.stringify({...second,rounds:undefined}).includes(String(TYPED)),'the continuation carries it only in a tool result');
 const row=sent.transfers.programmes.flatMap(x=>x.partners).find(p=>p.shortfall?.basis==='entered');
 assert.ok(row,'a shortfall with basis entered');
 assert.deepEqual([row.shortfall.entries[0].enteredPoints,row.shortfall.entries[0].enteredOn],[TYPED,'2026-10-20']);
 assert.equal(row.shortfall.entries[0].pointsShort,Math.max(row.toReachMiles.spend-TYPED,0));
 const wire=JSON.stringify(g.agentRequests);
 assert.ok(!wire.includes('4321.98')&&!wire.includes('7319')&&!wire.includes('synthetic-card-'),'no bank figure, tail or wallet id');
});

test('plan_flight on the hosted path: a number the user stated wins over the typed balance',async()=>{
 const g=await gateway([tools(call('plan_flight',{airline:'Delta',milesNeeded:80000,points:1000})),say('Award seats were not checked.'),say('Award seats were not checked.')],PLAN_NOW);
 await g.turn({question:'I have 1000 points; enough for Delta?',context:{...context(balancesWith()),day:PLAN_DAY}});
 const sent=g.agentRequests[1].rounds[0].results.c1,row=sent.transfers.programmes.flatMap(x=>x.partners).find(p=>p.shortfall);
 assert.equal(row.shortfall.statedPoints,1000);assert.equal(row.shortfall.entries,undefined);
});
