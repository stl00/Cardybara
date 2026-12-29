// Scheduled live assistant eval (stl00/Cardybara#40). Runs a pinned, capped set of the development live cases on
// the real model, judges each case over repeated attempts, and compares the result with the last good run.
//
//   node scripts/live-eval.mjs --out=dir [--transcripts=dir] [--baseline=report.json] [--accept]   real model, API cost
//   node scripts/live-eval.mjs --out=dir --dry-run [--fail=id,id]              no network, no key
//   node scripts/live-eval.mjs --target=hosted --version=<id> --out=dir        the deployed Worker, pinned to one version
//        [--url=<gateway>]; no credential (the gateway needs none; its per-client daily cap applies)
//   node scripts/live-eval.mjs --target=hosted --dry-run --out=dir             the hosted transport on an in-process gateway
//                                                                              with a canned provider: no network, no code
//
// The key comes only from the DEEPSEEK_API_KEY environment variable and is never written anywhere. The report
// holds case ids, check outcomes, tool names, error codes, token counts and spend: no questions, answers or model text. The answer
// text and tool calls of failing tries go to transcripts.json in --transcripts (default <out>-transcripts), a separate
// artifact, scrubbed and capped, and only for the synthetic wallet.
// Exit 0: good run (it becomes the next baseline). Exit 1: regression. Exit 2: the run could not be made, including a
// model provider that refused requests for account, quota or availability reasons (report status infrastructure_error).
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

const root=resolve(fileURLToPath(new URL('..',import.meta.url)));

/** The pinned cases, in config order. Unknown ids and a list over the cap are configuration errors, not skips. */
export function selectCases(config,liveCases){
 const byId=new Map(liveCases.map(c=>[c.id,c])),unknown=config.cases.filter(id=>!byId.has(id));
 if(unknown.length)throw Error('unknown live eval case: '+unknown.join(', '));
 if(new Set(config.cases).size!==config.cases.length)throw Error('duplicate live eval case');
 if(config.cases.length>config.maxCases)throw Error(`live eval lists ${config.cases.length} cases, over the cap of ${config.maxCases}`);
 if(!(config.passesNeeded>=1&&config.passesNeeded<=config.attempts))throw Error('passesNeeded must be between 1 and attempts');
 if(config.confirmAttempts!==undefined&&!(Number.isInteger(config.confirmAttempts)&&config.confirmAttempts>=0))throw Error('confirmAttempts must be a non-negative integer');
 if(!(config.budgetUsd>0))throw Error('budgetUsd must be positive');
 return config.cases.map(id=>byId.get(id));
}

/** A case is decided once enough attempts passed, or too many failed for the rest to reach the bar. */
export function verdict(passes,fails,{attempts,passesNeeded}){
 if(passes>=passesNeeded)return 'pass';
 if(fails>attempts-passesNeeded)return 'fail';
 return null;
}

/**
 * Run every case until it is decided or the budget stops the run. `runCase(c)` returns {checks, detail};
 * `spend` is the meter from evals/multiturn/live.mjs. A case the budget cut short is `not_run`, never a failure.
 * A try the model provider refused for account, quota or availability reasons (`detail.provider.infrastructure`,
 * #709) stops the run: the case is `infrastructure_error`, not a failure, and the rest are `not_run`, because every
 * later request would meet the same refusal and be charged its worst case.
 */
