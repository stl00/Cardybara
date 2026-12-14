// stl00/Cardybara#890: a Citi US or BOA reading keeps the redacted structure of each card page it opens, not only
// the first page, bounded and keyed by run position. All names and values here are invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildReport,keepCardPage,replayText,STRUCTURE_KEY,MAX_CARD_PAGES,MAX_CARD_ROWS,REPORT_MAX_CHARS} from '../extension-next/problem-report.js';
import {enrichBank,PARSER_SETTINGS} from '../extension-next/parser-client.js';

const page=(label,n=3)=>({schema:1,host:'online.citi.com',path:'/US/ag/dashboard/credit-card',hashShape:'',lang:'en',title:'Synthetic',rows:Array.from({length:n},(_,i)=>({tag:'div',text:i?label+' $##.##':label}))});

test('more card pages than the limit keeps only the newest, each with bounded rows, and a new run starts fresh',()=>{
 let entry={capturedAt:'2030-01-01T00:00:00.000Z',report:page('Summary')};
 for(let i=1;i<=MAX_CARD_PAGES+4;i++)entry=keepCardPage(entry,{position:i,capturedAt:'2030-01-01T00:00:00.000Z',report:page('Current Balance',MAX_CARD_ROWS+50)});
 assert.equal(entry.cards.length,MAX_CARD_PAGES);
 assert.deepEqual(entry.cards.map(c=>c.card),Array.from({length:MAX_CARD_PAGES},(_,i)=>'card-'+(i+5)),'oldest dropped first');
 assert.ok(entry.cards.every(c=>c.report.rows.length===MAX_CARD_ROWS));
 assert.equal(entry.report.rows[0].text,'Summary','the first page stays');
 const fresh=keepCardPage(entry,{position:1,capturedAt:'2030-01-02T00:00:00.000Z',report:page('Payment due on')},true);
 assert.deepEqual(fresh.cards.map(c=>c.card),['card-1']);
 for(const position of [0,-1,1.5,'2',1000])assert.equal(keepCardPage(entry,{position,report:page('x')}),entry,'bad position '+position);
});

test('a report with many large card pages stays under the size cap, and the first page is kept',()=>{
 const long='Current Balance '+'[word] '.repeat(16);
 const structure={capturedAt:'2030-01-01T00:00:00.000Z',report:page(long,1500),cards:Array.from({length:MAX_CARD_PAGES+3},(_,i)=>({card:'card-'+(i+1),capturedAt:'2030-01-01T00:00:00.000Z',report:page(long,1500)}))};
 const report=buildReport({bank:'Citi US',job:{status:'partial'},records:{},structure,createdAt:'T'});
 assert.ok(JSON.stringify(report).length<=REPORT_MAX_CHARS,'size '+JSON.stringify(report).length);
 assert.equal(report.structure.rows.length,1500);
 assert.ok(report.structure.cards.length>=1&&report.structure.cards.length<=MAX_CARD_PAGES);
 assert.ok(report.structure.cards.every(c=>c.rows.length<=MAX_CARD_ROWS));
 assert.equal(report.structure.cards.at(-1).card,'card-'+(MAX_CARD_PAGES+3),'the newest page survives the cap');
});

test('card pages are redacted like the first page, keyed only by position, and replay per card',()=>{
 const rows=[{tag:'div',text:'Wombat Glider Card - 4821'},{tag:'div',text:'Current Balance'},{tag:'div',text:'$612.34'},{tag:'div',text:'Payment due on Dec 19, 2030'},{tag:'div',text:'No payment due'},{tag:'div',id:'acct-4821',aria:'Account ending in 4821'}];
 const structure={capturedAt:'2030-01-01T00:00:00.000Z',report:page('CREDIT CARDS'),cards:[{card:'card-1',capturedAt:'2030-01-01T00:00:00.000Z',report:{...page(''),rows}},{card:'4821',report:page('x')},{card:'card-2',capturedAt:'<b>',report:page('Minimum Payment Due')}]};
 const report=buildReport({bank:'Citi US',job:{status:'partial'},records:{},structure,createdAt:'T'});
 assert.deepEqual(report.structure.cards.map(c=>c.card),['card-1','card-2'],'a page keyed by anything but run position is dropped');
 assert.equal(report.structure.cards[1].capturedAt,null);
 const dump=JSON.stringify(report.structure.cards);
 for(const label of ['Current Balance','Payment due on','No payment due','Minimum Payment Due'])assert.ok(dump.includes(label),label);
 for(const secret of ['Wombat','Glider','4821','612','34'])assert.ok(!dump.includes(secret),secret);
 assert.ok(!/\d/.test(JSON.stringify(report.structure.cards.map(c=>c.rows))),'digits are #');
 assert.match(replayText(report,'card-1'),/No payment due/);
 assert.doesNotMatch(replayText(report),/No payment due/,'the default replay is still the first page');
});

