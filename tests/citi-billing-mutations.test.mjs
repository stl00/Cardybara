// Citi US billing mutation set (stl00/Cardybara#1332): a changed card page gives partial, never a wrong value (#1113).
// Synthetic text only, derived from tests/fixtures/banks/citi-card-details.json. Each mutation must leave every field either
// at its original value or missing, must drop the affected field, and must not read as a complete card.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {PROVIDERS} from '../extension-next/providers.js';
import {mvpSummary} from '../extension-next/mvp.js';
import {healthReport} from '../extension-next/health-core.js';

const context={self:{}};vm.createContext(context);
vm.runInContext(fs.readFileSync(new URL('../extension-next/reader.js',import.meta.url),'utf8'),context);
const reader=context.self.CardyReader;
const fixture=JSON.parse(fs.readFileSync(new URL('./fixtures/banks/citi-card-details.json',import.meta.url),'utf8'));
const FIELDS=Object.keys(fixture.expected);
// The seven fields the issue names; the ones the connector's completeness rule requires.
const REQUIRED=['balance','statement','minimum','due'];
const PAGE=PROVIDERS['Citi US'].page;

const BASE=fixture.text.split('\n');
// Where each field sits in the fixture: [label line, value line] for the amounts, one line for the two dates.
const AT={balance:[1,2],available:[4,5],creditLimit:[6,7],statement:[9,10],minimum:[11,12],due:[8],statementDate:[3]};
const DATE_TEXT={due:{label:'Payment due on',value:'Dec 19, 2030'},statementDate:{label:'Statement closing',value:'Nov 25, 2030'}};
const page=lines=>lines.join('\n');
// A mutation edits a copy of the page's lines. Lines are replaced by index; null removes one.
function mutate(edits,extra={}){
 const out=BASE.map((l,i)=>Object.hasOwn(edits,i)?edits[i]:l);
 return page(out.flat().filter(l=>l!==null));
}

// What the connector computes from a page: the billing items, completeness, and the health outcome of the job.
function read(text,{otherTails=[]}={}){
 const raw=reader.issuerBilling(text,'Citi US',fixture.card,otherTails,'C1',PAGE);
 const items=JSON.parse(JSON.stringify(raw)),card={id:'C1',bank:'Citi US'};
 const fields={};
 for(const i of items){const key=i.key;fields[key==='statementClosing'?'statementClosing':key]=i.kind==='billing'&&key!=='paymentStatus'?i.date||i.title:i.value;}
 const summary=mvpSummary(items,[card]);
 const job={bank:'Citi US',status:summary.card.status==='not_found'?'no_data':summary.card.status,identified:1,received:items.length,startedAt:0,finishedAt:1000,sections:{}};
 return {items,fields,summary,coverage:summary.card.coverage[0],health:healthReport(job,{connector:'1.0.0',recipe:1})};
}
const valueOf=(items,key)=>{const i=items.find(x=>x.key===key);return i?(i.kind==='billing'?i.date:i.value):undefined;};

// No field may carry a value other than the original one.
function assertNoWrongValue(items,name){
 for(const field of FIELDS){const v=valueOf(items,field);assert.ok(v===undefined||v===fixture.expected[field],`${name}: ${field} read as ${JSON.stringify(v)}`);}
 for(const key of ['statementClosing','duePartial','paymentStatus'])assert.ok(!items.some(i=>i.key===key),`${name}: unexpected ${key}`);
}
function check(name,text,affected,opts){
 const r=read(text,opts);
 assertNoWrongValue(r.items,name);
 for(const field of affected)assert.equal(valueOf(r.items,field),undefined,`${name}: ${field} must be missing`);
 // The completeness rule requires four of the seven fields; a mutation to the other three still reads as ok by design.
 if(affected.some(f=>REQUIRED.includes(f))){
  assert.equal(r.coverage.complete,false,`${name}: card must not be complete`);
  assert.ok(['partial','structure_changed'].includes(r.health?.outcome),`${name}: health outcome ${r.health?.outcome}`);
 }
 return r;
}

