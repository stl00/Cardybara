// Real Chrome, synthetic page, no bank contact. Run with: npm run test:collector-chrome
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {networkInterfaces,tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {SYNTHETIC_ARGS,SYNTHETIC_METHODS} from '../scripts/dev-collector/cdp.mjs';
import {openBrowser,parseActivePort} from '../scripts/dev-collector/chrome-launcher.mjs';
import {createChromeAdapter,hostPermissions} from '../scripts/dev-collector/chrome-adapter.mjs';
import {syntheticPrepareTab} from '../scripts/dev-collector/synthetic-bank.mjs';
import {PROVIDERS} from '../extension-next/providers.js';
import {chaseCards} from '../extension-next/chase-navigation.js';
import {amexCards,boaCards,citiCards} from '../extension-next/card-navigation.js';
import {validateModel} from '../extension-next/agent-core.js';
import {discoverVisibleCards} from '../extension-next/discovery.js';
import {hsbcCards,hsbcMoreDetails} from '../extension-next/hsbc-navigation.js';
import {injectableStructureReport} from '../scripts/dev-collector/structure-report.js';
import {capturePage} from '../extension-next/agent-snapshot.js';
import {reportText} from './helpers/report-text.mjs';

const extensionRoot=fileURLToPath(new URL('../extension-next',import.meta.url));
const manifest=JSON.parse(await readFile(join(extensionRoot,'manifest.json'),'utf8'));
const BANK='https://secure.chase.com/web/auth/dashboard#/dashboard/overview';
const until=async(fn,ms=25000)=>{const end=Date.now()+ms;for(;;){const v=await fn();if(v)return v;if(Date.now()>end)throw Error('until_timeout');await new Promise(r=>setTimeout(r,50));}};

async function start(mode='page',onBlocked){
 const home=await mkdtemp(join(tmpdir(),'cardybara-collector-test-'));
 const adapter=createChromeAdapter({extensionRoot,storagePath:join(home,'storage.json'),permittedHosts:hostPermissions(manifest),prepareTab:syntheticPrepareTab(mode),onBlocked,
  openBrowser:({launch})=>openBrowser({profile:join(home,'profile'),launch,headless:true,noSandbox:process.platform==='linux',extraMethods:SYNTHETIC_METHODS,extraArgs:SYNTHETIC_ARGS})});
 const conn=await adapter.connect({launch:true});
 return {adapter,home,conn,async stop(){await conn.send('Browser.close').catch(()=>{});adapter.close();await new Promise(r=>setTimeout(r,300));await rm(home,{recursive:true,force:true,maxRetries:5,retryDelay:200}).catch(()=>{});}};
}

test('debugging port answers on loopback only',async()=>{
 const run=await start();
 try{
  const url=new URL(parseActivePort(await readFile(join(run.home,'profile/DevToolsActivePort'),'utf8')));
  assert.equal((await fetch('http://127.0.0.1:'+url.port+'/json/version')).status,200);
  const lan=Object.values(networkInterfaces()).flat().find(i=>i.family==='IPv4'&&!i.internal)?.address;
  if(lan)await assert.rejects(fetch('http://'+lan+':'+url.port+'/json/version',{signal:AbortSignal.timeout(2000)}));
 }finally{await run.stop();}
});

test('injects in an isolated world, tracks documents and answers a page script through the guide channel',async()=>{
 const run=await start();
 try{
  const {chrome}=run.adapter,events=[];
  chrome.tabs.onUpdated.addListener((id,change)=>events.push(change));
  const tab=await chrome.tabs.create({url:BANK,active:false});
  await until(()=>events.some(e=>e.status==='complete')&&chrome.tabs.get(tab.id).then(t=>t.url===BANK));
  assert.ok(events.some(e=>e.status==='loading'));
  const [{documentId,result}]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:(a,b)=>({sum:a+b,href:location.href,pageVar:typeof root}),args:[2,3]});
  assert.equal(result.sum,5);assert.equal(result.href,BANK);assert.ok(documentId);
  assert.equal(result.pageVar,'object','isolated world still sees the DOM id global');
  // Isolated from the page's own script variables.
  const [{result:cards}]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>typeof cards});
  assert.equal(cards,'undefined');
  // State persists across injections in one document, as reader.js requires.
  await chrome.scripting.executeScript({target:{tabId:tab.id},files:['reader.js']});
  const [{result:reader}]=await chrome.scripting.executeScript({target:{tabId:tab.id,documentIds:[documentId]},func:()=>typeof self.CardyReader?.observe});
  assert.equal(reader,'function');
  // guide.js channel: chrome.runtime.sendMessage from the isolated world reaches onMessage with a bound sender.
  let sender=null;
  chrome.runtime.onMessage.addListener((m,s,reply)=>{sender=s;reply({echo:m.type});return true;});
  const [{result:answer}]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>chrome.runtime.sendMessage({type:'probe'})});
  assert.deepEqual(answer,{echo:'probe'});assert.equal(sender.tab.id,tab.id);assert.equal(sender.frameId,0);assert.equal(sender.url,BANK);
  // A same-document route change keeps the document and reports the new URL.
  const hash=BANK.replace('overview','other');
  await chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>{history.pushState(null,'','#/dashboard/other');}});
  await until(()=>events.some(e=>e.url===hash));
  const [{documentId:same}]=await chrome.scripting.executeScript({target:{tabId:tab.id,documentIds:[documentId]},func:()=>true});assert.equal(same,documentId);
  // A hash-only tabs.update is same-document and must still end in complete.
  const routed=BANK.replace('overview','routed'),mark=events.length;
  await chrome.tabs.update(tab.id,{url:routed});
  await until(()=>events.slice(mark).some(e=>e.status==='complete'));
  assert.equal((await chrome.tabs.get(tab.id)).url,routed);assert.equal((await chrome.tabs.get(tab.id)).status,'complete');
  // A reload creates a new document and rejects stale document IDs.
  const before=events.length;await chrome.tabs.reload(tab.id);
  await until(()=>events.slice(before).some(e=>e.status==='complete'));
  await assert.rejects(until(async()=>{await chrome.scripting.executeScript({target:{tabId:tab.id,documentIds:[documentId]},func:()=>true});return false;},3000),/No document with id/);
  // Closing the tab fires onRemoved.
  let removed=null;chrome.tabs.onRemoved.addListener(id=>{removed=id;});
  await run.conn.send('Target.closeTarget',{targetId:(await run.conn.send('Target.getTargets')).targetInfos.find(t=>t.url.startsWith('https://secure.chase.com')).targetId});
  await until(()=>removed===tab.id);
 }finally{await run.stop();}
});

