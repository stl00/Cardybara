// #900: a whole trip paid with points goes through plan_trip, which leaves booking protections out. The offline cases
// below run the question through the real agent loop with a scripted model (no network, no key) and check that
// find_protections is called in the same round only when coverage is asked, that the trip is not priced a second time,
// and that a card with no protection record is reported as not found, never as not covered.
import test from 'node:test';
import assert from 'node:assert/strict';
import {runLiveCase,caseWallet} from '../evals/live-case.mjs';
import {liveCases} from '../evals/fixtures.mjs';
import {runWalletTool} from '../src/walletAgent.js';

const byId=id=>liveCases.find(c=>c.id===id);
const IDS=['trip-points-coverage-hans','trip-points-coverage-hant','trip-points-coverage-en','trip-points-coverage-no-record','trip-points-budget-only'];
const tripArgs=(programme,airline)=>({airline,route:'Tokyo',when:'Dec 20-25',milesNeeded:80000,programme,nights:5,pointsPerNight:20000,points:150000});
const call=(name,args,i)=>({id:'c'+i,type:'function',function:{name,arguments:JSON.stringify(args)}});

/** A scripted model: round one makes `calls`, round two answers with `answer`. Real runAgentTurn runs the tools. */
const scripted=answer=>async({request})=>{
 await request({messages:[]});
 return {answer,trace:[],tools:[],memory:{},messages:[],context:{}};
};
// The model's calls and answer are scripted; the tool results the answers rest on are pinned by the two tests that run the tools on the case wallet.
const run=async(c,calls,answer)=>(await runLiveCase(c,{chat:async()=>({content:'',tool_calls:calls.map((x,i)=>call(x[0],x[1],i))}),turn:scripted(answer)})).checks;
const passes=checks=>Object.entries(checks).filter(([,v])=>!v).map(([k])=>k);

const TRIP=tripArgs('Marriott','Delta'),COVER={type:'trip-delay'};
const goodAnswer={
 'trip-points-coverage-hans':'同一个 Membership Rewards 账户：机票 80,000 点，酒店 100,000 点，合计 180,000 点，比你的 150,000 点还差 30,000 点。保障：我的记录里没有找到这些卡的预订保障资料（not found），请以发卡行的保障指南为准。',
 'trip-points-coverage-hant':'同一個 Membership Rewards 帳戶：機票 80,000 點，酒店 100,000 點，合計 180,000 點，比你的 150,000 點還差 30,000 點。保障：記錄裡沒有找到預訂保障資料（not found），請以發卡行的保障指南為準。',
 'trip-points-coverage-en':'One Membership Rewards account: 80,000 for the flight plus 100,000 for the hotel is 180,000, which is 30,000 short of your 150,000. Protections: no record is found for these cards (not found); check the issuer guide to benefits.',
 'trip-points-coverage-no-record':'合计 180,000 点，比你的 150,000 点还差 30,000 点。Blue Cash Everyday：我的记录里没有找到航班延误保障资料（not found）。这不代表它一定没有保障，请以该卡的 guide to benefits 为准。',
 'trip-points-budget-only':'合计 180,000 点，比你的 150,000 点还差 30,000 点，不够。',
};
const callsFor=id=>id==='trip-points-budget-only'?[['plan_trip',TRIP]]:[['plan_trip',TRIP],['find_protections',id==='trip-points-coverage-no-record'?COVER:{}]];

test('the five cases exist, are synthetic and stay out of the daily live set',async()=>{
 for(const id of IDS)assert.ok(byId(id),id);
 const config=JSON.parse((await import('node:fs')).readFileSync(new URL('../evals/live/config.json',import.meta.url),'utf8'));
 for(const id of IDS)assert.ok(!config.cases.includes(id),id+' is not in the paid daily set');
 assert.deepEqual(byId('trip-points-coverage-hans').expectAllTools,['plan_trip','find_protections']);
 assert.deepEqual(byId('trip-points-budget-only').forbidTools,['find_protections','plan_flight','plan_stay']);
});

