// Dev build only. Pure read-now and report rules, so they can be tested without a browser.
// The popup's Read now is the only way a read starts; the last result of each bank is kept so an expired login waits for the owner's own signed-in tab.
export const STATE_KEY='cardybara-dev-last-read',OBSOLETE_KEYS=['cardybara-dev-schedule'];
const OK=['updated','partial'],FIELD_KEYS=['balance','available','statement','statementClosing','minimum','creditLimit','due','duePartial','paymentStatus','autopay'];
export const defaultState=()=>({banks:{}});
// A successful read carries on. An expired login waits for the owner's own signed-in tab. Anything else is a failure, shown in the popup; it never blocks the next Read now.
export function classifyJob(job){
 // A login or challenge can appear mid-run, after something was read, so the read's own error decides first.
 if(job.status==='needs_login'||job.readError==='needs_login')return {state:'login_expired',reason:'needs_login'};
 if(job.readError)return {state:'failed',reason:/^[a-z_]{1,40}$/.test(job.readError)?job.readError:'unknown'};
 if(OK.includes(job.status))return {state:'ok',reason:job.status};
 return {state:'failed',reason:/^[a-z_]{1,40}$/.test(job.status||'')?job.status:'unknown'};
}
export function afterRun(state,run,now){const banks={...state.banks};for(const job of run.jobs)banks[job.bank]={...banks[job.bank],...classifyJob(job),finishedAt:now};return {...state,banks};}
// Why each bank will or won't be read at a check, so a check that starts nothing still says why.
export const SKIP_REASONS=['disconnected','no_tab','signed_out','other_region','no_cards_found','check_failed','amex_turn','ready','reading'];
const TAB_REASON={none:'no_tab',needs_login:'signed_out',ambiguous:'other_region',no_data:'no_cards_found',failed:'check_failed'};
// Why each bank will or won't be read by Read now. A bank is opened only if it read fine last time. Otherwise the
// owner's own signed-in tab must exist, so a login page is never hit again and again.
export function decideBanks({state,activeBanks,disabled=[],withCards,tabs={}}){
 let amex=false;
 return Object.fromEntries(activeBanks.map(bank=>{
  const seen=state.banks[bank],tab=tabs[bank]||'none';let reason='ready';
  if(disabled.includes(bank))reason='disconnected';
  else if(tab!=='found'&&!(withCards.includes(bank)&&seen?.state==='ok'))reason=TAB_REASON[tab]||'check_failed';
  // Amex regions share a login domain, and their sessions replace each other.
  else if(bank.startsWith('Amex ')&&amex)reason='amex_turn';
  else if(bank.startsWith('Amex '))amex=true;
  return [bank,reason];
 }));
}
export const planBanks=input=>Object.entries(decideBanks(input)).filter(([,reason])=>reason==='ready').map(([bank])=>bank);
// The popup's copy, in the wallet's three languages. A row is one bank to click, with its last result beside the name.
export const RESULT_STATES=['ok','login_expired','failed'];
export const POPUP_WORDS={
 'en-US':{title:'Which bank shall I read?',note:'Click one and sign in on its own page. I do the rest.',running:'Reading {0}',waiting:'Waiting for you to sign in to {0}',stop:'Stop',wallet:'Open wallet',failed:'That did not start. Please try again.',
  disconnected:'Disconnected in the wallet',last_ok:'Read {0}',last_login_expired:'Not signed in {0}',last_failed:'Not read {0}'},
 'zh-CN':{title:'想让我读哪家银行？',note:'点一下，在银行官网登录，剩下的交给我。',running:'正在读 {0}',waiting:'等你登录 {0}',stop:'停止',wallet:'打开钱包',failed:'没能开始，请再点一次。',
  disconnected:'已在钱包里断开',last_ok:'{0} 读过',last_login_expired:'{0} 没登录',last_failed:'{0} 没读成'},
 'zh-TW':{title:'想讓我讀哪家銀行？',note:'點一下，在銀行官網登入，剩下的交給我。',running:'正在讀 {0}',waiting:'等你登入 {0}',stop:'停止',wallet:'開啟錢包',failed:'沒能開始，請再點一次。',
  disconnected:'已在錢包中中斷連線',last_ok:'{0} 讀過',last_login_expired:'{0} 沒登入',last_failed:'{0} 沒讀成'}
};
export const fill=(text,...values)=>values.reduce((out,v,i)=>out.replaceAll('{'+i+'}',v),text);
// One bank's row in the popup, as plain values, so the copy can be tested without a page. time formats a timestamp.
export function bankRow(state,bank,words,time,disabled=[]){
 const seen=state.banks?.[bank]||{},off=disabled.includes(bank);
 return {bank,off,info:off?words.disconnected:RESULT_STATES.includes(seen.state)&&seen.finishedAt?fill(words['last_'+seen.state],time(seen.finishedAt)):''};
}
// Fails closed: every string loses its digits, so amounts and tails cannot pass even if a label slipped through.
function scrub(value){
 if(typeof value==='string')return value.replace(/\p{N}+/gu,'#').slice(0,200);
 if(Array.isArray(value))return value.slice(0,1500).map(scrub);
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[scrub(k),scrub(v)]));
 return Number.isFinite(value)||typeof value==='boolean'||value===null?value:null;
}
const word=v=>typeof v==='string'&&/^[a-z_]{1,40}$/.test(v)?v:undefined;
// Counts only: how many cards have each field, lack each field, or give each coverage reason. No card id, name or value.
export function jobReport(job,state,page=null){
 const ids=new Set((job.cards||[]).map(c=>c.id)),have={},fresh=at=>!job.startedAt||Date.parse(at)>=job.startedAt-5000;
 const note=(key,id)=>{if(FIELD_KEYS.includes(key))(have[key]??=new Set()).add(id);};
 for(const [id,fields]of Object.entries(state.records?.[job.bank]||{}))if(ids.has(id))for(const [key,field]of Object.entries(fields))if(fresh(field?.capturedAt))note(key,id);
 for(const item of state.agentRecords||[])if(item.bank===job.bank&&ids.has(item.cardId)&&['card','billing'].includes(item.kind)&&fresh(item.capturedAt))note(item.key,item.cardId);
 const tally=values=>{const out={};for(const v of values){const k=word(v);if(k)out[k]=(out[k]||0)+1;}return out;};
 const coverage=Object.fromEntries(Object.entries(job.sections||{}).filter(([,v])=>Array.isArray(v?.coverage)).map(([section,v])=>[word(section)||'other',v.coverage.filter(Boolean)]).map(([section,list])=>[section,{missing:tally(list.flatMap(c=>c.missing||[])),notApplicable:tally(list.flatMap(c=>c.notApplicable||[])),reasons:tally(list.map(c=>c.reason&&/^[a-z_]+$/.test(c.reason)?c.reason:c.reason?'payment_notice':null).filter(Boolean)),notCollected:list.filter(c=>c.notCollected?.length).length,unconfirmedProgrammes:list.filter(c=>c.unconfirmed?.length).length}]));
 return {bank:job.bank,status:word(job.status)||'unknown',step:word(job.diagnostic?.stage)||null,code:word(job.diagnostic?.code)||word(job.readError)||null,phase:word(job.phase)||null,cards:ids.size,read:Number.isFinite(job.received)?job.received:0,rejected:Number.isFinite(job.rejected)?job.rejected:0,rejectReasons:Object.keys(job.rejectReasons||{}).map(word).filter(Boolean),sections:Object.fromEntries(Object.entries(job.sections||{}).map(([k,v])=>[word(k)||'other',word(v?.status)||'unknown'])),coverage,fields:Object.fromEntries(Object.entries(have).map(([k,v])=>[k,v.size])),page};
}
export function buildReport({run,state,pages={},build,now}){return scrub({schema:1,at:now,build,run:word(run.status)||'unknown',banks:run.jobs.map(job=>jobReport(job,state,pages[job.bank]||null))});}
// The local server applies the same limit, so a report with a digit in any string is refused rather than stored.
export function validReport(report){
 if(!report||typeof report!=='object'||report.schema!==1||!Array.isArray(report.banks)||report.banks.length>7||JSON.stringify(report).length>2000000)return false;
 const clean=value=>typeof value==='string'?!/\p{N}/u.test(value):Array.isArray(value)?value.every(clean):value&&typeof value==='object'?Object.entries(value).every(([k,v])=>clean(k)&&clean(v)):true;
 return clean(report);
}
