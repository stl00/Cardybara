import {mergeRecords} from './agent-core.js';
import {request,validateRead,runActive,guideOpen} from './protocol.js';
import {normalizeDiscoveredCards,sameDigits} from './discovery.js';
import {bankRead} from './completeness.js';
// All mutations are serialized, persisted before acknowledgement, and generation scoped.
// Worker restart ends unfinished runs explicitly; it never silently repeats bank actions.
export const STATE_KEY='cardybara-state-v2';
const pending=j=>['queued','opening','navigating','capturing'].includes(j.status);
const blank=()=>({schema:2,revision:0,run:null,records:{},disabled:[]});
function savePatches(s,j,patches){for(const p of patches){const old=s.records[j.bank]?.[p.id]||{},fields={...old};for(const [k,v]of Object.entries(p.fields))if(!old[k]||Date.parse(v.capturedAt)>=Date.parse(old[k].capturedAt))fields[k]=v;(s.records[j.bank]??={})[p.id]=fields;}}
export class Engine{
 constructor(io){this.io=io;this.tail=Promise.resolve();}
 serial(fn){const p=this.tail.then(fn);this.tail=p.catch(()=>{});return p;}
 approve(items){return this.serial(async()=>{const s=await this.load();if(items.some(i=>s.disabled.includes(i.bank)))throw Error('bank_disabled');const merged=mergeRecords(s.agentRecords||[],items);if(JSON.stringify(merged).length>2000000)throw Error('agent_storage_limit');s.agentRecords=merged;return this.save(s);});}
 async load(){const s=await this.io.load();if(!s)return blank();if(s.schema!==2)throw Error('unsupported_storage_version');return structuredClone(s);}
 async save(s){
  // A started read that just ended is told to io.ended once (#1132); `health` marks it and goes before the state is stored.
  const ended=this.io.ended?(s.run?.jobs||[]).filter(j=>j.health&&!pending(j)):[];
  for(const j of ended)delete j.health;
  s.revision++;await this.io.save(s);
  for(const j of ended)try{this.io.ended(structuredClone(j),{readBefore:Object.keys(s.records[j.bank]||{}).length>0});}catch{}
  return s;
 }
 recover(){return this.serial(async()=>{const s=await this.load();let migrated=false;for(const j of s.run?.jobs||[])if(j.sections?.reward?.status==='updated'&&!Number.isInteger(j.sections.reward.readCards)){j.sections.reward.status='partial';migrated=true;}if(migrated)await this.save(s);if(s.run?.status==='running'){for(const j of s.run.jobs)if(pending(j))j.status='interrupted';s.run.status='interrupted';await this.save(s);}return s;});}
 start(input,owner,{scheduled=false,manual=false}={}){return this.serial(async()=>{
  const m=request(input),s=await this.load();if(s.run?.status==='running')throw Error('busy');
  if(m.banks.some(b=>s.disabled.includes(b)))throw Error('bank_disabled');
  for(const previous of s.run?.jobs||[])if(!pending(previous))(s.lastBankJobs??={})[previous.bank]=structuredClone(previous);
  // A tail shared by two cards of one bank cannot identify either, so it stays out of the job and out of discovery.
  const shared=bank=>[...new Set(m.cards.filter(c=>c.bank===bank&&m.cards.filter(x=>x.bank===bank&&x.tail===c.tail).length>1).map(c=>c.tail))];
  s.run={id:m.requestId,generation:this.io.uuid(),owner,status:'running',startedAt:this.io.now(),jobs:m.banks.map(bank=>({bank,cards:m.cards.filter(c=>c.bank===bank&&!shared(bank).includes(c.tail)),...(shared(bank).length?{excludedTails:shared(bank)}:{}),...(m.cardId?{cardId:m.cardId}:{}),attemptId:this.io.uuid(),status:'queued',tabId:null,owned:false,navigation:0}))};
  if(scheduled)s.run.scheduled=true;
  // A run the owner started by hand, though not from the wallet. It shows the guide like any read they start.
  if(scheduled&&manual)s.run.manual=true;
  await this.save(s);return s;
 });}
 claim(){return this.serial(async()=>{const s=await this.load();if(s.run?.status!=='running'||s.run.jobs.some(j=>pending(j)&&j.status!=='queued'))return null;const j=s.run.jobs.find(j=>j.status==='queued');if(!j)return null;j.status='opening';j.health=true;j.startedAt=this.io.now();j.deadline=j.startedAt+60000;await this.save(s);return {runId:s.run.id,generation:s.run.generation,...j};});}
 mutate(ctx,fn){return this.serial(async()=>{const s=await this.load(),r=s.run,j=r?.jobs.find(j=>j.attemptId===ctx.attemptId);if(r?.status!=='running'||r.generation!==ctx.generation||!j||!pending(j)||(ctx.navigation!==undefined&&j.navigation!==ctx.navigation))return null;await fn(j,s);if(r.jobs.every(j=>!pending(j)))r.status='complete';await this.save(s);return s;});}
 bind(ctx,tabId,owned){return this.mutate(ctx,j=>{if(j.status!=='opening')throw Error('invalid_phase');j.tabId=tabId;j.owned=owned;j.guideExpiresAt=this.io.now()+900000;j.status='navigating';j.loadStarted=false;});}
 loading(ctx){return this.mutate(ctx,j=>{if(j.status==='capturing'){j.navigation++;j.status='navigating';}if(j.status==='navigating')j.loadStarted=true;});}
 capture(ctx){return this.serial(async()=>{const s=await this.load(),r=s.run,j=r?.jobs.find(j=>j.attemptId===ctx.attemptId);if(r?.status!=='running'||r.generation!==ctx.generation||j?.status!=='navigating'||j.navigation!==ctx.navigation||!j.loadStarted)return null;j.status='capturing';j.navigation++;return this.save(s);});}
 current(ctx){return this.load().then(s=>s.run?.status==='running'&&s.run.generation===ctx.generation&&s.run.jobs.some(j=>j.attemptId===ctx.attemptId&&j.navigation===ctx.navigation&&pending(j)));}
 progress(ctx,phase,sections){return this.mutate(ctx,j=>{j.enriching=true;j.phase=phase;j.sections=sections;j.enrichmentStartedAt??=this.io.now();j.deadline=j.enrichmentStartedAt+600000;});}
 discover(ctx,rows){return this.mutate(ctx,(j,s)=>{
  const cards=normalizeDiscoveredCards(j.bank,rows);s.discoveredCards??=[];j.identified=cards.length;
  for(const c of cards){
   if(j.cards.some(old=>old.tail===c.tail)||j.excludedTails?.includes(c.tail)||s.dismissedCards?.some(d=>d.bank===c.bank&&d.tail===c.tail))continue;
   const old=s.discoveredCards.find(old=>old.bank===c.bank&&old.tail===c.tail);
   const card=old||c;if(s.discoveredCards.length>=40&&!old)throw Error('discovery_limit');
   if(!old)s.discoveredCards.push(card);
   // Four digits from the wallet against five on the page: when this found card fits exactly one job card and no other
   // found card fits it, they are one card, so the found card takes the job card's place (digit lengths only, #1619).
   const fits=j.cards.filter(h=>sameDigits(h.tail,c.tail)),at=fits.length===1?j.cards.indexOf(fits[0]):-1;
   if(at>=0&&!cards.some(o=>o!==c&&sameDigits(fits[0].tail,o.tail)))j.cards[at]=card;else j.cards.push(card);
  }
 });}
 checkpointRead(ctx,raw){return this.mutate(ctx,(j,s)=>{const result=validateRead(raw,j,this.io.now());savePatches(s,j,result.patches);j.received=result.patches.length;});}
 checkpoint(ctx,items,sections){return this.mutate(ctx,(j,s)=>{if(items.some(i=>i.bank!==j.bank||!j.cards.some(c=>c.id===i.cardId)||Date.parse(i.capturedAt)<j.startedAt-5000||Date.parse(i.capturedAt)>this.io.now()+60000))throw Error('invalid_agent_scope');const merged=mergeRecords(s.agentRecords||[],items);if(JSON.stringify(merged).length>2000000)throw Error('agent_storage_limit');s.agentRecords=merged;j.sections=sections;});}
 finish(ctx,raw,enrichment=null){return this.mutate(ctx,(j,s)=>{
  if(j.status!=='capturing'||j.navigation!==ctx.navigation||j.tabId!==ctx.tabId)return;
  if(this.io.now()>j.deadline){j.status='timeout';j.finishedAt=this.io.now();return;}
  const result=validateRead(raw,j,this.io.now());j.status=result.status;if(enrichment){j.sections=enrichment.sections;j.phase='complete';j.pages=enrichment.pages||0;j.rejected=enrichment.rejected||0;j.rejectReasons=enrichment.rejectReasons||{};if(enrichment.error)j.readError=enrichment.error;else delete j.readError;const failed=(Array.isArray(enrichment.cardErrors)?enrichment.cardErrors:[]).map(e=>({cardIds:[...new Set((Array.isArray(e?.cardIds)?e.cardIds:[]).filter(id=>j.cards.some(c=>c.id===id)))],error:String(e?.error||'')})).filter(e=>e.cardIds.length&&/^[a-z_]{1,40}$/.test(e.error));if(failed.length)j.cardErrors=failed;else delete j.cardErrors;delete j.enriching;if(enrichment.items?.length||result.patches.length)j.status=bankRead(j.sections)&&!enrichment.error?'updated':'partial';}j.finishedAt=this.io.now();j.received=new Set([...result.patches.map(p=>p.id),...(enrichment?.items||[]).filter(i=>i.kind==='card').map(i=>i.cardId)]).size;
  savePatches(s,j,result.patches);
 });}
 fail(ctx,status,diagnostic){if(!['interrupted','timeout','navigation_changed','tab_closed','load_error'].includes(status))throw Error('invalid_status');return this.mutate(ctx,j=>{j.status=status;j.finishedAt=this.io.now();j.phase='complete';delete j.enriching;if(diagnostic&&['stage','code'].every(k=>typeof diagnostic[k]==='string'&&/^[a-z_]{1,40}$/.test(diagnostic[k])))j.diagnostic=diagnostic;for(const section of Object.values(j.sections||{}))if(section.status==='reading')section.status=status;});}
 guide(ref,tabId,action){return this.serial(async()=>{
  const s=await this.load(),r=s.run,j=r?.jobs.find(j=>j.attemptId===ref.attemptId);
  if(!r||['cancelled','interrupted'].includes(r.status)||r.id!==ref.runId||!j||j.tabId!==tabId||s.disabled.includes(j.bank))throw Error('guide_scope');
  if(['cancelled','interrupted','cleared','disconnected','tab_closed'].includes(j.status))throw Error('guide_ended');
  if(action==='stop'){j.status='cancelled';j.navigation++;j.finishedAt=this.io.now();if(r.jobs.every(j=>!pending(j)))r.status='complete';return this.save(s);}
  if(action!=='read')return s;
  if(r.jobs.some(x=>pending(x)))throw Error('busy');
  if(this.io.now()>(j.guideExpiresAt||r.startedAt+900000))throw Error('guide_expired');
  j.guideExpiresAt=j.guideExpiresAt||r.startedAt+900000;j.attemptId=this.io.uuid();j.navigation++;j.status='navigating';j.loadStarted=true;j.health=true;
  j.startedAt=this.io.now();j.deadline=j.startedAt+60000;for(const key of ['finishedAt','received','enriching','enrichmentStartedAt','phase','sections','pages','rejected','rejectReasons','diagnostic','cardErrors','identified'])delete j[key];r.status='running';
  return this.save(s);
 });}
 // Stops the run, including a job that waits at needs-login: it ends cancelled as a stop on its guide would. Only a
 // working run is tied to the wallet tab that started it; a waiting run, like the guide's stop, can be stopped from any wallet.
 cancel(owner){return this.serial(async()=>{const s=await this.load(),r=s.run,now=this.io.now();if(runActive(r,now)){if(r.status==='running'&&r.owner!==owner&&!r.scheduled)throw Error('not_run_owner');for(const j of r.jobs){if(pending(j))j.status='cancelled';else if(guideOpen(r,j,now)){j.status='cancelled';j.navigation++;j.finishedAt=now;}}r.status='cancelled';await this.save(s);}return s;});}
 // Removes one card only: its readings, agent records and discovery record. Other cards of the bank are untouched.
 // The dismissal keeps a false discovery from returning at the next refresh; a card the wallet sends again is unaffected.
 removeCard({bank,cardId,tail},owner){return this.serial(async()=>{
  const s=await this.load();if(s.run?.status==='running'&&s.run.owner!==owner&&!s.run.scheduled)throw Error('not_run_owner');
  if(s.run?.status==='running'&&s.run.jobs.some(j=>j.bank===bank&&pending(j)))throw Error('busy');
  if(s.records[bank]){delete s.records[bank][cardId];if(!Object.keys(s.records[bank]).length)delete s.records[bank];}
  s.agentRecords=(s.agentRecords||[]).filter(i=>!(i.bank===bank&&i.cardId===cardId));
  s.discoveredCards=(s.discoveredCards||[]).filter(c=>!(c.bank===bank&&c.tail===tail));
  s.dismissedCards=[...(s.dismissedCards||[]).filter(d=>!(d.bank===bank&&d.tail===tail)),{bank,tail}].slice(-100);
  for(const j of [...(s.run?.jobs||[]),...Object.values(s.lastBankJobs||{})])if(j.bank===bank&&j.cards)j.cards=j.cards.filter(c=>c.id!==cardId);
  return this.save(s);
 });}
 bank(bank,action,owner){return this.serial(async()=>{const s=await this.load();if(s.run?.status==='running'&&s.run.owner!==owner&&!s.run.scheduled)throw Error('not_run_owner');if(action==='disconnect'){s.disabled=[...new Set([...s.disabled,bank])];for(const j of s.run?.jobs||[])if(j.bank===bank&&pending(j))j.status='cancelled';}if(action==='connect')s.disabled=s.disabled.filter(b=>b!==bank);if(['disconnect','clear'].includes(action)){delete s.records[bank];s.agentRecords=(s.agentRecords||[]).filter(i=>i.bank!==bank);for(const j of s.run?.jobs||[])if(j.bank===bank){j.status=action==='disconnect'?'disconnected':'cleared';j.received=0;}}if(s.run?.status==='running'&&s.run.jobs.every(j=>!pending(j)))s.run.status='complete';return this.save(s);});}
}
