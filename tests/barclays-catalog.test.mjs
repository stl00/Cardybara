import test from 'node:test';
import assert from 'node:assert/strict';
import {cardProducts,matchCardProduct} from '../src/productCatalog.js';
import {queryKnowledge,ruleRevisions} from '../src/knowledge.js';
import {spawnSync} from 'node:child_process';
import {cpSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const barclays=cardProducts.filter(p=>p.bank==='Barclays');
const match=name=>matchCardProduct({bank:'Barclays',region:'US',name});
const rules=productId=>queryKnowledge({productId,asOf:'2026-12-03'}).rules;
const find=(slug,key)=>rules(`barclays-us-${slug}`).find(r=>r.id===`rule.barclays-us-${slug}.${key}`);

test('every Barclays name and alias matches only its own product',()=>{
 assert.equal(barclays.length,39);
 for(const p of barclays)for(const name of [p.name,...p.aliases]){const m=match(name);assert.equal(m.status,'matched',name);assert.equal(m.product.id,p.id,name);}
});

// Synthetic names in the shapes Plaid uses: issuer prefix, registered marks, network words dropped.
test('synthetic Plaid names match the Barclays product',()=>{
 for(const [name,slug] of [
  ['Barclays JetBlue Plus Card','jetblue-plus-card'],['JetBlue Plus Mastercard','jetblue-plus-card'],['JETBLUE CARD','jetblue-card'],['Barclays JetBlue Business Card','jetblue-business-card'],
  ['Wyndham Rewards Earner® Plus Card','wyndham-rewards-earner-plus-card'],['Barclaycard Wyndham Rewards Earner','wyndham-rewards-earner-card'],
  ['AAdvantage® Aviator® Red World Elite Mastercard®','aadvantage-aviator-red-world-elite-mastercard'],['Barclays View','view-mastercard'],['Hawaiian Airlines® World Elite Mastercard','hawaiian-airlines-world-elite-mastercard'],
  ['Barclays GM Business Mastercard','gm-business-mastercard'],['Old Navy Encore Mastercard','old-navy-encore-mastercard'],
 ])assert.equal(match(name).product?.id,`barclays-us-${slug==='view-mastercard'?'barclays-view-mastercard':slug}`,name);
});

test('a name that fits several Barclays cards or none is not picked',()=>{
 for(const name of ['AAdvantage Aviator Mastercard','Emirates Skywards World Elite Mastercard','Visa Signature'])assert.notEqual(match(name).status,'matched',name);
 assert.notEqual(matchCardProduct({bank:'Chase',region:'US',name:'JetBlue Plus Card'}).status,'matched');
});

test('published fees and rates are kept; what the pages did not state stays unknown',()=>{
 assert.equal(find('jetblue-premier-card','fee-primary').terms.amount,499);assert.equal(find('jetblue-premier-card','fee-additional').terms.amount,150);
 assert.equal(find('jetblue-premier-card','travel-credit').terms.amount,300);assert.equal(find('wyndham-rewards-earner-plus-card','fee-primary').terms.amount,95,'the standard fee, not the intro year');
 assert.equal(find('rci-elite-rewards-world-mastercard','vacation-credit').terms.spendThreshold,10000);
 assert.equal(find('barclays-view-mastercard','fee-primary'),undefined);
 const earner=rules('barclays-us-wyndham-rewards-earner-card').filter(r=>r.kind==='earning-rate').map(r=>r.terms.multiplier).sort();
 assert.deepEqual(earner,[1,5],'the page contradicts itself on dining and grocery stores');
 assert.equal(find('gm-rewards-mastercard','foreign-transaction-fee').terms.rate,3);
 assert.equal(find('gap-encore-mastercard','foreign-transaction-fee'),undefined,'not stated is not zero');
 for(const p of barclays.filter(p=>!rules(p.id).length))assert.equal(p.verification,'issuer-listed',p.id);
 assert.equal(barclays.filter(p=>!rules(p.id).length).length,8,'cards known by name only carry no facts');
});

// #743: a Barclays card known by name only needs a dated reason (what was looked for, what was found).
const selection=JSON.parse(readFileSync(new URL('../docs/knowledge/card-batches/selection.json',import.meta.url),'utf8'));
const reasonFor=(products,cards)=>products.filter(p=>!rules(p.id).length).filter(p=>!/^#\d+（\d{4}-\d{2}-\d{2} 查）：.{40,}/.test(cards.find(c=>c.id===p.id)?.skip||'')).map(p=>p.id);
test('every name-only Barclays card has quoted facts or a dated reason',()=>{
 assert.deepEqual(reasonFor(barclays,selection.cards),[]);
 for(const slug of ['holland-america-line-rewards-visa-card','princess-cruises-rewards-visa-card','priceline-vip-rewards-visa-card']){
  assert.equal(find(slug,'fee-primary').terms.amount,0,slug);assert.ok(find(slug,'fee-primary').content.sourceText,slug);
 }
 assert.equal(find('priceline-vip-rewards-visa-card','global-entry').terms.spendThreshold,10000);
 assert.equal(find('hawaiian-airlines-world-elite-mastercard','fee-primary'),undefined,'a template placeholder is not a fee');
});

test('the name-only guard fails without a reason or with an undated one',()=>{
 const p=barclays.find(p=>p.id==='barclays-us-frontier-airlines-business-mastercard');
 assert.deepEqual(reasonFor([p],[]),[p.id]);
 assert.deepEqual(reasonFor([p],[{id:p.id,skip:'no page found'}]),[p.id]);
});

// #742: a written batch can be re-checked against saved page text without writing anything.
test('the --pages re-check of batch 22 and its foreign fees fails on a missing quote and writes nothing',()=>{
 const root=fileURLToPath(new URL('..',import.meta.url)),dir=mkdtempSync(join(tmpdir(),'cardybara-742-'));
 try{
  for(const path of ['scripts','src/data','src/i18n','docs/knowledge','public/ASSET-SOURCES.md'])cpSync(join(root,path),join(dir,path),{recursive:true});
  mkdirSync(join(dir,'stub'));writeFileSync(join(dir,'stub/opencc.py'),'class OpenCC:\n    def __init__(self, *a):\n        pass\n\n    def convert(self, text):\n        return text\n');
  const batch=JSON.parse(readFileSync(join(dir,'docs/knowledge/card-batches/batch-22.json'),'utf8')),pages=join(dir,'pages');mkdirSync(pages);
  // Synthetic page text: each card's own quotes and its shipped foreign-fee wording, nothing taken from a real page.
  const fee=pid=>rules(pid).find(r=>r.id===`rule.${pid}.foreign-transaction-fee`)?.content.sourceText;
  const quotes=c=>[c.fee?.quote,c.additionalFee?.quote,c.transfer?.quote,...(c.earning||[]).flatMap(r=>[r.quote,r.rewardCurrency?.quote]),...(c.credits||[]).flatMap(r=>[r.quote,...(r.original?.quotes||[])]),fee(c.id)].filter(Boolean);
  for(const c of batch.cards)writeFileSync(join(pages,`${c.page}.txt`),quotes(c).join('\n'));
  const before=readFileSync(join(dir,'src/data/knowledge/rules.json'),'utf8');
  const run=script=>spawnSync('python3',[script,...(script.includes('batch')?['docs/knowledge/card-batches/batch-22.json']:[]),'--pages',pages],{cwd:dir,env:{...process.env,PYTHONPATH:join(dir,'stub')},encoding:'utf8'});
  const cards='scripts/curate-card-batch.py',fees='scripts/curate-barclays-2026-11-27.py';
  for(const script of [cards,fees]){const ok=run(script);assert.equal(ok.status,0,ok.stderr);assert.match(ok.stdout,/nothing written/);}
  const page=join(pages,'barclays-us-gm-rewards-mastercard.txt');
  writeFileSync(page,readFileSync(page,'utf8').replace('7x points','9x points').replace('Foreign transaction fee: 3%.',''));
  const bad=run(cards);assert.notEqual(bad.status,0);assert.match(bad.stderr,/barclays-us-gm-rewards-mastercard: 7x points on every \$1/);
  const badFee=run(fees);assert.notEqual(badFee.status,0);assert.match(badFee.stderr,/barclays-us-gm-rewards-mastercard: Foreign transaction fee: 3%/);
  assert.equal(readFileSync(join(dir,'src/data/knowledge/rules.json'),'utf8'),before,'a check writes nothing');
 }finally{rmSync(dir,{recursive:true,force:true});}
});

// #742: the 2026-12-04 re-read of the raw page text corrected two quotes by revision; the batch, the fee script and the shown rule must agree.
test('the shown Barclays batch-22 rules quote the batch as re-read on 2026-12-04',()=>{
 const find=(slug,key)=>queryKnowledge({productId:`barclays-us-${slug}`,asOf:'2026-12-04'}).rules.find(r=>r.id===`rule.barclays-us-${slug}.${key}`);
 const batch=JSON.parse(readFileSync(new URL('../docs/knowledge/card-batches/batch-22.json',import.meta.url),'utf8'));
 for(const c of batch.cards){
  const want={'fee-primary':c.fee?.quote,'fee-additional':c.additionalFee?.quote,...Object.fromEntries((c.earning||[]).map((r,i)=>[`earning-${i}`,r.quote])),...Object.fromEntries((c.credits||[]).map(r=>[r.key,r.quote]))};
  for(const [key,quote] of Object.entries(want))if(quote)assert.equal(find(c.id.slice('barclays-us-'.length),key)?.content.sourceText,quote,`${c.id}.${key}`);
 }
 const meal=find('wyndham-rewards-earner-premier-card','meal-delivery'),entry=find('wyndham-rewards-earner-premier-card','global-entry'),fee=find('jetblue-business-card','foreign-transaction-fee');
 for(const r of [meal,fee]){const rev2=ruleRevisions(r.id).find(x=>x.revision===2);assert.equal(r.revision,r===meal?5:3,r.id);/* meal-delivery gained #1245 facet, quote-restore and #1248 valueBasis revisions on top of the re-read */assert.equal(r.evidence.checkedAt,'2026-12-04',r.id);assert.ok(rev2.supersedes.endsWith('@2026-11-27.1'),r.id);}
 // The page heading writes "TSA Precheck"; that quote was right and keeps revision 1.
 assert.equal(entry.revision,3);/* +1: #1248 valueBasis */assert.equal(entry.content.sourceText,'Up to $120: Statement Credit after applying for TSA Precheck or Global Entry');
 assert.doesNotMatch(meal.content.sourceText,/\.$/);
 assert.equal(fee.content.sourceText,'No foreign transaction fees on international purchases');assert.equal(fee.terms.rate,0);
 assert.match(readFileSync(new URL('../scripts/curate-barclays-2026-11-27.py',import.meta.url),'utf8'),/FEES\['jetblue-business-card'\] = \(0, 'No foreign transaction fees on international purchases'\)/);
});
