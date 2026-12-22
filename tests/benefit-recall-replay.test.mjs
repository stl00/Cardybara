// #719: fixes for the shipped find_benefits path found by the offline breakdown of the #575 live run, and the offline
// replay that re-scores a stored run. Synthetic dev portfolios only; no model, no network, no key.
import test from 'node:test';
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {loadGolden} from '../evals/benefit-recall/lib.mjs';
import {replaySet} from '../evals/benefit-recall/replay.mjs';
import {runShippedSet} from '../evals/benefit-recall/shipped-path.mjs';
import {searchBenefitKnowledge} from '../src/benefitSearch.js';
import {isWeakMatch,JUDGE_GATE} from '../src/benefitAnswerJudge.js';
import {SYSTEM} from '../src/chatProtocol.js';
import {agentTools as tools} from '../src/walletAgent.js';

const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
const dev=await loadGolden(resolve(root,'evals/benefit-recall/golden.json'));
const question=id=>dev.questions.find(q=>q.id===id);
const search=(id,{query,cardName,region,...filters})=>{const q=question(id);return searchBenefitKnowledge(query,dev.portfolios[q.portfolio].cards,dev.golden.asOf,filters);};

test('a filtered search that finds a few rules is topped up from the same search without scenario and category',()=>{
 // The model picked credit + entertainment; the Apple TV credit sits outside that scenario and was cut (dev e-streaming-en).
 const r=search('e-streaming-en',{query:'streaming subscription credit 流媒体 订阅 报销',category:'credit',scenarioId:'entertainment'});
 const ids=r.rules.map(x=>x.id),apple='rule.chase-us-chase-sapphire-preferred-credit-card.apple-tv';
 assert.ok(ids.includes(apple),'the rule outside the chosen scenario comes back');
 const firstWide=r.rules.findIndex(x=>x.retrieval.widened);
 assert.ok(firstWide>0&&r.rules.slice(firstWide).every(x=>x.retrieval.widened),'widened rules rank after every filtered rule');
 assert.ok(r.rules.filter(x=>x.retrieval.widened).length<=3);
 // Same for a scenario-only filter (dev e-chauffeur: the chauffeur benefit is not tagged airport).
 assert.ok(search('e-chauffeur',{query:'专车 接送机 airport transfer 接送 机场',scenarioId:'airport'}).rules.some(x=>x.id==='rule.citi-us-citi-strata-elite-card.blacklane'));
});

test('an empty filtered result, an unfiltered search and a full page are not widened',()=>{
 const empty=search('c-rideshare-typo',{query:'rideshare 网约车 Uber Lyft credit',category:'credit'});
 assert.equal(empty.rules.length,0);assert.equal(empty.widened,undefined);
 const plain=search('c-delta-en',{query:'Delta 达美 权益 perks SkyMiles'});
 assert.ok(plain.rules.every(x=>!x.retrieval.widened));
 const full=search('db-phone-en',{query:'phone bill credit 手机费',category:'credit'});
 if(full.rules.length>=12)assert.ok(full.rules.every(x=>!x.retrieval.widened));
});

test('the judge gate reads only filtered rules, so a widened rule cannot make a weak match look strong',()=>{
 const rule=(score,extra={})=>({retrieval:{score,worded:false,...extra}});
 assert.equal(isWeakMatch([rule(9),rule(40,{worded:true,widened:true})]),true);
 assert.equal(isWeakMatch([rule(40,{worded:true,widened:true})]),false,'only widened rules: nothing filtered to judge on');
 // Chosen on the dev set's live calls (#719): no worded rule and top score below 21.
 assert.deepEqual(JUDGE_GATE,{topScoreBelow:25,requireNoWorded:true,wordedTopScoreBelow:14});
 assert.equal(isWeakMatch([rule(19.4)]),true,'a 19-point match with no worded rule is now judged');
 assert.equal(isWeakMatch([rule(19.4,{worded:true})]),false);
 // Second pass (#719): 21–24 points with no worded rule is judged; a worded match below 14 is judged; 14+ worded stays strong.
 assert.equal(isWeakMatch([rule(24.2)]),true,'a 24-point match with no worded rule is now judged');
 assert.equal(isWeakMatch([rule(25)]),false);
 assert.equal(isWeakMatch([rule(13.4,{worded:true})]),true,'a low worded match is now judged');
 assert.equal(isWeakMatch([rule(15.4,{worded:true})]),false,'a worded match from 14 up stays strong');
});

test('the prompt and tool descriptions send "does my card have / cover X" to find_benefits alongside other tools',()=>{
 assert.match(SYSTEM,/whether a held card has, gives, covers, offsets or reimburses something[^.]*call find_benefits in that same round/);
 assert.match(SYSTEM,/call find_protections together with find_benefits \(category protection\)/);
 const desc=name=>tools.find(t=>t.function.name===name).function.description;
 assert.match(desc('find_protections'),/Call find_benefits \(category protection\) in the same round/);
 assert.match(desc('choose_card'),/also call find_benefits in the same round/);
 assert.match(desc('query_credits'),/call find_benefits first/);
});

test('the shipped report keeps the other tools\' arguments, and the replay re-scores stored rows offline',async()=>{
 const qs=dev.questions.filter(q=>q.type!=='absent'&&!q.ambiguous).slice(0,25),set={...dev,questions:qs};
 const chat=async(messages,q)=>({role:'assistant',content:null,tool_calls:messages.some(m=>m.role==='tool')?undefined:[{id:'p',type:'function',function:{name:'find_protections',arguments:'{}'}},...q.rewrite.map((args,i)=>({id:'c'+i,type:'function',function:{name:'find_benefits',arguments:JSON.stringify(args)}}))]});
 const live=await runShippedSet(set,{chat,judgeComplete:async()=>'{"answers":[1]}'});
 assert.ok(live.rows.every(r=>r.otherCalls.length===1&&r.otherCalls[0].name==='find_protections'&&r.otherCalls[0].args));
 const replay=await replaySet(set,live.rows,{judge:'keep'});
 assert.equal(replay.recallAt12,live.recallAt12,'the replay of a run on the same code gives the same recall');
 assert.ok(replay.toolsRecallAt12>=replay.recallAt12,'crediting other tools never lowers recall');
 // A stored row with no find_benefits call scores as a miss, as in the live run; old reports without otherCalls give null.
 const silent=await replaySet(set,qs.map(q=>({id:q.id,searched:false,calls:[]})));
 assert.equal(silent.recallAt12,0);assert.equal(silent.toolsRecallAt12,null);
});