test('a no-payment banner left over from the previous card does not land on the next card',async()=>{
 const run=await start();
 try{
  const {chrome}=run.adapter,events=[];chrome.tabs.onUpdated.addListener((id,c)=>events.push(c));
  const tab=await chrome.tabs.create({url:BANK,active:false});await until(()=>events.some(e=>e.status==='complete'));
  const exec=(func,args=[])=>chrome.scripting.executeScript({target:{tabId:tab.id},func,args}).then(r=>r[0].result);
  const mark=events.length;await exec(()=>{sessionStorage.setItem('synthetic-signed-in','1');sessionStorage.setItem('synthetic-leftover-notice','1');location.reload();});
  await until(()=>events.slice(mark).some(e=>e.status==='complete'));await until(()=>exec(()=>!!document.getElementById('accounts-name-link-button-300')));
  await exec(()=>{});await chrome.scripting.executeScript({target:{tabId:tab.id},files:['reader.js']});
  const cards=[{id:'cash',bank:'Chase',tail:'5678',currency:'USD'},{id:'plain',bank:'Chase',tail:'9012',currency:'USD'}];
  const read=async(tail,id)=>{assert.deepEqual(await exec(chaseCards,['select',tail,cards,PROVIDERS.Chase.page]),[tail]);const raw=await exec(capturePage,['Chase',cards,[id],PROVIDERS.Chase.page]);assert.equal(raw.error,undefined);return raw.observations.map(i=>i.key);};
  const back=()=>exec(()=>{location.hash='#/dashboard/overview';});
  assert.ok((await read('5678','cash')).includes('paymentStatus'),'the card that shows the banner keeps it');
  await back();await until(()=>exec(()=>!!document.getElementById('accounts-name-link-button-300')));
  const next=await read('9012','plain');
  assert.ok(next.includes('balance'));assert.ok(!next.includes('paymentStatus'),'the leftover banner must not apply');
 }finally{await run.stop();}
});

test('generated Chase pages read the same however cards are named, counted or ordered',async()=>{
 const run=await start();
 const base=(tail,i)=>({internal:String(100+i),tail,balance:'$'+(10+i)+'.50',available:'$90.00',statement:'$4.25',closing:'$6.00',minimum:'$2.00',due:'Dec 3, 2031',points:String(1000+i)});
 const plain=[0,1].map(i=>({...base('300'+i,i),name:'Plain Card'}));
 const variants={renamed:plain.map((c,i)=>({...c,name:'Quokka Voyager '+i})),authorized:plain.map(c=>({...c,name:'Authorized User Card'})),business:plain.map(c=>({...c,name:'Zephyrine Business'})),reversed:[...plain].reverse(),many:Array.from({length:12},(_,i)=>({...base('40'+String(i).padStart(2,'0'),i),name:'Card '+i})),partner:plain.map(c=>({...c,name:'Plain Partner',partner:true,programme:'Zephyrine Trail Miles'}))};
 try{
  const {chrome}=run.adapter,events=[];chrome.tabs.onUpdated.addListener((id,c)=>events.push(c));
  const tab=await chrome.tabs.create({url:BANK,active:false});await until(()=>events.some(e=>e.status==='complete'));
  const exec=(func,args=[])=>chrome.scripting.executeScript({target:{tabId:tab.id},func,args}).then(r=>r[0].result);
  for(const [name,rows] of Object.entries(variants)){
   const mark=events.length;await exec(json=>{sessionStorage.setItem('synthetic-signed-in','1');sessionStorage.setItem('synthetic-cards',json);location.hash='#/dashboard/overview';location.reload();},[JSON.stringify(rows)]);
   await until(()=>events.slice(mark).some(e=>e.status==='complete'));await until(()=>exec(()=>/\/overview/.test(location.hash)&&!!document.getElementById('CARD_ACCOUNTS')));
   await chrome.scripting.executeScript({target:{tabId:tab.id},files:['reader.js']});
   const found=await exec(discoverVisibleCards,['Chase',['en-US'],PROVIDERS.Chase.page]);
   assert.deepEqual(found.cards.map(c=>c.tail),rows.map(r=>r.tail),name+': found every card and no checking account');
   const cards=rows.map(r=>({id:'c'+r.tail,bank:'Chase',tail:r.tail,currency:'USD'}));
   for(const row of rows.slice(0,3)){
    assert.deepEqual(await exec(chaseCards,['select',row.tail,cards,PROVIDERS.Chase.page]),[row.tail],name);
    const raw=await exec(capturePage,['Chase',cards,['c'+row.tail],PROVIDERS.Chase.page]);assert.equal(raw.error,undefined,name);
    const got=Object.fromEntries(raw.observations.filter(i=>i.kind==='card').map(i=>[i.key,i.value]));
    assert.deepEqual(got,{balance:Number(row.balance.replace('$','')),statement:4.25,statementClosing:6,minimum:2},name+' '+row.tail);
    assert.ok(raw.observations.some(i=>i.key==='due'&&i.date==='2031-12-03'),name);
    const reward=raw.observations.find(i=>i.kind==='reward');
    if(row.partner){assert.deepEqual([reward.key,reward.value],[row.programme,Number(row.points)],name+': an unseen programme is named from its label');assert.deepEqual(raw.notCollected,[],name);}else assert.equal(reward.value,Number(row.points),name);
    await exec(()=>{location.hash='#/dashboard/overview';});await until(()=>exec(()=>!!document.getElementById('CARD_ACCOUNTS')));
   }
  }
  // Structure report: structure survives, and no name, tail or value does.
  const report=await exec(injectableStructureReport),dump=JSON.stringify(report);
  assert.ok(report.rows.length>0);assert.ok(dump.includes('accounts-name-link-button-#'));
  for(const secret of ['4000','4001','Card 0','10.50','$10','1000'])assert.ok(!dump.includes(secret),secret);
 }finally{await run.stop();}
});

