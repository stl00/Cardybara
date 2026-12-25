import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {bankAppLinks} from '../src/bankAppLinks.js';

const doc=fs.readFileSync(new URL('../docs/RELEASE.md',import.meta.url),'utf8');
const section=doc.split('## iPhone Home Screen device check')[1]?.split(/\n## /)[0]||'';

test('device check section names each step issue',()=>{
 assert.ok(section,'section exists');
 for(const n of ['#878','#816','#791','#582','#758','#862','#1111','#977'])assert.ok(section.includes(n),n);
 for(const w of ['pass','fail','not_run','iOS version','screenshots'])assert.ok(section.includes(w),w);
});

test('step 4 bank list matches src/bankAppLinks.js',()=>{
 const m=section.match(/<!-- bank-app-links:start -->\n([\s\S]*?)\n<!-- bank-app-links:end -->/);
 assert.ok(m,'bank list markers');
 const listed=m[1].split('\n').map(l=>l.replace(/^- /,'').trim()).sort();
 assert.deepEqual(listed,Object.keys(bankAppLinks).sort());
});

test('DEBUGGING.md links to the section',()=>{
 const dbg=fs.readFileSync(new URL('../docs/DEBUGGING.md',import.meta.url),'utf8');
 assert.ok(dbg.includes('iPhone Home Screen device check'));
});

test('every step has a record-template line',()=>{
 const steps=[...section.matchAll(/^(\d+)\. \*\*/gm)].map(m=>m[1]);
 assert.ok(steps.length>=8,'at least 8 steps');
 const tpl=section.split('```')[1]||'';
 const lines=tpl.split('\n').map(l=>l.match(/^(\d+) /)?.[1]).filter(Boolean);
 assert.deepEqual(lines,steps,'record template has one line per step');
});

test('new steps are present: points page, phone to desktop, Sync now',()=>{
 assert.ok(/points page/.test(section),'points page');
 assert.ok(/Phone to desktop/.test(section),'phone to desktop step');
 assert.ok(/Sync now/.test(section),'Sync now step');
 assert.ok(/Refresh issuer/.test(section),'Refresh issuer');
});

test('checklist needs no extension page or extension button',()=>{
 assert.ok(!/signed-in extension/i.test(section),'signed-in extension');
 const steps=section.split('### Record template')[0].replace(/No step uses the extension's own page[^.]*\./,'');
 assert.ok(!/extension popup|extension page|read button|button inside the extension/i.test(steps),'extension UI mentioned');
});

test('the iOS simulator check (#1472) is in the lifecycle, the PR template and RELEASE.md, and its triggers exist',()=>{
 const read=f=>fs.readFileSync(new URL('../'+f,import.meta.url),'utf8');
 const sim=doc.split('## iOS simulator check')[1]?.split(/\n## /)[0]||'';
 assert.ok(sim,'section exists');
 for(const w of ['not_run','synthetic data only','does not merge'])assert.ok(sim.includes(w),w);
 assert.match(read('CLAUDE.md'),/"iOS simulator check"/);
 assert.match(read('.github/pull_request_template.md'),/iOS simulator check/);
 assert.match(read('CLAUDE.md'),/iOS simulator check has passed[^.]*auto-merge/,'auto-merge waits for it');
 const files=[...sim.matchAll(/`(src\/[^`]+)`/g)].map(m=>m[1]);assert.ok(files.length>=3);
 for(const f of files)assert.ok(fs.existsSync(new URL('../'+f,import.meta.url)),f);
 // The live gateway refuses the preview's origin; the local one admits exactly it.
 assert.ok(sim.includes('http://127.0.0.1:8776')&&read('gateway/wrangler.jsonc').includes('http://127.0.0.1:8776'));
});
