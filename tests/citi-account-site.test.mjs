import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const json=p=>JSON.parse(readFileSync(new URL(p,import.meta.url),'utf8'));
const products=json('../src/data/card-products.json').products;
const overrides=json('../src/data/card-product-overrides.json');
const withSite=products.filter(p=>'accountSite' in p);

test('accountSite only on Citi US products, with a plain host, a citi.com source, a date and a short quote (#918)',()=>{
 assert.ok(withSite.length>0);
 for(const p of withSite){
  const s=p.accountSite;
  assert.equal(p.bank,'Citi US',`${p.id} is not a Citi US product`);
  assert.deepEqual(Object.keys(s).sort(),['checkedAt','host','quote','sourceUrl']);
  assert.match(s.host,/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/,`${p.id} host`);
  const u=new URL(s.sourceUrl);
  assert.equal(u.protocol,'https:');
  assert.match(u.hostname,/^(www\.)?citi\.com$/,`${p.id} source must be citi.com`);
  assert.match(s.checkedAt,/^\d{4}-\d{2}-\d{2}$/);
  assert.ok(s.quote.trim()&&s.quote.split(/\s+/).length<15,`${p.id} quote length`);
 }
});

test('overrides carry the same accountSite as the catalogue and only for Citi US ids',()=>{
 const byId=new Map(products.map(p=>[p.id,p]));
 for(const o of overrides.filter(o=>'accountSite' in o)){
  assert.deepEqual(byId.get(o.id)?.accountSite,o.accountSite,o.id);
 }
});

test('The Home Depot Consumer card records the retail services sign-on host',()=>{
 const p=products.find(p=>p.id==='citi-us-the-home-depot-consumer-credit-card');
 assert.equal(p.accountSite.host,'citiretailservices.citibankonline.com');
 assert.equal(p.accountSite.sourceUrl,'https://www.citi.com/credit-cards/citi-home-depot-consumer-credit-card');
});
