import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
// scripts/check-reservoir.py on a synthetic reservoir: nothing from the owner's machine is read.
const root=new URL('../',import.meta.url).pathname;
const sha=b=>createHash('sha256').update(b).digest('hex');
const SECRET='Zephyr quartz moonlight clause 7';
const pageA=`Annual fee is $95.\n${SECRET} applies each year.\nShared line appears on both pages.\nLine one\nbroken across lines.\n`;
const pageB='Other page.\nUnique to page B: orchid statement credit.\nShared line appears on both pages.\n';
function make(records){
 const res=mkdtempSync(join(tmpdir(),'reservoir-check-')),dir='raw/synth/2026-12-01';
 mkdirSync(join(res,'cards'));mkdirSync(join(res,dir),{recursive:true});
 const files={a:pageA,b:pageB};
 for(const [k,t] of Object.entries(files)){writeFileSync(join(res,dir,k+'.txt'),t);writeFileSync(join(res,dir,k+'.html'),'<p>'+t+'</p>');}
 const src=(k,over={})=>({url:'https://issuer.example/'+k,fetchedAt:'2026-12-01T10:00:00Z',rawDir:dir,textFile:k+'.txt',sha256:sha('<p>'+files[k]+'</p>'),status:'ok',...over});
 for(const [id,mk] of Object.entries(records)) writeFileSync(join(res,'cards',id+'.json'),JSON.stringify(mk(src),null,2)+'\n');
 return res;
}
const ben=(over)=>({title:'Credit',kind:'credit',amount:10,currency:'USD',period:'monthly',enrollment:'not-required',verbatim:'Annual fee is $95.',source:0,...over});
const rec=(id,benefits,extra={})=>src=>({id,bank:'Synth',region:'US',name:id,sources:[src('a'),src('b')],fees:[],earning:[],benefits,transferPartners:[],gaps:[],...extra});
const run=(res,...args)=>spawnSync('python3',[join(root,'scripts/check-reservoir.py'),'--reservoir',res,...args],{encoding:'utf8'});

test('a clean record exits 0 with no findings', () => {
 const res=make({clean:rec('clean',[ben({}),ben({verbatim:'Unique to page B: orchid statement credit.',source:1})])});
 const r=run(res);assert.equal(r.status,0,r.stdout);assert.match(r.stdout,/findings: 0/);
});

test('each finding kind is reported and exits 1', () => {
 const res=make({bad:rec('bad',[
  ben({verbatim:''}),
  ben({source:undefined}),
  ben({verbatim:'Unique to page B: orchid statement credit.',source:0}),
  ben({verbatim:'Line one broken across lines.'}),
  ben({verbatim:'This text is on no page.'}),
  ben({kind:'weird',period:'sometimes',enrollment:'maybe',amount:0}),
  ben({kind:'credit',period:'unknown',title:'Orchid'}),
  ben({kind:'credit',period:'unknown',title:'Cedar'}),
 ],{gaps:['Cedar: period not stated on the page']})});
 const r=run(res);assert.equal(r.status,1);
 for(const line of ['bad benefits[0] no-verbatim','bad benefits[1] no-source','bad benefits[2] wrong-source','bad benefits[3] whitespace-only','bad benefits[4] not-found','bad benefits[5] bad-kind','bad benefits[5] bad-period','bad benefits[5] bad-enrollment','bad benefits[5] benefit-amount-zero','bad benefits[6] credit-unknown-period-no-gap'])
  assert.ok(r.stdout.includes(line+'\n'),line+'\n'+r.stdout);
 assert.ok(!r.stdout.includes('benefits[7] credit-unknown'));
});

test('whitespace-only and record-level findings alone exit 0', () => {
 const res=make({ws:rec('ws',[ben({verbatim:'Line one broken across lines.'}),ben({amount:0})])});
 const r=run(res);assert.equal(r.status,0,r.stdout);assert.match(r.stdout,/whitespace-only: 1/);
});

test('a changed saved page and a missing text file are reported', () => {
 const res=make({x:src=>({id:'x',sources:[src('a',{sha256:'0'.repeat(64)}),src('b',{textFile:'gone.txt'})],fees:[],earning:[],benefits:[],transferPartners:[],gaps:[]})});
 const r=run(res);assert.equal(r.status,1);
 assert.match(r.stdout,/x sources\[0\] source-sha-mismatch/);assert.match(r.stdout,/x sources\[1\] source-text-missing/);
});

test('output never contains issuer text, and card ids select records', () => {
 const res=make({one:rec('one',[ben({verbatim:'This text is on no page.'}),ben({verbatim:SECRET})]),two:rec('two',[ben({verbatim:'Also on no page.'})])});
 const all=run(res);assert.ok(!all.stdout.includes(SECRET)&&!all.stdout.includes('no page')&&!all.stderr.includes('no page'));
 const one=run(res,'two');assert.match(one.stdout,/records: 1/);assert.ok(!one.stdout.includes('one benefits'));
 assert.equal(run(res,'nope').status,2);
});

test('--fix-source: one page is fixed, an ambiguous text is left alone, and only source changes', () => {
 const res=make({f:rec('f',[
  ben({verbatim:'Unique to page B: orchid statement credit.',source:0}),
  ben({verbatim:'Unique to page B: orchid statement credit.',source:undefined}),
  ben({verbatim:'Shared line appears on both pages.',source:undefined}),
  ben({verbatim:'This text is on no page.',source:undefined})])});
 const file=join(res,'cards/f.json'),before=JSON.parse(readFileSync(file,'utf8'));
 assert.equal(run(res).status,1);assert.deepEqual(JSON.parse(readFileSync(file,'utf8')),before,'off by default');
 const r=run(res,'--fix-source');assert.match(r.stdout,/fixed-source: 2/);
 const after=JSON.parse(readFileSync(file,'utf8'));
 assert.equal(after.benefits[0].source,1);assert.equal(after.benefits[1].source,1);
 assert.equal(after.benefits[2].source,undefined);assert.equal(after.benefits[3].source,undefined);
 after.benefits[0].source=0;delete after.benefits[1].source;assert.deepEqual(after,before,'nothing else changed');
 const again=run(res);assert.match(again.stdout,/no-source: 2/);assert.match(again.stdout,/not-found: 1/);assert.ok(!/wrong-source/.test(again.stdout));
});
