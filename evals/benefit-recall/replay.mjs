// Offline replay of a stored shipped-path report (#719): each stored find_benefits call is run again through
// runWalletToolAsync on the current code, with a stub judge instead of the model. No model, no network, no key.
// The model's tool choice is fixed by the report, so this measures retrieval and judge-gate changes only; routing changes
// (which tool the model calls) need a live run.
//   keep:   the judge keeps every list it is asked about (= the search alone; recall the judge cannot lower further)
//   reject: the judge rejects every list it is asked about (= the most noise the gate can let the judge remove)
import {askShipped,revisionIds} from './shipped-path.mjs';
import {K} from './lib.mjs';
import {creditRuleIds,protectionRuleIds} from './live-score.mjs';

const mean=xs=>xs.length?xs.reduce((a,b)=>a+b,0)/xs.length:null;

// The stored row's find_benefits calls, written again by a stub model in one round.
const replayChat=calls=>async messages=>({role:'assistant',content:null,tool_calls:messages.some(m=>m.role==='tool')||!calls.length?undefined:calls.map((args,i)=>({id:'r'+i,type:'function',function:{name:'find_benefits',arguments:JSON.stringify(args)}}))});

export async function replaySet(set,storedRows,{judge='keep'}={}){
 const {golden,portfolios,questions,score}=set,idOf=revisionIds(golden.asOf),byId=new Map(questions.map(q=>[q.id,q])),rows=[];
 const judgeComplete=async()=>judge==='reject'?'{"answers":[]}':'{"answers":[1]}';
 for(const stored of storedRows){
  const q=byId.get(stored.id);if(!q||stored.error)continue;
  const calls=stored.searched?stored.calls||[]:[];
  const r=await askShipped(q,{cards:portfolios[q.portfolio].cards,day:golden.asOf,chat:replayChat(calls),judgeComplete,idOf});
  const ranked=[...r.rank].sort((a,b)=>a[1]-b[1]||a[0].localeCompare(b[0])),s=score(q,{ranked,total:r.total});
  // Reports from #719 on keep the other tools' arguments: their credit and protection rules then join after the
  // find_benefits results (as the earlier live recall eval scored them). Informational only; the #575 target counts find_benefits.
  let toolsRecall=null;
  if(stored.otherCalls){
   const cards=portfolios[q.portfolio].cards,seen=new Set(ranked.map(([id])=>id)),of=name=>stored.otherCalls.filter(t=>t.name===name&&t.args);
   const extra=[...of('query_credits').flatMap(t=>creditRuleIds(t.args,cards,golden.asOf).slice(0,K)),...of('find_protections').flatMap(t=>protectionRuleIds(t.args,cards,golden.asOf))].filter(id=>!seen.has(id)&&seen.add(id));
   toolsRecall=score(q,{ranked:[...ranked,...extra.map((id,i)=>[id,ranked.length+1+i])],total:r.total+extra.length}).recall;
  }
  rows.push({id:q.id,absent:q.type==='absent',scored:q.type!=='absent'&&!q.ambiguous,searched:calls.length>0,judgeAsked:r.judgeAsked>0,noisy:q.type==='absent'?s.spurious>0:null,recall:s.recall,toolsRecall,returned:s.returned});
 }
 const scored=rows.filter(x=>x.scored),absent=rows.filter(x=>x.absent),searched=rows.filter(x=>x.searched);
 return {judge,questions:rows.length,scored:scored.length,absent:absent.length,
  recallAt12:mean(scored.map(x=>x.recall)),
  // null unless the stored report kept the other tools' arguments
  toolsRecallAt12:scored.length&&scored.every(x=>x.toolsRecall!=null)?mean(scored.map(x=>x.toolsRecall)):null,noise:mean(absent.map(x=>x.noisy?1:0)),
  judgeShareOfSearched:mean(searched.map(x=>x.judgeAsked?1:0)),
  // Scored questions the gate now sends to the judge: where a wrong rejection could cost recall.
  scoredJudged:scored.filter(x=>x.searched&&x.judgeAsked).length,
  stillNoisy:absent.filter(x=>x.noisy).map(x=>x.id),noisyUnjudged:absent.filter(x=>x.noisy&&!x.judgeAsked).map(x=>x.id),
  searchedMissed:scored.filter(x=>x.searched&&x.recall<1).map(x=>x.id),k:K,rows};
}