test('collection scripts and the structure report still run under a strict page CSP',async()=>{
 const run=await start('csp');
 try{
  const {chrome}=run.adapter,events=[];chrome.tabs.onUpdated.addListener((id,c)=>events.push(c));
  const tab=await chrome.tabs.create({url:BANK,active:false});await until(()=>events.some(e=>e.status==='complete'));
  const exec=(func,args=[])=>chrome.scripting.executeScript({target:{tabId:tab.id},func,args}).then(r=>r[0].result);
  assert.equal(await exec(()=>1+1),2);
  await chrome.scripting.executeScript({target:{tabId:tab.id},files:['reader.js']});assert.equal(await exec(()=>typeof self.CardyReader?.read),'function');
  assert.equal((await exec(injectableStructureReport)).schema,1);
 }finally{await run.stop();}
});

test('Citi US: cards come from their details links, and billing from the card dashboard',async()=>{
 const run=await start();
 try{
  const {chrome}=run.adapter,events=[];chrome.tabs.onUpdated.addListener((id,c)=>events.push(c));
  const tab=await chrome.tabs.create({url:'https://www.citi.com/',active:false});await until(()=>events.some(e=>e.status==='complete'));
  const exec=(func,args=[])=>chrome.scripting.executeScript({target:{tabId:tab.id},func,args}).then(r=>r[0].result);
  let mark=events.length;await exec(()=>{document.getElementById('sign-in').click();});await until(()=>exec(()=>/summary/.test(location.pathname)&&!!document.querySelector('h2')).catch(()=>false));
  // The www host signs in; the real summary lives on online.citi.com.
  mark=events.length;await chrome.tabs.update(tab.id,{url:'https://online.citi.com/'});await until(()=>events.slice(mark).some(e=>e.status==='complete'));
  await exec(()=>{sessionStorage.setItem('synthetic-signed-in','1');location.href='/US/ag/dashboard/summary';});await until(()=>exec(()=>/summary/.test(location.pathname)&&!!document.querySelector('h2')).catch(()=>false));
  const found=await exec(discoverVisibleCards,['Citi US',['en-US'],PROVIDERS['Citi US'].page]);assert.deepEqual(found.cards.map(c=>c.tail),['2345','6789'],'no checking account, no payment link');
  const cards=found.cards.map(c=>({id:'c'+c.tail,bank:'Citi US',tail:c.tail,currency:'USD'}));
  assert.deepEqual(await exec(citiCards,['list',null,[],PROVIDERS['Citi US'].page]),['2345','6789']);assert.deepEqual(await exec(citiCards,['select','0001',[],PROVIDERS['Citi US'].page]),[]);
  for(const [tail,want,due] of [['2345',{balance:1234.56,available:8765.44,creditLimit:10000,statement:321,minimum:35},'2030-12-19'],['6789',{balance:-7.2,available:4932.11,creditLimit:5000,statement:0,minimum:0},'2030-12-20']]){
   const sel=await exec(citiCards,['select',tail,[],PROVIDERS['Citi US'].page]);assert.match(sel.arriving,/\/US\/ag\/dashboard\/credit-card$/);
   await until(()=>exec(()=>/credit-card/.test(location.pathname)).catch(()=>false));
   await until(()=>chrome.scripting.executeScript({target:{tabId:tab.id},files:['reader.js']}).then(()=>true).catch(()=>false));
   const raw=await exec(capturePage,['Citi US',cards,['c'+tail],PROVIDERS['Citi US'].page]);assert.equal(raw.error,undefined,tail);assert.deepEqual(raw.aliases.map(a=>a.cardId),['c'+tail]);
   assert.deepEqual(Object.fromEntries(raw.observations.filter(o=>o.kind==='card').map(o=>[o.key,o.value])),want,tail);assert.equal(raw.observations.find(o=>o.key==='due')?.date,due);assert.ok(!raw.observations.some(o=>o.kind==='reward'));
   mark=events.length;await chrome.tabs.update(tab.id,{url:'https://online.citi.com/US/ag/dashboard/summary'});await until(()=>exec(()=>/summary/.test(location.pathname)&&!!document.querySelector('h2')).catch(()=>false));
  }
 }finally{await run.stop();}
});

