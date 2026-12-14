import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {bankAppLinks} from '../src/bankAppLinks.js';

const doc=fs.readFileSync(new URL('../docs/RELEASE.md',import.meta.url),'utf8');
const section=doc.split('## iPhone Home Screen device check')[1]?.split(/\n## /)[0]||'';

test('device check section names each step issue',()=>{
 assert.ok(section,'section exists');
 for(const n of ['#878','#816','#791','#582','#758','#862','#1111'])assert.ok(section.includes(n),n);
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
