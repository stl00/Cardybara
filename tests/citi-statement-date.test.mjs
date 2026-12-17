// Citi's statement closing date (stl00/Cardybara#788): read from "Statement closing <date>", kept as an ISO day,
// shown in card detail as the statement date, and synced with the other readings since wallet format 6 (#1001). Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {PROVIDERS} from '../extension-next/providers.js';
import {validateModel} from '../extension-next/agent-core.js';
import {applyAgentRecords} from '../src/agentData.js';
import {applyLive,validReading,LIVE_KEY} from '../src/live.js';
import {collectorSnapshot} from '../src/collector.js';
import {readingsFromLive,mergeBankReadings,storeBankReadings,READING_FIELDS} from '../src/bankReadings.js';
import {checkAccountBody} from '../scripts/check-web.mjs';

const context={self:{}};vm.createContext(context);
vm.runInContext(fs.readFileSync(new URL('../extension-next/reader.js',import.meta.url),'utf8'),context);
const reader=context.self.CardyReader;
const fixture=name=>JSON.parse(fs.readFileSync(new URL('./fixtures/banks/'+name+'.json',import.meta.url),'utf8'));
const items=(text,bank='Citi US',card={id:'x',tail:'2345',currency:'USD'})=>JSON.parse(JSON.stringify(reader.issuerBilling(text,bank,card,[],'C1',bank==='Citi US'?PROVIDERS['Citi US'].page:null)));
const dateOf=list=>list.find(i=>i.key==='statementDate')?.date;
const CITI='Synthetic Card - 2345\nCurrent Balance\n$12.34\n';

test('Citi statement closing line is read as the statement date, apart from the closing balance amount',()=>{
 assert.equal(dateOf(items(fixture('citi-card-details').text)),'2030-11-25');
 assert.equal(dateOf(items(CITI+'Statement closing 11/25/2030')),'2030-11-25','month-first numeric date');
 assert.equal(dateOf(items(CITI+'Statement closing November 25, 2030')),'2030-11-25');
 const item=items(fixture('citi-card-details').text).find(i=>i.key==='statementDate');
 assert.deepEqual({kind:item.kind,value:item.value,status:item.status,evidence:item.evidence},{kind:'billing',value:null,status:'unknown',evidence:'Statement closing Nov 25, 2030'});
 assert.ok(!items(fixture('citi-card-details').text).some(i=>i.key==='statementClosing'),'no closing amount from a date line');
 assert.equal(dateOf(items(fixture('citi-no-payment').text,'Citi US',fixture('citi-no-payment').card)),undefined);
});

test('no statement date from a yearless, impossible or conflicting closing date, or from another bank',()=>{
 for(const line of ['Statement closing Nov 25','Statement closing Feb 30, 2031','Statement closing soon','Statement closing balance','Statement closing Nov 25, 2030\nStatement closing Dec 25, 2030'])
  assert.equal(dateOf(items(CITI+line)),undefined,line);
 assert.equal(dateOf(items(CITI+'Statement closing Nov 25, 2030\nStatement closing Nov 25, 2030')),'2030-11-25','the same date twice');
 assert.equal(dateOf(items('Visa ending in 2345\nCurrent Balance\n$12.34\nStatement closing Nov 25, 2030','BOA')),undefined);
});

test('validReading accepts only a real ISO day as the statement date',()=>{
 assert.equal(validReading('statementDate','2030-11-25'),true);
 for(const v of ['Nov 25, 2030','Nov 25','2030-02-30','2030-13-01','2030-11-25T00:00:00Z','soon','',null,20301125])assert.equal(validReading('statementDate',v),false,String(v));
});

test('the validator keeps a Citi statement date only with its own labelled line',()=>{
 const item={kind:'billing',cardId:'C1',key:'statementDate',title:'Statement closing date',value:null,currency:'USD',date:'2030-11-25',status:'unknown',evidence:'Statement closing Nov 25, 2030'};
 const snap=(bank,evidence=item.evidence)=>({bank,region:'US',page:'https://example.test/account',capturedAt:'2030-12-01T00:00:00Z',aliases:[{id:'C1',cardId:'x',currency:'USD'}],blocks:[{text:evidence}],links:[]});
 const kept=(i,bank='Citi US')=>validateModel({items:[i],nextLinkId:null},snap(bank,i.evidence)).items.length===1;
 assert.equal(kept(item),true);
 assert.equal(kept(item,'BOA'),false,'another bank');
 assert.equal(kept({...item,date:'2030-11-26'}),false,'a date the evidence does not hold');
 assert.equal(kept({...item,date:''}),false,'no date');
 assert.equal(kept({...item,evidence:'Payment due on Nov 25, 2030'}),false,'another label');
});

const AT='2030-12-01T10:00:00Z';
const card={id:'citi-1',bank:'Citi US',name:'Synthetic Citi Card',tail:'2345',region:'US',currency:'USD',identitySource:'bank-page'};
const record=extra=>({kind:'billing',bank:'Citi US',cardId:'citi-1',key:'statementDate',currency:'USD',value:null,date:'2030-11-25',title:'Statement closing date',status:'unknown',evidence:'Statement closing Nov 25, 2030',capturedAt:AT,method:'rules',page:'https://example.test/',region:'US',...extra});