test('generated Citi US pages read the same however cards are named, counted or ordered',async()=>{
 const run=await start();
 // Every value differs per card, so a read that lands on the wrong card fails. All names and values are invented.
 const base=(tail,i)=>({tail,balance:'$'+(20+i)+'.75',available:'$'+(900+i)+'.25',limit:'$2,500.00',last:'$'+(12+i)+'.40',min:'$'+(5+i)+'.00',due:'Jan '+(5+i)+', 2032',close:'Dec '+(10+i)+', 2031'});
 const plain=[0,1].map(i=>({...base('300'+i,i),name:'Plain Card'}));
 const variants={
  renamed:plain.map((c,i)=>({...c,name:'Quokka Voyager '+i})),
  authorized:plain.map(c=>({...c,name:'Authorized User Card'})),
  business:plain.map(c=>({...c,name:'Zephyrine Business'})),
  reversed:[...plain].reverse(),
  many:Array.from({length:12},(_,i)=>({...base('40'+String(i).padStart(2,'0'),i),name:'Card '+i})),
  cutNames:plain.map((c,i)=>({...c,name:'Numbatville Extraordinary Premier Rewards Select Card '+i})),
  owesNothing:[{...plain[0],name:'Plain Card',balance:'$0.00',last:'$0.00',min:'$0.00'},plain[1]],
 };
 const iso=d=>{const [m,day,y]=d.replace(',','').split(' ');return y+'-'+String(['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'].indexOf(m)+1).padStart(2,'0')+'-'+day.padStart(2,'0');};
 const money=v=>Number(v.replace(/[$,]/g,''));
 try{
  const {chrome}=run.adapter,events=[];chrome.tabs.onUpdated.addListener((id,c)=>events.push(c));
  const tab=await chrome.tabs.create({url:'https://online.citi.com/',active:false});await until(()=>events.some(e=>e.status==='complete'));
  const exec=(func,args=[])=>chrome.scripting.executeScript({target:{tabId:tab.id},func,args}).then(r=>r[0].result);
  const summary=()=>until(()=>exec(()=>/summary/.test(location.pathname)&&!!document.querySelector('h2')).catch(()=>false));
  let dashboardReport=null;
  for(const [name,rows] of Object.entries(variants)){
   await exec(json=>{sessionStorage.setItem('synthetic-signed-in','1');sessionStorage.setItem('synthetic-cards',json);location.href='/US/ag/dashboard/summary';},[JSON.stringify(rows)]);
   await summary();await until(()=>exec(rows=>document.querySelectorAll('h3').length===rows,[rows.length]).catch(()=>false));
   const found=await exec(discoverVisibleCards,['Citi US',['en-US'],PROVIDERS['Citi US'].page]);
   assert.deepEqual(found.cards.map(c=>c.tail),rows.map(r=>r.tail),name+': every card in page order, no other account, no payment link');
   assert.deepEqual(await exec(citiCards,['list',null,[],PROVIDERS['Citi US'].page]),rows.map(r=>r.tail),name);
   assert.deepEqual(await exec(citiCards,['select','0001',[],PROVIDERS['Citi US'].page]),[],name+': a non-card account is not selectable');
   const cards=rows.map(r=>({id:'c'+r.tail,bank:'Citi US',tail:r.tail,currency:'USD'}));
   const picked=rows.length<=3?rows:[rows[0],rows[Math.floor(rows.length/2)],rows.at(-1)];
   for(const row of picked){
    const sel=await exec(citiCards,['select',row.tail,[],PROVIDERS['Citi US'].page]);assert.match(sel.arriving,/\/US\/ag\/dashboard\/credit-card$/,name);
    await until(()=>exec(()=>/credit-card/.test(location.pathname)&&!!document.querySelector('div')).catch(()=>false));
    await until(()=>chrome.scripting.executeScript({target:{tabId:tab.id},files:['reader.js']}).then(()=>true).catch(()=>false));
    const raw=await exec(capturePage,['Citi US',cards,['c'+row.tail],PROVIDERS['Citi US'].page]);assert.equal(raw.error,undefined,name+' '+row.tail);
    assert.deepEqual(raw.aliases.map(a=>a.cardId),['c'+row.tail],name+': this card only');
    assert.deepEqual(Object.fromEntries(raw.observations.filter(o=>o.kind==='card').map(o=>[o.key,o.value])),{balance:money(row.balance),available:money(row.available),creditLimit:money(row.limit),statement:money(row.last),minimum:money(row.min)},name+' '+row.tail);
    assert.equal(raw.observations.find(o=>o.key==='due')?.date,iso(row.due),name+' '+row.tail);
    assert.equal(raw.observations.find(o=>o.key==='statementDate')?.date,iso(row.close),name+' '+row.tail);
    assert.equal(new Set(raw.observations.map(o=>o.cardId)).size,1,name+': nothing recorded for another card');
    assert.ok(!raw.observations.some(o=>o.kind==='reward'),name);
    if(!dashboardReport)dashboardReport=await exec(injectableStructureReport);
    await chrome.tabs.update(tab.id,{url:'https://online.citi.com/US/ag/dashboard/summary'});await summary();
   }
  }
  // Structure report on the last summary and on a card dashboard: labels and month names survive; no generated name, tail or amount does.
  const summaryReport=await exec(injectableStructureReport);
  const secrets=[...new Set(Object.values(variants).flat().flatMap(r=>[r.tail,r.balance,r.available,r.limit,r.last,r.min,r.balance.slice(1),r.available.slice(1),r.last.slice(1),...r.name.split(' ').filter(w=>w.length>3&&!/^(Card|Plain|User|Select|Business)$/.test(w))]))];
  for(const [where,report,labels] of [['summary',summaryReport,['Current Balance','Available Credit','CREDIT CARDS']],['card dashboard',dashboardReport,['Current Balance','Statement closing','Payment due on','Dec','Jan','Last Statement Balance','Minimum Payment Due']]]){
   const dump=reportText(report);assert.ok(report.rows.length>0,where);
   for(const label of labels)assert.ok(dump.includes(label),where+' keeps '+label);
   for(const secret of secrets)assert.ok(!dump.includes(secret),where+' leaks '+secret);
  }
 }finally{await run.stop();}
});