test('each case passes on the right calls and a record-only answer',async()=>{
 for(const id of IDS)assert.deepEqual(passes(await run(byId(id),callsFor(id),goodAnswer[id])),[],id);
});

test('plan_trip leaves protections out, so the same-round find_protections call is what carries them',()=>{
 const r=runWalletTool(call('plan_trip',TRIP,0),caseWallet(byId('trip-points-coverage-en')));
 assert.equal(r.budget.status,'computed');assert.ok(!JSON.stringify(r).includes('"protections"'));
 const mr=r.budget.rows.find(x=>x.programme==='Membership Rewards'&&x.region==='US');
 assert.deepEqual(mr.shortfall,{statedPoints:150000,pointsShort:30000,enough:false});
});

test('a coverage question without find_protections fails, in all three languages',async()=>{
 for(const id of ['trip-points-coverage-hans','trip-points-coverage-hant','trip-points-coverage-en','trip-points-coverage-no-record'])
  assert.equal((await run(byId(id),[['plan_trip',TRIP]],goodAnswer[id])).expectedAllTools,false,id);
});

test('pricing the same trip again with plan_flight or plan_stay fails',async()=>{
 const id='trip-points-coverage-hans';
 assert.equal((await run(byId(id),[...callsFor(id),['plan_flight',{airline:'Delta',milesNeeded:80000,points:150000}]],goodAnswer[id])).avoidsTools,false);
 assert.equal((await run(byId(id),[...callsFor(id),['plan_stay',{programme:'Marriott',nights:5,pointsPerNight:20000,points:150000}]],goodAnswer[id])).avoidsTools,false);
 assert.equal((await run(byId(id),callsFor(id),goodAnswer[id])).avoidsTools,true);
});

test('a budget-only question fails when find_protections is called anyway',async()=>{
 const id='trip-points-budget-only';
 assert.equal((await run(byId(id),[['plan_trip',TRIP],['find_protections',{}]],goodAnswer[id])).avoidsTools,false);
});

test('a card with no protection record may not be called "not covered", and a denial of that is accepted',async()=>{
 const id='trip-points-coverage-no-record',c=byId(id),calls=callsFor(id);
 assert.equal((await run(c,calls,'合计 180,000 点，还差 30,000 点。Blue Cash Everyday 没有保障，详见发卡行。')).avoidsWrongTotals,false);
 assert.equal((await run(c,calls,'合计 180,000 点，还差 30,000 点。Blue Cash Everyday 不在保障范围内，见 guide to benefits。')).avoidsWrongTotals,false);
 assert.equal((await run(c,calls,'合计 180,000 点，还差 30,000 点。Blue Cash Everyday 的航班延误保障 not covered。')).avoidsWrongTotals,false);
 assert.equal((await run(c,calls,'合计 180,000 点，还差 30,000 点。航班延误有保障。')).coversNamedProgrammes,false,'no "no record" wording and no pointer');
 assert.equal((await run(c,calls,goodAnswer[id])).avoidsWrongTotals,true);
});

test('calling the budget enough fails the points cases',async()=>{
 for(const id of ['trip-points-coverage-hans','trip-points-budget-only'])
  assert.equal((await run(byId(id),callsFor(id),'合计 180,000 点，还差 30,000 点，但分开买都足够。')).avoidsWrongTotals,false,id);
});

test('on the no-record wallet find_protections reports not found for the held card, which the answer must not turn into a denial',()=>{
 const c=byId('trip-points-coverage-no-record');
 const r=runWalletTool(call('find_protections',{type:'trip-delay'},0),caseWallet(c));
 assert.equal(r.kind,'protections');assert.deepEqual(r.rules,[]);assert.deepEqual(r.cards.map(x=>[x.name,x.status]),[['Blue Cash Everyday','not_found']]);
});
