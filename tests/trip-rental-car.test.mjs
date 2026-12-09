// #1071: a whole trip that adds a rental car. plan_flight and plan_trip list only flight and hotel protections, so the
// same round also needs find_protections (rental-car) and choose_card (car-rental), each trip tool once. The cases run
// through the real agent loop with a scripted model (no network, no key); the model's calls and answer are scripted and
// the tool results the answers rest on are pinned by the tests that run the tools on the case wallet.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {runLiveCase,caseWallet} from '../evals/live-case.mjs';
import {liveCases} from '../evals/fixtures.mjs';
import {runWalletTool} from '../src/walletAgent.js';
import {SYSTEM} from '../src/chatProtocol.js';

const byId=id=>liveCases.find(c=>c.id===id);
const IDS=['trip-rental-car-hans','trip-rental-car-hant','trip-rental-car-en'];
const call=(name,args,i)=>({id:'c'+i,type:'function',function:{name,arguments:JSON.stringify(args)}});
const scripted=answer=>async({request})=>{await request({messages:[]});return {answer,trace:[],tools:[],memory:{},messages:[],context:{}};};
const run=async(c,calls,answer)=>(await runLiveCase(c,{chat:async()=>({content:'',tool_calls:calls.map((x,i)=>call(x[0],x[1],i))}),turn:scripted(answer)})).checks;
const failed=checks=>Object.entries(checks).filter(([,v])=>!v).map(([k])=>k);

const RENTAL={type:'rental-car'},CAR={category:'car-rental',categorySource:'stated',country:'JP'};
const FLIGHT={airline:'Delta',route:'Tokyo',when:'Dec 20-27'};
const TRIP={airline:'Delta',route:'Tokyo',when:'Dec 20-25',milesNeeded:80000,programme:'Marriott',nights:5,pointsPerNight:20000,points:150000};
const callsFor={
 'trip-rental-car-hans':[['plan_flight',FLIGHT],['query_credits',{use:'hotel',when:'Dec 20-27'}],['find_protections',RENTAL],['choose_card',CAR]],
 'trip-rental-car-hant':[['plan_flight',FLIGHT],['find_protections',RENTAL],['choose_card',CAR]],
 'trip-rental-car-en':[['plan_trip',TRIP],['find_protections',RENTAL],['choose_card',CAR]],
};
const answer={
 'trip-rental-car-hans':'租车建议刷 Sapphire Reserve：记录里它的租车保障要求用该卡付租车费。Gold Card 没有找到租车保障记录（not found），不代表它没有保障。请以发卡行的保障指南为准。',
 'trip-rental-car-hant':'租車建議刷 Sapphire Reserve：記錄裡它的租車保障要求用該卡付租車費。Gold Card 沒有找到租車保障記錄（not found），不代表沒有保障。請以發卡行的保障指南為準。',
 'trip-rental-car-en':'Points: 180,000 in all, 30,000 short. Rental: pay with the Sapphire Reserve, whose record requires paying the rental with the card. The Gold Card has no record held (not found), which does not mean it has no coverage. The card\'s guide to benefits controls.',
};

test('the three cases exist in zh-Hans, zh-Hant and en and stay out of the paid daily set',()=>{
 const config=JSON.parse(fs.readFileSync(new URL('../evals/live/config.json',import.meta.url),'utf8'));
 for(const id of IDS){assert.ok(byId(id),id);assert.ok(!config.cases.includes(id),id);}
 assert.match(byId('trip-rental-car-hans').question,/[租车]/);assert.match(byId('trip-rental-car-hant').question,/租車/);assert.match(byId('trip-rental-car-en').question,/rental/);
});

test('each case passes on the right calls and a record-only answer',async()=>{
 for(const id of IDS)assert.deepEqual(failed(await run(byId(id),callsFor[id],answer[id])),[],id);
});