// stl00/Cardybara#890: the problem report carries each Citi card dashboard, not only the summary the read started on.
test('Citi US: a reading keeps each card dashboard\'s structure in the problem report',async()=>{
 const run=await start(),saved=globalThis.chrome;
 const {enrichBank}=await import('../extension-next/parser-client.js');
 const {collectReport,STRUCTURE_KEY}=await import('../extension-next/problem-report.js');
 // The generated variant: invented names and values; the second card's dashboard says no payment is due.
 const generated=[{name:'Bilby Horizon Card',tail:'5102',balance:'$48.15',available:'$951.85',limit:'$1,000.00',last:'$27.30',min:'$25.00',due:'Feb 7, 2032',close:'Jan 12, 2032'},
  {name:'Potoroo Card',tail:'5307',balance:'$16.40',available:'$1,983.60',limit:'$2,000.00',last:'$0.00',min:'$0.00',due:'Feb 8, 2032',close:'Jan 13, 2032',status:'No payment due'}];
 const secrets=['Wallaby','Traveler','Dingo','2345','6789','Bilby','Horizon','Potoroo','5102','5307','48.15','951.85','27.30','16.40','1,983.60'];
 try{
  const {chrome}=run.adapter,events=[];chrome.tabs.onUpdated.addListener((id,c)=>events.push(c));globalThis.chrome=chrome;
  const tab=await chrome.tabs.create({url:'https://online.citi.com/',active:false});await until(()=>events.some(e=>e.status==='complete'));
  const exec=(func,args=[])=>chrome.scripting.executeScript({target:{tabId:tab.id},func,args}).then(r=>r[0].result);
  const at=href=>until(()=>exec(p=>location.pathname===p&&!!document.querySelector(p.endsWith('summary')?'h2':'section'),[new URL(href).pathname]).catch(()=>false));
  for(const [name,rows] of [['default two cards',null],['second card owes nothing',generated]]){
   await exec(json=>{sessionStorage.setItem('synthetic-signed-in','1');if(json)sessionStorage.setItem('synthetic-cards',json);else sessionStorage.removeItem('synthetic-cards');location.href='/US/ag/dashboard/summary';},[rows&&JSON.stringify(rows)]);
   await at('https://online.citi.com/US/ag/dashboard/summary');
   const found=await exec(discoverVisibleCards,['Citi US',['en-US'],PROVIDERS['Citi US'].page]);assert.equal(found.cards.length,2,name);
   const cards=found.cards.map(c=>({id:'c'+c.tail,bank:'Citi US',tail:c.tail,currency:'USD'}));
   // As background.js does before the bank's reading: the first page's structure, through the same injected file.
   const [{result:first}]=await chrome.scripting.executeScript({target:{tabId:tab.id},files:['problem-structure.js']});
   await chrome.storage.local.set({[STRUCTURE_KEY]:{'Citi US':{capturedAt:new Date().toISOString(),report:first}}});
   const result=await enrichBank({bank:'Citi US',cards,tabId:tab.id},{current:async()=>true,progress:async()=>{},checkpoint:async()=>{},arrive:at,navigate:async href=>{await chrome.tabs.update(tab.id,{url:href});await at(href);}});
   assert.equal(result.error,null,name);assert.equal(result.cardErrors.length,0,name);
   const report=await collectReport({bank:'Citi US',status:'partial'},{records:{}},chrome);
   assert.ok(report.structure.rows.length>0,name+': the summary page is still there');
   assert.ok(!JSON.stringify(report.structure.rows).includes('Payment due on'),name+': the summary has no billing labels');
   assert.deepEqual(report.structure.cards?.map(c=>c.card),['card-1','card-2'],name+': one page per card, by run position');
   for(const c of report.structure.cards){
    const dump=JSON.stringify(c.rows);
    for(const label of ['Current Balance','Statement closing','Payment due on','Last Statement Balance','Minimum Payment Due'])assert.ok(dump.includes(label),name+' '+c.card+' keeps '+label);
    assert.ok(!/\p{N}/u.test(dump),name+' '+c.card+': digits are #');
   }
   const status=report.structure.cards.map(c=>JSON.stringify(c.rows).includes('No payment due'));
   assert.deepEqual(status,rows?[false,true]:[false,false],name+': the no-payment line is under card 2 only');
   const body=reportText(report);for(const secret of secrets)assert.ok(!body.includes(secret),name+' leaks '+secret);
  }
 }finally{globalThis.chrome=saved;await run.stop();}
});

