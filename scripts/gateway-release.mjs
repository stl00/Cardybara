#!/usr/bin/env node
// Staged release of the hosted gateway (stl00/Cardybara#258; steps in docs/GATEWAY.md, "Release"). Owner/ops tool:
// nothing here runs in CI on pull requests, and every step names the Worker version it acts on.
//
//   node scripts/gateway-release.mjs upload                          new version at 0% traffic; prints its version id
//                                                                    tagged with the checked-out commit (see `tag`)
//   node scripts/gateway-release.mjs tag                             prints the Worker version tag of the checked-out tree:
//                                                                    12-hex commit id, plus -dirty with uncommitted changes
//                                                                    (#854; read only, no network)
//   node scripts/gateway-release.mjs eval <version> [--out=dir] [--baseline=report.json]
//                                                                    live eval through POST /v1/chat pinned to that version
//                                                                    (no credential; costs model spend)
//   node scripts/gateway-release.mjs ramp <version> <percent> --stable <version>
//                                                                    send <percent> of traffic to <version>, the rest to --stable
//   node scripts/gateway-release.mjs rollback <stable-version>       100% of traffic back to that version
//   node scripts/gateway-release.mjs compare <new-version> --stable <version> [--metrics=file.json]
//                                                                    ramp, hold or rollback from saved per-version metrics (docs/GATEWAY.md);
//                                                                    JSON on stdin without --metrics; no token, no network
//                                                                    [--min-turns=N] [--min-rate-percent=P] [--rate-multiple=M]
//                                                                    [--latency-p95-floor-ms=N] [--latency-p95-ratio=R] [--max-token-ratio=R]
//                                                                    --metrics may be given twice (turns query and tokens query, merged by version)
//   add --dry-run to any command to print what it would run and stop
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {isVersionId} from '../evals/hosted-turn.mjs';

const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
const WRANGLER=['--yes','wrangler@4.150.0'],CONFIG=resolve(root,'gateway/wrangler.jsonc');
// Cloudflare's limit on a version tag (`workers/tag` annotation, the same value as wrangler's --tag): 100 bytes, per the
// Workers scripts API schema (checked 2026-12-05). A tag here is at most 18 characters.
export const TAG_MAX_BYTES=100;
/** The Worker version tag of a commit: its first 12 hex digits, plus `-dirty` when the tree has uncommitted changes. */
export function versionTag(commit,dirty){
 const c=String(commit||'').trim().toLowerCase();
 if(!/^[0-9a-f]{12,64}$/.test(c))throw Error(`not a commit id: ${c?'"'+c+'"':'nothing'}`);
 const tag=c.slice(0,12)+(dirty?'-dirty':'');
 if(Buffer.byteLength(tag)>TAG_MAX_BYTES)throw Error('tag over the Cloudflare limit');
 return tag;
}
/** The tag of the checked-out tree. `git(args)` returns stdout and is replaced in tests. */
export function treeTag({git=a=>{const r=spawnSync('git',a,{cwd:root,encoding:'utf8'});if(r.status)throw Error('git '+a[0]+' failed: '+(r.stderr||'').trim());return r.stdout;}}={}){
 return versionTag(git(['rev-parse','HEAD']),git(['status','--porcelain']).trim()!=='');
}
const need=(v,what)=>{if(!isVersionId(v))throw Error(`${what} must be an explicit Worker version id, got ${v?'"'+v+'"':'nothing'}`);return v;};

