import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {confirmedOtherProgramme,requiredReward} from '../extension-next/mvp.js';
import {readZipEntry} from './read-zip.mjs';
import {VERSION_FORMAT} from './version.mjs';
import {openRegressionIssueCount} from './live-eval-evidence.mjs';
const HOLDOUT=JSON.parse(readFileSync(new URL('../evals/holdout/manifest.json',import.meta.url),'utf8'));
export const REQUIRED_CASES=['install','coldStart','manualAdd','bankDiscovery','bankReadback','restartPersistence','exportRecovery','cancel','expiredSession','upgradePersistence'];
export const REQUIRED_BANKS=['Amex US','Amex HK','Chase','BOA','HSBC HK','SC HK','Citi US'];
// The banks a candidate is accepted on are the banks its package can connect, read from the ZIP like its build:
// a scoped package (the friends beta) offers only its own banks, an unscoped one every MVP bank.
export function artifactBanks(zipBytes){
 const match=/\bBUILD_BANKS=(null|\[[^\]]*\]);/.exec(readZipEntry(zipBytes,'build-scope.js').toString('utf8'));
 if(!match)throw Error('Artifact does not declare its banks');
 const banks=JSON.parse(match[1]);if(banks===null)return REQUIRED_BANKS;
 if(!banks.length||new Set(banks).size!==banks.length||banks.some(b=>!REQUIRED_BANKS.includes(b)))throw Error('Artifact bank scope is not valid');
 return banks;
}
const BILLING_FIELDS=['balance','statement','minimum','due'];
// An observed due date needs a real calendar date and the printed text its year came from; a yearless date is display-only.
export function dueYearEvidenced(f){
 const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof f?.date==='string'?f.date:'');if(!m)return false;
 const d=new Date(Date.UTC(+m[1],+m[2]-1,+m[3]));
 return d.toISOString().slice(0,10)===f.date&&typeof f.yearEvidence==='string'&&new RegExp(`(?<!\\d)${m[1]}(?!\\d)`).test(f.yearEvidence);
}
// The build that shipped in the artifact, read from the packaged file so a checkout can never vouch for a ZIP.
export function artifactBuildId(zipBytes){
 const match=/\bBUILD_ID\s*=\s*['"]([^'"]+)['"]/.exec(readZipEntry(zipBytes,'build-info.js').toString('utf8'));
 if(!match)throw Error('Artifact does not declare a build');
 return match[1];
}
// The candidate's release tag is v<its product version>, MAJOR.MINOR.BUILD computed at the tagged commit (#1137), and
// that version is its manifest version: read from the packaged file, so the ZIP names its own tag.
export function artifactTag(zipBytes){
 const {version,version_name:name}=JSON.parse(readZipEntry(zipBytes,'manifest.json').toString('utf8'));
 // A package from before #1137 has a separate prerelease label (version_name) and is not a product-version candidate.
 if(typeof version!=='string'||!VERSION_FORMAT.test(version)||name!==undefined&&name!==version)throw Error('Artifact manifest has no product version');
 return 'v'+version;
}
// The candidate's source is the commit its release tag points at: CI builds the draft from that tag.
export function candidateSourceCommit(tag,cwd=process.cwd()){
 try{return execFileSync('git',['rev-parse','--verify','--quiet',`${tag}^{commit}`],{cwd,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();}
 catch{throw Error(`Release tag ${tag} not found in this checkout`);}
}
export function validateAcceptance(report,{sha256,runtimeBuild,sourceCommit,banks=REQUIRED_BANKS,openRegressionIssues,now=Date.now()}){
 const errors=[];const need=(ok,why)=>{if(!ok)errors.push(why);};
 need(report?.schema===1,'invalid schema');need(report?.artifactSha256===sha256,'artifact changed or not tested');
 need(typeof runtimeBuild==='string'&&runtimeBuild!==''&&report?.runtimeBuild===runtimeBuild,'executing worker build not verified');
 const env=report?.environment||{};need(env.freshChromeProfile===true,'fresh Chrome profile not verified');
 need(env.oldBackupImported===false,'old wallet backup was used');need(env.developerServicesRequired===false,'depends on developer services');
 need(/^[a-p]{32}$/.test(env.extensionId||''),'installed extension ID missing');
 const date=Date.parse(report?.verifiedAt);need(Number.isFinite(date)&&date<=now+60000&&now-date<7*86400000,'acceptance date missing or stale');
 // The frozen held-out assistant eval must have run on this candidate, on the frozen dataset, and met its pass rate.
 const h=report?.heldOutEval;
 need(h?.dataset===HOLDOUT.dataset&&h?.datasetSha256===HOLDOUT.sha256,'held-out assistant eval: not run on the frozen dataset');
 need(h?.artifactSha256===sha256&&h?.runtimeBuild===runtimeBuild,'held-out assistant eval: not run on this candidate');
 need(typeof sourceCommit==='string'&&/^[0-9a-f]{40}$/.test(sourceCommit)&&h?.sourceCommit===sourceCommit,'held-out assistant eval: not run on the candidate source');
 const ran=Date.parse(h?.ranAt);need(Number.isFinite(ran)&&ran<=now+60000&&now-ran<7*86400000,'held-out assistant eval: run date missing or stale');
 need(h?.mode==='offline'&&Number.isInteger(h?.passed)&&h?.total===HOLDOUT.caseCount&&h.passed>=0&&h.passed<=h.total&&Array.isArray(h.failed)&&h.failed.length===h.total-h.passed&&h.passed/h.total>=HOLDOUT.minPassRate,'held-out assistant eval: below the pass rate');
 // The daily live eval on the real model must have succeeded on the tagged commit, recently, with no regression issue open (#302).
 const l=report?.liveEval;
 need(Number.isSafeInteger(Number(l?.runId))&&Number(l?.runId)>0,'live assistant eval: run missing');
 need(l?.conclusion==='success','live assistant eval: run did not succeed');
 need(typeof sourceCommit==='string'&&/^[0-9a-f]{40}$/.test(sourceCommit)&&l?.headSha===sourceCommit,'live assistant eval: not run on the candidate source');
 const liveAt=Date.parse(l?.finishedAt);need(Number.isFinite(liveAt)&&liveAt<=now+60000&&now-liveAt<7*86400000,'live assistant eval: run date missing or stale');
 need(openRegressionIssues===0,'live assistant eval: a live-eval-regression issue is open or could not be checked');
 for(const name of REQUIRED_CASES){const c=report?.cases?.[name];need(c?.status==='passed'&&c?.mode==='real-chrome'&&typeof c?.evidence==='string'&&c.evidence.trim().length>5,`${name}: real Chrome evidence required`);}
 for(const bank of banks){
  const b=report?.banks?.[bank];need(b?.status==='passed'&&Number.isInteger(b?.cardCount)&&b.cardCount>0&&b.runtimeBuild===runtimeBuild,`${bank}: real bank acceptance missing`);
  const captured=Date.parse(b?.capturedAt);need(Number.isFinite(captured)&&captured<=now+60000&&now-captured<7*86400000,`${bank}: current readback date missing`);
  need(Array.isArray(b?.cards)&&b.cards.length===b.cardCount&&b.visibleCardCount===b.cardCount,`${bank}: per-card coverage missing`);
  for(const [index,card] of (Array.isArray(b?.cards)?b.cards:[]).entries())for(const field of ['reward',...BILLING_FIELDS]){
   const f=card?.fields?.[field],explained=typeof f?.reason==='string'&&f.reason.trim().length>5,named=typeof f?.programme==='string'&&/\p{L}{2}/u.test(f.programme)&&!/^\s*(?:points?|miles?|rewards?|cash ?back|n\/?a|none|unknown|積分|积分|獎賞|奖赏)\s*$/i.test(f.programme);
   // Rewards are required for Membership Rewards and Ultimate Rewards only. Any other programme must be named as not collected; a required one never can be.
   const notCollected=field==='reward'&&f?.status==='not_collected'&&explained&&named&&!requiredReward(bank,f.programme)&&confirmedOtherProgramme(bank,f.programme,card?.name);
   // Only a payment field may be satisfied by the bank's statement that no payment is due.
   need(f?.status==='observed'||notCollected||['minimum','due'].includes(field)&&f?.status==='explicit_not_applicable'&&explained,`${bank} card ${index+1}: ${field} not verified`);
   if(field==='due'&&f?.status==='observed')need(dueYearEvidenced(f),`${bank} card ${index+1}: due date has no year evidence`);
   const at=Date.parse(f?.capturedAt);need(Number.isFinite(at)&&at<=now+60000&&now-at<7*86400000,`${bank} card ${index+1}: ${field} date missing or stale`);
  }
 }
 return {passed:errors.length===0,errors};
}
// Unknown (gh failed) stays undefined, which the gate treats as not clear.
function regressionIssues(){try{return openRegressionIssueCount();}catch{return undefined;}}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [zip,evidence,build]=process.argv.slice(2);if(!zip||!evidence||!build){console.error('Usage: node scripts/acceptance.mjs CANDIDATE.zip PRIVATE-ACCEPTANCE.json RUNTIME-BUILD');process.exit(1);}
 const bytes=readFileSync(zip),result=validateAcceptance(JSON.parse(readFileSync(evidence,'utf8')),{sha256:createHash('sha256').update(bytes).digest('hex'),runtimeBuild:build,sourceCommit:candidateSourceCommit(artifactTag(bytes)),banks:artifactBanks(bytes),openRegressionIssues:regressionIssues()});
 if(artifactBuildId(bytes)!==build){result.passed=false;result.errors.push('runtime build is not the build in this artifact');}
 console.log(JSON.stringify(result,null,2));if(!result.passed)process.exitCode=1;
}
