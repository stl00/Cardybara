// List-everything eval (#1529): on wallets of 20+ cards, does a find_benefits result name every card that has the benefit?
// Recall@12 cannot see this: one card can fill all twelve places. Offline and deterministic: no model, no network, no key.
import {readFile} from 'node:fs/promises';
import {runWalletTool} from '../../src/walletAgent.js';
import {searchBenefitKnowledge} from '../../src/benefitSearch.js';
import {cardProducts} from '../../src/productCatalog.js';
export const CARD_COVERAGE_MIN=0.95;
const loadSet=async()=>JSON.parse(await readFile(new URL('./listall.json',import.meta.url),'utf8'));
const mean=list=>list.reduce((a,b)=>a+b,0)/list.length;
/** The cards a result names, as "name|region": full rules, the catalogue, and the possibly related list. */
export function cardsNamed(result){
 const named=[...(result.rules||[]).flatMap(r=>r.cards.map(c=>[c.name,c.region])),...[result.catalogue,result.possiblyRelated].flatMap(x=>x?.cards||[]).map(c=>[c.card,c.region])];
 return new Set(named.map(x=>x.join('|')));
}
export async function runListEverything(set){
 set??=await loadSet();
 const rows=[];
 for(const q of set.questions){
  const aliases=set.wallets[q.wallet],cards=Object.entries(aliases).map(([alias,productId])=>{const p=cardProducts.find(x=>x.id===productId);if(!p)throw Error('unknown product '+productId);return {id:'list-'+alias,productId,name:p.name,bank:p.bank,region:p.region,currency:{US:'USD',CA:'CAD',HK:'HKD'}[p.region]};});
  const key=alias=>{const c=cards.find(x=>x.id==='list-'+alias);if(!c)throw Error(`${q.id}: ${alias} is not in ${q.wallet}`);return c.name+'|'+c.region;};
  for(const args of q.calls){
   const result=runWalletTool({id:q.id,type:'function',function:{name:'find_benefits',arguments:JSON.stringify(args)}},{cards,events:[],day:set.asOf,language:q.lang==='en'?'en-US':'zh-CN'});
   const named=cardsNamed(result),missed=q.cards.filter(a=>!named.has(key(a)));
   // What the twelve best rules alone would name: the result before the catalogue.
   const top=new Set(searchBenefitKnowledge(args.query,cards,set.asOf,args).rules.flatMap(r=>r.productIds)),before=q.cards.filter(a=>top.has(aliases[a]));
   rows.push({id:q.id,args,cards:q.cards.length,coverage:(q.cards.length-missed.length)/q.cards.length,topTwelve:before.length/q.cards.length,missed,extraCards:named.size-(q.cards.length-missed.length),wallet:cards.length,named:named.size,level:result.catalogue?.level||'full',chars:JSON.stringify(result).length});
  }
 }
 return {dataset:set.dataset,asOf:set.asOf,questions:set.questions.length,calls:rows.length,cardCoverage:mean(rows.map(r=>r.coverage)),topTwelveCoverage:mean(rows.map(r=>r.topTwelve)),complete:rows.filter(r=>!r.missed.length).length,rows};
}
if(process.argv[1]===new URL(import.meta.url).pathname){
 const r=await runListEverything();
 for(const x of r.rows)console.log(`${(100*x.coverage).toFixed(0).padStart(4)}% (top 12: ${(100*x.topTwelve).toFixed(0)}%) ${x.id} ${JSON.stringify(x.args)} ${x.level} +${x.extraCards} ${x.chars} chars${x.missed.length?' MISSED '+x.missed.join(' '):''}`);
 console.log(`card coverage ${(100*r.cardCoverage).toFixed(1)}% over ${r.calls} calls (${r.complete} complete); the twelve best rules alone: ${(100*r.topTwelveCoverage).toFixed(1)}%`);
}
