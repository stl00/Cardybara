import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {enrichBank,PARSER_SETTINGS,MAX_REREADS} from '../extension-next/parser-client.js';
import {mvpSummary} from '../extension-next/mvp.js';
import {Engine} from '../extension-next/engine.js';
import {billState,missingReasons,bankRead} from '../extension-next/completeness.js';
import {healthReport,healthProblems,HEALTH_KEYS} from '../extension-next/health-core.js';
import {buildReport,cardFields,needsReport,bankItems} from '../extension-next/problem-report.js';
import {bridgeReport,reportProblems} from '../extension-next/bridge.js';
import {redactStructureText} from '../extension-next/structure-report.js';
import {reportOffer} from '../src/problemReportOffer.js';

// #1617: a complete read is not called partial, and one changing page does not end a run. All values are synthetic.
const OVERVIEW='https://global.americanexpress.com/overview',DASHBOARD='https://global.americanexpress.com/dashboard';
const TAILS=['11111','22222','33333','44444','55555'];
const cards=TAILS.map((tail,i)=>({id:'card-'+'abcde'[i],bank:'Amex US',tail,currency:'USD'}));
const money=(key,title,value)=>({kind:'card',cardId:'C1',key,title,value,currency:'USD',date:'',status:'unknown',evidence:`[C1]\n${title}\n$${value}.00`});
const bill=()=>[money('balance','Total Balance',30),money('statement','Statement Balance',20),money('minimum','Minimum Payment Due',10),
 {kind:'billing',cardId:'C1',key:'duePartial',title:'Nov 19',value:null,currency:'USD',date:'',status:'unknown',evidence:'[C1]\nYour payment is due on\nNov 19'}];
// `onCard(id, nth)` decides what the nth reading of a card's page does: undefined reads its bill.
// `onOffers(id, nth)` does the same for its offers page, which exists only when given; `onScript(action, tail, nth)` may throw.
function amex(onCard=()=>{},{list=cards,onOffers=null,onScript=()=>{},onNavigate=()=>{}}={}){
 let url=OVERVIEW,card=null,cancelled=false;const offers={},scripts={};const captures=Object.fromEntries(list.map(c=>[c.id,0])),pauses=[],navigated=[];
 globalThis.chrome={storage:{local:{get:async()=>({[PARSER_SETTINGS]:{scope:'mvp'}}),set:async()=>{}}},tabs:{get:async()=>({id:2,url,status:'complete'})},scripting:{executeScript:async o=>{
  if(o.files)return [{documentId:'injected'}];
  if(o.target.documentIds)return [{documentId:o.target.documentIds[0],result:true}];
  if(o.func.name==='amexCards'){const key=o.args[0]+(o.args[1]||'');scripts[key]=(scripts[key]||0)+1;const e=onScript(o.args[0],o.args[1],scripts[key],{move:to=>{url=to;}});if(e==='not found')return [{result:[]}];if(e)throw e;if(o.args[0]==='list')return [{result:list.map(c=>c.tail)}];if(o.args[0]==='select'){if(url.includes('/login'))return [{result:[]}];url=DASHBOARD;card=list.find(c=>c.tail===o.args[1]);return [{result:[o.args[1]]}];}return [{result:[]}];}
  const page=(aliases,observations,extra={})=>[{documentId:'doc',result:{pageHref:url,aliases,blocks:observations.length?observations.map((x,i)=>({id:'B'+(i+1),text:x.evidence})):[{id:'B1',text:'Overview'}],observations,links:[],capturedAt:'2030-01-01T00:00:00Z',...extra}}];
  if(o.func.name==='amexSavedOffers')return [{result:false}];
  if(url.includes('error-page'))throw Error('Frame with ID 0 is showing error page');if(url.includes('stop-here'))cancelled=true;if(url.includes('no-answer'))return [{documentId:'doc',result:null}];
  if(url.includes('/login')||url.includes('refused'))return [{documentId:'doc',result:{error:url.includes('/login')?'needs_login':'card_not_identified'}}];
  if(!card)return page([],[]);
  if(url.includes('/offers')){offers[card.id]=(offers[card.id]||0)+1;const what=onOffers(card.id,offers[card.id]);return typeof what==='string'?[{documentId:'doc',result:{error:what}}]:page([{id:'C1',cardId:card.id,currency:'USD'}],bill().slice(0,1));}
  const what=onCard(card.id,++captures[card.id],{cancel:()=>{cancelled=true;},move:to=>{url=to;}});
  if(what instanceof Error)throw what;
  if(typeof what==='string')return [{documentId:'doc',result:{error:what}}];
  return page([{id:'C1',cardId:card.id,currency:'USD'}],what?.observations||bill(),{...(onOffers?{links:[{label:'優惠 · Offers',href:'https://global.americanexpress.com/offers'}]}:{}),...what?.extra});
 }}};
 return {captures,offers,scripts,pauses,navigated,run:()=>enrichBank({bank:'Amex US',cards:list,tabId:2},{current:async()=>!cancelled,pause:async ms=>pauses.push(ms),progress:async()=>{},checkpoint:async()=>{},navigate:async href=>{navigated.push(href);url=href;const e=onNavigate(href,{move:to=>{url=to;}});if(e)throw e;}})};
}
const complete=r=>r.sections.card.coverage.filter(c=>c.complete).map(c=>c.cardId);