/** What a command will run, as [description, program, args] steps. Throws on a missing or malformed version id or percent. */
export function plan(argv,{tag=treeTag}={}){
 const args=[...argv],take=flag=>{const i=args.findIndex(a=>a===flag||a.startsWith(flag+'='));if(i<0)return undefined;const a=args[i];if(a.includes('=')){args.splice(i,1);return a.slice(flag.length+1);}const v=args[i+1];args.splice(i,2);return v;};
 const dryRun=!!args.includes('--dry-run');if(dryRun)args.splice(args.indexOf('--dry-run'),1);
 const stable=take('--stable'),out=take('--out'),baseline=take('--baseline'),[cmd,version,percent,...extra]=args;
 if(extra.length)throw Error('unexpected arguments: '+extra.join(' '));
 const wrangler=(...a)=>['npx',[...WRANGLER,...a,'--config',CONFIG]];
 if(cmd==='upload'){
  if(version)throw Error('upload makes a new version; it takes no version id');
  const t=tag();
  return {dryRun,steps:[{say:`Upload a new Worker version tagged ${t} without sending it traffic (0%)`,run:wrangler('versions','upload','--tag',t)}]};
 }
 if(cmd==='eval'){
  need(version,'eval needs a version: it');
  const a=['scripts/live-eval.mjs','--target=hosted','--version='+version,...(out?['--out='+out]:[]),...(baseline?['--baseline='+baseline]:[])];
  return {dryRun,steps:[{say:`Run the pinned live eval against Worker version ${version} through the hosted route (model spend, capped by evals/live/config.json)`,run:['node',a]}]};
 }
 if(cmd==='ramp'){
  need(version,'ramp needs a version: it');
  if(!/^\d{1,3}$/.test(percent||'')||Number(percent)<1||Number(percent)>100)throw Error('ramp needs a percent from 1 to 100');
  const p=Number(percent);
  if(p<100){need(stable,'--stable (the version that keeps the rest of the traffic)');if(stable===version)throw Error('--stable must differ from the version being ramped');}
  const spec=p===100?[`${version}@100%`]:[`${version}@${p}%`,`${stable}@${100-p}%`];
  return {dryRun,steps:[{say:`Send ${p}% of traffic to ${version}${p<100?`, ${100-p}% to ${stable}`:''}`,run:wrangler('versions','deploy',...spec,'--yes')}]};
 }
 if(cmd==='rollback'){
  need(version,'rollback needs the version to return to: it');
  return {dryRun,steps:[{say:`Send 100% of traffic back to ${version}`,run:wrangler('versions','deploy',`${version}@100%`,'--yes')}]};
 }
 throw Error('usage: gateway-release.mjs upload | tag | eval <version> | ramp <version> <percent> --stable <version> | rollback <version> | compare <version> --stable <version>  [--dry-run]');
}

const COMPARE_USAGE='usage: gateway-release.mjs compare <new-version> --stable <version> [--metrics=file.json] [--min-turns=N] [--min-rate-percent=P] [--rate-multiple=M] [--latency-p95-floor-ms=N] [--latency-p95-ratio=R] [--max-token-ratio=R]';
// The defaults of DEFAULT_THRESHOLDS in gateway/src/alerts.js, copied because importing that module pulls in the
// gateway's dependencies; tests/gateway-release.test.mjs fails if the two drift apart.
export const DEFAULT_THRESHOLDS={rateMultiple:2,minRatePercent:5,minTurns:20,latencyP95FloorMs:15000,latencyP95Ratio:1.5};
const round=n=>Math.round(n*100)/100;

/** Reads `compare` arguments. Returns {version,stable,metrics (array of files),thresholds,maxTokenRatio}; throws on anything malformed. */
export function parseCompare(argv){
 const args=[...argv],take=flag=>{const i=args.findIndex(a=>a===flag||a.startsWith(flag+'='));if(i<0)return undefined;const a=args[i];if(a.includes('=')){args.splice(i,1);return a.slice(flag.length+1);}const v=args[i+1];args.splice(i,2);return v;};
 const stable=take('--stable'),minTurns=take('--min-turns'),minRatePercent=take('--min-rate-percent'),rateMultiple=take('--rate-multiple'),latencyP95FloorMs=take('--latency-p95-floor-ms'),latencyP95Ratio=take('--latency-p95-ratio'),maxTokenRatio=take('--max-token-ratio');
 const metrics=[];for(let m=take('--metrics');m!==undefined;m=take('--metrics')){if(!m)throw Error('--metrics needs a file');metrics.push(m);}
 const [cmd,version,...extra]=args;
 if(cmd!=='compare'||extra.length)throw Error(extra.length?'unexpected arguments: '+extra.join(' '):COMPARE_USAGE);
 need(version,'compare needs the new version: it');need(stable,'--stable');
 if(stable===version)throw Error('--stable must differ from the version being compared');
 const thresholds={...DEFAULT_THRESHOLDS};
 for(const [k,v,max] of [['minTurns',minTurns,100000],['minRatePercent',minRatePercent,100],['rateMultiple',rateMultiple,100],['latencyP95FloorMs',latencyP95FloorMs,600000],['latencyP95Ratio',latencyP95Ratio,100]]){
  if(v===undefined)continue;
  const n=/^\d+(\.\d+)?$/.test(v)?Number(v):NaN;
  if(!(n>0&&n<=max)||(k==='minTurns'&&!Number.isInteger(n)))throw Error(`--${k.replace(/[A-Z]/g,c=>'-'+c.toLowerCase())} must be a positive ${k==='minTurns'?'whole ':''}number up to ${max}`);
  thresholds[k]=n;
 }
 let ratio;
 if(maxTokenRatio!==undefined){
  ratio=/^\d+(\.\d+)?$/.test(maxTokenRatio)?Number(maxTokenRatio):NaN;
  if(!(ratio>0&&ratio<=100))throw Error('--max-token-ratio must be a positive number up to 100');
 }
 return {version,stable,metrics,thresholds,maxTokenRatio:ratio};
}

