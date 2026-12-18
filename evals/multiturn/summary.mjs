// Job summary and public report of a live multi-turn run. Check outcomes and counts only: no questions, answers or model text.
export const KIND_LABELS={'long-range':'long-range (很早之前)'};
// Targets from #256, read from here by the script's exit code and the summary text (#1144): strict pass rate of every
// dialogue at least 90%, and of the `long-range` kind (much earlier turns) at least 70%. A run stopped by the budget cap
// before MIN_DIALOGUES dialogues is not a pass either: too few to say anything.
export const TARGETS={overall:0.90,'long-range':0.70};
export const MIN_DIALOGUES=30;
/** The targets a report misses, [{target,want,got}]; empty means met. got is a rate, or a count for `dialogues`. */
export function missedTargets(report){
 const s=report.summary,missed=[],miss=(target,want,got)=>missed.push({target,want,got});
 if(!(s.rate>=TARGETS.overall))miss('overall',TARGETS.overall,s.rate??null);
 const lr=s.byKind?.['long-range'];
 if(!(lr?.rate>=TARGETS['long-range']))miss('long-range',TARGETS['long-range'],lr?.rate??null);
 if(report.stopped?.reason==='budget'&&s.n<MIN_DIALOGUES)miss('dialogues',MIN_DIALOGUES,s.n);
 return missed;
}
const pct=r=>r===null||r===undefined?'n/a':(r*100).toFixed(1)+'%';
const row=(label,s)=>`| ${label} | ${s.n} | ${s.passed} | ${pct(s.rate)} | ${s.referentApplicable?`${s.referentResolved}/${s.referentApplicable}`:'n/a'} |`;
export function summaryMarkdown(report){
 const s=report.summary,usage=report.usage;
 const out=[`**Weekly live multi-turn eval${report.mode==='live-dry-run'?' (dry run, scripted model, no network)':''}**`,'',
  `Model \`${report.model||'scripted'}\`, ${s.n} dialogues run, strict pass rate ${pct(s.rate)} (expected tool and key arguments, answer completed)${usage?`, spend $${usage.usd.toFixed(4)} of a $${usage.budgetUsd} cap`:''}.`,
  '','| Group | Dialogues | Passed | Strict pass rate | Referent resolved |','| --- | --- | --- | --- | --- |',row('all',s)];
 for(const [kind,v] of Object.entries(s.byKind))out.push(row(KIND_LABELS[kind]||kind,v));
 for(const [lang,v] of Object.entries(s.byLanguage))out.push(row('language '+lang,v));
 const st=report.stopped;
 if(st?.reason==='infrastructure')out.push('',`Stopped before \`${st.before}\`: the model provider refused the request (${st.category}${st.httpStatus?', HTTP '+st.httpStatus:''}); ${st.remaining} dialogues not run. This is not a result and says nothing about the assistant: check the provider account, key and quota, then run again.`);
 else if(st)out.push('',`Stopped before \`${st.before}\` because the budget cap was reached; ${st.remaining} dialogues not run.`);
 if(report.fixtureErrors?.length)out.push('',`Fixture errors: ${report.fixtureErrors.length}.`);
 const t=report.targets;
 out.push('');
 if(t?.enforced){
  const label={overall:'follow-ups overall',['long-range']:'much earlier turns (long-range)',dialogues:'dialogues run before the budget stop'};
  const show=m=>m.target==='dialogues'?`${m.got} (floor ${m.want})`:`${pct(m.got)} (target at least ${pct(m.want)})`;
  out.push(t.missed.length?`**Targets from #256 missed:** ${t.missed.map(m=>`${label[m.target]} ${show(m)}`).join('; ')}.`:`Targets from #256 met: follow-ups at least ${pct(TARGETS.overall)}, much earlier turns (long-range) at least ${pct(TARGETS['long-range'])}.`);
 }else out.push(`Targets from #256: follow-ups at least ${pct(TARGETS.overall)}, much earlier turns (long-range) at least ${pct(TARGETS['long-range'])}; not checked on a partial or provider-refused run.`);
 out.push('','Synthetic wallet only; the report keeps check outcomes and tool names, no model text.');
 return out.join('\n')+'\n';
}
/** The uploaded report: tool names stay, call arguments (model-written text) do not. */
// The programme and region of a points_accounts call are fixed-list values, not model text, so a case that missed its
// expected arguments shows them (#714); every other argument stays out.
const POOL_PROGRAMMES=['Membership Rewards','Ultimate Rewards','Bilt Rewards'],POOL_REGIONS=['US','HK'];
const poolArgs=calls=>(calls||[]).filter(x=>x.name==='points_accounts').map(x=>({programme:POOL_PROGRAMMES.includes(x.args?.programme)?x.args.programme:null,region:POOL_REGIONS.includes(x.args?.region)?x.args.region:null}));
export function publicReport(report){
 return {...report,cases:report.cases.map(({calls,...c})=>({...c,toolCalls:(calls||[]).map(x=>x.name),...(c.checks?.expectedTool&&c.checks.expectedArguments===false&&(calls||[]).some(x=>x.name==='points_accounts')?{pointsAccountsArgs:poolArgs(calls)}:{})}))};
}