test('HSBC: zh-HK rows give last-four identities, and each card reads through hidden duplicate ids',async()=>{
 const run=await start();
 try{
  const {chrome}=run.adapter,events=[];chrome.tabs.onUpdated.addListener((id,c)=>events.push(c));
  const tab=await chrome.tabs.create({url:'https://www.hsbc.com.hk/zh-hk/online/dashboard/',active:false});await until(()=>events.some(e=>e.status==='complete'));
  const exec=(func,args=[])=>chrome.scripting.executeScript({target:{tabId:tab.id},func,args}).then(r=>r[0].result);
  await exec(()=>{document.getElementById('sign-in').click();});
  await chrome.scripting.executeScript({target:{tabId:tab.id},files:['reader.js']});
  const found=await exec(discoverVisibleCards,['HSBC HK',['zh-HK']]);
  assert.deepEqual(found.cards.map(c=>[c.tail,c.currency]),[['1234','HKD'],['5678','HKD'],['9012','CNY']],'no deposit account, no unsupported currency');assert.equal(found.skipped,1);
  assert.ok(!JSON.stringify(found).includes('4000'),'only the last four digits leave the page');
  const cards=found.cards.map(c=>({id:'c'+c.tail,bank:'HSBC HK',tail:c.tail,currency:c.currency}));
  assert.deepEqual(await exec(hsbcCards,['list',null,cards]),['1234','5678','9012']);
  for(const [tail,currency,want,due] of [['1234','HKD',{balance:1234.56,statement:321,minimum:35,creditLimit:10000,available:8765.44},'2030-12-19'],['5678','HKD',{balance:-25,statement:0,minimum:0,creditLimit:10000,available:10025},'2030-12-02'],['9012','CNY',{balance:67.89,statement:67.89,minimum:50,creditLimit:5000,available:4932.11},'2030-12-09']]){
   assert.deepEqual(await exec(hsbcCards,['select',tail,cards]),[tail]);
   // Captured right after the click: the capture must wait for this card, not read the previous one.
   const early=await exec(capturePage,['HSBC HK',cards,['c'+tail]]);assert.deepEqual(early.aliases?.map(a=>a.cardId),['c'+tail],tail);assert.equal(early.observations.find(o=>o.key==='balance')?.value,want.balance,'not the previous card\'s amount');
   assert.equal(await exec(hsbcMoreDetails),true);
   const raw=await exec(capturePage,['HSBC HK',cards,['c'+tail]]);assert.equal(raw.error,undefined,tail);assert.deepEqual(raw.aliases.map(a=>[a.cardId,a.currency]),[['c'+tail,currency]]);
   assert.deepEqual(Object.fromEntries(raw.observations.filter(o=>o.kind==='card').map(o=>[o.key,o.value])),want,tail);
   assert.equal(raw.observations.find(o=>o.key==='due')?.date,due,tail);
   assert.ok(!JSON.stringify(raw).includes('4000-0000'),'a full number never leaves the page');
  }
 }finally{await run.stop();}
});

test('Amex US: overview tiles give cards only, and each card reads after its balances fill in',async()=>{
 const run=await start();
 try{
  const {chrome}=run.adapter,events=[];chrome.tabs.onUpdated.addListener((id,c)=>events.push(c));
  const tab=await chrome.tabs.create({url:'https://global.americanexpress.com/login',active:false});await until(()=>events.some(e=>e.status==='complete'));
  const exec=(func,args=[])=>chrome.scripting.executeScript({target:{tabId:tab.id},func,args}).then(r=>r[0].result);
  await exec(()=>{document.getElementById('sign-in').click();});
  await chrome.scripting.executeScript({target:{tabId:tab.id},files:['reader.js']});
  const found=await exec(discoverVisibleCards,['Amex US',['en-US'],PROVIDERS['Amex US'].page]);
  assert.deepEqual(found.cards,[{tail:'12345',name:'Synthetic Numbat Card'},{tail:'67890',name:'Synthetic Bilby Card'}],'no deposit account, no other mention');assert.equal(found.skipped,1);
  const cards=found.cards.map(c=>({id:'c'+c.tail,bank:'Amex US',tail:c.tail,currency:'USD'}));
  const {chooseBankTab}=await import('../extension-next/bank-tabs.js'),current=await chrome.tabs.get(tab.id);
  assert.equal((await chooseBankTab('Amex US',cards,[current],chrome.scripting))?.verified,true,'a signed-in overview is used, not replaced by the sign-in page');
  assert.deepEqual(await exec(amexCards,['list',null,[],PROVIDERS['Amex US'].page]),['12345','67890']);
  assert.deepEqual(await exec(amexCards,['select','12345',[],PROVIDERS['Amex US'].page]),['12345']);
  const first=await exec(capturePage,['Amex US',cards,['c12345'],PROVIDERS['Amex US'].page]);assert.equal(first.error,undefined);assert.deepEqual(first.aliases.map(a=>a.cardId),['c12345']);
  const got=raw=>Object.fromEntries(raw.observations.map(o=>[o.key.replace(/[®™]/g,''),o.kind==='billing'?o.title:o.value]));
  assert.deepEqual(got(first),{statement:321,minimum:35,balance:1234.56,'Membership Rewards Points':12345,duePartial:'November 19'},'capture alone records every field: without a model nothing else reads a switched-to card');
  const checked=validateModel({items:first.observations,nextLinkId:null},{scope:'mvp',bank:'Amex US',region:'US',page:'https://global.americanexpress.com/dashboard',aliases:first.aliases,blocks:first.blocks,links:[],capturedAt:first.capturedAt});assert.deepEqual(checked.rejected,[],'the validator accepts what capture records');
  assert.deepEqual(await exec(amexCards,['select','67890',[],PROVIDERS['Amex US'].page]),['67890']);
  const second=await exec(capturePage,['Amex US',cards,['c67890'],PROVIDERS['Amex US'].page]);assert.deepEqual(second.aliases.map(a=>a.cardId),['c67890']);
  assert.deepEqual(got(second),{statement:0,balance:67.89,'Membership Rewards Points':12345,paymentStatus:'Payment not required at this time'});
  assert.equal(await exec(()=>location.pathname),'/dashboard');
 }finally{await run.stop();}
});

