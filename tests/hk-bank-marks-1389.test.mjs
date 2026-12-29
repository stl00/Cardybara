import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
const read=p=>readFileSync(new URL(`../${p}`,import.meta.url),'utf8');
const identity=read('src/Identity.jsx'),sources=JSON.parse(read('public/brand/banks/sources.json')),notes=read('public/ASSET-SOURCES.md');
// #1389, owner decision 2026-12-22: BOC HK, Hang Seng and Mox marks; CNCBI stays generic (its site refused the request).
test('BOC HK, Hang Seng and Mox show their own marks, each recorded with a source',()=>{
 for(const [bank,file] of [['BOC HK','boc.png'],['Hang Seng','hangseng.ico'],['Mox','mox.png']]){
  assert.ok(identity.includes(`'${bank}':['${file}'`)||identity.includes(` ${bank}:['${file}'`),bank);
  assert.ok(existsSync(new URL(`../public/brand/banks/${file}`,import.meta.url)),file);
  assert.match(sources[file],/^https:\/\//,file);assert.ok(notes.includes(file),file);
 }
 assert.match(identity,/CNCBI:\[null,/);
 assert.match(identity,/'Citi HK':\['citi\.png'/);
});