export async function runLiveEval({config,cases,runCase,spend,log=()=>{},baseline=null}){
 const results=[],transcripts=[],before=new Map((baseline?.cases||[]).map(c=>[c.id,c.status])),confirmAttempts=config.confirmAttempts||0;
 let stopped=null;
 for(const c of cases){
  const tries=[];let passes=0,fails=0,decided=null,unstable=null,unconfirmed=false;
  // One attempt: run the case once and record it. Returns false when a provider refusal ended the case.
  const attempt=async()=>{
   const spentBefore=spend.spent(),r=await runCase(c),passed=Object.values(r.checks).every(Boolean);
   passed?passes++:fails++;
   const provider=r.detail?.provider;
   tries.push({passed,checks:r.checks,toolNames:r.detail?.toolNames||[],...(r.detail?.error?{error:r.detail.error}:{}),...(r.detail?.errorCode?{errorCode:r.detail.errorCode}:{}),...(provider?{provider:{category:provider.category,httpStatus:provider.httpStatus}}:{}),...(r.detail?.codes?{codes:r.detail.codes}:{}),ms:r.detail?.ms??null,usd:+(spend.spent()-spentBefore).toFixed(5)});
   if(!passed&&r.detail?.transcript)transcripts.push({id:c.id,attempt:tries.length,failedChecks:Object.entries(r.checks).filter(([,ok])=>!ok).map(([k])=>k),...(r.detail.error?{error:r.detail.error}:{}),...(r.detail.codes?{codes:r.detail.codes}:{}),transcript:r.detail.transcript});
   if(!passed&&provider?.infrastructure){fails--;decided='infrastructure_error';stopped={reason:'infrastructure',before:c.id,category:provider.category,httpStatus:provider.httpStatus};return false;}
   return true;
  };
  while(!decided&&tries.length<config.attempts){
   if(!spend.canStartDialogue()){stopped={reason:'budget',before:c.id};break;}
   if(!await attempt())break;
   decided=verdict(passes,fails,config);
  }
  // Confirmation (#1302): a case that would be a regression gets more attempts, pooled with the first ones and judged
  // at the same ratio (passesNeeded of attempts). It runs inside the same meter, so the cap holds; a failure the
  // budget leaves unconfirmed stays a regression.
  if(decided==='fail'&&confirmAttempts>0&&before.get(c.id)==='pass'){
   const pooled=config.attempts+confirmAttempts,bar=Math.ceil(config.passesNeeded*pooled/config.attempts);
   // The whole confirmation batch runs unless the bar is reached first, so a failing case is always looked at again.
   const firstBatch=tries.length;
   while(decided==='fail'){
    if(passes>=bar){decided='pass';unstable={passes,attempts:tries.length,bar};break;}
    if(tries.length>=firstBatch+confirmAttempts)break;
    if(!spend.canStartDialogue()){unconfirmed=true;stopped=stopped||{reason:'budget',before:c.id};break;}
    if(!await attempt())break;
   }
  }
  results.push({id:c.id,status:decided||'not_run',passes,fails,tries,...(unstable?{unstable}:{}),...(unconfirmed?{unconfirmed:true}:{})});
  log(`${c.id}: ${decided||'not_run'} (${passes}/${tries.length})${unstable?' unstable, confirmed':''}${unconfirmed?' unconfirmed for budget':''}${stopped?.reason==='infrastructure'?` ${stopped.category}${stopped.httpStatus?', HTTP '+stopped.httpStatus:''}`:''}`);
  if(stopped)break;
 }
 for(const c of cases.slice(results.length))results.push({id:c.id,status:'not_run',passes:0,fails:0,tries:[]});
 return {results,stopped,transcripts};
}

/**
 * Compare with the last good run. A regression is a case that passed there and fails now. A case that was not run
 * keeps its baseline status, so a budget stop neither hides nor invents a regression. A case that has never passed
 * is listed as failing but is not a regression.
 */
export function compare(results,baseline){
 const before=new Map((baseline?.cases||[]).map(c=>[c.id,c.status]));
 const cases=results.map(r=>r.status==='not_run'&&before.has(r.id)?{...r,status:before.get(r.id),carried:true}:r);
 const regressions=cases.filter(c=>!c.carried&&c.status==='fail'&&before.get(c.id)==='pass').map(c=>c.id);
 const failing=cases.filter(c=>c.status==='fail'&&!regressions.includes(c.id)).map(c=>c.id);
 const fixed=cases.filter(c=>!c.carried&&c.status==='pass'&&before.get(c.id)==='fail').map(c=>c.id);
 const notRun=cases.filter(c=>c.carried||c.status==='not_run').map(c=>c.id);
 const infrastructure=cases.filter(c=>c.status==='infrastructure_error').map(c=>c.id);
 const unstable=cases.filter(c=>!c.carried&&c.unstable).map(c=>c.id),unconfirmed=cases.filter(c=>!c.carried&&c.unconfirmed&&regressions.includes(c.id)).map(c=>c.id);
 return {cases,regressions,failing,fixed,notRun,infrastructure,unstable,unconfirmed};
}

