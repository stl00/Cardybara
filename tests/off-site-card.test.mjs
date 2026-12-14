import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {build} from 'esbuild';

// #919: a card the issuer says is managed on a site the connection does not read is named with that reason, not failed.
// Synthetic cards only; the one real input is the public catalogue's accountSite.
const root=new URL('..',import.meta.url).pathname;
const {outputFiles:[bundle]}=await build({stdin:{contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import BankConnections from './src/BankConnections.jsx';import OffSiteNote from './src/OffSiteNote.jsx';import {setAsideOffSite,offSiteHost} from './src/offSiteCard.js';import {activateLanguage} from './src/i18n-core.js';export {setAsideOffSite,offSiteHost,BankConnections,OffSiteNote};export const render=(C,props,lang='zh-CN')=>{activateLanguage(lang);return renderToStaticMarkup(React.createElement(C,props));};`,resolveDir:root,loader:'jsx'},bundle:true,write:false,format:'cjs',platform:'node',jsx:'automatic',loader:{'.css':'empty','.png':'empty','.svg':'empty'},logLevel:'silent',external:['react','react-dom','react-dom/server']});
const module={exports:{}};new Function('module','exports','require',bundle.text)(module,module.exports,createRequire(new URL('../package.json',import.meta.url)));
const {render,setAsideOffSite,offSiteHost,BankConnections,OffSiteNote}=module.exports;

const products=[{id:'p-off',bank:'Citi US',region:'US',name:'Synthetic Retail Card',aliases:[],accountSite:{host:'retail.example.test'}},
 {id:'p-on',bank:'Citi US',region:'US',name:'Synthetic Strata Card',aliases:[],accountSite:{host:'www.citi.com'}},
 {id:'p-none',bank:'Citi US',region:'US',name:'Synthetic Plain Card',aliases:[]}];
const card=(id,name,extra={})=>({id,bank:'Citi US',region:'US',name,balance:10,updated:'2026-01-01',...extra});
const full=id=>({cardId:id,missing:[],complete:true}),none=id=>({cardId:id,missing:['balance','statement','minimum','due'],complete:false});

test('the line shows for a card whose product is managed off the read hosts, not for citi.com or unknown (#919)',()=>{
 assert.equal(offSiteHost(card('a','Synthetic Retail Card'),products),'retail.example.test');
 assert.equal(offSiteHost(card('b','Synthetic Strata Card'),products),null);
 assert.equal(offSiteHost(card('c','Synthetic Plain Card'),products),null);
 assert.equal(offSiteHost(card('d','Unrecognised Name'),products),null);
 assert.equal(offSiteHost({...card('e','Synthetic Retail Card'),bank:'Chase'},products),null);
 const a=card('a','Synthetic Retail Card');
 const html=render(OffSiteNote,{card:a,products});
 assert.ok(html.includes('retail.example.test')&&html.includes('不读取这张卡'));
 assert.ok(render(OffSiteNote,{card:a,products},'en-US').includes('does not read this card'));
 assert.ok(render(OffSiteNote,{card:a,products},'zh-TW').includes('不讀取這張卡'));
 assert.equal(render(OffSiteNote,{card:card('b','Synthetic Strata Card'),products}),'');
 assert.equal(render(OffSiteNote,{card:card('c','Synthetic Plain Card'),products}),'');
});

test('the Home Depot consumer card of the public catalogue shows the line from its recorded accountSite (#919)',()=>{
 assert.equal(offSiteHost(card('h','The Home Depot Consumer Credit Card')),'citiretailservices.citibankonline.com');
 assert.equal(offSiteHost(card('s','Citi Strata Card')),null);
 assert.ok(render(OffSiteNote,{card:card('h','The Home Depot Consumer Credit Card')}).includes('citiretailservices.citibankonline.com'));
});

const cards=[card('a','Synthetic Retail Card'),card('b','Synthetic Strata Card'),card('c','Synthetic Plain Card')];
const ids=cards.map(c=>({id:c.id}));
const job=(status,extra={})=>({bank:'Citi US',status,cards:ids,sections:{card:{status:'partial',coverage:[none('a'),full('b'),full('c')]},reward:{status:'updated',readCards:2,coverage:[full('a'),full('b'),full('c')]}},...extra});

test('an off-site card missing from the summary is reported with its reason and does not lower the status (#919)',()=>{
 const r=setAsideOffSite(job('partial'),cards,['b','c'],products);
 assert.deepEqual(r.offSite,[{cardId:'a',host:'retail.example.test'}]);
 assert.equal(r.job.status,'updated');assert.equal(r.job.sections.card.status,'updated');
 // a normal citi.com card missing still lowers it
 const missing=job('partial',{sections:{card:{status:'partial',coverage:[none('a'),full('b'),none('c')]}}});
 const r2=setAsideOffSite(missing,cards,['b'],products);
 assert.equal(r2.job.status,'partial');assert.deepEqual(r2.offSite.map(o=>o.cardId),['a']);
 // a failed card read keeps it partial too
 assert.equal(setAsideOffSite(job('partial',{cardErrors:[{cardIds:['c'],error:'card_not_identified'}]}),cards,['b'],products).job.status,'partial');
 // without any off-site card nothing changes
 const plain=job('partial');const r3=setAsideOffSite(plain,cards.slice(1),['b','c'],products);assert.equal(r3.job,plain);assert.deepEqual(r3.offSite,[]);
 // an off-site card the pages did show is read like any other
 assert.deepEqual(setAsideOffSite(job('partial',{sections:{card:{status:'partial',coverage:[full('a'),full('b'),none('c')]}}}),cards,['a','b'],products).offSite,[]);
 // without sections: the stored readings decide
 const bare={bank:'Citi US',status:'partial',cards:ids};
 assert.equal(setAsideOffSite(bare,cards,['b','c'],products).job.status,'updated');
 assert.equal(setAsideOffSite(bare,cards,['b'],products).job.status,'partial');
});

const page=(hd,coverage,records)=>({data:{connections:[{bank:'Citi US'}],cards:hd},connected:true,collectorConnected:true,collectorState:{runtimeBuild:'b',disabled:[],records:{'Citi US':records},run:{status:'complete',jobs:[{bank:'Citi US',status:'partial',cards:[{id:'a'},{id:'b'}],sections:{card:{status:'partial',coverage}}}]}},
 sendCollector(){},bankState:()=>'部分数据已更新',isBusy:()=>false,refreshBank(){},urls:{},onSetup(){},onRestore(){},refreshing:false,onFocus(){}});

test('the connection card names the reason in all three languages and no longer says partial (#919)',()=>{
 const p=page([card('a','The Home Depot Consumer Credit Card'),card('b','Citi Strata Card')],[none('a'),full('b')],{b:{}});
 const zh=render(BankConnections,p);
 assert.ok(zh.includes('citiretailservices.citibankonline.com')&&zh.includes('不算读取失败'));
 assert.ok(zh.includes('本次刷新完成')&&!zh.includes('部分数据已更新'));
 assert.ok(render(BankConnections,p,'en-US').includes('not failed reads'));
 assert.ok(render(BankConnections,p,'zh-TW').includes('不算讀取失敗'));
 const normal=page([card('a','Citi Strata Premier Card'),card('b','Citi Strata Card')],[none('a'),full('b')],{b:{}});
 const html=render(BankConnections,normal);assert.ok(html.includes('部分数据已更新')&&!html.includes('不算读取失败'));
});

test('no bank or product name decides this: the logic files hold none of the catalogue names or hosts (#919)',()=>{
 const catalogue=JSON.parse(readFileSync(new URL('../src/data/card-products.json',import.meta.url),'utf8')).products;
 const src=['../src/offSiteCard.js','../src/OffSiteNote.jsx'].map(f=>readFileSync(new URL(f,import.meta.url),'utf8').toLowerCase()).join('\n');
 for(const p of catalogue){
  for(const n of [p.name,...p.aliases])if(n.length>=6)assert.ok(!src.includes(n.toLowerCase()),`product name "${n}" in the logic`);
  if(p.accountSite)assert.ok(!src.includes(p.accountSite.host),`host ${p.accountSite.host} in the logic`);
 }
 assert.ok(!/citi/.test(src),'no bank name in the logic');
});