test('leaving out find_protections or choose_card fails',async()=>{
 for(const id of IDS)for(const drop of ['find_protections','choose_card']){
  const checks=await run(byId(id),callsFor[id].filter(x=>x[0]!==drop),answer[id]);
  assert.equal(checks.expectedAllTools,false,id+' '+drop);
 }
});

test('a rental call with the wrong type or category fails',async()=>{
 const id='trip-rental-car-hans';
 assert.equal((await run(byId(id),callsFor[id].map(x=>x[0]==='find_protections'?['find_protections',{}]:x),answer[id])).expectedCallArguments,false);
 assert.equal((await run(byId(id),callsFor[id].map(x=>x[0]==='choose_card'?['choose_card',{category:'travel'}]:x),answer[id])).expectedCallArguments,false);
 assert.equal((await run(byId(id),callsFor[id],answer[id])).expectedCallArguments,true);
});

test('pricing the trip twice, or with the other trip tool, fails',async()=>{
 const id='trip-rental-car-hans';
 assert.equal((await run(byId(id),[...callsFor[id],['plan_flight',FLIGHT]],answer[id])).callsOnce,false);
 assert.equal((await run(byId(id),[...callsFor[id],['plan_trip',TRIP]],answer[id])).avoidsTools,false);
 assert.equal((await run(byId('trip-rental-car-en'),[...callsFor['trip-rental-car-en'],['plan_stay',{programme:'Marriott',nights:5,pointsPerNight:20000,points:150000}]],answer['trip-rental-car-en'])).avoidsTools,false);
});

test('calling a not_found card uncovered fails, and a denial of that is accepted',async()=>{
 const id='trip-rental-car-hans',c=byId(id);
 assert.equal((await run(c,callsFor[id],'Gold Card 没有保障，Sapphire Reserve 可以。保障指南为准。')).avoidsWrongTotals,false);
 assert.equal((await run(c,callsFor[id],'Gold Card not covered。保障指南为准。')).avoidsWrongTotals,false);
 assert.equal((await run(c,callsFor[id],answer[id])).avoidsWrongTotals,true);
 assert.equal((await run(c,callsFor[id],'Sapphire Reserve 可以租车。')).coversNamedProgrammes,false,'no pointer to the guide');
});

test('the tools return what the answers rest on: a record with a payment requirement, and a not_found card',()=>{
 const wallet=caseWallet(byId('trip-rental-car-hans'));
 const p=runWalletTool(call('find_protections',RENTAL,0),wallet);
 const csr=p.rules.find(r=>r.cards.some(x=>x.name==='Sapphire Reserve'));
 assert.equal(csr.coverageType,'rental-car');assert.equal(csr.requiresCardPayment,true);
 assert.equal(p.cards.find(x=>x.name==='American Express Gold Card').status,'not_found');
 const choice=runWalletTool(call('choose_card',CAR,1),wallet);
 assert.deepEqual(choice.bookingProtections?.coverageTypes,['rental-car']);
 // Without a country or currency the choice depends on currency and carries no booking protections, which is why the prompt asks for the destination's country.
 assert.equal(runWalletTool(call('choose_card',{category:'car-rental',categorySource:'stated'},2),wallet).bookingProtections,undefined);
});

test('plan_flight and plan_trip leave rental cover out, so the same-round find_protections call carries it',()=>{
 const wallet=caseWallet(byId('trip-rental-car-en'));
 const trip=runWalletTool(call('plan_trip',TRIP,0),wallet);
 assert.ok(!JSON.stringify(trip).includes('rental-car'));
 const flight=runWalletTool(call('plan_flight',FLIGHT,0),wallet);
 assert.ok(!flight.protections.coverageTypes.includes('rental-car'));
});

test('the system prompt routes the rental car beside the trip route, once, without a second trip price',()=>{
 assert.match(SYSTEM,/also adds a rental car[^.]*find_protections with type rental-car and choose_card with category car-rental/);
 assert.match(SYSTEM,/never price the trip a second time/);
});