export const TRANSCRIPT_CAP=4000;
const SECRET_SHAPES=[/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{8,}/g,/\bcdy_[A-Za-z0-9_-]{8,}/g,/\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{12,}/g,/\bBearer\s+[A-Za-z0-9._~+\/=-]{8,}/gi,/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g,/[A-Za-z0-9_+\/=-]{40,}/g];
/** Replace anything that looks like a key or token, and any literal secret the run held. */
export function scrub(text,secrets=[]){
 let out=String(text);
 for(const s of secrets.filter(x=>typeof x==='string'&&x.length>=8))out=out.split(s).join('[redacted]');
 for(const re of SECRET_SHAPES)out=out.replace(re,'[redacted]');
 return out;
}
const scrubValue=(v,secrets)=>typeof v==='string'?scrub(v,secrets):Array.isArray(v)?v.map(x=>scrubValue(x,secrets)):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,scrubValue(x,secrets)])):v;

/**
 * The text of failing tries, for the separate `live-eval-transcripts` artifact. Refuses a run that did not use the
 * synthetic wallet. Each answer is capped and scrubbed; passing tries contribute nothing.
 */
export function buildTranscripts({report,run,secrets=[]}){
 if(report.syntheticWallet!==true)throw Error('transcripts are kept only for the synthetic wallet');
 const tries=(run.transcripts||[]).map(t=>({id:t.id,attempt:t.attempt,failedChecks:t.failedChecks,...(t.error?{error:t.error}:{}),...(t.codes?{codes:t.codes}:{}),
  answer:scrub(t.transcript.answer||'',secrets).slice(0,TRANSCRIPT_CAP),answerTruncated:(t.transcript.answer||'').length>TRANSCRIPT_CAP,toolCalls:scrubValue(t.transcript.toolCalls||[],secrets),
  ...(t.transcript.graded?{graded:t.transcript.graded}:{}),...(t.transcript.modelTexts?{modelTexts:t.transcript.modelTexts.map(x=>scrub(x,secrets).slice(0,TRANSCRIPT_CAP))}:{})}));
 return {schema:1,kind:'live-eval-transcripts',syntheticWallet:true,model:report.model,commit:report.commit,createdAt:report.createdAt,tries};
}

export function summary(report){
 const failedChecks=c=>[...new Set(c.tries.filter(t=>!t.passed).flatMap(t=>[...Object.entries(t.checks).filter(([,ok])=>!ok).map(([k])=>k),...(t.error?[t.error]:[])]))].join(', ');
 const line=id=>{const c=report.cases.find(x=>x.id===id);return `- \`${id}\`: ${c.passes} of ${c.tries.length} attempts passed${failedChecks(c)?'; failed checks: '+failedChecks(c):''}`;};
 const out=[`**Live assistant eval: ${report.status}**`,'',`Model \`${report.model}\`${report.target==='hosted'?`, hosted Worker version \`${report.version}\``:''}, commit \`${report.commit||'unknown'}\`, ${report.cases.filter(c=>c.status==='pass').length} of ${report.cases.length} cases passing, spend $${report.spend.usd.toFixed(4)} of a $${report.budgetUsd} cap.`,`Compared with: ${report.newBaselineCandidate?'a report of another Worker version, so this run is a new baseline candidate, not a regression check':report.baseline?`last good run at \`${report.baseline.commit||'unknown'}\` (${report.baseline.createdAt})`:'no earlier good run'}.`];
 if(report.regressions.length)out.push('','Passed in the last good run and fail now:',...report.regressions.map(line));
 if(report.unconfirmed?.length)out.push('','Not confirmed for budget (the confirmation batch could not start within the cap, so these stay regressions): '+report.unconfirmed.map(id=>'`'+id+'`').join(', '));
 if(report.unstable?.length)out.push('','Unstable (failed the first attempts, passed after a confirmation batch; not a regression):',...report.unstable.map(id=>{const c=report.cases.find(x=>x.id===id);return `- \`${id}\`: ${c.passes} of ${c.tries.length} attempts passed (bar ${c.unstable.bar})`;}));
 if(report.failing.length)out.push('','Failing, and not passing in the last good run either:',...report.failing.map(line));
 if(report.fixed.length)out.push('','Passing again: '+report.fixed.map(id=>'`'+id+'`').join(', '));
 const st=report.stopped;
 if(st?.reason==='infrastructure')out.push('',`The run stopped at \`${st.before}\`: the model provider refused the request (${st.category}${st.httpStatus?', HTTP '+st.httpStatus:''}). This says nothing about the assistant and is not a regression; check the provider account, key and quota, then run again.`);
 if(report.notRun.length)out.push('',`Not run${st?.reason==='budget'?' (budget reached)':st?.reason==='infrastructure'?' (provider refused)':''}: `+report.notRun.map(id=>'`'+id+'`').join(', '));
 if(report.accepted)out.push('','This run was accepted as the new baseline by hand.');
 out.push('','Synthetic wallet only. The report holds check outcomes and tool names, no model text. Failing tries keep their answer text in the separate `live-eval-transcripts` artifact (14 days).');
 return out.join('\n')+'\n';
}

