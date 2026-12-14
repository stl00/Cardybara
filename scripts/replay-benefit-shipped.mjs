// Re-score a stored shipped-path report (scripts/eval-benefit-shipped-live.mjs) on the current code, offline (#719).
// No model, no network, no key, no spend: the stored find_benefits calls run again with a stub judge.
//   node scripts/replay-benefit-shipped.mjs [--report=evals/latest-benefit-recall-shipped.json]
// Prints, per set: recall@12 and no-answer noise with a keep-all judge (the search alone) and with a reject-all judge
// (the floor the gate allows), the share of searched questions the gate sends to the judge, and the ids still noisy
// without reaching the judge. Tool choice is fixed by the report, so routing changes are not measured here.
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {loadGolden} from '../evals/benefit-recall/lib.mjs';
import {replaySet} from '../evals/benefit-recall/replay.mjs';

const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
const arg=(name,d)=>process.argv.find(a=>a.startsWith(`--${name}=`))?.slice(name.length+3)??d;
const report=JSON.parse(await readFile(resolve(arg('report',resolve(root,'evals/latest-benefit-recall-shipped.json'))),'utf8'));
const pct=x=>x==null?'-':(100*x).toFixed(1)+'%';
console.log(`replaying ${report.runId}${report.dryRun?' (dry run report)':''}`);
for(const [name,stored] of Object.entries(report.sets||{})){
 const set=await loadGolden(resolve(root,`evals/benefit-recall/${name}.json`));
 const keep=await replaySet(set,stored.rows,{judge:'keep'}),reject=await replaySet(set,stored.rows,{judge:'reject'});
 const stored12=stored.recallAt12,storedNoise=stored.noise;
 console.log(`${name}: recall@12 ${pct(keep.recallAt12)} keep-all judge / ${pct(reject.recallAt12)} reject-all (stored live ${pct(stored12)}, n=${keep.scored}) · noise ${pct(keep.noise)} keep-all / ${pct(reject.noise)} reject-all (stored live ${pct(storedNoise)}, n=${keep.absent}) · judge asked on ${pct(keep.judgeShareOfSearched)} of searched, ${keep.scoredJudged} scored`);
 if(keep.absent)console.log(`${name}: noisy and never judged: ${keep.noisyUnjudged.join(', ')||'none'}`);
 if(keep.toolsRecallAt12!=null)console.log(`${name}: recall@12 crediting query_credits and find_protections results too ${pct(keep.toolsRecallAt12)} (informational; the #575 target counts find_benefits only)`);
 if(keep.scored)console.log(`${name}: searched but missed: ${keep.searchedMissed.join(', ')||'none'}`);
}
