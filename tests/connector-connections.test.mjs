// #1117: what the PWA's bank connections need from the connector bridge, and what still never crosses it.
// - `hasTab` instead of a tab id, so the PWA can offer "back to the bank page" (focus-bank) without knowing the tab;
// - a no-payment notice or a yearless due date as its fixed wording, checked against its evidence on the connector side;
// - the redacted problem report, only as the answer to a problem-report request: no page text, value, address or evidence.
// And on the PWA side: where the connector could be installed, the problem report request, and the records it now applies.
// Synthetic values only; the real browser path is tests/connector-bridge-chrome.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {APP_ORIGIN,PORT_NAME,JOB_FIELDS,bridgeState,bridgeProblems,bridgeRequest,bridgeReport,reportProblems,redactedText,redactedIdentifier} from '../extension-next/bridge.js';
import {buildReport,PRIVACY_NOTE,STRUCTURE_KEY} from '../extension-next/problem-report.js';
import {redactStructureText} from '../extension-next/structure-report.js';
import {billingTitle,billingObservation} from '../extension-next/agent-core.js';
import {request} from '../extension-next/protocol.js';
import {collectorSnapshot} from '../src/collector.js';
import {applyLive} from '../src/live.js';
import {applyAgentRecords} from '../src/agentData.js';
import {connectorInstallable,web,dev} from '../src/platform/web.js';
import {askReport} from '../src/problemReportRequest.js';

const AT='2026-12-13T09:00:00.000Z';
const CARD={id:'card-chase-1234',bank:'Chase',tail:'1234',currency:'USD'};
const NO_PAYMENT={kind:'billing',bank:'Chase',cardId:CARD.id,key:'paymentStatus',title:"You don't have a payment due right now.",value:null,currency:'USD',date:'',status:'unknown',evidence:"[C1]\nYou don't have a payment due right now.",method:'rules',page:'https://secure.chase.com/web/auth/dashboard',region:'US',capturedAt:AT};
const DUE_PARTIAL={kind:'billing',bank:'Chase',cardId:CARD.id,key:'duePartial',title:'Nov 19',value:null,currency:'USD',date:'',status:'unknown',evidence:'Minimum payment due\n$35.00 due Nov 19',method:'rules',region:'US',capturedAt:AT};
const ok=m=>assert.deepEqual(bridgeProblems(m),[],JSON.stringify(m).slice(0,300));
const refused=(m,why)=>assert.notDeepEqual(bridgeProblems(m),[],why||JSON.stringify(m).slice(0,300));

test('a job crosses with hasTab, a boolean, never the tab id',()=>{
 assert.ok(JOB_FIELDS.includes('hasTab')&&!JOB_FIELDS.includes('tabId'));
 const out=bridgeState({schema:2,run:{id:'r',status:'complete',jobs:[{bank:'Chase',status:'updated',tabId:42},{bank:'Amex US',status:'load_error'}]},lastBankJobs:{Chase:{bank:'Chase',status:'updated',tabId:42},'Amex US':{bank:'Amex US',status:'tab_closed',tabId:null}},records:{},agentRecords:[]});
 assert.deepEqual(out.run.jobs.map(j=>j.hasTab),[true,false]);
 assert.deepEqual(Object.values(out.lastBankJobs).map(j=>j.hasTab),[true,false]);
 assert.ok(!JSON.stringify(out).includes('42')&&!JSON.stringify(out).includes('tabId'));
 ok({type:'state',state:out});
 // The check: hasTab only as a boolean, and still never a tab id beside it.
 for(const hasTab of [42,'yes',null,{}])refused({type:'state',state:{run:{jobs:[{bank:'Chase',hasTab}]}}},'hasTab '+JSON.stringify(hasTab));
 refused({type:'state',state:{lastBankJobs:{Chase:{bank:'Chase',hasTab:'42'}}}});
 refused({type:'state',state:{run:{jobs:[{bank:'Chase',hasTab:true,tabId:42}]}}});
});

