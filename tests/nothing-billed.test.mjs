import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {mvpSummary} from '../extension-next/mvp.js';
import {bankRead} from '../extension-next/completeness.js';
import {cardFields,needsReport,buildReport} from '../extension-next/problem-report.js';
import {bridgeReport,reportProblems} from '../extension-next/bridge.js';
import {notPrintedFields} from '../src/connectorStatus.js';

// #1633: a card with nothing billed, whose page prints no due date, is completely read. All values are synthetic.
const context={self:{},document:{}};vm.runInNewContext(fs.readFileSync(new URL('../extension-next/reader.js',import.meta.url),'utf8'),context);
const hintsOf=text=>new Set(context.self.CardyReader.billHints(text));
const CHASE='Synthetic Card (...0000)\nCurrent balance\n$12.00\nStatement balance\n$0.00\nAvailable credit\n$900.00\nAutomatic payments\nOff';
const BOA='Synthetic Card - 0000\nCurrent balance:\n$0.00\nCredit available:\n$900.00\nTotal credit line:\n$900.00\nMake payment';
const item=(key,value,kind='card')=>({cardId:'a',kind,key,value});
const read=(bank,items,page,{opened=true,cardErrors=[],patches=[]}={})=>mvpSummary(items,[{id:'a',bank}],patches,{},{opened:new Set(opened?['a']:[]),hints:new Map([['a',hintsOf(page)]]),cardErrors}).card;
const chase=[item('balance',12),item('statement',0)],boa=[item('balance',0)];

test('a zero statement with no due date on the page is completely read, and is not called "no payment due"',()=>{
 for(const key of ['statement','statementClosing']){
  const card=read('Chase',[item('balance',12),item(key,0)],CHASE);
  assert.equal(card.status,'updated',key);assert.deepEqual(card.coverage[0],{cardId:'a',missing:[],complete:true,notPrinted:['minimum','due']});
  assert.equal(bankRead({card,reward:{status:'updated'}}),true);
 }
});

test('a zero balance with no statement on the page is completely read',()=>{
 assert.deepEqual(read('BOA',boa,BOA).coverage[0],{cardId:'a',missing:[],complete:true,notPrinted:['statement','minimum','due']});
 assert.equal(read('BOA',[],BOA,{patches:[{id:'a',fields:{balance:0}}]}).coverage[0].complete,true,'amounts of the first page count too');
});

test('anything else stays partial and keeps its reason codes',()=>{
 const partial={
  'an amount is billed':read('Chase',[item('balance',12),item('statement',5)],CHASE),
  'a credit statement is not zero':read('Chase',[item('balance',12),item('statementClosing',-5)],CHASE),
  'two statement amounts disagree':read('Chase',[...chase,item('statementClosing',5)],CHASE),
  'a positive minimum':read('Chase',[...chase,item('minimum',3)],CHASE),
  'a printed due date':read('Chase',[...chase,item('duePartial',null,'billing')],CHASE),
  'a due date label not recognised':read('Chase',chase,CHASE+'\nPayment due date\nsoon'),
  'no-payment wording not recognised':read('Chase',chase,CHASE+'\nThere is nothing due on this account'),
  'the page was not opened':read('Chase',chase,CHASE,{opened:false}),
  'the card failed':read('Chase',chase,CHASE,{cardErrors:[{cardIds:['a'],error:'document_changed'}]}),
  'a balance with no statement':read('BOA',[item('balance',7)],BOA),
  'no balance':read('BOA',[item('statement',0)],BOA),
  'a statement label not recognised':read('BOA',boa,BOA+'\nStatement balance\n--'),
 };
 for(const [what,card] of Object.entries(partial)){assert.equal(card.status,'partial',what);assert.equal(card.coverage[0].complete,false,what);assert.ok(card.coverage[0].missing.length,what);assert.ok(card.coverage[0].reasons,what);assert.equal(card.coverage[0].notPrinted,undefined,what);}
 assert.equal(mvpSummary(chase,[{id:'a',bank:'Chase'}]).card.status,'partial','without a run there is no evidence about the page');
});

test('the problem report says the field is not shown, and is not offered for it',()=>{
 const coverage=read('Chase',chase,CHASE).coverage,job={status:'updated',sections:{card:{status:'updated',coverage}}};
 assert.deepEqual(cardFields({},chase,coverage)[0].fields,{balance:'read',statement:'read',minimum:'not_shown',due:'not_shown'});
 assert.equal(needsReport(job,{},chase),false);
 const report=bridgeReport(buildReport({build:'b',version:'1.0.0',bank:'Chase',job,records:{},items:chase}));
 assert.deepEqual(reportProblems(report).filter(p=>/card/.test(p)),[]);assert.equal(report.cards[0].fields.due,'not_shown');
});

const root=new URL('..',import.meta.url).pathname;
const {outputFiles:[bundle]}=await build({stdin:{contents:`import {missingText} from './src/missingField.js';import {activateLanguage} from './src/i18n-core.js';export const say=(reason,lang)=>{activateLanguage(lang);return missingText(reason);};`,resolveDir:root,loader:'js'},bundle:true,write:false,format:'cjs',platform:'node'});
const module={exports:{}};new Function('module','exports','require',bundle.text)(module,module.exports,createRequire(new URL('../package.json',import.meta.url)));

test('the wallet takes the answer only from the newest run that covered the card',()=>{
 const card={id:'a',bank:'Chase'},job=own=>({bank:'Chase',sections:{card:{coverage:[{cardId:'a',missing:[],...own}]}}}),shown=job({notPrinted:['minimum','due']});
 assert.deepEqual(notPrintedFields({run:{jobs:[shown]}},card),['minimum','due']);
 assert.deepEqual(notPrintedFields({run:{jobs:[{bank:'BOA'}]},lastBankJobs:{Chase:shown}},card),['minimum','due']);
 assert.deepEqual(notPrintedFields({run:{jobs:[job({})]},lastBankJobs:{Chase:shown}},card),[],'a newer read replaces it');
 for(const none of [null,{},{run:null}])assert.deepEqual(notPrintedFields(none,card),[]);
 assert.equal(module.exports.say('not_printed','zh-CN'),'银行没有显示这一项');assert.equal(module.exports.say('not_printed','zh-TW'),'銀行沒有顯示這一項');assert.equal(module.exports.say('not_printed','en-US'),'The bank does not show this');
});
