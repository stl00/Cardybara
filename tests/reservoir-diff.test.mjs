import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
// scripts/reservoir-diff.py on a synthetic reservoir and synthetic rules: nothing from the owner's machine is read.
const root=new URL('../',import.meta.url).pathname;
const sha=s=>createHash('sha256').update(s).digest('hex');
const rule=(id,over={})=>({id:`rule.synth.${id}`,revision:1,revisionId:`rule.synth.${id}@1`,supersedes:null,status:'published',kind:'benefit',productIds:['synth'],category:'credit',original:{title:id.replace(/-/g,' ')},terms:{},...over});
const rules=[
 rule('fee-primary',{kind:'fee',category:'fee',terms:{amount:95,currency:'USD',period:'annual-fee',cardholderRole:'primary'}}),
 rule('fee-additional',{kind:'fee',category:'fee',terms:{amount:50,currency:'USD',period:'annual-fee',cardholderRole:'additional'}}),
 rule('uber-cash',{terms:{category:'credit',amount:10,currency:'USD',period:'calendar-month'}}),
 rule('streaming',{terms:{category:'credit',amount:20,currency:'USD',period:'calendar-month'}}),
 rule('dining',{terms:{category:'credit',amount:100,currency:'USD',period:'calendar-year'}}),
 rule('gift-store',{terms:{category:'credit',amount:25,currency:'USD',period:'calendar-year'}}),
 rule('gift-shop',{terms:{category:'credit',amount:25,currency:'USD',period:'calendar-year'}}),
 rule('priority-pass',{category:'lounge',terms:{category:'lounge',period:'ongoing',partner:'Priority Pass'}}),
 // The old revision says 999; the current one says 75. Only the current counts.
 rule('hotel-credit',{revision:1,revisionId:'hc@1',terms:{category:'credit',amount:999,currency:'USD',period:'calendar-year'}}),
 rule('hotel-credit',{revision:2,revisionId:'hc@2',supersedes:'hc@1',terms:{category:'credit',amount:75,currency:'USD',period:'calendar-year'}}),
 rule('travel-credit',{status:'withdrawn',terms:{category:'credit',amount:300,currency:'USD',period:'calendar-year'}}),
];
const long='This sentence is long. '+'word '.repeat(80)+'. ';
function fixture(){
 const res=mkdtempSync(join(tmpdir(),'reservoir-diff-')),dir='raw/synth/2026-12-01';
 mkdirSync(join(res,'cards'));mkdirSync(join(res,dir),{recursive:true});
 const page=['Annual fee: $95. Additional card fee: $60.','Uber Cash of $120 a year, paid as $10 each month.','Streaming credit of $20 each month.','Dining credit of $400 every year.','Gift credit of $30 each year.','Priority Pass lounge access is included.','Hotel credit of $75 each year.','Spa credit of $40 each year.','Travel credit of $300 each year.','Welcome offer of $200 until January 5, 2020.',long].join('\n')+'\n';
 writeFileSync(join(res,dir,'ok.txt'),page);
 const src=(status,file='ok.txt')=>({url:'https://issuer.example/card',fetchedAt:'2026-12-01T10:00:00Z',rawDir:dir,textFile:file,sha256:sha(page),status});
 const b=(title,amount,period,verbatim,extra={})=>({title,kind:'credit',amount,currency:'USD',period,enrollment:'unknown',verbatim,source:0,...extra});
 const rec={id:'synth',bank:'Synth',region:'US',name:'Synthetic Card',extractedAt:'2026-12-01',sources:[src('ok'),src('thin','missing.txt')],
  fees:[{label:'Annual fee',amount:95,currency:'USD',verbatim:'Annual fee: $95.',source:0},{label:'Additional card annual fee',amount:60,currency:'USD',verbatim:'Additional card fee: $60.',source:0}],
  earning:[],gaps:[],
  benefits:[
   b('Uber Cash',120,'monthly','Uber Cash of $120 a year, paid as $10 each month.'),
   b('Streaming credit',20,'monthly','Streaming credit of $20 each month.'),
   b('Dining credit',400,'calendar-year','Dining credit of $400 every year.'),
   b('Gift credit',30,'calendar-year','Gift credit of $30 each year.'),
   b('Spa credit',40,'calendar-year','Spa credit of $40 each year.'),
   b('Hotel credit',75,'calendar-year','Hotel credit of $75 each year.'),
   b('Travel credit',300,'calendar-year','Travel credit of $300 each year.'),
   b('Cleaning credit',15,'unknown','Cleaning credit of $15.'),
   b('Unreadable credit',30,'monthly','Unreadable credit of $30.',{source:1}),
   b('Long text credit',200,'calendar-year',long+'Long text credit of $200 each year.',{source:0}),
   b('Welcome offer',200,'one-time','Welcome offer of $200 until January 5, 2020.',{kind:'promo'}),
   {title:'Priority Pass lounge',kind:'lounge',amount:null,currency:null,period:'ongoing',enrollment:'unknown',verbatim:'Priority Pass lounge access is included.',source:0},
   {title:'Centurion lounge',kind:'lounge',amount:null,currency:null,period:'ongoing',enrollment:'unknown',verbatim:'Priority Pass lounge access is included.',source:0}]};
 writeFileSync(join(res,'cards/synth.json'),JSON.stringify(rec));
 const rulesFile=join(res,'rules.json');writeFileSync(rulesFile,JSON.stringify(rules));
 return {res,rulesFile};
}
function run(){
 const {res,rulesFile}=fixture(),out=join(res,'out.json'),before=readFileSync(rulesFile,'utf8'),repoRules=readFileSync(join(root,'src/data/knowledge/rules.json'),'utf8');
 const md=execFileSync('python3',[join(root,'scripts/reservoir-diff.py'),'--reservoir',res,'--rules',rulesFile,'--out',out,'--today','2026-12-29'],{encoding:'utf8'});
 assert.equal(readFileSync(rulesFile,'utf8'),before);assert.equal(readFileSync(join(root,'src/data/knowledge/rules.json'),'utf8'),repoRules);
 const items=JSON.parse(readFileSync(out,'utf8')).items;
 return {md,items,find:t=>items.find(i=>i.title===t)};
}
test('each outcome is reported with both values',()=>{
 const {find,md}=run();
 assert.equal(find('Annual fee').outcome,'same');
 const extra=find('Additional card annual fee');assert.equal(extra.outcome,'differs');assert.equal(extra.rule.amount,50);assert.equal(extra.reservoir.amount,60);
 assert.equal(find('Dining credit').outcome,'differs');
 assert.equal(find('Spa credit').outcome,'missing');
 assert.equal(find('Gift credit').outcome,'unclear','two candidate rules, neither matches');
 assert.equal(find('Cleaning credit').outcome,'unclear','no period');
 assert.equal(find('Priority Pass lounge').outcome,'same');
 assert.equal(find('Centurion lounge').outcome,'missing');
 assert.match(md,/\| Synth \|/);
});
test('a monthly credit stated as a yearly total is the same as the per-period rule',()=>{
 const {find}=run();
 assert.equal(find('Uber Cash').outcome,'same');assert.equal(find('Uber Cash').ruleId,'rule.synth.uber-cash');
 assert.equal(find('Streaming credit').outcome,'same','the per-period amount also matches');
});
test('superseded and withdrawn rules are ignored; an expired promo is not missing',()=>{
 const {find,items}=run();
 assert.equal(find('Hotel credit').outcome,'same');assert.equal(find('Hotel credit').rule.amount,75);
 assert.equal(find('Travel credit').outcome,'missing','a withdrawn rule does not hold it');
 assert.equal(find('Welcome offer'),undefined);assert.ok(!items.some(i=>i.outcome==='missing'&&i.title==='Welcome offer'));
});
test('a page that was not readable is unclear, never guessed',()=>{
 const {find}=run();
 const row=find('Unreadable credit');assert.equal(row.outcome,'unclear');assert.equal(row.quote,null);assert.match(row.reason,/not readable/);
});
test('no quote exceeds 22 words or 300 characters, each has a rawRef, and rules.json is unchanged',()=>{
 const {items,find}=run();
 assert.ok(find('Long text credit').quote,'long text still yields a short quote');
 for(const i of items){
  if(i.quote){assert.ok(i.quote.length<=300,i.title);assert.ok(i.quote.split(/\s+/).length<=22,i.title);}
  if(i.outcome!=='unclear'||i.rawRef)assert.match(i.rawRef.sha256,/^[0-9a-f]{64}$/,i.title);
 }
});
