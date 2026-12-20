// The held-out gate for a PWA production deploy (#1254): no candidate ZIP or report, only the frozen set and this commit's code.
// Takes its inputs as arguments so tests can inject a tampered hash or a low pass rate.
export function holdoutWebGate({sha256,manifest,run}){
 if(sha256!==manifest.sha256)return {ok:false,lines:['evals/holdout does not match its frozen manifest.']};
 const result=run(),failed=result.cases.filter(c=>!c.passed).map(c=>c.id);
 const summary={dataset:result.dataset,passed:result.passed,total:result.total,minPassRate:manifest.minPassRate,failed};
 const ok=result.total>0&&result.passed/result.total>=manifest.minPassRate;
 return {ok,lines:[JSON.stringify(summary)]};
}