test('a due date printed without a year completes a card; no due date at all does not',()=>{
 const items=['balance','statement','minimum'].map(key=>({kind:'card',cardId:'a',key,value:1})),yearless={kind:'billing',cardId:'a',key:'duePartial',title:'Nov 19',value:null,date:''};
 const read=mvpSummary([...items,yearless],[{id:'a'}]).card;
 assert.deepEqual(read.coverage[0],{cardId:'a',missing:[],complete:true});assert.equal(read.status,'updated');
 assert.equal(yearless.date,'','no year is added');
 const none=mvpSummary(items,[{id:'a'}]).card;assert.deepEqual(none.coverage[0].missing,['due']);assert.equal(none.status,'partial');
});

test('the problem report uses the same definition and the readings of both stores',()=>{
 const records={a:{balance:{value:5}}},state={agentRecords:[...['statement','minimum'].map(key=>({bank:'Amex US',cardId:'a',kind:'card',key,value:1})),{bank:'Amex US',cardId:'a',kind:'billing',key:'duePartial',value:null},{bank:'Chase',cardId:'z',kind:'card',key:'balance',value:1},{bank:'Amex US',cardId:'a',kind:'reward',key:'x',value:1}]};
 const items=bankItems(state,'Amex US');
 assert.deepEqual(cardFields(records,items)[0].fields,{balance:'read',statement:'read',minimum:'read',due:'read'});assert.equal(cardFields(records,items).length,1);
 assert.equal(needsReport({status:'updated'},records,items),false);assert.equal(reportOffer('Chase',{status:'updated'},records,undefined,items),null);
 assert.equal(needsReport({status:'updated'},records,items.filter(i=>i.key!=='duePartial')),true);
 assert.deepEqual(billState(new Set(['balance','statementClosing']),{noPayment:true}),{missing:[],notApplicable:['minimum','due']});
 assert.deepEqual(billState(new Set(['balance','statement','minimum']),{minimum:[3],noPayment:true}).missing,['due'],'a positive minimum contradicts "no payment due"');
});

test('five Amex cards: a page that changes once is read again, and every card is complete',async()=>{
 const f=amex((id,nth)=>id==='card-b'&&nth===1?'document_changed':undefined),r=await f.run();
 assert.equal(r.error,null);assert.deepEqual(r.cardErrors,[]);assert.deepEqual(complete(r),cards.map(c=>c.id));
 assert.deepEqual(f.captures,{'card-a':1,'card-b':2,'card-c':1,'card-d':1,'card-e':1});assert.equal(f.pauses.length,1,'it waits before reading again');
});

test('five Amex cards: a page that always changes is recorded for its card, and the other four are read',async()=>{
 for(const change of ['document_changed',Error('Frame with ID 0 was removed.'),Error('No document with id ABC in tab with ID 2')]){
  const f=amex(id=>id==='card-b'?change:undefined),r=await f.run();
  assert.deepEqual(r.cardErrors,[{cardIds:['card-b'],error:'document_changed'}]);assert.deepEqual(complete(r),['card-a','card-c','card-d','card-e']);
  assert.equal(f.captures['card-b'],1+MAX_REREADS+(change instanceof Error?1:0),'bounded; a replaced page is looked at once more before moving on');assert.equal(r.sections.card.status,'partial');
  assert.deepEqual(r.sections.card.coverage[1].reasons,{balance:'document_changed',statement:'document_changed',minimum:'document_changed',due:'document_changed'});
 }
});