test('the wallet keeps only whether the bank tab is there, from either source, and offers the button on it',()=>{
 const cards=[{...CARD,name:'Synthetic',updated:'2026-12-01'}];
 const base={cards,connections:[{bank:'Chase'}],asOf:'2026-12-01'};
 const snap=job=>({schema:2,revision:1,records:{},disabled:[],run:{id:'run-1',status:'complete',jobs:[job]}});
 const fromExtension=collectorSnapshot(snap({bank:'Chase',status:'needs_login',tabId:9,finishedAt:Date.parse(AT)}),cards);
 const fromBridge=collectorSnapshot(snap({bank:'Chase',status:'needs_login',hasTab:true,finishedAt:Date.parse(AT)}),cards);
 const none=collectorSnapshot(snap({bank:'Chase',status:'tab_closed',hasTab:false,finishedAt:Date.parse(AT)}),cards);
 assert.equal(fromExtension.Chase.hasTab,true);assert.equal(fromBridge.Chase.hasTab,true);assert.equal(none.Chase.hasTab,undefined);
 for(const live of [fromExtension,fromBridge,none])assert.ok(!('tabId' in live.Chase),'no tab id in the live store');
 assert.equal(applyLive(base,fromBridge).connections[0].liveHasTab,true);
 assert.equal(applyLive(base,none).connections[0].liveHasTab,false);
 // An entry an older build stored with a tab id still counts.
 assert.equal(applyLive(base,{Chase:{patches:[],tabId:5,status:'needs_login',attemptedAt:AT}}).connections[0].liveHasTab,true);
 const connections=readFileSync(new URL('../src/BankConnections.jsx',import.meta.url),'utf8');
 assert.match(connections,/\{connection\.liveHasTab&&connected&&<Button onClick=\{\(\)=>onFocus\(connection\.bank\)\}>/);
 assert.doesNotMatch(connections,/liveTabId/);
});

test('a no-payment notice and a yearless due date cross as their fixed wording, checked against the evidence first',()=>{
 assert.equal(billingObservation(NO_PAYMENT),true);assert.equal(billingObservation(DUE_PARTIAL),true);
 const forged={...NO_PAYMENT,title:'No payment due',evidence:'Minimum payment due $35.00'};
 const wrongDay={...DUE_PARTIAL,title:'Nov 20'};
 const named={...DUE_PARTIAL,title:'John Smith',evidence:'Payment due date\nJohn Smith'};
 const out=bridgeState({schema:2,run:null,records:{},lastBankJobs:{},agentRecords:[NO_PAYMENT,DUE_PARTIAL,forged,wrongDay,named,
  {kind:'billing',bank:'Chase',cardId:CARD.id,key:'due',title:'Payment due date Dec 19, 2030',value:null,currency:'USD',date:'2030-12-19',status:'unknown',evidence:'Payment due date Dec 19, 2030',capturedAt:AT}]});
 assert.deepEqual(out.agentRecords.map(r=>[r.key,r.title]),[['paymentStatus',"You don't have a payment due right now."],['duePartial','Nov 19'],['due',undefined]],'only the two checked records keep a title; the others are dropped or untitled');
 const text=JSON.stringify(out);
 for(const never of ['evidence','secure.chase.com','Minimum payment due','John Smith','"page"'])assert.ok(!text.includes(never),never);
 ok({type:'state',state:out});
 // The check refuses a title anywhere else, or one of another shape.
 for(const r of [{kind:'billing',key:'paymentStatus',value:null,title:'Call 1-800-555-0100'},{kind:'billing',key:'duePartial',value:null,title:'December 32'},{kind:'billing',key:'due',value:null,title:'Nov 19'},
  {kind:'reward',key:'Ultimate Rewards',value:1,title:'Ultimate Rewards'},{kind:'card',key:'balance',value:1,title:'Synthetic Rewards'},{kind:'billing',key:'paymentStatus',value:0,title:'No payment due'}])
  refused({type:'state',state:{agentRecords:[r]}},JSON.stringify(r));
 // billingTitle: the phrases and month-days only.
 for(const good of ['No payment due','暫時毋須付款','Payment not required at this time.','Nov 19','september 30','11月19日','2月 29日'])assert.equal(billingTitle(good.includes('月')||/\d/.test(good)?'duePartial':'paymentStatus',good),true,good);
 for(const [key,bad] of [['paymentStatus','No payment due, John'],['paymentStatus',''],['duePartial','Nov 31'],['duePartial','13月1日'],['duePartial','Nov 19 2030'],['duePartial','x'.repeat(80)],['due','Nov 19'],['paymentStatus',null]])assert.equal(billingTitle(key,bad),false,`${key} ${bad}`);
});

test('the PWA applies those two records without evidence only in the checked shape; with evidence it checks the evidence as before',()=>{
 const data={cards:[{...CARD,name:'Synthetic',updated:'2026-12-01'}],offers:[],transactions:[]};
 const bridged=r=>{const {evidence,page,...rest}=r;return rest;};
 const applied=applyAgentRecords(data,[bridged(NO_PAYMENT),bridged(DUE_PARTIAL)]).cards[0];
 assert.equal(applied.paymentStatus,"You don't have a payment due right now.");assert.equal(applied.duePartial,'Nov 19');
 assert.ok(!('evidence' in applied.fieldSources.paymentStatus));
 for(const bad of [{...bridged(NO_PAYMENT),title:'Pay now, John'},{...bridged(DUE_PARTIAL),title:'Nov 31'},{...bridged(DUE_PARTIAL),status:'posted'},{...bridged(DUE_PARTIAL),date:'2026-11-19'}])
  assert.equal(applyAgentRecords(data,[bad]).cards[0][bad.key],undefined,JSON.stringify(bad));
 // The extension page's records still carry evidence, and a mismatch still fails there.
 assert.equal(applyAgentRecords(data,[NO_PAYMENT]).cards[0].fieldSources.paymentStatus.evidence,NO_PAYMENT.evidence);
 assert.equal(applyAgentRecords(data,[{...NO_PAYMENT,evidence:'Minimum payment due $35.00'}]).cards[0].paymentStatus,undefined);
 // Evidence that is there but not text is refused, not taken for the evidence-less shape, and does not throw.
 for(const evidence of [null,undefined,42,{}])assert.equal(applyAgentRecords(data,[{...bridged(NO_PAYMENT),evidence}]).cards[0].paymentStatus,undefined,String(evidence));
});

// A structure as a bank page could give it, with what must never cross: names, tails, amounts, addresses.
const RAW={capturedAt:'2026-12-13T09:00:00.000Z',report:{lang:'en-US',path:'/account/4111111111111111/summary',hashShape:'#/dashboard/JohnSmith',title:'Welcome back, John Smith',rows:[
 {tag:'h1',text:'Synthetic Rewards (...1234)'},{tag:'div',id:'acct-4111-balance',text:'Current balance $1,234.56'},{tag:'div',role:'button',aria:'Pay John Smith',text:'Minimum payment due'},
 {tag:'a',role:'johnsmith',text:'You don\'t have a payment due right now.'},{tag:'div',text:'積分 12,345'},{tag:'input',type:'password',id:'pwd-field'}]},
 cards:[{card:'card-1',capturedAt:'2026-12-13T09:00:01.000Z',report:{lang:'en-US',path:'/card/1234',hashShape:'',title:'Card 1234',rows:[{tag:'div',text:'Payment due date Dec 19, 2030 for Jane Doe'}]}}]};
// (An input's type, such as password, is structure and stays, as in the report the extension saves; never its value.)
const NEVER=['John','Smith','Jane','Doe','1234','4111','1,234.56','12,345','2030','Synthetic Rewards','johnsmith','pwd'];
const report=()=>buildReport({build:'2026.10.31-new-user-2',version:'1.1.0',bank:'Chase',job:{status:'partial',phase:'complete',received:1,pages:2,rejected:1,rejectReasons:{no_amount:1},sections:{card:{status:'partial',missing:['due']}},readError:'page_read_failed'},
 records:{[CARD.id]:{balance:{value:1234.56}}},structure:RAW,diagnostic:{bank:'Chase',adapterBuild:'chase-2026.11',language:'en',locale:'en-US',cards:2,fieldCount:5},createdAt:'2026-12-13T09:00:02.000Z'});

test('the problem report crosses as the fixed-vocabulary structure only, and the check refuses anything else',()=>{
 const sent=bridgeReport(report());
 assert.deepEqual(reportProblems(sent),[]);ok({type:'ack',ok:true,requestId:'r',report:sent});
 const text=JSON.stringify(sent);
 for(const never of NEVER)assert.ok(!text.includes(never),never+' in '+text.slice(0,400));
 assert.equal(sent.privacy,PRIVACY_NOTE);assert.equal(sent.bank,'Chase');assert.equal(sent.run.status,'partial');
 assert.ok(sent.structure.rows.length>=5&&sent.structure.cards.length===1,'the page structure is there');
 assert.deepEqual(sent.cards,[{card:'card-1',fields:{balance:'read',statement:'missing',minimum:'missing',due:'missing'},other:[]}]);
 // The report the extension's own page saves passes as it is, except a page's own role word, which the projection drops.
 assert.deepEqual(reportProblems(report()),['report page row 3 role']);
 assert.equal(sent.structure.rows[3].role,undefined);assert.equal(sent.structure.rows[2].role,'button');
 // Every way a page's words, a value, an address or evidence could ride along: refused.
 const bad=[
  ['row text with a name',r=>{r.structure.rows[0].text='Welcome John';}],
  ['row text with an amount',r=>{r.structure.rows[0].text='$1,234.56';}],
  ['aria with a merchant',r=>{r.structure.rows[0].aria='SYNTHETIC MERCHANT';}],
  ['an element id with digits',r=>{r.structure.rows[0].id='acct-4111';}],
  ['an element id with a name',r=>{r.structure.rows[0].id='johnSmith';}],
  ['a role that is not an ARIA role',r=>{r.structure.rows[0].role='johnsmith';}],
  ['a row url',r=>{r.structure.rows[0].url='https://secure.chase.com/';}],
  ['a row html',r=>{r.structure.rows[0].html='<b>x</b>';}],
  ['a row value',r=>{r.structure.rows[0].value='1234';}],
  ['a page title',r=>{r.structure.title='Welcome back, John Smith';}],
  ['a page path with a card number',r=>{r.structure.path='/account/4111111111111111';}],
  ['a card page row',r=>{r.structure.cards[0].rows.push({tag:'div',text:'Jane Doe'});}],
  ['evidence on the report',r=>{r.evidence='Synthetic Rewards (...1234)';}],
  ['page text on the run',r=>{r.run.readError='Card ending 1234';}],
  ['an amount as a count',r=>{r.run.received=1234.56;}],
  ['a page url in the run',r=>{r.run.diagnostic.url='https://secure.chase.com/';}],
  ['a reading in the cards',r=>{r.cards[0].fields.balance=1234.56;}],
  ['another key in the cards',r=>{r.cards[0].other.push('evidence');}],
  ['another privacy line',r=>{r.privacy='ok';}],
  ['another kind',r=>{r.kind='state';}],
  ['an unknown bank',r=>{r.bank='Synthetic Bank';}],
  ['a build that is text',r=>{r.extension.build='John Smith';}],
  ['a capture time that is text',r=>{r.structure.capturedAt='Dec 19 John';}],
  // Words with no digit in them are caught by shape, not by the digit rule: every run field, and a page with no rows.
  ['a merchant as the read error',r=>{r.run.readError='Payment to Whole Foods Market';}],
  ['a name as the status',r=>{r.run.status='John Smith';}],
  ['a name as the phase',r=>{r.run.phase='Smith';}],
  ['a name as a section',r=>{r.run.sections={'John Smith':{status:'partial'}};}],
  ['a name as a section reason',r=>{r.run.sections.card.reason='Jane Doe';}],
  ['a name in a section missing list',r=>{r.run.sections.card.missing=['Jane Doe'];}],
  ['another key in a section',r=>{r.run.sections.card.text='Jane';}],
  ['a name as a reject reason',r=>{r.run.rejectReasons={'Jane Doe':1};}],
  ['another key on the run',r=>{r.run.note='Jane';}],
  ['another key in the diagnostic',r=>{r.run.diagnostic.holder='Jane';}],
  ['a name as the adapter build',r=>{r.run.diagnostic.adapterBuild='Jane Doe';}],
  ['a name as the language',r=>{r.run.diagnostic.language='Jane Doe';}],
  ['a title on a page with no rows',r=>{delete r.structure.rows;r.structure.title='Welcome back Jane';}],
  ['a path on a page with no rows',r=>{delete r.structure.rows;r.structure.path='/users/jane';}],
  ['a tag that carries a number',r=>{r.structure.rows[0].tag='x-acct-4321';}],
  ['a tag that carries a name',r=>{r.structure.rows[0].tag='janedoe-widget-with-long-name';}],
  ['a lang that is a name',r=>{r.structure.lang='JaneDoe';}],
  ['a type that is a name',r=>{r.structure.rows[0].type='Jane';}],
  ['circled letters in text',r=>{r.structure.rows[0].text='Ⓙⓐⓝⓔ';}],
 ];
 for(const [why,mutate] of bad){const r=structuredClone(sent);mutate(r);assert.notDeepEqual(reportProblems(r),[],why);refused({type:'ack',ok:true,requestId:'r',report:r},why);}
 for(const notObject of [null,'report',[],42])refused({type:'ack',report:notObject});
 // The projection itself turns what it can into placeholders, and drops the rest.
 const raw=structuredClone(report());raw.structure.rows.push({tag:'div',text:'Hello John Smith',url:'https://x.example/',role:'banner'});raw.structure.title='John';raw.run.readError='John 1234';raw.run.status='Jane Doe';raw.run.sections={'Jane Doe':{status:'partial'}};raw.structure.rows.push({tag:'x-acct-4321',type:'Jane',text:'x'});raw.cards[0].other=['evidence','balance'];
 const projected=bridgeReport(raw);
 assert.deepEqual(reportProblems(projected),[]);
 for(const never of ['John','Jane','x.example','1234','4321','evidence'])assert.ok(!JSON.stringify(projected).includes(never),never);
 assert.equal(projected.structure.rows.at(-2).role,'banner');assert.deepEqual(projected.structure.rows.at(-1),{text:'[word]'});
 assert.equal(bridgeReport({kind:'something else'}),null);
});

test('redactedText and redactedIdentifier accept the redaction\'s own output and nothing else',()=>{
 for(const line of ['Current balance $1,234.56','Minimum payment due Dec 19, 2030','積分 12,345 獎賞','You don\'t have a payment due right now.','Welcome back, John Smith','12ab'])
  assert.equal(redactedText(redactStructureText(line).replace(/\p{N}/gu,'#')),true,line);
 for(const id of ['accounts-name-link-button-100','acct-4111-balance','johnSmith','/account/4111/summary'])assert.equal(redactedIdentifier(redactStructureText(id,true).replace(/\p{N}/gu,'#')),true,id);
 for(const bad of ['John','Welcome John','$1,234.56','陳大文','Ⓙⓐⓝⓔ','🅹🅰🅽🅴',42,null,'x'.repeat(121)])assert.equal(redactedText(bad),false,String(bad));
 for(const bad of ['johnSmith','acct-4111','/account/x/John',null])assert.equal(redactedIdentifier(bad),false,String(bad));
});

test('problem-report is a request for one offered bank, like focus-bank, and nothing more',()=>{
 assert.deepEqual(bridgeRequest({type:'problem-report',requestId:'p1',bank:'Chase',channel:'cardybara-dashboard'}),{type:'problem-report',requestId:'p1',bank:'Chase',channel:'cardybara-dashboard'});
 assert.equal(request({type:'problem-report',requestId:'p1',bank:'Chase'}).type,'problem-report');
 for(const m of [{type:'problem-report',requestId:'p'},{type:'problem-report',requestId:'p',bank:'Not A Bank'},{type:'problem-report',requestId:'p',bank:'Chase',tabId:3},
  {type:'problem-report',requestId:'p',bank:'Chase',url:'https://secure.chase.com/'},{type:'problem-report',requestId:'p',bank:'Chase',structure:{}}])
  assert.throws(()=>bridgeRequest(m),undefined,JSON.stringify(m));
});

// The worker, on a fake chrome whose storage holds a page structure with what must not cross.
function fakeChrome(state,stored){
 const store={'cardybara-state-v2':structuredClone(state),...structuredClone(stored)},on={};
 const listener=name=>({addListener:f=>(on[name]??=[]).push(f)});
 const manifest=JSON.parse(readFileSync(new URL('../extension-next/manifest.json',import.meta.url),'utf8'));
 const get=async k=>Object.fromEntries((Array.isArray(k)?k:[k]).map(x=>[x,store[x]]));
 const chrome={
  runtime:{id:'connector-fixture',getURL:p=>'chrome-extension://connector-fixture/'+p,getManifest:()=>manifest,onMessage:listener('message'),onConnectExternal:listener('connect'),onMessageExternal:listener('external'),sendMessage:async()=>{}},
  permissions:{contains:async()=>false},
  storage:{local:{get,set:async s=>Object.assign(store,structuredClone(s)),remove:async k=>{delete store[k];},setAccessLevel:async()=>{}},onChanged:listener('storage')},
  alarms:{onAlarm:listener('alarm'),create:async()=>{},clear:async()=>{}},
  notifications:{onClicked:listener('click'),create:async()=>{}},
  tabs:{onUpdated:listener('updated'),onRemoved:listener('removed'),query:async()=>[],get:async id=>({id,url:APP_ORIGIN+'/',status:'complete'}),update:async()=>({}),reload:async()=>{},sendMessage:async()=>{},create:async()=>{throw Error('no tabs');}},
  scripting:{executeScript:async()=>[]},
 };
 chrome.storage.session=chrome.storage.local;
 return {chrome,on};
}
function port(sender){
 const sent=[],on=[];
 return {name:PORT_NAME,sender,sent,postMessage:m=>sent.push(structuredClone(m)),disconnect(){},onMessage:{addListener:f=>on.push(f)},onDisconnect:{addListener(){}},send:m=>on.forEach(f=>f(m))};
}
const settle=()=>new Promise(r=>setTimeout(r,30));
async function until(fn,what){for(let i=0;i<200;i++){if(fn())return;await settle();}assert.fail('timed out waiting for '+what);}

// The bank tab's id, searched for in the whole answer: long enough that no timestamp in it can hold it by chance.
const BANK_TAB=918273645;
test('the worker answers a problem-report request with the projected report, and a bank with no read with an error',async()=>{
 const state={schema:2,revision:1,run:null,records:{Chase:{[CARD.id]:{balance:{value:1234.56,currency:'USD',capturedAt:AT,source:{issuer:'Chase',region:'US',page:'account-overview'},locale:'en-US',adapterVersion:'1.1.0',status:'observed'}}}},disabled:[],
  lastBankJobs:{Chase:{bank:'Chase',status:'partial',tabId:BANK_TAB,finishedAt:1,phase:'complete',sections:{card:{status:'partial'}}}},agentRecords:[NO_PAYMENT]};
 const fake=fakeChrome(state,{[STRUCTURE_KEY]:{Chase:RAW},'cardybara:last-read-diagnostic':{bank:'Chase',adapterBuild:'chase-2026.11',language:'en',locale:'en-US',cards:2,fieldCount:5}});
 globalThis.chrome=fake.chrome;
 await import('../extension-next/background.js?problem-report');
 const pwa=port({origin:APP_ORIGIN,url:APP_ORIGIN+'/#connections',frameId:0,tab:{id:7},documentLifecycle:'active'});
 fake.on.connect.forEach(f=>f(pwa));
 pwa.send({type:'problem-report',requestId:'report-1',bank:'Chase',channel:'cardybara-dashboard'});
 await until(()=>pwa.sent.some(m=>m.requestId==='report-1'),'the report answer');
 const answer=pwa.sent.find(m=>m.requestId==='report-1');
 assert.equal(answer.type,'ack');assert.equal(answer.ok,true);
 assert.equal(answer.report.kind,'cardybara-problem-report');assert.ok(answer.report.structure.rows.length>0,'the connector holds the page structure the PWA does not');
 assert.equal(answer.report.extension.version,'1.1.0');
 assert.deepEqual(bridgeProblems(answer),[]);
 // The report holds none of the page's words or values; the state beside it holds the reading, as every state push does.
 const text=JSON.stringify(answer.report);
 for(const never of NEVER)assert.ok(!text.includes(never),never);
 for(const never of ['"tabId"','evidence','secure.chase.com',String(BANK_TAB)])assert.ok(!JSON.stringify(answer).includes(never),never);
 assert.equal(answer.state.lastBankJobs.Chase.hasTab,true);
 // A bank this wallet never read: an error, no report.
 pwa.send({type:'problem-report',requestId:'report-2',bank:'Amex US'});
 await until(()=>pwa.sent.some(m=>m.requestId==='report-2'),'the refusal');
 const none=pwa.sent.find(m=>m.requestId==='report-2');
 assert.equal(none.type,'error');assert.ok(!('report' in none));
 // Nothing is sent unasked: no other message on the port holds a report.
 assert.deepEqual(pwa.sent.filter(m=>'report' in m).map(m=>m.requestId),['report-1']);
});

test('the PWA can have the connector only in a desktop Chromium; collection decides the rest',()=>{
 const nav=(brands,mobile,platform='macOS')=>({userAgentData:{brands:brands.map(brand=>({brand,version:'131'})),mobile,platform}});
 assert.equal(connectorInstallable(nav(['Google Chrome','Chromium','Not_A Brand'],false)),true);
 assert.equal(connectorInstallable(nav(['Chromium','HeadlessChrome'],false)),true);
 assert.equal(connectorInstallable(nav(['Microsoft Edge','Chromium'],false)),true);
 assert.equal(connectorInstallable(nav(['Google Chrome','Chromium'],true)),false,'Chrome on a phone');
 assert.equal(connectorInstallable(nav(['Google Chrome','Chromium'],false,'Android')),false,'a large Android tablet reports mobile:false');
 for(const p of ['Windows','Linux','Chrome OS'])assert.equal(connectorInstallable(nav(['Google Chrome'],false,p)),true,p);
 assert.equal(connectorInstallable(nav(['Google Chrome'],false,'')),false,'no platform');
 assert.equal(connectorInstallable({userAgent:'Mozilla/5.0 (Macintosh) AppleWebKit Safari/605'}),false,'Safari has no client hints');
 assert.equal(connectorInstallable({userAgent:'Mozilla/5.0 Firefox/133.0'}),false);
 assert.equal(connectorInstallable(undefined),false);
 assert.equal(connectorInstallable({get userAgentData(){throw Error('x');}}),false);
 assert.equal(typeof web.connectorInstallable,'boolean');
 assert.equal(dev.localService,true);assert.equal(web.localService,undefined);
});

test('askReport sends one problem-report request and takes only its own answer',async()=>{
 const listeners=new Set(),posted=[];
 const w={addEventListener:(t,f)=>listeners.add(f),removeEventListener:(t,f)=>listeners.delete(f)};
 const deliver=(data,origin='https://cardybara.dev',source=w)=>{for(const f of [...listeners])f({data,origin,source});};
 const send=(type,bank,extra)=>posted.push({type,bank,...extra});
 const sample={kind:'cardybara-problem-report',schema:1};
 const asked=askReport(send,'Chase',{window:w,origin:'https://cardybara.dev',uuid:()=>'q1',timeoutMs:1000});
 assert.deepEqual(posted,[{type:'problem-report',bank:'Chase',requestId:'q1'}]);
 deliver({channel:'cardybara-extension',requestId:'other',report:{kind:'x'}});
 deliver({channel:'cardybara-extension',requestId:'q1',report:{kind:'x'}},'https://evil.example');
 deliver({channel:'cardybara-extension',requestId:'q1',report:{kind:'x'}},'https://cardybara.dev',{});
 deliver({channel:'cardybara-extension',requestId:'q1',ok:true,report:sample});
 assert.deepEqual(await asked,sample);assert.equal(listeners.size,0);
 const refusedAnswer=askReport(send,'Chase',{window:w,origin:'https://cardybara.dev',uuid:()=>'q2',timeoutMs:1000});
 deliver({channel:'cardybara-extension',requestId:'q2',ok:false,type:'error'});
 assert.equal(await refusedAnswer,null);
 // No answer (the dev page bridge has no report): null after the wait, and the caller builds the report from the run alone.
 assert.equal(await askReport(send,'Chase',{window:w,origin:'https://cardybara.dev',uuid:()=>'q3',timeoutMs:20}),null);
 assert.equal(listeners.size,0);
});

test('Connections renders from platform capabilities, with no platform sniffing in shared code',()=>{
 const read=f=>readFileSync(new URL('../src/'+f,import.meta.url),'utf8');
 for(const f of ['BankConnections.jsx','CollectorPanel.jsx','ProblemReport.jsx','ConnectorEntry.jsx','CardProductPicker.jsx'])assert.doesNotMatch(read(f),/chrome-extension:|chrome\.runtime|runtimeKind\(/,f);
 // A card the connector read must not make the web wallet probe the local dev service (it 404s on the PWA's origin).
 assert.match(read('CardProductPicker.jsx'),/if\(!platform\.localService\)return false;/);
 const main=read('main.jsx');
 assert.match(main,/const connectionsPage=collects\|\|!!platform\.connectorInstallable;/);
 assert.match(main,/\{!collects&&<ConnectorEntry installable\/>\}\{collects&&<BankConnections /);
 assert.match(main,/\{!connectionsPage&&<ConnectorEntry installable=\{false\} reads=\{readStatusLines\(liveRef\.current\)\}\/>\}/,'the hint beside Plaid in Settings where the connector cannot be installed');
});
