import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync,writeFileSync,mkdirSync,mkdtempSync,cpSync,rmSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
const root=new URL('../',import.meta.url).pathname;
const dir=join(root,'docs/knowledge/card-batches');
const rules=JSON.parse(readFileSync(join(root,'src/data/knowledge/rules.json'),'utf8'));
const products=JSON.parse(readFileSync(join(root,'src/data/card-products.json'),'utf8')).products;
const classified=Object.keys(JSON.parse(readFileSync(join(root,'src/data/earning-categories.json'),'utf8')).spendCategories)[0];
const quotes=item=>[item.quote,...(item.original?.quotes||[])].filter(Boolean);
const imported=readdirSync(dir).filter(n=>n.startsWith('batch-')).map(n=>JSON.parse(readFileSync(join(dir,n),'utf8'))).filter(b=>b.source==='reservoir');
test('every imported item has a source url, a rawRef and a short quote',()=>{
 for(const b of imported)for(const c of b.cards){
  assert.ok(c.url&&c.rawRef?.sha256,c.id);
  const items=[c.fee,c.additionalFee,...(c.earning||[]),...(c.credits||[])].filter(Boolean);
  assert.ok(items.length,c.id);
  for(const i of items){
   assert.match(i.rawRef?.sha256||'',/^[0-9a-f]{64}$/,`${c.id}: rawRef`);assert.ok(i.rawRef.url&&i.rawRef.fetchedAt&&i.rawRef.file,c.id);
   for(const q of quotes(i)){assert.ok(q.length<=300,`${c.id}: quote over 300 characters`);assert.ok(q.split(/\s+/).length<=22,c.id);}
  }
  assert.ok(products.find(p=>p.id===c.id)?.art,`${c.id}: a card with no issuer art is not added (#1355)`);
 }
});
test('rules written from an import carry the rawRef and no long text',()=>{
 const ids=new Set(imported.flatMap(b=>b.cards.map(c=>c.id)));
 const rows=rules.filter(r=>ids.has(r.productIds[0])&&r.kind!=='transfer-relationship');
 assert.ok(rows.length||!ids.size);
 for(const r of rows){assert.ok(r.evidence.rawRef?.sha256,r.id);assert.ok(r.content.sourceText.length<=300,r.id);}
});
// The importer itself, on a synthetic reservoir: nothing from the owner's machine is read.
const sha=s=>createHash('sha256').update(s).digest('hex');
function reservoir(){
 const res=mkdtempSync(join(tmpdir(),'reservoir-')),id='synthetic-card';
 const page='Annual fee: $95. Earn 3 points per $1 on dining. '.repeat(1)+'A very long paragraph. '.repeat(80)+'Statement credit of $50 each calendar year at partner shops.\n';
 mkdirSync(join(res,'cards'));mkdirSync(join(res,`raw/${id}/2026-12-01`),{recursive:true});
 writeFileSync(join(res,`raw/${id}/2026-12-01/p.txt`),page);
 const src={url:'https://issuer.example/card',fetchedAt:'2026-12-01T10:00:00Z',rawDir:`raw/${id}/2026-12-01`,textFile:'p.txt',sha256:sha(page),status:'ok'};
 const long='Annual fee: $95. '+'Whole fine print paragraph. '.repeat(60);
 writeFileSync(join(res,`cards/${id}.json`),JSON.stringify({id,bank:'X',region:'US',name:'Synthetic',origin:'catalogue',extractedAt:'2026-12-01',sources:[src],
  fees:[{label:'Annual fee',amount:95,currency:'USD',verbatim:'Annual fee: $95.',source:0}],
  earning:[{label:classified,rate:3,unit:'points-per-USD',cap:null,verbatim:'Earn 3 points per $1 on dining.',source:0},{label:'Unclassified label',rate:9,unit:'points-per-USD',verbatim:'Earn 9.',source:0}],
  benefits:[{title:'Shop credit',kind:'credit',amount:50,currency:'USD',period:'calendar-year',enrollment:'unknown',categoryHint:'shopping',verbatim:long+'Statement credit of $50 each calendar year at partner shops.',source:0},{title:'Unknown cycle',kind:'credit',amount:10,currency:'USD',period:'unknown',verbatim:'$10 credit.',source:0}],gaps:[]}));
 return {res,id};
}
test('the importer keeps short quotes with rawRef, skips what it cannot quote, and records state',()=>{
 const {res,id}=reservoir(),out=join(res,'batch.json');
 // Work on a copy of the repo data so the run does not touch the repo; the product is added there.
 const copy=mkdtempSync(join(tmpdir(),'repo-'));cpSync(join(root,'docs'),join(copy,'docs'),{recursive:true});cpSync(join(root,'src/data'),join(copy,'src/data'),{recursive:true});cpSync(join(root,'scripts'),join(copy,'scripts'),{recursive:true});
 const file=join(copy,'src/data/card-products.json'),cat=JSON.parse(readFileSync(file,'utf8'));
 cat.products.push({id,bank:'X',region:'US',name:'Synthetic',aliases:['Synthetic'],currencies:[],rewardPrograms:[],art:'synthetic.png'});writeFileSync(file,JSON.stringify(cat));
 const importer=(...a)=>execFileSync('python3',[join(copy,'scripts/import-reservoir.py'),'--reservoir',res,'--out',out,...a],{encoding:'utf8'});
 assert.match(importer('--dry-run'),/1 cards to import/);
 assert.throws(()=>readFileSync(out),'dry run writes nothing');
 assert.throws(()=>readFileSync(join(res,'import-state.json')),'dry run records no state');
 assert.match(importer('--date','2026-12-22'),/1 cards to import/);
 const batch=JSON.parse(readFileSync(out,'utf8')),card=batch.cards.find(c=>c.id===id);
 assert.equal(card.fee.amount,95);assert.equal(card.earning.length,1,'a category nobody classified is skipped, not guessed');assert.ok(card.unknown.some(u=>u.en.includes('Unclassified label')));
 assert.equal(card.credits.length,1,'a credit with an unknown period is not imported');
 assert.ok(card.unknown.some(u=>u.en.includes('Unknown cycle')&&u.en.includes('issuer.example')),'an unknown period names the page read');
 for(const i of [card.fee,...card.earning,...card.credits]){assert.ok(i.quote.length<=300&&i.quote.split(/\s+/).length<=22);assert.ok(i.rawRef.sha256);}
 assert.equal(JSON.parse(readFileSync(join(res,'import-state.json'),'utf8')).imported[id],'2026-12-01');
 assert.match(importer('--dry-run'),/0 cards to import/,'a record already imported is not picked again');
});
// #1241: a discovered card joins the catalogue only when the issuer's own page lists it and issuer art is on file.
test('a discovered card is added as issuer-listed only with a listing quote on the saved page and issuer art',()=>{
 const {res,id:other}=reservoir(),copy=mkdtempSync(join(tmpdir(),'repo-'));rmSync(join(res,`cards/${other}.json`));
 for(const d of ['docs','scripts'])cpSync(join(root,d),join(copy,d),{recursive:true});
 cpSync(join(root,'src/data'),join(copy,'src/data'),{recursive:true});mkdirSync(join(copy,'public/assets'),{recursive:true});
 const id='synthetic-new-card',page='Our cards: Synthetic New Card. Annual fee: $120.\n',dir2=`raw/${id}/2026-12-01`,sourceUrl='https://issuer.example/img/new.png';
 mkdirSync(join(res,dir2),{recursive:true});writeFileSync(join(res,dir2,'p.txt'),page);
 const file=`catalog-${createHash('sha256').update(sourceUrl).digest('hex').slice(0,16)}.png`;writeFileSync(join(copy,'public/assets',file),'png');
 const art={file,sourceUrl,pageUrl:'https://issuer.example/cards',foundIn:'card list',terms:'unverified',checkedAt:'2026-12-01'};
 const rec={id,bank:'X',region:'US',name:'Synthetic New Card',origin:'discovered',extractedAt:'2026-12-01',
  sources:[{url:'https://issuer.example/cards',fetchedAt:'2026-12-01T10:00:00Z',rawDir:dir2,textFile:'p.txt',sha256:sha(page),status:'ok'}],
  fees:[{label:'Annual fee',amount:120,currency:'USD',verbatim:'Annual fee: $120.',source:0}],earning:[],benefits:[],gaps:[],
  listing:{source:0,quote:'Our cards: Synthetic New Card.'},art};
 const write=r=>writeFileSync(join(res,`cards/${id}.json`),JSON.stringify(r));
 const run=(...a)=>execFileSync('python3',[join(copy,'scripts/import-reservoir.py'),'--reservoir',res,'--out',join(res,'new.json'),'--dry-run',...a],{encoding:'utf8'});
 const bad=[['no listing',{...rec,listing:undefined}],['quote not on the page',{...rec,listing:{source:0,quote:'Some other card.'}}],['no art',{...rec,art:undefined}],['art file missing',{...rec,art:{...art,file:'catalog-0000000000000000.png'}}],['art name not from its url',{...rec,art:{...art,sourceUrl:'https://issuer.example/other.png'}}]];
 for(const [why,r] of bad){write(r);assert.match(run(),new RegExp(`0 cards to import, 1 skipped[\\s\\S]*skipped ${id}: not in the catalogue`),why);}
 write(rec);assert.match(run(),/1 cards to import, 0 skipped/);
 // Real run: the catalogue and its overrides both gain the product, issuer-listed, with the art record.
 execFileSync('python3',[join(copy,'scripts/import-reservoir.py'),'--reservoir',res,'--out',join(res,'new.json'),'--date','2026-12-22'],{encoding:'utf8'});
 for(const f of ['card-products.json','card-product-overrides.json']){
  const data=JSON.parse(readFileSync(join(copy,'src/data',f),'utf8')),p=(data.products||data).find(x=>x.id===id);
  assert.equal(p.verification,'issuer-listed',f);assert.equal(p.art.file,file,f);assert.equal(p.art.verification,'issuer-asset',f);assert.equal(p.sourceUrl,'https://issuer.example/cards',f);
 }
 assert.equal(JSON.parse(readFileSync(join(res,'new.json'),'utf8')).cards[0].fee.amount,120);
});
