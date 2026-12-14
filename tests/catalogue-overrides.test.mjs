import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
const json=p=>JSON.parse(readFileSync(new URL(p,import.meta.url),'utf8'));
const scripts=new URL('../scripts/',import.meta.url).pathname;
const apply=(products,patches)=>JSON.parse(execFileSync('python3',['-I','-c',
 'import sys,json;sys.path.insert(0,sys.argv[1]);from catalogue_overrides import apply_overrides as a;d=json.load(sys.stdin);print(json.dumps(a(d[0],d[1])))',scripts],
 {input:JSON.stringify([products,patches]),encoding:'utf8'}));

test('build-product-catalogue applies overrides through the shared helper (#910)',()=>{
 const src=readFileSync(new URL('../scripts/build-product-catalogue.py',import.meta.url),'utf8');
 assert.match(src,/from catalogue_overrides import apply_overrides/);
 assert.match(src,/apply_overrides\(products,/);
});

test('an override-only product is created, and later patches update it',()=>{
 const out=apply([{id:'a',name:'A',aliases:['A']}],[
  {id:'a',aliases:['A','Alpha']},
  {id:'citi-us-x',bank:'Citi US',region:'US',name:'Citi X',aliases:['Citi X','X Legacy'],verification:'needs-review'},
  {id:'citi-us-x',checkedAt:'2026-12-01'}]);
 assert.deepEqual(out.map(p=>p.id),['a','citi-us-x']);
 assert.deepEqual(out[0].aliases,['A','Alpha']);
 assert.deepEqual(out[1].aliases,['Citi X','X Legacy']);
 assert.equal(out[1].checkedAt,'2026-12-01');
 assert.deepEqual(out[1].rewardPrograms,[]);
});

test('a patch without bank, region and name does not invent a product',()=>{
 assert.deepEqual(apply([],[{id:'ghost',aliases:['G']}]),[]);
});

test('every override-only product in the overrides file is in the committed catalogue with its aliases',()=>{
 const products=new Map(json('../src/data/card-products.json').products.map(p=>[p.id,p]));
 const full=json('../src/data/card-product-overrides.json').filter(o=>o.bank&&o.region&&o.name);
 for(const id of ['citi-us-citi-rewards-plus-card','citi-us-citi-premier-card','citi-us-citi-prestige-card','citi-us-citi-thankyou-preferred-card'])assert.ok(full.some(o=>o.id===id),id);
 for(const o of full){
  const p=products.get(o.id);assert.ok(p,`${o.id} missing from card-products.json`);
  for(const a of o.aliases||[])assert.ok(p.aliases.includes(a),`${o.id} lost alias ${a}`);
 }
 const rebuilt=apply([],json('../src/data/card-product-overrides.json'));
 for(const o of full)assert.ok(rebuilt.some(p=>p.id===o.id),`rebuild drops ${o.id}`);
});
