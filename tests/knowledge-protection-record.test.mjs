// Guard for stl00/Cardybara#730 (part of #81): an active US product with published rules needs a published
// protection rule, or an entry in protectionChecks (manifest.json) with a reason in one of three forms (#931): the page was read
// and names no protection, the page was read and names only a type we cannot record or cannot be read signed out,
// or it was never read for protections (a candidate for the next knowledge split). Mirrors the NO_STATED_CYCLE guard
// in knowledge-credit-period.test.mjs. Remove an entry as soon as its card gains a protection rule.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const all=JSON.parse(readFileSync(new URL('../src/data/knowledge/rules.json',import.meta.url),'utf8'));
const latest=new Map();for(const r of all)if(!latest.has(r.id)||latest.get(r.id).revision<r.revision)latest.set(r.id,r);
const rules=[...latest.values()];
// The reasons are shipped data (#956): src/data/knowledge/manifest.json protectionChecks, which the assistant reads too.
const NO_PROTECTION_RECORD=JSON.parse(readFileSync(new URL('../src/data/knowledge/manifest.json',import.meta.url),'utf8')).protectionChecks;
// product id -> number of published protection rules, for products with any published US rule.
const protectionCounts=list=>{
 const m=new Map();
 for(const r of list)if(r.status==='published'&&r.market?.country==='US')for(const p of r.productIds||[])m.set(p,(m.get(p)||0)+(r.category==='protection'?1:0));
 return m;
};
// Entry forms (#931, #956). Each non-never entry names the date and the issue or PR whose table settled it.
const OUTCOMES=['names-none','names-only-unrecordable','not-readable-signed-out','never-read'];
const entryValid=e=>!!e&&OUTCOMES.includes(e.outcome)&&(e.outcome==='never-read'?e.checked===null&&e.ref===null:/^20\d\d-\d\d-\d\d$/.test(e.checked)&&/^#\d+$/.test(e.ref))&&(e.outcome==='names-only-unrecordable'?Array.isArray(e.onlyTypes)&&e.onlyTypes.length>0:e.onlyTypes===undefined);
const unexplained=(list,allow)=>[...protectionCounts(list)].filter(([p,n])=>!n&&!allow[p]).map(([p])=>p);
const stale=(list,allow)=>{const m=protectionCounts(list);return Object.keys(allow).filter(p=>m.get(p)!==0);};
test('every US product with rules has a protection record or a dated reason',()=>{
 assert.deepEqual(unexplained(rules,NO_PROTECTION_RECORD),[],'record a protection rule from the issuer page, or add the product to NO_PROTECTION_RECORD with a dated reason');
});
test('the allow-list only names products that still lack a protection rule, each with a dated reason',()=>{
 assert.deepEqual(stale(rules,NO_PROTECTION_RECORD),[],'these products now have a protection rule (or no rules): remove them from NO_PROTECTION_RECORD');
 for(const [id,reason] of Object.entries(NO_PROTECTION_RECORD))if(reason.outcome!=='never-read')assert.match(reason.checked,/^20\d\d-\d\d-\d\d$/,id+' needs a dated reason');
});
// Synthetic checks: the guard fails on a new product without a rule or reason, and on a stale entry.
const synthetic=(id,category)=>({id:'rule.'+id+'.x',revision:1,status:'published',market:{country:'US'},productIds:[id],category});
test('the guard fails on a synthetic product with no protection rule and no reason',()=>{
 assert.deepEqual(unexplained([synthetic('synthetic-us-card','credit')],{}),['synthetic-us-card']);
 assert.deepEqual(unexplained([synthetic('synthetic-us-card','credit')],{'synthetic-us-card':'x 2026-12-02'}),[]);
 assert.deepEqual(unexplained([synthetic('synthetic-us-card','protection')],{}),[]);
});
test('the guard fails when an allow-listed product gains a protection rule',()=>{
 assert.deepEqual(stale([synthetic('synthetic-us-card','protection')],{'synthetic-us-card':'x 2026-12-02'}),['synthetic-us-card']);
 assert.deepEqual(stale([synthetic('synthetic-us-card','credit')],{'synthetic-us-card':'x 2026-12-02'}),[]);
});
test('every entry uses one of the four outcomes with its date and reference',()=>{
 for(const [id,e] of Object.entries(NO_PROTECTION_RECORD))assert.ok(entryValid(e),id+' needs an outcome (names-none, names-only-unrecordable, not-readable-signed-out, never-read), a date and a #ref (never-read has neither), and onlyTypes only for names-only-unrecordable');
});
test('the entry check rejects free-form, undated and unreferenced entries and accepts the four outcomes',()=>{
 assert.equal(entryValid('page read 2026-12-02 in #734: names no protection'),false);
 assert.equal(entryValid({outcome:'names-none',checked:null,ref:'#734'}),false);
 assert.equal(entryValid({outcome:'names-none',checked:'2026-12-02',ref:null}),false);
 assert.equal(entryValid({outcome:'never-read',checked:'2026-12-02',ref:'#1'}),false);
 assert.equal(entryValid({outcome:'names-only-unrecordable',checked:'2026-11-16',ref:'#354'}),false);
 assert.equal(entryValid({outcome:'names-none',checked:'2026-12-02',ref:'#734'}),true);
 assert.equal(entryValid({outcome:'names-only-unrecordable',checked:'2026-11-16',ref:'#354',onlyTypes:['cell-phone']}),true);
 assert.equal(entryValid({outcome:'not-readable-signed-out',checked:'2026-11-16',ref:'#329'}),true);
 assert.equal(entryValid({outcome:'never-read',checked:null,ref:null}),true);
});
