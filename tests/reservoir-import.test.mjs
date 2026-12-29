import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync,writeFileSync,mkdirSync,mkdtempSync,cpSync,rmSync,existsSync,chmodSync} from 'node:fs';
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
// A PNG header is all the scripts read of an image; the pixels do not matter here.
const png=(w,h)=>{const b=Buffer.alloc(40);b.set([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]);b.writeUInt32BE(13,8);b.write('IHDR',12);b.writeUInt32BE(w,16);b.writeUInt32BE(h,20);return b;};
const artFile=url=>`catalog-${sha(url).slice(0,16)}.png`;
// #1241: a discovered card joins the catalogue only when the issuer's own page lists it and issuer art is on file.
test('a discovered card is added as issuer-listed only with a listing quote on the saved page and issuer art',()=>{
 const {res,id:other}=reservoir(),copy=mkdtempSync(join(tmpdir(),'repo-'));rmSync(join(res,`cards/${other}.json`));
 for(const d of ['docs','scripts'])cpSync(join(root,d),join(copy,d),{recursive:true});
 cpSync(join(root,'src/data'),join(copy,'src/data'),{recursive:true});mkdirSync(join(copy,'public/assets'),{recursive:true});
 for(const f of ['card-art-sources.json','ASSET-SOURCES.md'])cpSync(join(root,'public',f),join(copy,'public',f));
 writeFileSync(join(copy,'src/data/card-art-hosts.json'),JSON.stringify({X:{page:['issuer.example'],image:['issuer.example']}}));
 const id='synthetic-new-card',page='Our cards: Synthetic New Card. Annual fee: $120.\n',dir2=`raw/${id}/2026-12-01`,sourceUrl='https://issuer.example/img/new.png';
 mkdirSync(join(res,dir2),{recursive:true});writeFileSync(join(res,dir2,'p.txt'),page);
 const file=`catalog-${createHash('sha256').update(sourceUrl).digest('hex').slice(0,16)}.png`;writeFileSync(join(copy,'public/assets',file),png(480,304));
 const art={file,sourceUrl,pageUrl:'https://issuer.example/cards',foundIn:'card list',terms:'unverified',checkedAt:'2026-12-01'};
 const rec={id,bank:'X',region:'US',name:'Synthetic New Card',origin:'discovered',extractedAt:'2026-12-01',
  sources:[{url:'https://issuer.example/cards',fetchedAt:'2026-12-01T10:00:00Z',rawDir:dir2,textFile:'p.txt',sha256:sha(page),status:'ok'}],
  fees:[{label:'Annual fee',amount:120,currency:'USD',verbatim:'Annual fee: $120.',source:0}],earning:[],benefits:[],gaps:[],
  listing:{source:0,quote:'Our cards: Synthetic New Card.'},art};
 const write=r=>writeFileSync(join(res,`cards/${id}.json`),JSON.stringify(r));
 const run=(...a)=>execFileSync('python3',[join(copy,'scripts/import-reservoir.py'),'--reservoir',res,'--out',join(res,'new.json'),'--dry-run',...a],{encoding:'utf8'});
 const bad=[['no listing',{...rec,listing:undefined}],['quote not on the page',{...rec,listing:{source:0,quote:'Some other card.'}}],['no art',{...rec,art:undefined}],['art file missing',{...rec,art:{...art,file:'catalog-0000000000000000.png'}}],['art name not from its url',{...rec,art:{...art,sourceUrl:'https://issuer.example/other.png'}}],
  ['art page on another host',{...rec,art:{...art,pageUrl:'https://blog.example/cards'}}],['listing page on another host',{...rec,sources:[{...rec.sources[0],url:'https://blog.example/cards'}]}],['an issuer with no recorded hosts',{...rec,bank:'Y'}]];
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

// #1427: the whole weekly run on a copy of the repo. Citi HK is a real issuer in the host list; the card, pages and image are synthetic, and `curl` is a stand-in.
function weekly(t){
 const res=mkdtempSync(join(tmpdir(),'reservoir-')),copy=mkdtempSync(join(tmpdir(),'repo-')),bin=mkdtempSync(join(tmpdir(),'bin-'));
 t.after(()=>[res,copy,bin].forEach(d=>rmSync(d,{recursive:true,force:true})));
 // Never copy a developer's own wallet (public/data.json).
 for(const d of ['docs','scripts','src','public','package.json'])cpSync(join(root,d),join(copy,d),{recursive:true,filter:f=>f!==join(root,'public/data.json')});
 mkdirSync(join(copy,'tests'));for(const t of ['card-art-sources','card-art-required'])cpSync(join(root,`tests/${t}.test.mjs`),join(copy,`tests/${t}.test.mjs`));
 mkdirSync(join(res,'cards'));
 // Answers from <bin>/web/<sha of the address>, logs each request, and says 403 for anything else.
 mkdirSync(join(bin,'web'));
 writeFileSync(join(bin,'curl'),`#!/usr/bin/env python3
import sys,hashlib,pathlib
here=pathlib.Path(__file__).parent;url=sys.argv[-1]
open(here/'log','a').write(' '.join(sys.argv[1:]).replace('\\n','')+'\\n')
f=here/'web'/hashlib.sha256(url.encode()).hexdigest()
sys.stdout.buffer.write(f.read_bytes()+b'\\n200' if f.exists() else b'no\\n403')
`);chmodSync(join(bin,'curl'),0o755);
 const env={...process.env,PATH:`${bin}:${process.env.PATH}`};delete env.NODE_TEST_CONTEXT;
 const host='https://www.citibank.com.hk';
 return {res,copy,host,
  serve:(url,bytes)=>writeFileSync(join(bin,'web',sha(url)),bytes),
  requests:()=>existsSync(join(bin,'log'))?readFileSync(join(bin,'log'),'utf8').trim().split('\n'):[],
  card(id,name,html,{url=`${host}/cards/${id}.html`,bank='Citi HK',manifest}={}){
   const dir=`raw/${id}/2026-12-01`,text=html.replace(/<[^>]+>/g,'\n');mkdirSync(join(res,dir),{recursive:true});
   writeFileSync(join(res,dir,'p.html'),html);writeFileSync(join(res,dir,'p.txt'),text);
   if(manifest)writeFileSync(join(res,dir,'manifest.json'),JSON.stringify([{url,textFile:'p.txt',...manifest}]));
   writeFileSync(join(res,`cards/${id}.json`),JSON.stringify({id,bank,region:'HK',name,origin:'discovered',extractedAt:'2026-12-01',
    sources:[{url:`${host}/cards/fees.pdf`,status:'thin',textFile:null},{url,fetchedAt:'2026-12-01T10:00:00Z',rawDir:dir,textFile:'p.txt',sha256:sha(html),status:'ok'}],
    fees:[{label:'Annual fee',amount:120,currency:'HKD',verbatim:'Annual fee: HK$120.',source:1}],earning:[],benefits:[],gaps:[]}));
  },
  record:id=>JSON.parse(readFileSync(join(res,`cards/${id}.json`),'utf8')),
  art:(...a)=>execFileSync('python3',[join(copy,'scripts/reservoir_art.py'),'--reservoir',res,'--date','2026-12-22',...a],{encoding:'utf8',env}),
  importer:(...a)=>execFileSync('python3',[join(copy,'scripts/import-reservoir.py'),'--reservoir',res,'--date','2026-12-22',...a],{encoding:'utf8',env}),
  check:t=>execFileSync('node',[join(copy,`tests/${t}.test.mjs`)],{encoding:'utf8',env}),
  data:f=>JSON.parse(readFileSync(join(copy,f),'utf8')),
 };
}
const page=(name,imgs)=>`<html><head><title>${name} | Synthetic offers</title></head><body><p>${name}</p><p>Annual fee: HK$120.</p>${imgs}</body></html>`;
test('one weekly run takes a discovered card with a listing and issuer art from the reservoir to the catalogue, and one without art stays out',t=>{
 const w=weekly(t),id='citi-hk-hk-synthetic-orchard-card',image=`${w.host}/cards/img/orchard%20face.png`,wide=`${w.host}/cards/img/orchard-wide.png`;
 w.card(id,'Citi Synthetic Orchard Card',page('Citi Synthetic Orchard Card','<img src="img/logo.png" alt="Citi"><img src="img/orchard-wide.png" alt="Citi Synthetic Orchard Mastercard"><img src="img/orchard face.png" alt="Citi Synthetic Orchard Credit Card">'));
 w.card('citi-hk-hk-synthetic-plain-card','Citi Synthetic Plain Card',page('Citi Synthetic Plain Card','<img src="img/card_face.png" alt="">'));
 w.serve(image,png(480,304));w.serve(wide,png(1600,500));
 const said=w.art();
 assert.match(said,new RegExp(`${id}: listing and art recorded`));
 assert.match(said,/synthetic-plain-card: no image on the saved pages is named like the card; look at these.*card_face\.png/);
 const rec=w.record(id);
 assert.deepEqual(rec.listing,{source:1,quote:'Citi Synthetic Orchard Card | Synthetic offers'});
 assert.deepEqual([rec.art.file,rec.art.sourceUrl,rec.art.pageUrl,rec.art.terms],[artFile(image),image,`${w.host}/cards/${id}.html`,'unverified']);
 assert.ok(w.requests().every(r=>r.includes('--proto =https')&&!/ -\w*L|--location/.test(r)),'https only, no redirect followed');
 assert.equal(w.record('citi-hk-hk-synthetic-plain-card').art,undefined);
 const out=w.importer();
 assert.match(out,/1 cards to import, 1 skipped/);assert.match(out,/skipped citi-hk-hk-synthetic-plain-card: .*no usable issuer card art/);
 for(const f of ['src/data/card-products.json','src/data/card-product-overrides.json']){const d=w.data(f);assert.equal((d.products||d).find(p=>p.id===id)?.art.file,artFile(image),f);}
 assert.equal(w.data('public/card-art-sources.json')[artFile(image)],image);
 // The repo's own art tests accept the result, rows, overrides and hosts included.
 for(const name of ['card-art-sources','card-art-required'])w.check(name);
 // A later week adds to the same table.
 const next='citi-hk-hk-synthetic-meadow-card',second=`${w.host}/cards/img/meadow.png`;
 w.card(next,'Citi Synthetic Meadow Card',page('Citi Synthetic Meadow Card','<img src="img/meadow.png" title="Citi Synthetic Meadow Card">'));w.serve(second,png(304,480));
 w.art();w.importer();w.check('card-art-sources');
 const notes=readFileSync(join(w.copy,'public/ASSET-SOURCES.md'),'utf8'),lines=notes.split('\n');
 assert.equal(notes.split('added by the reservoir import').length,2,'one section');
 assert.equal(lines.findIndex(l=>l.includes(artFile(second))),lines.findIndex(l=>l.includes(artFile(image)))+1);
 assert.ok(notes.indexOf(artFile(second))<notes.indexOf('# Merchant and programme marks'));
});
test('the art step guesses nothing: a wrong host, a borrowed image, a refusal or an ambiguous page leaves the card without art',t=>{
 const w=weekly(t),n=s=>`citi-hk-hk-synthetic-${s}`,name=s=>`Citi Synthetic ${s[0].toUpperCase()+s.slice(1)} Card`,img=(s,src)=>page(name(s),`<img src="${src}" alt="${name(s)}">`);
 const borrowed=Object.values(w.data('public/card-art-sources.json')).find(u=>u.startsWith(w.host));
 w.card(n('cdn'),name('cdn'),img('cdn','https://cdn.example/a.png'));
 w.card(n('lookalike'),name('lookalike'),img('lookalike','https://www.citibank.com.hk@cdn.example/a.png'));
 w.card(n('borrowed'),name('borrowed'),img('borrowed',borrowed));
 w.card(n('refused'),name('refused'),img('refused','r.png'));
 w.card(n('html'),name('html'),img('html','h.png'));w.serve(`${w.host}/cards/h.png`,'<html>');
 w.card(n('two'),name('two'),img('two','t1.png')+img('two','t2.png'));for(const t of ['t1','t2'])w.serve(`${w.host}/cards/${t}.png`,png(480,304));
 w.card(n('sibling'),name('sibling'),page('All cards',`<p>${name('sibling')} Platinum</p><img src="s.png" alt="${name('sibling')} Platinum">`));w.serve(`${w.host}/cards/s.png`,png(480,304));
 w.card(n('blog'),name('blog'),img('blog','b.png'),{url:'https://blog.example/card.html'});
 w.card(n('moved'),name('moved'),img('moved','m.png'),{manifest:{finalUrl:'charset=utf-8 https://elsewhere.example/'}});
 w.card(n('nobank'),name('nobank'),img('nobank','n.png'),{bank:'Unlisted Bank'});
 const said=Object.fromEntries(w.art().trim().split('\n').map(l=>[l.slice(n('').length,l.indexOf(':')),l]));
 const why={cdn:/image host is not in/,lookalike:/image host is not in/,borrowed:/already uses this image/,refused:/HTTP 403/,html:/not a PNG or JPEG/,two:/2 different images/,sibling:/no saved issuer page is titled.*no image/,blog:/no readable HTML page/,moved:/no readable HTML page/,nobank:/no hosts recorded/};
 for(const [k,re] of Object.entries(why)){assert.match(said[k]||'',re,k);assert.equal(w.record(n(k)).art,undefined,k);}
 assert.ok(!w.requests().some(r=>r.includes('.example')||r.endsWith(borrowed)),'no request leaves the issuer hosts');
 // A person settles an ambiguous page, with an image that is on it.
 assert.match(w.art(n('two'),'--image',`${w.host}/cards/other.png`),/picked image is not on a saved page/);
 assert.match(w.art(n('two'),'--image',`${w.host}/cards/t2.png`),/listing and art recorded/);
 assert.equal(w.record(n('two')).art.file,artFile(`${w.host}/cards/t2.png`));
 // The image waiting in the reservoir must still be the one that was downloaded.
 writeFileSync(join(w.res,'art',artFile(`${w.host}/cards/t2.png`)),png(500,316));
 assert.match(w.importer('--dry-run'),/skipped citi-hk-hk-synthetic-two: .*no usable issuer card art/);
});
