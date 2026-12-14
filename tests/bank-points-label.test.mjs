import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {translations} from '../src/i18n/index.js';

// #843: the bank connection's points label is translated in every language, not left in Simplified Chinese. Synthetic data only.
const root=new URL('..',import.meta.url).pathname;
const {outputFiles:[bundle]}=await build({stdin:{contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import BankConnections from './src/BankConnections.jsx';import {activateLanguage} from './src/i18n-core.js';export const render=(props,lang)=>{activateLanguage(lang);try{return renderToStaticMarkup(React.createElement(BankConnections,props));}finally{activateLanguage('zh-CN');}};`,resolveDir:root,loader:'jsx'},bundle:true,write:false,format:'cjs',platform:'node',jsx:'automatic',loader:{'.css':'empty','.png':'empty','.svg':'empty'},logLevel:'silent',external:['react','react-dom','react-dom/server']});
const module={exports:{}};new Function('module','exports','require',bundle.text)(module,module.exports,createRequire(new URL('../package.json',import.meta.url)));
const card=id=>({id,bank:'Chase',name:'Synthetic Card '+id,balance:10,updated:'2026-01-01'});
const job={bank:'Chase',status:'updated',sections:{card:{status:'updated',coverage:[{cardId:'c1',complete:true}]},reward:{status:'updated',coverage:[{cardId:'c1',complete:true}]}}};
const props={data:{connections:[{bank:'Chase'}],cards:[card('c1')]},connected:true,collectorConnected:true,collectorState:{runtimeBuild:'b',disabled:[],records:{},run:{status:'complete',jobs:[job]}},
 sendCollector(){},bankState:()=>'',isBusy:()=>false,refreshBank(){},urls:{},onSetup(){},onRestore(){},refreshing:false,onFocus(){}};
const tags=html=>[...html.matchAll(/<span[^>]*class="[^"]*ant-tag[^"]*"[^>]*>(.*?)<\/span>/g)].map(m=>m[1].replace(/<[^>]+>/g,''));

const expected={'zh-CN':'积分','zh-TW':'積分','en-US':'Points'};
for(const [lang,label] of Object.entries(expected))test(`the points label renders as ${label} in ${lang} (#843)`,()=>{
 const shown=tags(module.exports.render(props,lang));
 assert.equal(shown.filter(t=>t.startsWith(label)).length,2,`section and card points tags in ${lang}: ${JSON.stringify(shown)}`);
 if(lang!=='zh-CN')assert.ok(!shown.some(t=>t.includes('积分')),`a ${lang} tag still shows the Simplified Chinese label: ${JSON.stringify(shown)}`);
});

test('the points label has en-US and zh-TW strings in the catalog that the Citi E2E reads (#843)',()=>{
 for(const lang of ['en-US','zh-TW']){assert.ok(translations[lang]['积分']?.trim(),lang);assert.notEqual(translations[lang]['积分'],'积分',lang);}
});