test('a read statement date reaches the card with its read date, and the synced readings',()=>{
 const direct=applyAgentRecords({cards:[{...card}]},[record()]).cards[0];
 assert.equal(direct.statementDate,'2030-11-25');assert.equal(direct.fieldDates.statementDate,AT);
 assert.equal(applyAgentRecords({cards:[{...card}]},[record({date:'Nov 25'})]).cards[0].statementDate,undefined);

 const live=collectorSnapshot({schema:2,revision:1,disabled:[],records:{},agentRecords:[record()]},[card]);
 assert.equal(live['Citi US'].patches[0].fields.statementDate,'2030-11-25');
 assert.ok(!JSON.stringify(live).includes('Statement closing'),'no evidence in the live store');
 const shown=applyLive({cards:[card],connections:[]},live).cards[0];
 assert.equal(shown.statementDate,'2030-11-25');assert.equal(shown.fieldDates.statementDate,AT);
 assert.equal(applyLive({cards:[card],connections:[]},{'Citi US':{patches:[{id:'citi-1',capturedAt:AT,fields:{statementDate:'soon'}}]}}).cards[0].statementDate,undefined);

 // Synced since wallet format 6 (#1001), as a real ISO day only.
 assert.ok(READING_FIELDS.includes('statementDate'));
 const section=readingsFromLive(live);
 assert.equal(section.banks['Citi US'].patches[0].fields.statementDate,'2030-11-25');
 assert.ok(!JSON.stringify(readingsFromLive({'Citi US':{patches:[{id:'citi-1',capturedAt:AT,fields:{statementDate:'Nov 25',balance:1}}]}})).includes('statementDate'));
 assert.equal(mergeBankReadings(section,undefined).banks['Citi US'].patches[0].fields.statementDate,'2030-11-25');
 // Readings from another device leave this device's statement date in place.
 const m=new Map(),storage={getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v))};
 storage.setItem(LIVE_KEY,JSON.stringify({'Citi US':{...live['Citi US'],patches:[{...live['Citi US'].patches[0],fields:{...live['Citi US'].patches[0].fields,balance:5},fieldCapturedAt:{...live['Citi US'].patches[0].fieldCapturedAt,balance:AT}}]}}));
 storeBankReadings(storage,{schema:1,banks:{'Citi US':{attemptedAt:AT,status:'updated',patches:[{id:'citi-1',capturedAt:'2030-12-02T10:00:00Z',fields:{balance:7}}]}}});
 const kept=JSON.parse(storage.getItem(LIVE_KEY))['Citi US'].patches[0].fields;
 assert.equal(kept.statementDate,'2030-11-25');assert.equal(kept.balance,7);
 // The account sync check takes an ISO day and nothing else.
 const body=v=>({bankReadings:{schema:1,banks:{'Citi US':{patches:[{id:'citi-1',fields:{statementDate:v}}]}}}});
 assert.deepEqual(checkAccountBody(body('2030-11-25')),[]);
 assert.equal(checkAccountBody(body('Statement closing Nov 25, 2030')).length,1);
});

const root=new URL('..',import.meta.url).pathname;
const {outputFiles:[bundle]}=await build({stdin:{contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {CardReadings} from './src/CardDetail.jsx';import {activateLanguage} from './src/i18n-core.js';export const render=(card,lang='zh-CN')=>{activateLanguage(lang);return renderToStaticMarkup(React.createElement(CardReadings,{card,amount:v=>v==null?'-':String(v),fieldDate:(c,k)=>c.fieldDates?.[k]?'read '+c.fieldDates[k].slice(0,10):'-'}));};`,resolveDir:root,loader:'jsx'},bundle:true,write:false,format:'cjs',platform:'node',jsx:'automatic',loader:{'.css':'empty','.png':'empty','.svg':'empty'},logLevel:'silent',external:['react','react-dom','react-dom/server']});
const mod={exports:{}};new Function('module','exports','require',bundle.text)(mod,mod.exports,createRequire(new URL('../package.json',import.meta.url)));

test('card detail shows the statement date with its read date, and nothing new without one',()=>{
 const withDate={...card,balance:12.34,updated:'2030-12-01',statementDate:'2030-11-25',fieldDates:{balance:AT,statementDate:AT}};
 assert.ok(mod.exports.render(withDate).includes('账单日 · read 2030-12-01'));
 assert.ok(mod.exports.render(withDate).includes('2030-11-25'));
 assert.ok(mod.exports.render(withDate,'en-US').includes('Statement date · read 2030-12-01'));
 assert.ok(mod.exports.render(withDate,'zh-TW').includes('帳單日 · read 2030-12-01'));
 const without={...withDate,statementDate:undefined};
 for(const lang of ['zh-CN','en-US','zh-TW'])assert.ok(!/账单日|Statement date|帳單日/.test(mod.exports.render(without,lang)),lang);
 assert.ok(!mod.exports.render({...withDate,statementDate:'Nov 25'}).includes('账单日'),'a malformed value is not shown');
});

// #920: local-only readings must join the synced readings with the next wallet format bump (#852 missed it).
import {LOCAL_ONLY_READINGS as LOCAL_ONLY} from '../src/live.js';
import {WALLET_FORMAT_VERSION} from '../src/walletDocument.js';
import {READING_FIELDS as SYNCED_FIELDS} from '../src/bankReadings.js';
export const localOnlyBumpGuard=(version,localOnly)=>version>5&&localOnly.length>0
 ?`wallet format ${version}: move ${localOnly.join(', ')} from LOCAL_ONLY_READINGS into READING_FIELDS with this bump, and update the migration test`:null;
test('local-only readings are empty once the wallet format passes 5',()=>{
 assert.equal(localOnlyBumpGuard(WALLET_FORMAT_VERSION,LOCAL_ONLY),null);
 assert.match(localOnlyBumpGuard(6,['statementDate']),/move statementDate .*READING_FIELDS.*migration test/);
 assert.equal(localOnlyBumpGuard(6,[]),null);
 assert.equal(localOnlyBumpGuard(5,['statementDate']),null);
});
