// Offline only: no browser, cloud request, credentials, or live wallet mutation.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {refreshTests} from './run-tests.mjs';
import {PROVIDERS as PACKAGED_PROVIDERS} from '../extension-next/providers.js';
const chasePage=PACKAGED_PROVIDERS.Chase.page;
const amexPage=PACKAGED_PROVIDERS['Amex US'].page,citiPage=PACKAGED_PROVIDERS['Citi US'].page,boaPage=PACKAGED_PROVIDERS.BOA.page;
const root=fileURLToPath(new URL('../',import.meta.url));
const context={self:{}};vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(root,'extension-next/reader.js'),'utf8'),context);
const reader=context.self.CardyReader,runId=new Date().toISOString().replace(/[:.]/g,'-');
const cases=[];
// --report <file>: turn a tester's problem report (#196) into a failing fixture, then replay as usual.
const reportArg=process.argv.indexOf('--report');
if(reportArg>0){
 const {replayText}=await import('../extension-next/problem-report.js');
 const file=process.argv[reportArg+1],report=JSON.parse(fs.readFileSync(file,'utf8'));
 if(report.kind!=='cardybara-problem-report'||!report.bank)throw Error('not a Cardybara problem report: '+file);
 const missing=[...new Set((report.cards||[]).flatMap(c=>Object.entries(c.fields||{}).filter(([,v])=>v==='missing').map(([k])=>k)))];
 const locale=report.structure?.lang||({US:'en-US',HK:'en-HK'})[report.region]||'en-US',slug=(report.bank+'-'+(report.createdAt||runId)).toLowerCase().replace(/[^a-z0-9]+/g,'-');
 const provenance='Replayed from a sanitized beta problem report: structure and label words only, every value synthetic. Set expected to what the page shows, then fix the reader.';
 const fill=keys=>Object.fromEntries((keys.length?keys:['balance']).map(k=>[k,'__fill__']));
 // #1091: Citi US, BOA and SC HK fixtures are read through reader.issuerBilling (billingRules: true), as every hand-written one is.
 // That path alone returns due, statementDate and paymentStatus; Chase and Amex stay on their own schema.
 const billingBanks=['Citi US','BOA','SC HK'],billing=billingBanks.includes(report.bank);
 const NOTICE=/^(?:暫時毋須付款|暂时毋须付款|No payment (?:is )?(?:required|due)|Payment not required at this time|You (?:don['’]t|do not) have a payment due right now)(?:[。.!！])?$/im;
 const make=(id,text,keys,tailCard)=>{
  const extra=[];
  if(billing){
   if(report.bank==='Citi US'&&/^statement closing /im.test(text)&&!keys.includes('statementDate'))extra.push('statementDate');
   if(NOTICE.test(text)&&!keys.includes('paymentStatus'))extra.push('paymentStatus');
  }
  return {id,provenance,...(billing?{billingRules:true}:{}),bank:report.bank,locale,heading:'',card:{id:tailCard,bank:report.bank,tail:'0000',currency:report.region==='HK'?'HKD':'USD'},text,expected:fill([...keys,...extra])};
 };
 // The summary page, as before. With card pages (#890, Citi US / BOA) each also gets its own fixture, ending in its run position.
 const fixtures=[make('report-'+slug,replayText(report),missing,'report-card-1')];
 for(const page of (report.structure?.cards||[])){
  if(!/^card-\d{1,3}$/.test(page.card))continue;
  const entry=(report.cards||[]).find(c=>c.card===page.card),keys=entry?Object.entries(entry.fields||{}).filter(([,v])=>v==='missing').map(([k])=>k):[];
  fixtures.push(make('report-'+slug+'-'+page.card,replayText(report,page.card),keys,'report-'+page.card));
 }
 const outArg=process.argv.indexOf('--out'),outDir=outArg>0?path.resolve(process.argv[outArg+1]||''):path.join(root,'tests/fixtures/banks');
 if(outArg>0&&!process.argv[outArg+1])throw Error('--out needs a directory');
 fs.mkdirSync(outDir,{recursive:true});
 for(const fixture of fixtures){
  const out=path.join(outDir,fixture.id+'.json');fs.writeFileSync(out,JSON.stringify(fixture,null,1)+'\n');
  console.log(`Wrote failing fixture ${outArg>0?out:path.relative(root,out)} (expected: ${Object.keys(fixture.expected).join(', ')} = __fill__)`);
 }
}
// --fixtures <dir> replays another directory (the --report round-trip test uses it); the default is the checked-in set.
const fixturesArg=process.argv.indexOf('--fixtures'),fixturesDir=fixturesArg>0?path.resolve(process.argv[fixturesArg+1]||''):path.join(root,'tests/fixtures/banks');
for(const file of fs.readdirSync(fixturesDir).filter(f=>f.endsWith('.json'))){
 const f=JSON.parse(fs.readFileSync(path.join(fixturesDir,file),'utf8'));
 const capturedAt=new Date().toISOString();
 const compare=(expected,actual)=>[...new Set([...Object.keys(expected),...Object.keys(actual)])].map(key=>({key,expected:expected[key]??null,actual:actual[key]??null,pass:Object.hasOwn(expected,key)&&(expected[key]===null?!Object.hasOwn(actual,key):actual[key]===expected[key])}));
 try{
  if(f.bank==='Chase'&&Array.isArray(f.cards)&&Array.isArray(f.details)&&Array.isArray(f.expected)){
   for(const [i,card] of f.cards.entries()){
    const result=reader.chaseDetail(f.details[i],card,'C1',chasePage),actual=Object.fromEntries(result.items.map(item=>[item.kind==='reward'?'reward':item.key,item.key==='due'?item.date:item.key==='autopay'?item.status:item.value]));
    const fields=compare(f.expected[i],actual);cases.push({id:f.id+'-'+card.id,bank:'Chase',provenance:f.provenance,stage:fields.every(x=>x.pass)?'passed':'field_extraction',fields,pass:fields.every(x=>x.pass)});
   }
  }else if(f.billingRules===true&&f.card&&f.expected&&typeof f.text==='string'){
   const items=reader.issuerBilling(f.text,f.bank,f.card,[],'C1',f.bank==='Citi US'?citiPage:f.bank==='BOA'?boaPage:amexPage),actual=Object.fromEntries(items.map(i=>[i.key,['due','statementDate'].includes(i.key)?i.date:['paymentStatus','duePartial'].includes(i.key)?i.title:i.value]));
   const fields=compare(f.expected,actual);cases.push({id:f.id,bank:f.bank,provenance:f.provenance,stage:fields.every(x=>x.pass)?'passed':'field_extraction',fields,pass:fields.every(x=>x.pass)});
  }else if(typeof f.bank==='string'&&f.card&&f.expected&&typeof f.text==='string'){
   const patch=f.bank.startsWith('Amex ')?reader.parseAmexOverview(f.text,f.heading,[f.card],f.locale,capturedAt):reader.parseAccount(f.text,f.bank,f.card,f.locale,capturedAt);
   const fields=compare(f.expected,patch?.fields||{});cases.push({id:f.id,bank:f.bank,provenance:f.provenance,stage:!patch?'card_scope':fields.every(x=>x.pass)?'passed':'field_extraction',fields,pass:!!patch&&fields.every(x=>x.pass)});
  }else throw Error('unsupported_fixture_schema');
 }catch(error){cases.push({id:f.id||file,bank:f.bank||'unknown',stage:'fixture_error',fields:[],pass:false,error:error.message});}
}
const parseOnly=process.argv.includes('--parse-only');
const flow=parseOnly?{status:0,stdout:'',stderr:''}:spawnSync(process.execPath,['--test',...refreshTests(root)],{cwd:root,encoding:'utf8',timeout:60000});
const report={schema:1,runId,mode:'offline',parsing:{pass:cases.length>0&&cases.every(c=>c.pass),cases},workflow:{pass:parseOnly?null:flow.status===0,status:parseOnly?'not_run':flow.status===0?'passed':'failed',scope:'mock Chrome, model and bank pages; actual background worker',exitCode:flow.status,output:flow.stdout+flow.stderr,error:flow.error?.message},liveAcceptance:{status:'not_run',reason:'Requires bank login and user-exported wallet evidence. Offline passing is not live acceptance.'}};
const dir=path.join(root,'.debug',runId);fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'report.json'),JSON.stringify(report,null,2)+'\n');
fs.writeFileSync(path.join(root,'.debug','latest.json'),JSON.stringify(report,null,2)+'\n');
console.log(`Run ${runId} (offline, no API calls)`);
for(const c of cases){console.log(`${c.pass?'PASS':'FAIL'} ${c.id} [${c.stage}]`);for(const f of c.fields)console.log(`  ${f.key}: expected ${f.expected}, actual ${f.actual} ${f.pass?'OK':'MISMATCH'}`);}
console.log(`${parseOnly?'NOT RUN':report.workflow.pass?'PASS':'FAIL'} extension workflow regression`);
console.log('NOT RUN real bank acceptance');console.log(`Report: ${path.join(dir,'report.json')}`);
if(!report.parsing.pass||(!parseOnly&&!report.workflow.pass)){console.error(report.workflow.output);process.exitCode=1;}