test('Amex HK: the switcher lists cards, and each reads after its balances fill in',async()=>{
 const run=await start();
 try{
  const {chrome}=run.adapter,events=[];chrome.tabs.onUpdated.addListener((id,c)=>events.push(c));
  const tab=await chrome.tabs.create({url:'https://global.americanexpress.com/dashboard?synthetic=hk',active:false});await until(()=>events.some(e=>e.status==='complete'));
  const exec=(func,args=[])=>chrome.scripting.executeScript({target:{tabId:tab.id},func,args}).then(r=>r[0].result);
  await exec(()=>{document.getElementById('sign-in').click();});
  await chrome.scripting.executeScript({target:{tabId:tab.id},files:['reader.js']});
  const discovered=await exec(amexCards,['discover',null,[],PROVIDERS['Amex HK'].page]);assert.deepEqual(discovered.map(c=>c.tail),['13579','24680']);
  const cards=discovered.map(c=>({id:'c'+c.tail,bank:'Amex HK',tail:c.tail,currency:'HKD'}));
  const fields=raw=>Object.fromEntries(raw.observations.filter(o=>['card','reward'].includes(o.kind)||o.key==='paymentStatus').map(o=>[o.key,o.kind==='billing'?o.title:o.value]));
  const first=await exec(capturePage,['Amex HK',cards,['c13579'],PROVIDERS['Amex HK'].page]);assert.equal(first.error,undefined);
  assert.deepEqual(fields(first),{statementClosing:0,available:9000,balance:0,statement:0,'美國運通積分計劃':0,paymentStatus:'暫時毋須付款'});
  assert.deepEqual(await exec(amexCards,['select','24680',[],PROVIDERS['Amex US'].page]),['24680']);
  const second=await exec(capturePage,['Amex HK',cards,['c24680'],PROVIDERS['Amex HK'].page]);assert.equal(second.error,undefined);assert.deepEqual(second.aliases.map(a=>a.cardId),['c24680']);
  assert.deepEqual(fields(second),{available:8000,balance:-1234.5,statement:0,'美國運通積分計劃':0,paymentStatus:'暫時毋須付款'});
  assert.ok(!second.observations.some(o=>o.key==='due'),'an offer\'s expiry is not a due date');
 }finally{await run.stop();}
});

test('BOA: cards come from the Credit cards group, and billing from each card\'s detail page',async()=>{
 const run=await start();
 try{
  const {chrome}=run.adapter,events=[];chrome.tabs.onUpdated.addListener((id,c)=>events.push(c));
  const tab=await chrome.tabs.create({url:'https://secure.bankofamerica.com/myaccounts/brain/redirect.go',active:false});await until(()=>events.some(e=>e.status==='complete'));
  const exec=(func,args=[])=>chrome.scripting.executeScript({target:{tabId:tab.id},func,args}).then(r=>r[0].result);
  let mark=events.length;await exec(()=>{document.getElementById('sign-in').click();});await until(()=>exec(()=>!!document.getElementById('account-card-container-1')).catch(()=>false));
  const found=await exec(discoverVisibleCards,['BOA',['en-US']]);assert.deepEqual(found.cards,[{tail:'1234',name:'Synthetic Numbat Visa'},{tail:'5678',name:'Synthetic Bilby Visa'}],'no deposit account');
  const cards=found.cards.map(c=>({id:'c'+c.tail,bank:'BOA',tail:c.tail,currency:'USD'}));
  assert.deepEqual(await exec(boaCards,['list',null]),['1234','5678']);
  for(const [tail,want] of [['1234',{balance:1234.56,available:8765.44,creditLimit:10000,minimum:35,statement:321}],['5678',{balance:67.89,available:4932.11,creditLimit:10000,statement:0}]]){
   const {href}=await exec(boaCards,['select',tail]);assert.match(href,/target=acctDetails/);
   mark=events.length;await chrome.tabs.update(tab.id,{url:href});await until(()=>events.slice(mark).some(e=>e.status==='complete'));await until(()=>exec(()=>!!document.getElementById('credit-1')).catch(()=>false));
   await chrome.scripting.executeScript({target:{tabId:tab.id},files:['reader.js']});
   const raw=await exec(capturePage,['BOA',cards,['c'+tail]]);assert.equal(raw.error,undefined,tail);assert.deepEqual(raw.aliases.map(a=>a.cardId),['c'+tail]);
   assert.deepEqual(Object.fromEntries(raw.observations.filter(o=>o.kind==='card').map(o=>[o.key,o.value])),want,tail);
   assert.equal(raw.observations.find(o=>o.key==='duePartial')?.title,tail==='1234'?'Dec 19':undefined,'the year is never assumed');assert.ok(!raw.observations.some(o=>o.key==='due'));
   mark=events.length;await chrome.tabs.update(tab.id,{url:'https://secure.bankofamerica.com/accounts-home/'});await until(()=>events.slice(mark).some(e=>e.status==='complete'));await until(()=>exec(()=>!!document.getElementById('account-card-container-1')).catch(()=>false));
  }
  assert.deepEqual(await exec(boaCards,['select','0001']),[],'a deposit account is not selectable');
  // A slow app: the document is ready long before the card list and the heading are.
  mark=events.length;await exec(()=>{sessionStorage.setItem('synthetic-slow','1');location.reload();});await until(()=>events.slice(mark).some(e=>e.status==='complete'));
  const slow=await exec(boaCards,['select','1234']);assert.match(slow.href,/card=1234/);
  mark=events.length;await chrome.tabs.update(tab.id,{url:slow.href});await until(()=>events.slice(mark).some(e=>e.status==='complete'));
  await chrome.scripting.executeScript({target:{tabId:tab.id},files:['reader.js']});
  const raw=await exec(capturePage,['BOA',cards,['c1234']]);assert.equal(raw.error,undefined);assert.ok(raw.observations.some(o=>o.key==='balance'));
 }finally{await run.stop();}
});