test('without card pages the report structure has no cards entry (Chase, Amex unchanged)',()=>{
 const report=buildReport({bank:'Chase',job:{status:'partial'},records:{},structure:{capturedAt:'T',report:page('Current balance')},createdAt:'T'});
 assert.equal(Object.hasOwn(report.structure,'cards'),false);
 assert.equal(buildReport({bank:'Chase',job:{status:'partial'},records:{},structure:null,createdAt:'T'}).structure,null);
});

// The read itself, with a mocked browser: each Citi card dashboard's structure is stored, and a failing capture changes nothing.
async function citiRun({structureFails=false}={}){
 const summary='https://online.citi.com/US/ag/dashboard/summary',detail='https://online.citi.com/US/ag/dashboard/credit-card';
 const cards=[{id:'a',bank:'Citi US',tail:'2345',currency:'USD'},{id:'b',bank:'Citi US',tail:'6789',currency:'USD'}];let url=summary,card=null;
 const store={[STRUCTURE_KEY]:{'Citi US':{capturedAt:'2030-01-01T00:00:00.000Z',report:page('CREDIT CARDS')},Chase:{capturedAt:'x',report:page('Chase')}}};
 globalThis.chrome={permissions:{contains:async()=>true},storage:{local:{get:async k=>k===PARSER_SETTINGS?{[PARSER_SETTINGS]:{scope:'mvp',enabled:false,cloudConsent:false}}:k===STRUCTURE_KEY?{[k]:structuredClone(store[k])}:{},set:async v=>Object.assign(store,structuredClone(v))}},tabs:{get:async()=>({id:2,url,status:'complete'})},scripting:{executeScript:async o=>{
  if(o.files?.[0]==='problem-structure.js'){if(structureFails)throw Error('No frame');return [{documentId:'citi-doc',result:page(url===summary?'Summary':'Payment due on '+card.tail)}];}
  if(o.files)return [{documentId:'injected'}];
  if(o.target.documentIds&&o.func?.name!=='capturePage')return [{documentId:'citi-doc',result:true}];
  if(o.func.name==='citiCards'){if(o.args[0]==='list')return [{result:['2345','6789']}];if(o.args[0]==='select'){card=cards.find(c=>c.tail===o.args[1]);return [{result:{arriving:detail,tail:o.args[1]}}];}return [{result:[]}];}
  if(url===summary)return [{documentId:'citi-doc',result:{pageHref:url,aliases:[],blocks:[{id:'B1',text:'Summary'}],observations:[],links:[],capturedAt:'2030-01-01T00:00:00Z'}}];
  const evidence='[C1] Current Balance $1.00';
  return [{documentId:'citi-doc',result:{pageHref:url,aliases:[{id:'C1',cardId:card.id,currency:'USD'}],blocks:[{id:'B1',text:evidence}],observations:[{kind:'card',cardId:'C1',key:'balance',title:'Current Balance',value:1,currency:'USD',date:'',status:'unknown',evidence}],links:[],capturedAt:'2030-01-01T00:00:00Z'}}];
 }}};
 globalThis.fetch=async()=>({ok:true,json:async()=>({configured:false})});
 const result=await enrichBank({bank:'Citi US',cards,tabId:2},{current:async()=>true,progress:async()=>{},checkpoint:async()=>{},arrive:async href=>{url=href;},navigate:async href=>{url=href;}});
 return {result,store};
}

test('a Citi reading stores each card dashboard by run position, next to the first page',async()=>{
 const {result,store}=await citiRun();
 assert.equal(result.error,null);
 const entry=store[STRUCTURE_KEY]['Citi US'];
 assert.equal(entry.report.rows[0].text,'CREDIT CARDS','the first page from background.js stays');
 assert.deepEqual(entry.cards.map(c=>c.card),['card-1','card-2']);
 assert.deepEqual(entry.cards.map(c=>c.report.rows[0].text),['Payment due on 2345','Payment due on 6789'],'each from its own card page');
 assert.equal(store[STRUCTURE_KEY].Chase.report.rows[0].text,'Chase','another bank is untouched');
});

test('a card page structure that cannot be captured never fails the read',async()=>{
 const {result,store}=await citiRun({structureFails:true});
 assert.equal(result.error,null);
 assert.deepEqual(new Set(result.items.map(i=>i.cardId)),new Set(['a','b']));
 assert.equal(store[STRUCTURE_KEY]['Citi US'].cards,undefined);
});
