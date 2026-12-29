import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {bankAppLinks,bankLink,noAppLink,opensBankApp} from '../src/bankAppLinks.js';
import {MANUAL_BANKS} from '../src/manualBanks.js';

const snap=h=>JSON.parse(fs.readFileSync(new URL(`./fixtures/aasa/${h}.json`,import.meta.url),'utf8'));
// Apple pattern: * any run, ? one character.
const glob=(pat,s)=>new RegExp('^'+pat.replace(/[.+^${}()|[\]\\]/g,'\\$&').replace(/\*/g,'.*').replace(/\?/g,'.')+'$').test(s);
// First matching entry wins; an `exclude` match means the link does not open the app.
function opensApp(details,u){
 const path=u.pathname,params=u.searchParams;
 for(const d of details){
  if(d.paths?.some(p=>glob(p,path)))return true;
  for(const c of d.components||[]){
   if(c['/']&&!glob(c['/'],path))continue;
   if(c['?']&&!Object.entries(c['?']).every(([k,v])=>[].concat(v).some(x=>params.has(k)&&glob(x,params.get(k)))))continue;
   if(c['#'])continue;
   return !c.exclude;
  }
 }
 return false;
}
const urlsFor={Chase:'https://secure.chase.com/web/auth/?treatment=chase','Citi US':'https://www.citi.com/'};

for(const [bank,{url,aasa}] of Object.entries(bankAppLinks)){
 test(`${bank} app link matches its AASA snapshot`,()=>{
  const u=new URL(url);
  assert.equal(u.protocol,'https:');
  assert.equal(u.host,aasa,'link host is the AASA host');
  const details=snap(aasa).applinks.details;
  assert.ok(opensApp(details,u),`${url} is not listed in ${aasa} AASA`);
 });
}
test('matcher rejects a path the snapshot does not list',()=>{
 assert.equal(opensApp(snap('secure.chase.com').applinks.details,new URL('https://secure.chase.com/web/auth/dashboard')),false);
 assert.equal(opensApp(snap('www.citi.com').applinks.details,new URL('https://www.citi.com/login')),false);
});
test('touch devices get the app link, others and unlisted banks keep the website',()=>{
 assert.equal(bankLink('Chase',urlsFor,true),bankAppLinks.Chase.url);
 assert.equal(bankLink('Chase',urlsFor,false),urlsFor.Chase);
 assert.equal(bankLink('BOA',{BOA:'https://www.bankofamerica.com/'},true),'https://www.bankofamerica.com/');
 // The button label follows the link: app wording only when the link can open the app (owner, 2026-12-01).
 assert.equal(opensBankApp('Chase',true),true);assert.equal(opensBankApp('Citi US',true),true);
 assert.equal(opensBankApp('Chase',false),false);assert.equal(opensBankApp('BOA',true),false);
});
test('every manual bank has an app link or a reason, and only manual banks carry a reason (#758)',()=>{
 for(const bank of Object.keys(MANUAL_BANKS))assert.ok(bankAppLinks[bank]||noAppLink[bank]?.length>0,`${bank} has neither an app link nor a reason`);
 for(const bank of Object.keys(noAppLink)){
  assert.ok(MANUAL_BANKS[bank],`${bank} is not a manual bank`);
  assert.ok(!bankAppLinks[bank],`${bank} has both an app link and a reason`);
 }
});
test('manual bank website links are https on the bank domain, not the bare home page (#758)',()=>{
 const domains={'Capital One':'capitalone.com',Discover:'discover.com','U.S. Bank':'usbank.com','Wells Fargo':'wellsfargo.com',Bilt:'bilt.com',Barclays:'barclaycardus.com','HSBC US':'us.hsbc.com','BOC HK':'bochk.com',CNCBI:'cncbinternational.com','Hang Seng':'hangseng.com',Mox:'mox.com','Citi HK':'citibank.com.hk','Amex UK':'americanexpress.com',TD:'td.com'};
 for(const [bank,{url}] of Object.entries(MANUAL_BANKS)){
  const u=new URL(url);
  assert.equal(u.protocol,'https:');
  assert.ok(u.hostname===domains[bank]||u.hostname.endsWith('.'+domains[bank]),`${bank} link ${url} is off its domain`);
  assert.ok(!(u.hostname===`www.${domains[bank]}`&&u.pathname==='/'),`${bank} still points at the home page`);
 }
});
test('banks without an app link list no sign-in path in their snapshots (#758)',()=>{
 assert.deepEqual(snap('www.capitalone.com').applinks.details.flatMap(d=>d.paths||[]),['/cars']);
 assert.ok(snap('www.discover.com').applinks.details.every(d=>d.paths.length===0));
 assert.equal(opensApp(snap('www.usbank.com').applinks.details,new URL('https://www.usbank.com/')),false);
 assert.equal(opensApp(snap('www.usbank.com').applinks.details,new URL('https://www.usbank.com/index.html')),false);
});
test('new app links fall back to the website on desktop (#758)',()=>{
 const web=Object.fromEntries(Object.entries(MANUAL_BANKS).map(([b,p])=>[b,p.url]));
 for(const bank of ['Wells Fargo','Bilt','Barclays']){
  assert.equal(bankLink(bank,web,true),bankAppLinks[bank].url);
  assert.equal(bankLink(bank,web,false),MANUAL_BANKS[bank].url);
 }
 assert.equal(bankLink('Discover',web,true),MANUAL_BANKS.Discover.url);
});