test('SC HK: reads the details table, and the full card number never leaves the page',async()=>{
 const run=await start();
 try{
  const {chrome}=run.adapter,events=[];chrome.tabs.onUpdated.addListener((id,c)=>events.push(c));
  const tab=await chrome.tabs.create({url:'https://retail.sc.com/hk/nfs/login.htm',active:false});await until(()=>events.some(e=>e.status==='complete'));
  const exec=(func,args=[])=>chrome.scripting.executeScript({target:{tabId:tab.id},func,args}).then(r=>r[0].result);
  let mark=events.length;await exec(()=>{document.getElementById('sign-in').click();});await until(()=>events.slice(mark).some(e=>e.status==='complete'));
  mark=events.length;await chrome.tabs.update(tab.id,{url:'https://retail.sc.com/hk/nfs/ibank/card_details.htm'});await until(()=>events.slice(mark).some(e=>e.status==='complete'));await until(()=>exec(()=>!!document.querySelector('tr')).catch(()=>false));
  await chrome.scripting.executeScript({target:{tabId:tab.id},files:['reader.js']});
  const found=await exec(discoverVisibleCards,['SC HK',['zh-HK','zh-CN','en-HK']]);assert.deepEqual(found,{status:'found',cards:[{tail:'4321',name:'Synthetic Kakapo Card'}]});
  const cards=[{id:'sc',bank:'SC HK',tail:'4321',currency:'HKD'}],raw=await exec(capturePage,['SC HK',cards,[]]);assert.equal(raw.error,undefined);
  assert.deepEqual(Object.fromEntries(raw.observations.filter(o=>o.kind==='card').map(o=>[o.key,o.value])),{balance:1234.56,creditLimit:10000,available:8765.44,statement:321,minimum:35});
  assert.equal(raw.observations.find(o=>o.key==='due').date,'2030-12-03','day first');
  assert.ok(!JSON.stringify([found,raw]).includes('4000123412344321'),'no full card number in anything that leaves the page');
  assert.equal(raw.observations.length,raw.blocks.length,'nothing but the read fields is sent on');
  // Spaced with non-breaking spaces, which general redaction does not catch.
  mark=events.length;await exec(()=>{sessionStorage.setItem('synthetic-spaced','1');location.reload();});await until(()=>events.slice(mark).some(e=>e.status==='complete'));await until(()=>exec(()=>!!document.querySelector('tr')).catch(()=>false));
  await chrome.scripting.executeScript({target:{tabId:tab.id},files:['reader.js']});
  const spaced=await exec(capturePage,['SC HK',cards,[]]),spacedFound=await exec(discoverVisibleCards,['SC HK',['en-HK']]),dump=JSON.stringify([spaced,spacedFound]).replace(/\\u00a0|\u00a0/g,'');
  assert.equal(spacedFound.cards[0].tail,'4321');assert.ok(!/4000.?1234/.test(dump),'spaced full number stays on the page');
  assert.ok(await exec(()=>self.CardyReader.scDetails([{id:'x',tail:'4321'}]).card.id==='x'));
  assert.equal((await exec(capturePage,['SC HK',[{id:'other',bank:'SC HK',tail:'9999',currency:'HKD'}],[]])).error,'card_not_identified','another card in the wallet does not borrow this page');
 }finally{await run.stop();}
});

test('reports a refused bank response as blocked',async()=>{
 const blocked=[];const run=await start('blocked',b=>blocked.push(b));
 try{
  await run.adapter.chrome.tabs.create({url:BANK,active:false});
  await until(()=>blocked.length);
  assert.equal(blocked[0].host,'secure.chase.com');assert.equal(blocked[0].reason,'http_403');
 }finally{await run.stop();}
});