/** Build the report. `accept` makes this run the baseline whatever it shows (the owner's manual override). */
export function buildReport({config,run,baseline,spend,accept=false,dryRun=false,commit=null,now=new Date(),target='own-key',version=null}){
 // A hosted report is about one Worker version. Another version's report is not a standard to regress from: this run
 // becomes a baseline candidate on its own terms.
 const newVersion=target==='hosted'&&!!baseline&&baseline.version!==version;
 if(newVersion)baseline=null;
 // A run the provider stopped (#709) is neither good, so it never becomes a baseline, nor a regression of the assistant.
 const c=compare(run.results,baseline),status=c.regressions.length&&!accept?'regression':run.stopped?.reason==='infrastructure'?'infrastructure_error':'good';
 return {schema:1,kind:'live-eval',status,accepted:accept&&c.regressions.length>0,mode:dryRun?'dry-run':'live',target,...(target==='hosted'?{version}:{}),...(newVersion?{newBaselineCandidate:true}:{}),syntheticWallet:true,model:config.model,commit,createdAt:now.toISOString(),budgetUsd:config.budgetUsd,attempts:config.attempts,passesNeeded:config.passesNeeded,confirmAttempts:config.confirmAttempts||0,
  baseline:baseline?{commit:baseline.commit||null,createdAt:baseline.createdAt||null}:null,
  spend:{usd:+spend.spent().toFixed(5),...spend.usage},...(run.stopped?{stopped:run.stopped}:{}),
  regressions:c.regressions,failing:c.failing,fixed:c.fixed,unstable:c.unstable,unconfirmed:c.unconfirmed,notRun:c.notRun,infrastructure:c.infrastructure,cases:c.cases};
}

