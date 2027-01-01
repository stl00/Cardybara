// #1644: the words and sums on the comparison beside an answer, rendered from real chooseCard results. Synthetic cards only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {resultOf} from '../src/chatResults.js';
import {chooseCard,PURCHASE_CATEGORIES} from '../src/cardDecision.js';
import {creditTasks} from '../src/personalBenefits.js';
import {cardProducts} from '../src/productCatalog.js';
import {namedForTools} from '../src/walletSummary.js';

const root=new URL('..',import.meta.url).pathname,day='2026-12-31';
let mod;
async function load(){
 if(mod)return mod;
 const {outputFiles:[bundle]}=await build({stdin:{contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import ChoiceCard,{purchaseText} from './src/ChoiceCard.jsx';import {Why} from './src/PurchaseChooser.jsx';import {activateLanguage} from './src/i18n-core.js';
export const card=(props,lang)=>{activateLanguage(lang);return renderToStaticMarkup(React.createElement(ChoiceCard,props));};
export const why=(props,lang)=>{activateLanguage(lang);const w=ChoiceCard(props).props.children.find(c=>c?.type===Why);return renderToStaticMarkup(Why(w.props).props.items[0].children);};
export const purchase=(p,lang)=>{activateLanguage(lang);return purchaseText(p);};`,resolveDir:root,loader:'jsx'},absWorkingDir:root,bundle:true,write:false,format:'cjs',platform:'node',jsx:'automatic',loader:{'.css':'empty','.png':'empty','.svg':'empty'},logLevel:'silent',external:['react','react-dom','react-dom/server']});
 const module={exports:{}};new Function('module','exports','require',bundle.text)(module,module.exports,createRequire(new URL('../package.json',import.meta.url)));
 return mod=module.exports;
}
const text=html=>html.replace(/<[^>]+>/g,' ').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim();
const CUR={US:'USD',HK:'HKD'};
const held=pattern=>{const p=cardProducts.find(p=>pattern.test(p.name)&&(p.region==='US'||/EveryMile/.test(p.name)));assert.ok(p,String(pattern));return {id:p.id,productId:p.id,name:p.name,bank:p.bank,region:p.region,currency:CUR[p.region]};};
async function draw(cards,args,{events=[],lang='en-US',titled=false}={}){
 const m=await load(),named=namedForTools(cards),raw=chooseCard({currency:cards[0].currency,...args},{cards:named,events,day}),result=resultOf('choose_card',raw);assert.ok(result);
 return {raw,result,card:text(m.card({result,cards:named,titled},lang)),why:text(m.why({result,cards:named},lang))};
}
const GOLD=/^American Express Gold Card$/,CSR=/^(?:Chase )?Sapphire Reserve$/;

test('the sum is written out only when the reward is amount times rate',async()=>{
 const plain=await draw([held(GOLD)],{category:'dining',amount:100});
 assert.match(plain.why,/US\$100\.00 at 4 points per US\$1.* is 400 points/);
 const capped=await draw([held(/Altitude Go/)],{category:'dining',amount:5000});
 assert.ok(capped.raw.rows[0].earn.capExceeded);assert.doesNotMatch(capped.why,/US\$5,000\.00 at/);assert.match(capped.why,/reward cap; the part above it earns less/);
 const csr=[held(CSR)],credit=creditTasks(csr,day).find(t=>/StubHub/.test(t.title));
 const spent=await draw(csr,{category:'entertainment',merchant:'StubHub',amount:600},{events:[{schema:1,id:'e1',key:credit.key,status:'unused',at:day+'T01:00:00.000Z',revisionId:credit.revisionId}]});
 assert.ok(spent.raw.rows[0].creditedSpendMayNotEarn,'the credited part does not earn');assert.doesNotMatch(spent.why,/US\$600\.00 at/);assert.match(spent.card,/US\$150\.00/);
});

test('miles are called miles',async()=>{
 const {raw,why}=await draw([held(/EveryMile/)],{category:'dining',amount:1000});
 assert.match(raw.rows[0].earn.unit,/mile/);assert.match(why,/ is [\d,]+ miles/);assert.doesNotMatch(why,/ is [\d,]+ points/);
});

test('a rate that needs a portal names it, and a default valuation is said beside the figure',async()=>{
 const {card}=await draw([held(CSR)],{category:'hotel',amount:500,channel:'portal',portal:'Chase Travel'},{titled:true});
 assert.match(card,/^Hotel.* · US\$500\.00 · booked through Chase Travel/);assert.equal(card.match(/booked through Chase Travel/g).length,2);
 assert.match((await draw([held(GOLD)],{category:'dining',amount:100})).card,/At the default point value/);
});

test('past a cap whose sum is unknown no percentage is claimed',async()=>{
 const {raw,card}=await draw([held(GOLD)],{category:'dining',amount:80000});
 assert.ok(raw.rows[0].earn.capExceeded);assert.equal(raw.choice.value??null,null);assert.doesNotMatch(card,/%/);
 const second=await draw([held(GOLD),held(/Freedom Unlimited/)],{category:'supermarket',amount:80000}),gold=second.result.view.others.find(o=>/Gold/.test(o.card));
 assert.ok(gold);assert.equal(gold.percent,null,'nor for another choice');assert.match(second.why,/rate above it is not recorded/);
});

test('every category has a name, in each language',async()=>{
 const m=await load();
 for(const lang of ['zh-CN','zh-TW','en-US'])for(const category of PURCHASE_CATEGORIES){const name=m.purchase({category},lang);assert.ok(name);if(lang==='en-US')assert.doesNotMatch(name,/\p{Script=Han}/u);if(category!=='other')assert.notEqual(name,m.purchase({category:'other'},lang),category);}
});
