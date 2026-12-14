import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {saveFile} from '../src/saveFile.js';

const NAME='cardybara-credit-reminders.ics';
const BODY='BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n';
const blob=()=>new Blob([BODY],{type:'text/calendar;charset=utf-8'});

/** Stubbed page: `standalone` picks the display mode; `share`/`canShare` are absent unless given. */
function setup({standalone=false,iosStandalone=false,canShare,share}={}){
 const log={clicked:[],revoked:[],shared:[],attached:[]};
 const body={children:[],appendChild(e){this.children.push(e);}};
 const doc={body,createElement:()=>{const a={click(){log.clicked.push({href:a.href,download:a.download});log.attached.push(body.children.includes(a));},remove(){body.children.splice(body.children.indexOf(a),1);}};return a;}};
 const urls={createObjectURL:()=>'blob:synthetic',revokeObjectURL:u=>log.revoked.push(u)};
 const win={matchMedia:q=>({matches:standalone&&q==='(display-mode: standalone)'})};
 const navigator={...(iosStandalone&&{standalone:true}),...(canShare&&{canShare}),...(share&&{share:async d=>{log.shared.push(d);await share(d);}})};
 return {log,body,opts:{doc,urls,win,navigator}};
}
const LINK=[{href:'blob:synthetic',download:NAME}];
const fail=name=>async()=>{throw Object.assign(new Error('synthetic'),{name});};

test('in a tab the attached link is used and the URL outlives the click by much more than a second',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const {log,body,opts}=setup({canShare:()=>true,share:async()=>{}});
 const done=saveFile(NAME,blob(),opts);
 assert.deepEqual(log.clicked,LINK,'clicked within the gesture, before any await');
 assert.equal(await done,'link');
 assert.deepEqual(log.attached,[true]);
 assert.equal(body.children.length,0);
 assert.equal(log.shared.length,0);
 t.mock.timers.tick(30000);
 assert.deepEqual(log.revoked,[]);
 t.mock.timers.tick(30000);
 assert.deepEqual(log.revoked,['blob:synthetic']);
});

for(const [label,mode] of [['display-mode',{standalone:true}],['navigator.standalone',{iosStandalone:true}]]){
 test(`standalone (${label}) with file sharing hands one named, typed file to the share sheet`,async()=>{
  const {log,opts}=setup({...mode,canShare:d=>d.files.length===1,share:async()=>{}});
  assert.equal(await saveFile(NAME,blob(),opts),'shared');
  assert.equal(log.shared.length,1);
  assert.deepEqual(Object.keys(log.shared[0]),['files']);
  const [file]=log.shared[0].files;
  assert.equal(log.shared[0].files.length,1);
  assert.equal(file.name,NAME);
  assert.equal(file.type,'text/calendar;charset=utf-8');
  assert.equal(await file.text(),BODY);
  assert.deepEqual(log.clicked,[]);
 });
}

test('cancelling the share sheet downloads nothing and raises no error',async()=>{
 const {log,opts}=setup({standalone:true,canShare:()=>true,share:fail('AbortError')});
 assert.equal(await saveFile(NAME,blob(),opts),'cancelled');
 assert.deepEqual(log.clicked,[]);
});

test('any other share failure falls back to the link',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const {log,opts}=setup({standalone:true,canShare:()=>true,share:fail('NotAllowedError')});
 assert.equal(await saveFile(NAME,blob(),opts),'link');
 assert.deepEqual(log.clicked,LINK);
});

test('standalone without file sharing uses the link',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 for(const mode of [{},{canShare:()=>false,share:async()=>{}}]){
  const {log,opts}=setup({standalone:true,...mode});
  assert.equal(await saveFile(NAME,blob(),opts),'link');
  assert.deepEqual(log.clicked,LINK);
  assert.equal(log.shared.length,0);
 }
});

test('only saveFile.js creates a download link or object URL in src/',()=>{
 const src=new URL('../src/',import.meta.url);
 const offenders=fs.readdirSync(src,{recursive:true})
  .filter(f=>/\.(jsx?|mjs|tsx?)$/.test(f)&&f!=='saveFile.js')
  .filter(f=>/createObjectURL|revokeObjectURL|\.download\s*=(?!=)|<a\b[^>]*\sdownload\b/.test(fs.readFileSync(new URL(f,src),'utf8')));
 assert.deepEqual(offenders,[],'save files through saveFile() in src/saveFile.js');
});