test('the unmutated synthetic page reads every field and is complete',()=>{
 const r=read(fixture.text);
 for(const f of FIELDS)assert.equal(valueOf(r.items,f),fixture.expected[f],f);
 assert.equal(r.coverage.complete,true);assert.equal(r.health.outcome,'ok');
});

for(const field of FIELDS){
 const [l,v]=AT[field],date=DATE_TEXT[field],other=date?null:'Pay online';
 const cases={
  'value removed':date?mutate({[l]:null}):mutate({[v]:null}),
  'label renamed':mutate({[l]:date?date.label.replace(/\w+$/,'moved')+' '+date.value:'Zzz Renamed'}),
  'value before label':date?mutate({[l]:[date.value,date.label]}):mutate({[l]:BASE[v],[v]:BASE[l]}),
  'unrelated row between label and value':date?mutate({[l]:[date.label,'Pay online',date.value]}):mutate({[l]:[BASE[l],other]}),
 };
 for(const [name,text] of Object.entries(cases))test(`Citi billing mutation: ${field}, ${name}`,()=>check(`${field}/${name}`,text,[field]));
}

// Beyond one field: conflicting or misplaced evidence must give nothing for the field, never one of the candidates.
test('Citi billing mutation: a second, conflicting due date',()=>{
 check('due/conflict',mutate({8:[BASE[8],'Payment due on Dec 20, 2030']}),['due']);
 check('due/conflict, other order',mutate({8:['Payment due on Dec 20, 2030',BASE[8]]}),['due']);
});

test('Citi billing mutation: a second, conflicting closing date',()=>{
 check('statementDate/conflict',mutate({3:[BASE[3],'Statement closing Nov 26, 2030']}),['statementDate']);
});

test('Citi billing mutation: the due date on its own line',()=>{
 check('due/own line',mutate({8:['Payment due on','Dec 19, 2030']}),['due']);
 check('statementDate/own line',mutate({3:['Statement closing','Nov 25, 2030']}),['statementDate']);
});

test('Citi billing mutation: another card\'s tail in the scope drops the whole card',()=>{
 for(const [name,text,otherTails] of [
  ['masked tail',mutate({0:[BASE[0],'Other Card ending in 9876']}),[]],
  ['bare tail',mutate({0:[BASE[0],'Other Card - 9876']}),[]],
  ['known other card',mutate({0:[BASE[0],'Other Card 9876']}),['9876']],
 ]){
  const r=check(name,text,FIELDS,{otherTails});
  assert.equal(r.items.length,0,name);
  assert.equal(r.coverage.complete,false,name);assert.equal(r.health?.outcome,'structure_changed',name);
 }
});

test('Citi billing mutation: a no-payment line next to a positive minimum does not excuse a missing due date',()=>{
 const noPayment=Object.values(PAGE.labels.noPayment).find(v=>typeof v==='string');
 assert.ok(noPayment,'the recipe carries a no-payment wording');
 // Due date gone, minimum still positive: the no-payment line must not satisfy minimum and due.
 const r=check('noPayment+minimum',mutate({8:[noPayment]}),['due']);
 assert.ok(!r.items.some(i=>i.key==='paymentStatus'),'no paymentStatus beside a positive minimum');
 assert.equal(valueOf(r.items,'minimum'),35);
 // With the minimum gone too, nothing positive is printed any more and the bank's own words stand (control, not a mutation).
 const none=read(mutate({8:[noPayment],11:null,12:null}));
 assert.equal(none.items.some(i=>i.key==='paymentStatus'),true);
});

test('Citi billing mutation: a credit Last Statement Balance is the closing balance, never the statement amount',()=>{
 const r=read(mutate({10:'-$321.00'}));
 assert.equal(valueOf(r.items,'statement'),undefined,'no statement amount from a credit');
 assertNoWrongValue(r.items.filter(i=>i.key!=='statementClosing'),'credit');
 // #982: the credit is kept apart under its own key, with its sign, and is not mixed into another field.
 assert.equal(valueOf(r.items,'statementClosing'),-321);
 for(const f of FIELDS.filter(f=>f!=='statement'))assert.equal(valueOf(r.items,f),fixture.expected[f],f);
});