/**
 * The rule (docs/GATEWAY.md, "Release"). `data` is the saved result of the per-version Analytics Engine query (or an array
 * of results, merged by version): rows of {version, turns, errors, repaired, fallbacks}, each count already weighted by
 * _sample_interval, and optionally p95_ms, prompt_tokens and completion_tokens. `hold` when either version has fewer than
 * minTurns turns; `rollback` when the new version's error or fallback rate is at least minRatePercent and at least
 * rateMultiple times the stable version's, or its p95 is at least latencyP95FloorMs and at least latencyP95Ratio times the
 * stable p95 (the `latency` alert's rule), or, only when maxTokenRatio is given, its input or output tokens per turn are at
 * least that multiple of the stable version's; otherwise `ramp`. A missing p95 or token column never decides.
 */
export function compareVersions(data,{version,stable,thresholds,maxTokenRatio,docs}){
 const sets=docs||[data];
 const num=v=>{const x=Number(v);return Number.isFinite(x)&&x>=0&&v!==''&&v!==true&&v!==false?x:NaN;};
 const optional=(r,k)=>{if(r[k]===undefined||r[k]===null)return null;const x=num(r[k]);if(Number.isNaN(x))throw Error(`metrics row for ${r.version} has an invalid ${k}`);return x;};
 const by=new Map();
 for(const d of sets){
  const rows=Array.isArray(d)?d:d&&Array.isArray(d.data)?d.data:null;
  if(!rows)throw Error('metrics file must be the JSON result of the documented query: an object with a "data" array');
  const seen=new Set();
  for(const r of rows){
   if(!r||typeof r!=='object'||typeof r.version!=='string')throw Error('metrics row without a version column');
   if(seen.has(r.version))throw Error(`metrics list ${r.version} twice`);
   seen.add(r.version);
   const f={turns:num(r.turns),errors:num(r.errors),repaired:num(r.repaired),fallbacks:num(r.fallbacks)};
   const counts=['turns','errors','repaired','fallbacks'].filter(k=>r[k]!==undefined);
   if(sets.length>1&&counts.length===0)f.turns=f.errors=f.repaired=f.fallbacks=undefined;
   else if(Object.values(f).some(Number.isNaN))throw Error(`metrics row for ${r.version} has a missing or invalid count`);
   if(f.turns!==undefined&&(f.errors>f.turns||f.repaired>f.turns||f.fallbacks>f.turns))throw Error(`metrics row for ${r.version} counts more events than turns`);
   f.p95=optional(r,'p95_ms');f.promptTokens=optional(r,'prompt_tokens');f.completionTokens=optional(r,'completion_tokens');
   const prev=by.get(r.version);
   if(!prev){by.set(r.version,f);continue;}
   for(const k of Object.keys(f)){
    if(f[k]===undefined||f[k]===null)continue;
    if(prev[k]!==undefined&&prev[k]!==null)throw Error(`metrics list ${r.version} twice`);
    prev[k]=f[k];
   }
  }
 }
 for(const v of [version,stable]){
  if(!by.has(v))throw Error(`version ${v} is not in the metrics data`);
  if(by.get(v).turns===undefined)throw Error(`metrics row for ${v} has a missing or invalid count`);
 }
 const figures=id=>{
  const f=by.get(id),pct=k=>f.turns>0?round(100*f[k]/f.turns):0,perTurn=t=>t===null||!(f.turns>0)?null:round(t/f.turns);
  return {version:id,turns:round(f.turns),errorPercent:pct('errors'),repairPercent:pct('repaired'),fallbackPercent:pct('fallbacks'),
   p95Ms:f.p95===null?null:round(f.p95),inputTokensPerTurn:perTurn(f.promptTokens),outputTokensPerTurn:perTurn(f.completionTokens),raw:f};
 };
 const n=figures(version),s=figures(stable),{minTurns,minRatePercent,rateMultiple,latencyP95FloorMs,latencyP95Ratio}=thresholds;
 const rate=(f,k)=>f.raw.turns>0?100*f.raw[k]/f.raw.turns:0;
 let verdict,reason;
 const thin=[n,s].filter(f=>f.turns<minTurns);
 if(thin.length){verdict='hold';reason=`${thin.map(f=>`${f.version} has ${f.turns} turns`).join(' and ')}, fewer than ${minTurns}; wait for more traffic`;}
 else{
  const bad=[['error','errors'],['fallback','fallbacks']].find(([,k])=>{const a=rate(n,k),b=rate(s,k);return a>=minRatePercent&&a>=rateMultiple*b;});
  const slow=n.p95Ms!==null&&s.p95Ms!==null&&n.p95Ms>=latencyP95FloorMs&&n.p95Ms>=latencyP95Ratio*s.p95Ms;
  const heavy=maxTokenRatio===undefined?null:[['input','inputTokensPerTurn'],['output','outputTokensPerTurn']].find(([,k])=>n[k]!==null&&s[k]!==null&&s[k]>0&&n[k]>=maxTokenRatio*s[k]);
  if(bad){verdict='rollback';reason=`new ${bad[0]} rate ${round(rate(n,bad[1]))}% is at least ${minRatePercent}% and at least ${rateMultiple}x the stable ${round(rate(s,bad[1]))}%`;}
  else if(slow){verdict='rollback';reason=`new p95 ${n.p95Ms} ms is at least ${latencyP95FloorMs} ms and at least ${latencyP95Ratio}x the stable ${s.p95Ms} ms`;}
  else if(heavy){verdict='rollback';reason=`new ${heavy[0]} tokens per turn ${n[heavy[1]]} is at least ${maxTokenRatio}x the stable ${s[heavy[1]]}`;}
  else{verdict='ramp';reason=`new error and fallback rates are below ${minRatePercent}% or below ${rateMultiple}x the stable version's${n.p95Ms!==null&&s.p95Ms!==null?', and p95 is under the latency rule':''}`;}
 }
 for(const f of [n,s])delete f.raw;
 return {verdict,reason,thresholds,new:n,stable:s};
}

