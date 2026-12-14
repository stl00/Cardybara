import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {PROVIDERS,CONNECTABLE_BANKS} from '../extension-next/providers.js';
import {EVIDENCE_LEVELS,LIVE_TEXT,NOT_LIVE_TEXT,evidenceLevel,evidenceRows} from '../src/bankEvidence.js';
import banks from '../src/i18n/banks.json' with {type:'json'};

// #891: the "数据读取支持" table says only what each bank's providers.js `evidence` allows, with real-account
// evidence and synthetic coverage as separate statements, in zh-CN, zh-TW and en.
const root=new URL('..',import.meta.url).pathname;
const {outputFiles:[bundle]}=await build({stdin:{contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import CollectorPanel from './src/CollectorPanel.jsx';import {activateLanguage} from './src/i18n-core.js';export const render=(lang='zh-CN')=>{activateLanguage(lang);try{return renderToStaticMarkup(React.createElement(CollectorPanel,{connected:false,state:null,send(){}}));}finally{activateLanguage('zh-CN');}};`,resolveDir:root,loader:'jsx'},bundle:true,write:false,format:'cjs',platform:'node',jsx:'automatic',loader:{'.css':'empty','.png':'empty','.svg':'empty'},logLevel:'silent',external:['react','react-dom','react-dom/server']});
const module={exports:{}};new Function('module','exports','require',bundle.text)(module,module.exports,createRequire(new URL('../package.json',import.meta.url)));
const LANGS=['zh-CN','zh-TW','en-US'];
const tr=(key,lang)=>lang==='zh-CN'?key:banks[lang][key];
const esc=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
// One rendered table row per bank, keyed by antd's data-row-key.
function rowsOf(html){
 const rows={};
 for(const part of html.split('data-row-key="').slice(1)){const bank=part.slice(0,part.indexOf('"'));rows[bank.replace(/&amp;/g,'&')]=part.slice(0,part.indexOf('</tr>'));}
 return rows;
}

test('every evidence value used in providers.js has a label in all three languages',()=>{
 for(const [bank,p] of Object.entries(PROVIDERS)){
  assert.ok(Object.hasOwn(EVIDENCE_LEVELS,p.evidence),`${bank} uses evidence "${p.evidence}" with no label in src/bankEvidence.js`);
 }
 for(const [level,entry] of Object.entries(EVIDENCE_LEVELS))for(const key of [entry.real,entry.synthetic])for(const lang of ['zh-TW','en-US'])
  assert.ok(banks[lang][key],`${level}: "${key}" has no ${lang} text in src/i18n/banks.json`);
});

test('an unknown or missing evidence value fails instead of falling back to a label',()=>{
 assert.throws(()=>evidenceLevel('X',{X:{evidence:'two-accounts'}}),/No evidence label for X: two-accounts/);
 assert.throws(()=>evidenceLevel('X',{X:{}}),/No evidence label/);
 assert.throws(()=>evidenceLevel('X',{X:{evidence:'toString'}}),/No evidence label/);
 assert.throws(()=>evidenceRows(['Nope']),/No evidence label for Nope/);
});

test('only a real-account level may say amounts were verified live',()=>{
 for(const [level,entry] of Object.entries(EVIDENCE_LEVELS)){
  assert.equal(entry.real===LIVE_TEXT,entry.live,`${level}: live text and live flag disagree`);
  if(!entry.live)assert.equal(entry.real,NOT_LIVE_TEXT,`${level} is not a real-account level, so its real-account claim must be the negative one`);
  assert.notEqual(entry.real,entry.synthetic,`${level}: real-account and synthetic statements must be separate`);
 }
 assert.deepEqual(Object.entries(EVIDENCE_LEVELS).filter(([,e])=>e.live).map(([l])=>l),['one-account']);
 // A bank whose evidence is lowered stops claiming live amounts, whatever its name.
 const lowered=evidenceRows(['Chase'],{Chase:{evidence:'fixture-only'}})[0];
 assert.equal(lowered.live,false);assert.equal(lowered.real,NOT_LIVE_TEXT);
});

test('the rendered table agrees with each bank\'s providers.js evidence, in every language',()=>{
 for(const lang of LANGS){
  const rows=rowsOf(module.exports.render(lang));
  assert.deepEqual(Object.keys(rows).sort(),[...CONNECTABLE_BANKS].sort(),`${lang}: one row per connectable bank`);
  for(const bank of CONNECTABLE_BANKS){
   const {live,real,synthetic}=evidenceLevel(bank),row=rows[bank];
   assert.ok(row.includes(esc(tr(real,lang))),`${lang} ${bank}: real-account claim should be "${tr(real,lang)}"`);
   assert.ok(row.includes(esc(tr(synthetic,lang))),`${lang} ${bank}: synthetic claim should be "${tr(synthetic,lang)}"`);
   assert.equal(row.includes(esc(tr(LIVE_TEXT,lang))),live,`${lang} ${bank}: shown as verified live without a real-account evidence level`);
  }
 }
});

test('Citi US says it is checked on synthetic pages only and not on a real account',()=>{
 assert.equal(PROVIDERS['Citi US'].evidence,'synthetic-e2e');
 const expected={
  'zh-CN':['未在真实账户上验证','只在合成页面上检查'],
  'zh-TW':['未在真實帳戶上驗證','只在合成頁面上檢查'],
  'en-US':['Not verified on a real account','Checked on synthetic pages only']
 };
 for(const lang of LANGS){
  const row=rowsOf(module.exports.render(lang))['Citi US'];
  for(const text of expected[lang])assert.ok(row.includes(text),`${lang} Citi US row lacks "${text}"`);
  assert.ok(!row.includes(esc(tr(LIVE_TEXT,lang))));
 }
});

test('no bank name in CollectorPanel.jsx decides the verification text',()=>{
 const source=readFileSync(new URL('../src/CollectorPanel.jsx',import.meta.url),'utf8');
 for(const bank of Object.keys(PROVIDERS))assert.ok(!source.includes(`'${bank}'`)&&!source.includes(`"${bank}"`),`CollectorPanel.jsx names ${bank}; claims must come from providers.js evidence`);
 for(const entry of Object.values(EVIDENCE_LEVELS))assert.ok(!source.includes(entry.real)&&!source.includes(entry.synthetic),'claim text belongs in src/bankEvidence.js');
});