test('when every page keeps changing the re-reads of the whole run are bounded too',async()=>{
 const f=amex(()=>'document_changed'),r=await f.run(),total=Object.values(f.captures).reduce((a,b)=>a+b,0);
 assert.equal(r.cardErrors.length,5);assert.equal(total,5+8);assert.equal(r.items.length,0);
});

test('a sign-out, a refusal, leaving the bank or a stop ends the run at once, also during a re-read',async()=>{
 for(const [what,error] of [['needs_login','needs_login'],['needs_confirmation','needs_confirmation'],['load_error','load_error'],['card_not_identified','card_not_identified']])for(const at of [1,2]){
  const f=amex((id,nth)=>id==='card-b'?(nth<at?'document_changed':what):undefined),r=await f.run();
  assert.equal(r.error,error);assert.equal(f.captures['card-b'],at,'never read again');assert.equal(f.captures['card-c'],0,'no further card is opened');
  for(const c of r.sections.card.coverage.filter(c=>c.missing.length))for(const k of c.missing)assert.equal(c.reasons[k],'page_not_opened');
 }
 let f=amex((id,nth,io)=>{if(id==='card-b'){io.move('https://example.com/');return 'document_changed';}}),r=await f.run();
 assert.equal(r.error,'navigation_changed');assert.equal(f.captures['card-c'],0);
 f=amex((id,nth,io)=>{if(id==='card-b'){io.cancel();return 'document_changed';}});r=await f.run();
 assert.equal(r.error,'cancelled');assert.equal(f.captures['card-b'],1);assert.equal(f.captures['card-c'],0);
});

test('a re-read takes nothing from another page the tab went to',async()=>{
 const f=amex((id,nth,io)=>{if(id==='card-b'&&nth===1){io.move('https://global.americanexpress.com/card-benefits/view-all');return 'document_changed';}}),r=await f.run();
 assert.ok(!r.items.some(i=>i.cardId==='card-b'));assert.deepEqual(r.cardErrors,[{cardIds:['card-b'],error:'document_changed'}]);assert.ok(complete(r).includes('card-c'));
});

test('every missing field of a finished run has a fixed reason code',async()=>{
 const only=bill().slice(0,2),f=amex((id)=>({'card-b':{observations:only,extra:{hints:['balance','statement']}},'card-c':{observations:only,extra:{hints:['minimum']}},'card-d':{observations:only,extra:{hints:['due','no_payment']}}})[id]),r=await f.run();
 const by=Object.fromEntries(r.sections.card.coverage.map(c=>[c.cardId,c.reasons]));
 assert.deepEqual(by,{'card-a':undefined,'card-b':{minimum:'not_on_page',due:'not_on_page'},'card-c':{minimum:'label_not_recognised',due:'not_on_page'},'card-d':{minimum:'no_payment_wording',due:'no_payment_wording'},'card-e':undefined});
 for(const error of ['Bad code 12','jane'])assert.deepEqual(missingReasons(['due'],{error}),{due:'page_not_opened'},'only one of our codes is ever kept');
});

test('the page hints are codes for wording, never its text',()=>{
 const context={self:{},document:{}};vm.runInNewContext(fs.readFileSync(new URL('../extension-next/reader.js',import.meta.url),'utf8'),context);
 const hints=t=>[...context.self.CardyReader.billHints(t)];
 assert.deepEqual(hints('Current balance\n$1.00\nMinimum payment due\n$2.00\nPayment due date\nNov 19'),['balance','minimum','due']);
 assert.deepEqual(hints('There is nothing due on this account'),['due','no_payment']);assert.deepEqual(hints('暫時毋須付款'),['no_payment']);assert.deepEqual(hints('Synthetic Name 4321'),[]);
 for(const t of ['Pending payments are not included','No late fee if your payment arrives on time'])assert.ok(!hints(t).includes('no_payment'),t);
 for(const t of ['No payment is needed','You have no minimum payment due','Payment not required at this time',"You don't have a payment due right now",'Nothing is due'])assert.ok(hints(t).includes('no_payment'),t);
});

