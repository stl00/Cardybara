import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {cardProducts,cardPresentation} from '../src/productCatalog.js';
const read=p=>readFileSync(new URL(`../${p}`,import.meta.url));
const overrides=JSON.parse(read('src/data/card-product-overrides.json'));
const sources=JSON.parse(read('public/card-art-sources.json')),notes=read('public/ASSET-SOURCES.md').toString();
// Hosts each issuer publishes its product pages and card images on. Art from any other host is not issuer art.
const issuerHosts={
 'Amex US':{page:['www.americanexpress.com'],image:['icm.aexp-static.com']},
 'Amex HK':{page:['www.americanexpress.com'],image:['icm.aexp-static.com']},
 'Amex CA':{page:['www.americanexpress.com'],image:['icm.aexp-static.com']},
 'Amex UK':{page:['www.americanexpress.com'],image:['icm.aexp-static.com']},
 'Citi US':{page:['www.citi.com'],image:['aemapi.citi.com']},
 'Capital One':{page:['www.capitalone.com'],image:['ecm.capitalone.com']},
 // Discover is part of Capital One; its own page serves card art from Capital One's content host.
 'Discover':{page:['www.discover.com'],image:['ecm.capitalone.com']},
 'U.S. Bank':{page:['www.usbank.com'],image:['www.usbank.com']},
 'Wells Fargo':{page:['creditcards.wellsfargo.com'],image:['creditcards.wellsfargo.com']},
 'BOA':{page:['www.bankofamerica.com'],image:['www.bankofamerica.com']},
 'HSBC HK':{page:['www.hsbc.com.hk'],image:['www.hsbc.com.hk']},
 'HSBC US':{page:['www.us.hsbc.com'],image:['www.us.hsbc.com']},
 'SC HK':{page:['www.sc.com'],image:['www.sc.com']},
 'Citi HK':{page:['www.citibank.com.hk'],image:['www.citibank.com.hk']},
 'Bilt':{page:['www.bilt.com'],image:['img.bilt.com']},
 'TD':{page:['www.td.com'],image:['www.td.com']},
};
const magic={png:[0x89,0x50,0x4e,0x47],jpg:[0xff,0xd8,0xff]};
const host=u=>new URL(u).host;
const sourced=cardProducts.filter(p=>p.art?.pageUrl);
test('art with a recorded page comes from that issuer, with a date, terms and a local file',()=>{
 assert.ok(sourced.length>0);
 for(const p of sourced){const a=p.art,hosts=issuerHosts[p.bank];
  assert.ok(hosts,`${p.id}: no issuer hosts recorded for ${p.bank}`);
  assert.equal(a.verification,'issuer-asset',p.id);
  assert.ok(hosts.page.includes(host(a.pageUrl)),`${p.id}: page ${a.pageUrl}`);
  assert.ok(hosts.image.includes(host(a.sourceUrl)),`${p.id}: image ${a.sourceUrl}`);
  assert.match(a.checkedAt,/^\d{4}-\d{2}-\d{2}$/,p.id);
  assert.ok(['requires-permission','unverified'].includes(a.terms),p.id);
  assert.ok(a.foundIn,p.id);
  // A catalogue rebuild applies only the overrides, so sourced art must be there too.
  assert.deepEqual(overrides.find(o=>o.id===p.id)?.art,a,`${p.id}: card-product-overrides.json`);
  assert.equal(sources[a.file],a.sourceUrl,`${p.id}: card-art-sources.json`);
  assert.ok(notes.split('\n').some(l=>l.includes(`assets/${a.file} `)&&l.includes(a.pageUrl)&&l.includes(a.sourceUrl)),`${p.id}: ASSET-SOURCES.md row`);
  const [stem,ext]=a.file.split('.');assert.equal(stem,`catalog-${createHash('sha256').update(a.sourceUrl).digest('hex').slice(0,16)}`,`${p.id}: file name`);assert.ok(magic[ext],`${p.id}: ${ext}`);
  const file=new URL(`../public/assets/${a.file}`,import.meta.url);assert.ok(existsSync(file),p.id);
  assert.deepEqual([...readFileSync(file).subarray(0,magic[ext].length)],magic[ext],`${p.id}: ${ext} bytes`);
 }
});
test('no product borrows another product\'s sourced art',()=>{
 const files=sourced.map(p=>p.art.file),images=sourced.map(p=>p.art.sourceUrl);
 assert.equal(new Set(files).size,files.length);assert.equal(new Set(images).size,images.length);
});
// #907: a Citi card read by the connection resolves to its own product's issuer art; products whose public page has no single card image keep the placeholder.
test('Citi US cards resolve to their own sourced art',()=>{
 for(const [name,id] of [['Citi Strata Card','citi-us-citi-strata-card'],['Citi / AAdvantage Globe Card','citi-us-citi-aadvantage-globe-card'],['AAdvantage MileUp Card','citi-us-aadvantage-mileup-card'],['Costco Anywhere Visa Card by Citi','citi-us-costco-anywhere-visa-card-by-citi'],['Citi Simplicity Card','citi-us-citi-simplicity-card']]){
  const p=cardPresentation({bank:'Citi US',region:'US',name});
  assert.equal(p.match.product?.id,id,name);assert.equal(p.art?.file,cardProducts.find(x=>x.id===id).art.file,name);assert.equal(p.art.verification,'issuer-asset',name);
 }
});
test('Citi US products with no usable public card image keep the placeholder',()=>{
 for(const id of ['citi-us-my-best-buy-credit-cards','citi-us-macys-credit-cards','citi-us-bloomingdales-credit-cards','citi-us-wayfair-credit-cards','citi-us-pro-xtra-credit-card','citi-us-tsc-credit-cards','citi-us-dillards-credit-cards','citi-us-goodyear-credit-card'])
  assert.ok(!cardProducts.find(p=>p.id===id).art,id);
});
