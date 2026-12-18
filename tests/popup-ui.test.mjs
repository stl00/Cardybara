import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {POPUP_WORDS,SKIP_REASONS,STATUS_TONES,RESULT_STATES,bankRow} from '../extension-dev/read-core.js';
import {RELEASE_WORDS,LANGUAGES,popupLanguage,bankName} from '../extension-next/popup-i18n.js';

const keys=(o,prefix='')=>Object.entries(o).flatMap(([k,v])=>v&&typeof v==='object'?keys(v,prefix+k+'.'):[prefix+k]).sort();
const time=at=>'T'+at;

test('both popups have every string in all three wallet languages',()=>{
 for(const words of [POPUP_WORDS,RELEASE_WORDS]){
  assert.deepEqual(Object.keys(words).sort(),[...LANGUAGES].sort());
  const reference=keys(words['zh-CN']);
  for(const lang of LANGUAGES){assert.deepEqual(keys(words[lang]),reference,lang);for(const k of reference)assert.ok(k.split('.').reduce((o,p)=>o[p],words[lang]).trim(),lang+' '+k);}
 }
 for(const reason of SKIP_REASONS)assert.ok(STATUS_TONES[reason],'tone for '+reason);
 for(const lang of LANGUAGES)for(const tone of new Set(Object.values(STATUS_TONES)))assert.ok(POPUP_WORDS[lang]['tone_'+tone],lang+' '+tone);
});

test('a bank row says each thing once',()=>{
 for(const lang of LANGUAGES){
  const words=POPUP_WORDS[lang],details=SKIP_REASONS.map(r=>words[r]);
  assert.equal(new Set(details).size,details.length,lang+': two reasons share a sentence');
  for(const reason of SKIP_REASONS)for(const state of [undefined,...RESULT_STATES]){
   const read={skips:{BOA:reason},banks:{BOA:state?{state,finishedAt:2000}:{}}};
   const row=bankRow(read,'BOA',words,time),parts=[row.tag,row.detail,row.last].filter(Boolean);
   assert.equal(new Set(parts).size,parts.length,`${lang} ${reason} ${state}`);
   const bare=row.last.replace('T2000','').trim();
   if(bare){assert.ok(!row.detail.includes(bare),`${lang} ${reason} ${state}: ${row.detail} / ${row.last}`);assert.ok(!bare.includes(row.detail));}
   assert.ok(!row.detail.includes('{0}'),`${lang} ${reason}`);
  }
 }
 for(const reason of ['no_tab','signed_out','other_region'])assert.equal(bankRow({skips:{BOA:reason},banks:{}},'BOA',POPUP_WORDS['zh-CN'],time).action,'open');
 for(const reason of ['ready','amex_turn','disconnected','check_failed'])assert.equal(bankRow({skips:{BOA:reason},banks:{}},'BOA',POPUP_WORDS['zh-CN'],time).action,null);
});

test('the popups follow the wallet language, then the browser',()=>{
 assert.equal(popupLanguage('zh-TW','en-US'),'zh-TW');assert.equal(popupLanguage('en-US','zh-CN'),'en-US');
 assert.equal(popupLanguage(null,'zh-HK'),'zh-TW');assert.equal(popupLanguage(null,'zh-Hans-CN'),'zh-CN');assert.equal(popupLanguage(null,'en-GB'),'en-US');assert.equal(popupLanguage('xx','fr'),'zh-CN');
 assert.equal(bankName('HSBC HK','zh-CN'),'香港汇丰');assert.equal(bankName('Chase','en-US'),'Chase');
});

test('popup markup holds no hard-coded copy and loads no framework',()=>{
 for(const file of ['extension-next/popup.html','extension-dev/dev-popup.html','extension-next/popup.js','extension-dev/dev-popup.js']){
  const source=readFileSync(new URL('../'+file,import.meta.url),'utf8');
  assert.ok(!/from ['"](?:react|antd)/.test(source),file);
  if(file.endsWith('.js'))assert.ok(!/[一-鿿]/.test(source),file+' has inline Chinese copy');
 }
 // The wallet is the PWA (#1112): both popups open it, never a page inside the extension. The local packagers rewrite this exact link.
 assert.equal(readFileSync(new URL('../extension-next/popup.html',import.meta.url),'utf8').match(/href="https:\/\/cardybara\.dev\/#overview"/g)?.length,2);
 assert.ok(readFileSync(new URL('../extension-dev/dev-popup.html',import.meta.url),'utf8').includes('href="https://cardybara.dev/#overview"'));
 for(const file of ['extension-next/popup.html','extension-dev/dev-popup.html'])assert.ok(!readFileSync(new URL('../'+file,import.meta.url),'utf8').includes('index.html'),file+' links the extension wallet page');
});

// #970: the popup names and marks banks the way the wallet does (the wallet's table is read from src/Identity.jsx).
const walletBundle=async()=>{
 const root=new URL('..',import.meta.url).pathname;
 const {build}=await import('esbuild'),{createRequire}=await import('node:module');
 const {outputFiles:[out]}=await build({stdin:{contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {BankMark,bankName} from './src/Identity.jsx';import {activateLanguage} from './src/i18n-core';
export const name=(bank,lang)=>{activateLanguage(lang);return bankName(bank);};
export const mark=bank=>renderToStaticMarkup(React.createElement(BankMark,{bank}));`,resolveDir:root,loader:'jsx'},bundle:true,write:false,format:'cjs',platform:'node',jsx:'automatic',loader:{'.css':'empty','.png':'empty','.svg':'empty'},logLevel:'silent',external:['react','react-dom','react-dom/server']});
 const module={exports:{}};new Function('module','exports','require',out.text)(module,module.exports,createRequire(new URL('../package.json',import.meta.url)));
 return module.exports;
};
const stubDoc=()=>({createElement:tag=>({tag,children:[],classList:{add(){}},setAttribute(){},append(...c){this.children.push(...c);},replaceChildren(){this.children=[];}})});

test('Citi US has the wallet name in every language in the popup',async()=>{
 const wallet=await walletBundle();
 for(const lang of LANGUAGES){
  assert.equal(bankName('Citi US',lang),wallet.name('Citi US',lang),lang);
  assert.notEqual(bankName('Citi US',lang),'Citi US',lang);
 }
});

test('Citi US shows its image in the popup, not the initial',async()=>{
 const {bankMark}=await import('../extension-next/popup-i18n.js');
 const box=bankMark('Citi US',stubDoc());
 assert.equal(box.children.length,1);assert.equal(box.children[0].tag,'img');assert.equal(box.children[0].src,'brand/banks/citi.png');
 assert.ok(!box.textContent);
});

test('every bank with a wallet mark and a provider has a popup mark',async()=>{
 const {PROVIDERS}=await import('../extension-next/providers.js'),{bankMark}=await import('../extension-next/popup-i18n.js');
 const source=readFileSync(new URL('../src/Identity.jsx',import.meta.url),'utf8');
 const wallet=Object.fromEntries([...source.matchAll(/^ ['"]?([^'":\n]+?)['"]?:\['([^']+)'/gm)].map(m=>[m[1],m[2]]));
 assert.ok(wallet['Citi US'],'parsed the wallet table');
 for(const bank of Object.keys(PROVIDERS)){
  if(!wallet[bank])continue;
  const box=bankMark(bank,stubDoc());
  assert.equal(box.children[0]?.src,'brand/banks/'+wallet[bank],bank+' popup mark differs from the wallet');
 }
});