test('an offer list not read to its end leaves the bank read, and the health line still reports it',async()=>{
 const sections={card:{status:'updated',count:4},reward:{status:'updated',count:1},offer:{status:'incomplete',count:3}};
 assert.equal(bankRead(sections),true);assert.equal(bankRead({...sections,reward:{status:'partial'}}),false);assert.equal(bankRead({...sections,card:{status:'partial'}}),false);
 let state;const at=Date.now(),e=new Engine({load:async()=>state,save:async s=>{state=structuredClone(s);},uuid:()=>crypto.randomUUID(),now:()=>at});
 await e.start({type:'refresh',requestId:'offers',banks:['Amex US'],cards:cards.slice(0,1)},1);const c=await e.claim();await e.bind(c,2,true);await e.loading(c);const s=await e.capture(c),j={...s.run.jobs[0],generation:s.run.generation};
 await e.finish(j,{status:'updated',patches:[{id:'card-a',fields:{balance:1},locale:'en-US',capturedAt:new Date(at).toISOString()}]},{items:[],sections,pages:1,error:null,cardErrors:[]});
 const job=(await e.load()).run.jobs[0];assert.equal(job.status,'updated');
 await e.start({type:'refresh',requestId:'signed-out',banks:['Amex US'],cards:cards.slice(0,1)},1);const c2=await e.claim();await e.bind(c2,2,true);await e.loading(c2);const s2=await e.capture(c2);
 await e.finish({...s2.run.jobs[0],generation:s2.run.generation},{status:'updated',patches:[{id:'card-a',fields:{balance:1},locale:'en-US',capturedAt:new Date(at).toISOString()}]},{items:[],sections,pages:1,error:'needs_login',cardErrors:[]});
 assert.equal((await e.load()).run.jobs[0].status,'partial','a run that ended early is not called done');
 const report=healthReport(job,{connector:'1.0.7',recipe:3});assert.equal(report.outcome,'partial');assert.deepEqual(Object.keys(report),HEALTH_KEYS);assert.deepEqual(healthProblems(report),[]);
 assert.equal(healthReport({...job,sections:{...sections,offer:{status:'updated',count:3}}},{connector:'1.0.7',recipe:3}).outcome,'ok');
});

test('the report over the bridge carries reason codes only, and a long page line does not hold it back',()=>{
 const line='Synthetic • '+'Zed '.repeat(9)+'the A+ $1,234.56 — Rewards you '+'Quux '.repeat(20);
 for(let pad=0;pad<12;pad++){
  const structure={capturedAt:'2030-01-01T00:00:00Z',report:{lang:'en',path:'/a',hashShape:'',title:redactStructureText(line),rows:[{tag:'p',text:redactStructureText('a '.repeat(pad)+line),aria:redactStructureText('payment '.repeat(pad)+line)}]}};
  const job={status:'partial',sections:{card:{status:'partial',coverage:[{cardId:'x-4321',missing:['minimum','due'],complete:false,reasons:{minimum:'not_on_page',due:'jane'}}]}}};
  const report=bridgeReport(buildReport({bank:'BOA',job,records:{'x-4321':{balance:{value:0},statement:{value:0}}},structure}));
  assert.deepEqual(reportProblems(report),[]);assert.deepEqual(report.cards[0].reasons,{minimum:'not_on_page'});assert.ok(!/4321|jane|Zed/.test(JSON.stringify(report)));
  assert.ok(reportProblems({...report,cards:[{...report.cards[0],reasons:{minimum:'jane'}}]}).length);
 }
});