async function main(){
 const arg=name=>process.argv.find(a=>a.startsWith(`--${name}=`))?.slice(name.length+3),flag=name=>process.argv.includes('--'+name);
 const out=resolve(arg('out')||resolve(root,'.debug/live-eval')),dryRun=flag('dry-run'),target=arg('target')||'own-key';
 if(!['own-key','hosted'].includes(target))throw Error('--target must be own-key or hosted');
 const DRY_VERSION='00000000-0000-4000-8000-000000000000',version=target==='hosted'?(arg('version')||(dryRun?DRY_VERSION:null)):null;
 if(target==='hosted'&&!version)throw Error('--target=hosted needs --version=<Worker version id>');
 const config=JSON.parse(await readFile(resolve(root,'evals/live/config.json'),'utf8'));
 const {liveCases}=await import('../evals/fixtures.mjs'),{meter,priceFor}=await import('../evals/multiturn/live.mjs');
 const cases=selectCases(config,liveCases),spend=meter({price:priceFor(config.model),budget:config.budgetUsd});
 let baseline=null;
 if(arg('baseline')){try{baseline=JSON.parse(await readFile(resolve(arg('baseline')),'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
  if(baseline&&(baseline.kind!=='live-eval'||baseline.status!=='good'||baseline.mode!==(dryRun?'dry-run':'live')||(baseline.target||'own-key')!==target))throw Error('baseline is not a good live-eval report of this mode');}
 let runCase;
 if(target==='hosted'){
  const {hostedPost,hostedTurn,PRODUCTION_URL,EVAL_ORIGIN}=await import('../evals/hosted-turn.mjs'),failing=new Set((arg('fail')||'').split(',').filter(Boolean));
  let fetchImpl=fetch,base=arg('url')||PRODUCTION_URL;
  if(dryRun){
   // The real transport and the real Worker code on in-memory bindings; the provider is canned. Only "an answer arrived" is judged.
   const {localGateway}=await import('../gateway/src/local.mjs'),{providerResponse}=await import('../tests/helpers/agent-target.mjs'),{context}=await import('../evals/fixtures.mjs');
   const g=localGateway({vars:{ALLOWED_ORIGINS:EVAL_ORIGIN,DAILY_REQUESTS_PER_CLIENT:'1000000',DAILY_TOKENS_PER_CLIENT:'1000000000',DAILY_USD_PER_CLIENT:'1000000',MONTHLY_BUDGET_USD:'1000000'},now:()=>Date.parse(context.day+'T12:00:00Z'),
    fetch:async(url,init)=>providerResponse({content:'Mock provider reply.'},{stream:JSON.parse(init.body).stream,signal:init.signal})});
   fetchImpl=(url,init)=>g.handle(new Request(url,init));base='https://gateway.test';
   const turn=hostedTurn({post:hostedPost({base,version,fetch:fetchImpl})});
   runCase=async c=>{spend.record({prompt_tokens:1000,completion_tokens:100});const r=await turn({history:[],memory:{},question:c.question,context});return {checks:{completed:!!r.answer.trim()&&!failing.has(c.id)},detail:{toolNames:[],ms:0,transcript:{answer:r.answer,toolCalls:[]}}};};
  }else{
   const {runLiveCase}=await import('../evals/live-case.mjs'),post=hostedPost({base,version,fetch:fetchImpl});
   // The gateway reports no usage here, so every request of a turn is charged its worst case (twice, for the repair): the cap holds.
   const metered=async(body,options)=>{spend.unmetered();spend.unmetered();return post(body,options);};
   const turn=hostedTurn({post:metered});
   runCase=c=>runLiveCase(c,{chat:async()=>{throw Error('unused');},turn});
  }
 }else if(dryRun){
  // Same path with no model: every case passes unless named in --fail, and each attempt is charged one small call.
  const failing=new Set((arg('fail')||'').split(',').filter(Boolean));
  runCase=async c=>{spend.record({prompt_tokens:1000,completion_tokens:100});return {checks:{completed:!failing.has(c.id)},detail:{toolNames:[],ms:0,transcript:{answer:'Dry run: no model was asked.',toolCalls:[]}}};};
 }else{
  const key=process.env.DEEPSEEK_API_KEY;if(!key)throw Error('DEEPSEEK_API_KEY is not set');
  // The model is pinned by the config, whatever the environment says.
  const env={DEEPSEEK_API_KEY:key,DEEPSEEK_MODEL:config.model},{chatAgent}=await import('./chat-agent.mjs'),{runLiveCase}=await import('../evals/live-case.mjs');
  // A call that reports no usage, or fails after it may have been billed, is charged its worst case.
  const chat=async payload=>{let metered=false;try{const m=await chatAgent(env,payload,fetch,undefined,{onUsage:x=>{metered=true;spend.record(x);}});if(!metered)spend.unmetered();return m;}catch(error){if(!metered)spend.unmetered();throw error;}};
  runCase=c=>runLiveCase(c,{chat});
 }
 const run=await runLiveEval({config,cases,runCase,spend,log:console.log,baseline:target==='hosted'&&baseline?.version!==version?null:baseline});
 const report=buildReport({config,run,baseline,spend,accept:flag('accept'),dryRun,commit:process.env.GITHUB_SHA||null,target,version});
 await mkdir(out,{recursive:true});
 await writeFile(resolve(out,'report.json'),JSON.stringify(report,null,2)+'\n');
 await writeFile(resolve(out,'summary.md'),summary(report));
 const transcriptsDir=resolve(arg('transcripts')||out+'-transcripts');
 await mkdir(transcriptsDir,{recursive:true});
 await writeFile(resolve(transcriptsDir,'transcripts.json'),JSON.stringify(buildTranscripts({report,run,secrets:[process.env.DEEPSEEK_API_KEY]}),null,2)+'\n');
 console.log(JSON.stringify({status:report.status,usd:report.spend.usd,regressions:report.regressions,failing:report.failing,notRun:report.notRun,...(report.stopped?.reason==='infrastructure'?{stopped:report.stopped}:{}),report:resolve(out,'report.json')}));
 // A provider refusal is a run that could not be made (2), not a regression (1): the workflow still fails, but the
 // regression issue is neither opened nor closed by it.
 if(report.status!=='good')process.exitCode=report.status==='infrastructure_error'?2:1;
 // The in-process gateway of the hosted dry run leaves provider timers behind; the report is written, so end here.
 if(target==='hosted'&&dryRun)process.exit(process.exitCode||0);
}
if(import.meta.url===pathToFileURL(process.argv[1]||'').href)main().catch(error=>{console.error('live eval could not run: '+error.message);process.exitCode=2;});