/** Runs `compare`: reads the metrics file (or stdin), prints figures and the verdict. Makes no network request. */
export function compare(argv,{readFile=p=>readFileSync(p,'utf8'),readStdin=()=>readFileSync(0,'utf8'),log=console.log}={}){
 const o=parseCompare(argv);let data;
 try{const files=o.metrics.length?o.metrics.map(readFile):[readStdin()];data=files.map(t=>JSON.parse(t));if(!data.length)throw Error('no metrics');}catch(e){throw Error('metrics are not readable JSON: '+(e.code||e.message));}
 const r=compareVersions(data[0],{...o,docs:data}),na=(v,u)=>v===null?'n/a':v+u;
 for(const [label,f] of [['new   ',r.new],['stable',r.stable]])log(`${label} ${f.version}  turns ${f.turns}  error ${f.errorPercent}%  repair ${f.repairPercent}%  fallback ${f.fallbackPercent}%  p95 ${na(f.p95Ms,' ms')}  tokens/turn in ${na(f.inputTokensPerTurn,'')} out ${na(f.outputTokensPerTurn,'')}`);
 log(`verdict: ${r.verdict}`);log(`reason: ${r.reason}`);
 return r;
}

/** Runs a plan. `exec(program,args)` is replaced in tests; returns the printed lines. */
export function run(p,{exec=(program,a)=>spawnSync(program,a,{cwd:root,stdio:'inherit'}).status,log=console.log}={}){
 for(const s of p.steps){
  log((p.dryRun?'[dry run] ':'')+s.say);log('  $ '+[s.run[0],...s.run[1]].join(' '));
  if(p.dryRun)continue;
  const status=exec(...s.run);
  if(status)throw Object.assign(Error(`step failed with exit code ${status}`),{exitCode:status});
 }
}

if(import.meta.url===pathToFileURL(process.argv[1]||'').href){
 try{if(process.argv[2]==='compare')compare(process.argv.slice(2));else if(process.argv[2]==='tag'&&process.argv.length===3)console.log(treeTag());else run(plan(process.argv.slice(2)));}
 catch(e){console.error(e.message);process.exitCode=e.exitCode||2;}
}