test('the wallet names the failed card and does not say the run ended early when it went on',async()=>{
 const root=new URL('..',import.meta.url).pathname;
 const {outputFiles:[bundle]}=await build({stdin:{contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import BankConnections from './src/BankConnections.jsx';import {activateLanguage} from './src/i18n-core.js';export const render=props=>{activateLanguage('zh-CN');return renderToStaticMarkup(React.createElement(BankConnections,props));};`,resolveDir:root,loader:'jsx'},bundle:true,write:false,format:'cjs',platform:'node',jsx:'automatic',loader:{'.svg':'dataurl','.png':'dataurl','.webp':'dataurl','.jpg':'dataurl','.css':'empty'},external:['react','react-dom','react-dom/server'],logLevel:'silent'});
 const module={exports:{}};new Function('module','exports','require',bundle.text)(module,module.exports,createRequire(new URL('../package.json',import.meta.url)));
 const wallet=[{id:'card-a',bank:'Amex US',name:'Synthetic One'},{id:'card-b',bank:'Amex US',name:'Synthetic Two'}];
 const html=job=>module.exports.render({data:{cards:wallet,connections:[{bank:'Amex US',liveStatus:'partial'}]},connected:true,collectorConnected:true,collectorState:{run:{jobs:[{bank:'Amex US',status:'partial',sections:{card:{status:'partial',coverage:[{cardId:'card-a',missing:[],complete:true},{cardId:'card-b',missing:['due'],complete:false,reasons:{due:'document_changed'}}]}},...job}]},records:{}},sendCollector:()=>{},bankState:()=>'',isBusy:()=>false,refreshBank:()=>{},urls:{},onSetup:()=>{},onRestore:()=>{},refreshing:false,onFocus:()=>{}});
 const went=html({readError:'document_changed',cardErrors:[{cardIds:['card-b'],error:'document_changed'}]});
 assert.ok(!went.includes('本轮读取提前结束'));assert.ok(went.includes('以下卡片本轮没有读取成功')&&went.includes('Synthetic Two'));assert.ok(went.includes('缺少：'));
 assert.ok(html({readError:'needs_login'}).includes('本轮读取提前结束'));
});

test('a card whose bill was read is not called failed because its offers page keeps changing',async()=>{
 const f=amex(()=>{},{onOffers:id=>id==='card-b'?'document_changed':undefined}),r=await f.run();
 assert.equal(f.offers['card-b'],1+MAX_REREADS);assert.equal(f.offers['card-c'],1,'the run goes on');
 assert.deepEqual(r.cardErrors,[]);assert.equal(r.error,null);assert.equal(r.sections.card.status,'updated');assert.deepEqual(complete(r),cards.map(c=>c.id));
 // The bill page was read and shows no due date: that is the reason, not the later page.
 const g=amex(id=>id==='card-b'?{observations:bill().slice(0,3)}:undefined,{onOffers:id=>id==='card-b'?'document_changed':undefined}),q=await g.run();
 assert.deepEqual(q.sections.card.coverage[1].reasons,{due:'not_on_page'});assert.deepEqual(q.cardErrors,[]);
});

test('a page replaced while the next card is being chosen does not end the run',async()=>{
 const gone=()=>Error('Frame with ID 0 was removed.');
 let f=amex(()=>{},{onScript:(action,tail,nth)=>action==='select'&&tail==='22222'&&nth===1?gone():null}),r=await f.run();
 assert.equal(r.error,null);assert.deepEqual(complete(r),cards.map(c=>c.id));
 f=amex(()=>{},{onScript:(action,tail)=>action==='select'&&tail==='22222'?gone():null});r=await f.run();
 assert.equal(f.scripts['select22222'],1+MAX_REREADS);assert.deepEqual(r.cardErrors,[{cardIds:['card-b'],error:'document_changed'}]);assert.deepEqual(complete(r),['card-a','card-c','card-d','card-e']);
 // The card's page changed for good and the switcher in that same page goes with it once.
 f=amex(id=>id==='card-b'?'document_changed':undefined,{onScript:(action,tail,nth)=>action==='select'&&tail==='33333'&&nth===1?gone():null});r=await f.run();
 assert.deepEqual(complete(r),['card-a','card-c','card-d','card-e']);
 f=amex(()=>{},{onScript:(action,tail,nth)=>action==='list'&&nth===1?gone():null});r=await f.run();assert.deepEqual(complete(r),cards.map(c=>c.id));
 f=amex(()=>{},{onScript:action=>action==='list'?gone():null});r=await f.run();assert.equal(r.error,'document_changed');assert.ok(r.sections.card.coverage.every(c=>c.reasons.due==='page_not_opened'));
});

// Chase reads every card's details, then opens every card again for its offers.
async function chase(onPage,{late=null}={}){
 const base='https://secure.chase.com/web/auth/dashboard#/dashboard/',list=['1111','2222','3333'].map((tail,i)=>({id:'chase-'+'abc'[i],bank:'Chase',tail,currency:'USD'}));let url=base+'overview',card=null,landing=false;const seen={};
 globalThis.chrome={storage:{local:{get:async()=>({[PARSER_SETTINGS]:{scope:'mvp'}}),set:async()=>{}}},tabs:{get:async()=>({id:2,url})},scripting:{executeScript:async o=>{
  if(o.files||o.target.documentIds)return [{documentId:o.target.documentIds?.[0]||'doc',result:true}];
  if(o.func.name==='chaseCards'){if(o.args[0]==='list')return [{result:list.map(c=>c.tail)}];if(o.args[0]==='select'){if(url!==base+'overview')return [{result:{error:'chase_account_button_timeout'}}];card=list.find(c=>c.tail===o.args[1]);if(card.id===late){landing=true;return [{result:{error:'chase_detail_timeout'}}];}url=base+'summary/x/CARD/BAC';return [{result:[o.args[1]]}];}return [{result:[]}];}
  if(o.func.name==='chaseOpenSection'){url=base+'merchantOffers/offer-hub';return [{result:true}];}
  const overview=url.endsWith('/overview'),kind=url.includes('merchantOffers')?'offers':'details';
  if(!overview){const key=card.id+' '+kind;seen[key]=(seen[key]||0)+1;const error=onPage(card.id,kind,seen[key]);if(error)return [{documentId:'doc',result:{error}}];}
  const pageHref=url;if(landing){landing=false;url=base+'summary/x/CARD/BAC';}
  const observations=overview||kind==='offers'?[]:bill();
  return [{documentId:'doc',result:{pageHref,aliases:overview?[]:[{id:'C1',cardId:card.id,currency:'USD'}],observations,blocks:observations.length?observations.map((x,i)=>({id:'B'+(i+1),text:x.evidence})):[{id:'B1',text:'Page'}],links:[],capturedAt:'2030-01-01T00:00:00Z'}}];
 }}};
 return {seen,r:await enrichBank({bank:'Chase',cards:list,tabId:2},{current:async()=>true,pause:async()=>{},progress:async()=>{},checkpoint:async()=>{},navigate:async href=>{url=href;}})};
}
test('Chase: a card read on either pass is complete, whichever of its pages changed',async()=>{
 for(const change of [(id,kind)=>id==='chase-b'&&kind==='offers',(id,kind,nth)=>id==='chase-b'&&kind==='details'&&nth<=1+MAX_REREADS]){
  const {r}=await chase((...a)=>change(...a)?'document_changed':null);
  assert.equal(r.sections.card.status,'updated');assert.deepEqual(r.cardErrors,[]);assert.equal(r.error,null);assert.equal(complete(r).length,3);
 }
 const {r}=await chase((id,kind)=>id==='chase-b'&&kind==='details'?'document_changed':null);
 assert.deepEqual(r.cardErrors,[{cardIds:['chase-b'],error:'document_changed'}]);assert.deepEqual(complete(r),['chase-a','chase-c']);
});

test('the report follows this run, not a reading kept from an earlier one',()=>{
 const items=['balance','statement','minimum','duePartial','paymentStatus'].map(key=>({bank:'Amex US',cardId:'a',kind:key[0]==='d'||key[0]==='p'?'billing':'card',key,value:1}));
 const coverage=[{cardId:'a',missing:['due'],complete:false,reasons:{due:'document_changed'}},{cardId:'b',missing:['balance','statement','minimum','due'],complete:false,reasons:{balance:'page_not_opened'}}];
 const [a,b]=cardFields({},items,coverage);
 assert.equal(a.fields.due,'missing');assert.deepEqual(a.reasons,{due:'document_changed'});assert.equal(b.fields.balance,'missing');
 assert.equal(needsReport({status:'updated',sections:{card:{coverage}}},{},items),true);
});

test('a sign-out or refusal while a card is chosen or its page changes stops there, and the tab stays on that page',async()=>{
 const gone=()=>Error('Frame with ID 0 was removed.'),login='https://www.americanexpress.com/en-us/account/login';
 for(const [to,error] of [[login,'needs_login'],['https://global.americanexpress.com/dashboard?refused','card_not_identified']]){
  let f=amex(()=>{},{onScript:(action,tail,nth,io)=>{if(action==='select'&&tail==='22222'){io.move(to);return gone();}}}),r=await f.run();
  assert.equal(r.error,error);assert.equal(f.scripts['select22222'],1);assert.equal(f.scripts['select33333'],undefined);
  if(error==='needs_login')assert.deepEqual(f.navigated,[],'the sign-in page is not replaced');
  f=amex((id,nth,io)=>{if(id==='card-b'&&nth===1+MAX_REREADS){io.move(to);return gone();}if(id==='card-b')return gone();});r=await f.run();
  assert.equal(r.error,error);assert.equal(f.scripts['select33333'],undefined);assert.deepEqual(r.cardErrors,[]);
 }
});

test('a card that cannot be chosen because the bank signed out stops the run',async()=>{
 const login='https://www.americanexpress.com/en-us/account/login',gone=()=>Error('Frame with ID 0 was removed.');
 let f=amex(()=>{},{onScript:(action,tail,nth,io)=>{if(action==='select'&&tail==='22222')io.move(login);}}),r=await f.run();
 assert.equal(r.error,'needs_login');assert.equal(f.scripts['select33333'],undefined);assert.deepEqual(f.navigated,[]);
 f=amex(()=>{},{onScript:(action,tail,nth,io)=>{if(action!=='select'||tail!=='22222')return null;if(nth===1+MAX_REREADS)io.move(login);return gone();}});r=await f.run();
 assert.equal(r.error,'needs_login');assert.equal(f.scripts['select33333'],undefined);assert.ok(!f.navigated.slice(MAX_REREADS).length,'nothing is opened over the sign-in page');
});

test('a card that cannot be chosen on a page that cannot be read is recorded, and the other cards are read',async()=>{
 for(const what of ['error-page','no-answer']){
  const f=amex(()=>{},{onScript:(action,tail,nth,io)=>{if(action==='select'&&tail==='22222'){io.move(DASHBOARD+'?'+what);return 'not found';}}}),r=await f.run();
  assert.deepEqual(r.cardErrors,[{cardIds:['card-b'],error:'card_not_identified'}],what);assert.deepEqual(complete(r),['card-a','card-c','card-d','card-e']);
 }
});

test('a refusal on the last attempt to choose a card ends the run too',async()=>{
 const f=amex(()=>{},{onScript:(action,tail,nth,io)=>{if(action!=='select'||tail!=='22222')return null;if(nth===1+MAX_REREADS)io.move(DASHBOARD+'?refused');return Error('Frame with ID 0 was removed.');}}),r=await f.run();
 assert.equal(r.error,'card_not_identified');assert.equal(f.scripts['select33333'],undefined);assert.equal(f.scripts['select22222'],1+MAX_REREADS);
});

test('Chase: a click that lands late moves the tab, and the next card is still chosen from the overview',async()=>{
 const {r}=await chase(()=>null,{late:'chase-b'});
 assert.deepEqual(r.cardErrors,[{cardIds:['chase-b'],error:'chase_detail_timeout'}]);assert.deepEqual(complete(r),['chase-a','chase-c']);
});

test('a stop while the reader looks at the page ends the run before another card is chosen',async()=>{
 const f=amex(()=>{},{onScript:(action,tail,nth,io)=>{if(action==='select'&&tail==='22222'){io.move(DASHBOARD+'?no-answer&stop-here');return 'not found';}}}),r=await f.run();
 assert.equal(r.error,'cancelled');assert.equal(f.scripts['select33333'],undefined);assert.deepEqual(f.navigated,[]);
});

test('a link that times out on the sign-in page ends the run there',async()=>{
 const login='https://www.americanexpress.com/en-us/account/login';
 const f=amex(()=>{},{onOffers:()=>{},onNavigate:(href,io)=>{if(href.includes('/offers')){io.move(login);return Error('navigation_timeout');}}}),r=await f.run();
 assert.equal(r.error,'needs_login');assert.equal(f.navigated.length,1,'the sign-in page is not replaced');assert.equal(f.scripts['select22222'],undefined);
});
