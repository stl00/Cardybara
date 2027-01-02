// Bank reading recipes as signed, versioned data (stl00/Cardybara#1125). Every key pair here is generated at test time
// and thrown away; no real signing key exists in the repository.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PROVIDERS,allowed,guidedPage} from '../extension-next/providers.js';
import {amexCards,amexSavedOffers,boaCards,boaOverviewUrl,citiCards} from '../extension-next/card-navigation.js';
import {discoverVisibleCards} from '../extension-next/discovery.js';
import vm from 'node:vm';
import {PACKAGED_RECIPES} from '../extension-next/recipes-packaged.js';
import {RECIPE_PUBLIC_KEY} from '../extension-next/recipe-key.js';
import {allowList,payloadProblems,verifySigned,STEP_TYPES} from '../extension-next/recipe-core.js';
import {chaseCards,chaseOpenSection} from '../extension-next/chase-navigation.js';
import {createRecipes,RECIPES_STORE,RECIPES_EVERY_MS,RECIPES_PATH} from '../extension-next/recipes.js';
import {packagedRecipesSource} from '../scripts/build-recipes.mjs';
import {signRecipes} from '../scripts/sign-recipes.mjs';
import {handle,ROUTES} from '../gateway/src/gateway.js';
import {RECIPES_KEY,signedRecipes} from '../gateway/src/recipes.js';

const subtle=globalThis.crypto.subtle;
const keyPair=async()=>{const p=await subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
 const {kty,crv,x,y}=await subtle.exportKey('jwk',p.publicKey);return {pub:{kty,crv,x,y},priv:await subtle.exportKey('jwk',p.privateKey)};};
const clone=o=>structuredClone(o);
const newer=(edit=p=>p)=>{const p=clone(PACKAGED_RECIPES);p.version=PACKAGED_RECIPES.version+1;return edit(p)||p;};
// Signs without the script's checks, so a test can sign a document the connector must still reject.
const rawSign=async(payload,priv)=>{const text=typeof payload==='string'?payload:JSON.stringify(payload);
 const key=await subtle.importKey('jwk',priv,{name:'ECDSA',namedCurve:'P-256'},false,['sign']);
 const sig=new Uint8Array(await subtle.sign({name:'ECDSA',hash:'SHA-256'},key,new TextEncoder().encode(text)));
 return {schema:1,payload:text,signature:Buffer.from(sig).toString('base64url')};};
const memory=()=>{const data={};return {data,get:async k=>({[k]:data[k]}),set:async o=>{Object.assign(data,o);}};};
const serve=(doc,status=200)=>{const calls=[];const f=async(url,init)=>{calls.push({url,init});if(doc instanceof Error)throw doc;
 return new Response(doc==null?null:JSON.stringify(doc),{status:doc==null&&status===200?204:status});};f.calls=calls;return f;};
const connector=(io)=>{const providers=clone(PROVIDERS);let t=io.t??1_000_000;
 const r=createRecipes({storage:memory(),url:'https://gateway.test'+RECIPES_PATH,now:()=>t,providers,...io});
 return {r,providers,tick:ms=>{t+=ms;}};};

test('the packaged recipes are generated from recipes/recipes.json and pass their own checks',()=>{
 assert.equal(readFileSync(new URL('../extension-next/recipes-packaged.js',import.meta.url),'utf8'),packagedRecipesSource(),'run node scripts/build-recipes.mjs');
 assert.deepEqual(payloadProblems(PACKAGED_RECIPES,allowList(PACKAGED_RECIPES)),[]);
 assert.deepEqual(STEP_TYPES,['openDetailsPage','labelSet','selectorList','pathAllowList']);
 // The allow-list never exceeds what the manifest lets the connector open.
 const manifest=JSON.parse(readFileSync(new URL('../extension-next/manifest.json',import.meta.url),'utf8'));
 for(const r of Object.values(PACKAGED_RECIPES.recipes))for(const h of r.hosts)assert.ok(manifest.host_permissions.includes(`https://${h}/*`),h);
 // Every bank the connector reads has a recipe; PROVIDERS' navigation comes from it.
 assert.deepEqual(Object.keys(PACKAGED_RECIPES.recipes).sort(),Object.keys(PROVIDERS).sort());
 for(const [bank,r] of Object.entries(PACKAGED_RECIPES.recipes)){assert.deepEqual(PROVIDERS[bank].hosts,r.hosts);assert.equal(PROVIDERS[bank].url,r.entry);}
 // The no-key default: the package ships no key and so reads with these recipes only.
 assert.equal(RECIPE_PUBLIC_KEY,null);
});

test('navigation from data matches the behaviour the code had before (#1125 migration)',()=>{
 assert.ok(allowed('Amex US','https://www.americanexpress.com/en-us/account/summary'));
 assert.ok(!allowed('Amex US','https://www.americanexpress.com/zh-hk/account/summary'));
 assert.ok(allowed('Amex HK','https://global.americanexpress.com/hk/x'));
 assert.ok(allowed('Amex CA','https://www.americanexpress.com/fr-ca/x'));
 assert.ok(!allowed('Chase','https://secure.chase.com/web/auth/logout'));
 assert.ok(allowed('Chase','https://secure.chase.com/web/auth/dashboard'));
 assert.ok(!allowed('Chase','https://evil.test/'));
 const rp=PROVIDERS['SC HK'].readPage;
 for(const p of ['landing','account_overview','card_summary'])assert.ok(rp.from.test(`/hk/nfs/ibank/${p}.htm`));
 assert.ok(!rp.from.test('/hk/nfs/ibank/landingXhtm')&&!rp.from.test('/x/hk/nfs/ibank/landing.htm'));
 assert.equal(rp.url,'https://retail.sc.com/hk/nfs/ibank/card_details.htm');
 assert.equal(PROVIDERS.Chase.readPage,undefined);assert.equal(PROVIDERS.Chase.regionPath,undefined);
});

test('no public key in the package: nothing is fetched and the packaged recipes stay',async()=>{
 const fetch=serve({});const {r,providers}=connector({publicKey:null,fetch});
 assert.equal((await r.refresh()).reason,'no_key');assert.equal(fetch.calls.length,0);
 assert.equal(r.version(),PACKAGED_RECIPES.version);assert.deepEqual(providers.Chase.hosts,PROVIDERS.Chase.hosts);
});

test('a valid, newer, signed recipe is applied, kept, and applied again on the next start',async()=>{
 const {pub,priv}=await keyPair();
 const payload=newer(p=>{p.recipes['SC HK'].steps[0].url='https://retail.sc.com/hk/nfs/ibank/card_details_v2.htm';
  p.recipes['SC HK'].steps[0].fromPaths=['/hk/nfs/ibank/home.htm'];p.recipes.Chase.entry='https://secure.chase.com/web/auth/dashboard#/dashboard/summary';});
 const doc=await signRecipes(JSON.stringify(payload),priv);
 const fetch=serve(doc);const storage=memory();const {r,providers}=connector({publicKey:pub,fetch,storage});
 assert.deepEqual(await r.refresh(),{ok:true,version:payload.version});
 assert.equal(fetch.calls[0].url,'https://gateway.test/v1/connector/recipes');assert.equal(fetch.calls[0].init.credentials,'omit');
 assert.equal(providers['SC HK'].readPage.url,'https://retail.sc.com/hk/nfs/ibank/card_details_v2.htm');
 assert.ok(providers['SC HK'].readPage.from.test('/hk/nfs/ibank/home.htm')&&!providers['SC HK'].readPage.from.test('/hk/nfs/ibank/landing.htm'));
 assert.equal(providers.Chase.url,'https://secure.chase.com/web/auth/dashboard#/dashboard/summary');
 // Banks the document does not change keep their packaged recipe.
 assert.deepEqual(providers['Amex US'].hosts,PROVIDERS['Amex US'].hosts);assert.equal(String(providers['Amex US'].regionPath),String(PROVIDERS['Amex US'].regionPath));
 // A restarted service worker applies the stored document without the network.
 const again=connector({publicKey:pub,fetch:serve(new Error('offline')),storage});await again.r.ready;
 assert.equal(again.r.version(),payload.version);assert.equal(again.providers.Chase.url,'https://secure.chase.com/web/auth/dashboard#/dashboard/summary');
 // ...but not under another key: a key change falls back to the packaged recipes.
 const other=await keyPair();const third=connector({publicKey:other.pub,storage});await third.r.ready;
 assert.equal(third.r.version(),PACKAGED_RECIPES.version);assert.equal(third.providers.Chase.url,PROVIDERS.Chase.url);
});

test('tampered, wrongly signed, older, schema-invalid or allow-list-breaking documents are rejected; packaged stays',async()=>{
 const {pub,priv}=await keyPair(),stranger=await keyPair();
 const good=await signRecipes(JSON.stringify(newer()),priv);
 const tamper=d=>({...d,payload:d.payload.replace('secure.chase.com/web','secure.chase.com/wex')});
 const cases={
  tampered:[tamper(good),'signature'],
  'other key':[await signRecipes(JSON.stringify(newer()),stranger.priv),'signature'],
  'signature stripped':[{schema:1,payload:good.payload},'signature'],
  'extra field on the envelope':[{...good,code:'x'},'signature'],
  older:[await rawSign({...clone(PACKAGED_RECIPES),version:0},priv),'schema'],
  'same version':[await rawSign(clone(PACKAGED_RECIPES),priv),'not_newer'],
  'not JSON':[await rawSign('{not json',priv),'signature'],
  'unknown top-level key':[await rawSign({...newer(),script:'fetch()'},priv),'schema'],
  'version as text':[await rawSign({...newer(),version:'2'},priv),'schema'],
  'unknown recipe key':[await rawSign(newer(p=>{p.recipes.Chase.selector='.x';}),priv),'schema'],
  'regular expression in a path':[await rawSign(newer(p=>{p.recipes['Amex US'].regionPaths=['en-(us|ca)'];}),priv),'schema'],
  'new host':[await rawSign(newer(p=>{p.recipes.Chase.hosts=['secure.chase.com','evil.test'];}),priv),'schema'],
  'host of another bank':[await rawSign(newer(p=>{p.recipes.Chase.hosts=['secure.chase.com','www.citi.com'];}),priv),'schema'],
  'entry off the hosts':[await rawSign(newer(p=>{p.recipes.Chase.entry='https://evil.test/';}),priv),'schema'],
  'entry over http':[await rawSign(newer(p=>{p.recipes.Chase.entry='http://secure.chase.com/';}),priv),'schema'],
  'entry is a sign-out link':[await rawSign(newer(p=>{p.recipes.Chase.entry='https://secure.chase.com/logout';}),priv),'schema'],
  'new step type':[await rawSign(newer(p=>{p.recipes.Chase.steps=[{type:'click',selector:'#enroll'}];}),priv),'schema'],
  'step with an extra field':[await rawSign(newer(p=>{p.recipes['SC HK'].steps[0].eval='1';}),priv),'schema'],
  'step url off the hosts':[await rawSign(newer(p=>{p.recipes['SC HK'].steps[0].url='https://evil.test/x';}),priv),'schema'],
  'new bank':[await rawSign(newer(p=>{p.recipes['Wells Fargo']={hosts:['www.wellsfargo.com'],entry:'https://www.wellsfargo.com/'};}),priv),'schema'],
  'pausing an unknown bank':[await rawSign(newer(p=>{p.paused=['Nope'];}),priv),'schema'],
 };
 for(const [name,[doc,reason]] of Object.entries(cases)){
  const storage=memory();const {r,providers}=connector({publicKey:pub,fetch:serve(doc),storage});
  const result=await r.refresh();
  assert.deepEqual(result,{ok:false,reason},name);
  assert.equal(r.version(),PACKAGED_RECIPES.version,name);assert.equal(r.paused('Chase'),false,name);
  assert.deepEqual(providers.Chase.hosts,PROVIDERS.Chase.hosts,name);assert.equal(providers.Chase.url,PROVIDERS.Chase.url,name);
  assert.equal(storage.data[RECIPES_STORE].doc,undefined,name);
 }
 // An accepted version is the new floor: a later document with that version or lower is refused.
 const {r}=connector({publicKey:pub,fetch:serve(good)});assert.equal((await r.refresh()).ok,true);
 const v=JSON.parse(good.payload).version;
 const {r:r2}=connector({publicKey:pub,fetch:serve(good)});await r2.refresh();
 assert.deepEqual(await r2.refresh({force:true}),{ok:false,reason:'not_newer'});assert.equal(r2.version(),v);
});

test('Chase page data comes from the recipe and matches the values the code had before (#1142 migration)',()=>{
 const page=PROVIDERS.Chase.page;
 assert.deepEqual(page.hosts,['secure.chase.com']);
 assert.deepEqual(page.paths,{dashboard:['/web/auth/dashboard'],overviewRoute:['#/dashboard/overview'],summaryRoute:['/summary/'],offersRoute:['/merchantOffers/'],walletRoute:['/offer-wallet'],benefitsRoute:['/benefits/']});
 assert.deepEqual(page.selectors.overview,{accountButton:'[id^="accounts-name-link-button-"]',cardGroup:'#CARD_ACCOUNTS',heading:'h1,[role="heading"][aria-level="1"]',paymentNotice:'[id="title-focus-target"]'});
 assert.deepEqual(page.labels.accountIds,{buttonPrefix:'accounts-name-link-button-',fieldSuffix:'-dataItem'});
 assert.deepEqual(page.labels.fieldIds,{balance:'currentBalance',available:'availableCredit',statement:'remainingStatementBalance',statementClosing:'lastStatementBalance',minimum:'minimumPaymentDue'});
 assert.deepEqual(page.labels.clickTargets,{offersLink:'Chase Offers',benefitsMenu:'Benefits & travel',benefitsLink:'Benefits'});
 assert.deepEqual(page.labels.fieldLabels,{balance:'Current balance',available:'Available credit',statement:'Remaining statement balance',statementClosing:'Last statement balance',minimum:'Minimum payment due'});
 // The page data sets are the allow-list: a remote recipe can change their values, never add a set or a key.
 assert.deepEqual(allowList(PACKAGED_RECIPES).Chase.sets.clickTargets,{type:'labelSet',keys:['benefitsLink','benefitsMenu','offersLink']});
 // Banks whose selectors have not moved yet carry no page data.
 assert.equal(PROVIDERS['HSBC HK'].page,undefined);
});

// A synthetic Chase card summary page with one link; returns what was clicked.
const chaseSummary=linkText=>{const clicked=[];const el=(t,tag)=>({tag,getAttribute:()=>null,innerText:t,textContent:t,getClientRects:()=>[{}],click:()=>clicked.push(t)});
 const heading=el('Synthetic Card (...1234)','h1'),link=el(linkText,'a');
 globalThis.location={hostname:'secure.chase.com',pathname:'/web/auth/dashboard',hash:'#/dashboard/summary/account/CARD'};
 globalThis.getComputedStyle=()=>({visibility:'visible'});
 globalThis.document={querySelectorAll:s=>s==='*'?[]:s.startsWith('h1')?[heading]:s.startsWith('a,')?[link]:[]};
 return clicked;};

test('a signed newer recipe that changes a Chase label is applied, and the page code clicks the new label',async()=>{
 const {pub,priv}=await keyPair();
 const payload=newer(p=>{p.recipes.Chase.steps.find(s=>s.name==='clickTargets').labels.offersLink='Offers from Chase';});
 const {r,providers}=connector({publicKey:pub,fetch:serve(await signRecipes(JSON.stringify(payload),priv))});
 assert.deepEqual(await r.refresh(),{ok:true,version:payload.version});
 assert.equal(providers.Chase.page.labels.clickTargets.offersLink,'Offers from Chase');
 // The other sets stay as packaged.
 assert.deepEqual(providers.Chase.page.selectors,PROVIDERS.Chase.page.selectors);assert.deepEqual(providers.Chase.page.paths,PROVIDERS.Chase.page.paths);
 let clicked=chaseSummary('Offers from Chase');
 assert.equal(await chaseOpenSection('offers','1234',providers.Chase.page),true);assert.deepEqual(clicked,['Offers from Chase']);
 clicked=chaseSummary('Offers from Chase');
 assert.equal(await chaseOpenSection('offers','1234',PROVIDERS.Chase.page),false,'the packaged label no longer matches');assert.deepEqual(clicked,[]);
 clicked=chaseSummary('Chase Offers');
 assert.equal(await chaseOpenSection('offers','1234',PROVIDERS.Chase.page),true);assert.deepEqual(clicked,['Chase Offers']);
 // "Chase Offersmore" is not the label followed by a word boundary.
 clicked=chaseSummary('Chase Offersmore');assert.equal(await chaseOpenSection('offers','1234',PROVIDERS.Chase.page),false);
 // Without page data the page code does nothing.
 clicked=chaseSummary('Chase Offers');assert.equal(await chaseOpenSection('offers','1234',null),false);assert.deepEqual(clicked,[]);
 assert.deepEqual(await chaseCards('list',null,[{bank:'Chase',tail:'1234'}],null),[]);
 // A recipe that leaves the page data out keeps the packaged sets.
 const bare=newer(p=>{delete p.recipes.Chase.steps;});
 const second=connector({publicKey:pub,fetch:serve(await signRecipes(JSON.stringify(bare),priv))});
 assert.equal((await second.r.refresh()).ok,true);assert.deepEqual(second.providers.Chase.page,PROVIDERS.Chase.page);
});

test('Chase page data outside the vocabulary, the packaged sets or the value grammar is rejected; packaged stays',async()=>{
 const {pub,priv}=await keyPair();
 const chase=(edit)=>newer(p=>{edit(p.recipes.Chase.steps,p.recipes.Chase);});
 const set=(steps,name)=>steps.find(s=>s.name===name);
 const cases={
  'selector type outside the vocabulary':[chase(steps=>{steps.push({type:'xpathList',name:'overview',xpaths:{accountButton:'//button'}});}),'step_not_allowed'],
  'script step':[chase(steps=>{steps.push({type:'script',name:'x',code:'document.body'});}),'step_not_allowed'],
  'new selector set':[chase(steps=>{steps.push({type:'selectorList',name:'enroll',selectors:{button:'#enroll'}});}),'step_not_allowed'],
  'new key in a set':[chase(steps=>{set(steps,'clickTargets').labels.payButton='Pay card';}),'step_not_allowed'],
  'key left out of a set':[chase(steps=>{delete set(steps,'clickTargets').labels.benefitsLink;}),'step_not_allowed'],
  'set under another type':[chase(steps=>{const s=set(steps,'fieldIds');s.type='selectorList';s.selectors=s.labels;delete s.labels;}),'step_not_allowed'],
  'set given twice':[chase(steps=>{steps.push(structuredClone(set(steps,'clickTargets')));}),'schema'],
  'extra field on a set':[chase(steps=>{set(steps,'overview').eval='1';}),'schema'],
  'selector with a backslash escape':[chase(steps=>{set(steps,'overview').selectors.cardGroup='#\\43 ARD';}),'schema'],
  'selector with braces':[chase(steps=>{set(steps,'overview').selectors.cardGroup='a{}';}),'schema'],
  'selector with a single quote':[chase(steps=>{set(steps,'overview').selectors.cardGroup="[id='x']";}),'schema'],
  'label with a double quote':[chase(steps=>{set(steps,'accountIds').labels.buttonPrefix='x"],script';}),'schema'],
  'label with markup':[chase(steps=>{set(steps,'clickTargets').labels.offersLink='<img>';}),'schema'],
  'label too long':[chase(steps=>{set(steps,'clickTargets').labels.offersLink='x'.repeat(81);}),'schema'],
  'empty label':[chase(steps=>{set(steps,'clickTargets').labels.offersLink='';}),'schema'],
  'label as a list':[chase(steps=>{set(steps,'clickTargets').labels.offersLink=['Chase Offers'];}),'schema'],
  'path as a regular expression':[chase(steps=>{set(steps,'dashboard').paths=['/web/(auth|x)/dashboard'];}),'schema'],
  'path that is not a path':[chase(steps=>{set(steps,'dashboard').paths=['https://evil.test/'];}),'schema'],
  'set name that is not an identifier':[chase(steps=>{set(steps,'overview').name='__proto__';}),'schema'],
 };
 for(const [name,[payload,problem]] of Object.entries(cases)){
  assert.ok(payloadProblems(payload,allowList(PACKAGED_RECIPES)).includes(problem),name+': '+payloadProblems(payload,allowList(PACKAGED_RECIPES)));
  const storage=memory();const {r,providers}=connector({publicKey:pub,fetch:serve(await rawSign(payload,priv)),storage});
  assert.deepEqual(await r.refresh(),{ok:false,reason:'schema'},name);
  assert.equal(r.version(),PACKAGED_RECIPES.version,name);assert.deepEqual(providers.Chase.page,PROVIDERS.Chase.page,name);
  assert.equal(storage.data[RECIPES_STORE].doc,undefined,name);
 }
 // The signing script refuses the same documents before they are ever published.
 await assert.rejects(()=>signRecipes(JSON.stringify(cases['selector type outside the vocabulary'][0]),priv));
});

test('Amex page data comes from the recipe and matches the values the code had before (#1175 migration)',()=>{
 const page=PROVIDERS['Amex US'].page;
 assert.deepEqual(page.paths.sharedOverview,['/overview','/dashboard','/rewards','/benefits','/card-benefits','/offers','/activity']);
 assert.equal(page.selectors.accounts.toggle,'button[aria-label="open_title"],[role="combobox"][aria-label="Open to manage your other accounts"]');
 assert.equal(page.selectors.accounts.rows,'button[aria-label="rowLevelAriaLabel"],#simple-switcher-listbox [role="option"]');
 assert.deepEqual([page.selectors.accounts.headings,page.selectors.accounts.tileName,page.selectors.accounts.rows].join(','),'h1,h2,h3,[id^="tile-"][id$="-name"],button[aria-label="rowLevelAriaLabel"],#simple-switcher-listbox [role="option"]');
 assert.deepEqual(page.labels.billing,{statement:'statement balance',remaining:'remaining statement balance',minimum:'minimum payment due',dueOn:'your payment is due on',notRequired:'payment not required at this time',total:'total balance'});
 // The other Amex regions share the pages, so they carry the same data; only the billing labels are US ones.
 for(const bank of ['Amex HK','Amex CA']){const {billing,...labels}=page.labels;assert.deepEqual(PROVIDERS[bank].page.selectors,page.selectors,bank);assert.deepEqual(PROVIDERS[bank].page.paths,page.paths,bank);assert.deepEqual(PROVIDERS[bank].page.labels,labels,bank);}
 for(const path of ['/overview','/dashboard','/offers/enrolled','/offers/redeemed','/activity/recent'])assert.ok(guidedPage('Amex US','https://global.americanexpress.com'+path),path);
 for(const path of ['/payments','/rewards/redeem','/offers/enroll','/overviews','/account/profile'])assert.ok(!guidedPage('Amex US','https://global.americanexpress.com'+path),path);
});

// A synthetic Amex dashboard whose account switcher has the given aria-label; records what was clicked.
const amexDashboard=label=>{let open=false;const clicked=[];const el=(text,click,attrs={})=>({innerText:text,getClientRects:()=>[{}],getAttribute:k=>attrs[k]??null,click});
 const toggle=el('Synthetic Card ••••12345',()=>{open=!open;clicked.push('toggle');},{role:'combobox'}),row=el('Synthetic Other ••••67890',()=>clicked.push('row'));
 globalThis.location={hostname:'global.americanexpress.com',pathname:'/dashboard'};
 globalThis.getComputedStyle=()=>({visibility:'visible'});
 globalThis.document={documentElement:{lang:'en-US'},querySelectorAll:s=>s.includes(`[aria-label="${label}"]`)?[toggle]:s.includes('#simple-switcher-listbox')?(open?[row]:[]):[]};
 return clicked;};

test('a signed newer recipe that changes an Amex US label is applied, and the page code follows it',async()=>{
 const {pub,priv}=await keyPair();const label='Manage other accounts';
 const payload=newer(p=>{const steps=p.recipes['Amex US'].steps,accounts=steps.find(s=>s.name==='accounts').selectors;
  accounts.toggle=accounts.toggle.replace('Open to manage your other accounts',label);steps.find(s=>s.name==='billing').labels.dueOn='payment due on the date';});
 const {r,providers}=connector({publicKey:pub,fetch:serve(await signRecipes(JSON.stringify(payload),priv))});
 assert.deepEqual(await r.refresh(),{ok:true,version:payload.version});
 const page=providers['Amex US'].page;
 assert.equal(page.labels.billing.dueOn,'payment due on the date');
 amexDashboard(label);assert.deepEqual(await amexCards('list',null,[],page),['67890']);
 amexDashboard(label);assert.deepEqual(await amexCards('list',null,[],PROVIDERS['Amex US'].page),[],'the packaged label no longer matches');
 const sandbox={self:{}};vm.createContext(sandbox);vm.runInContext(readFileSync(new URL('../extension-next/reader.js',import.meta.url),'utf8'),sandbox);
 const due=(lines,data)=>sandbox.self.CardyReader.issuerDue(lines,'Amex US',{tail:'12345',currency:'USD'},'C1',data).map(i=>i.date);
 assert.deepEqual([...due(['Payment due on the date','Dec 3, 2030'],page)],['2030-12-03']);
 assert.deepEqual([...due(['Your payment is due on','Dec 3, 2030'],page)],[]);
 assert.deepEqual([...due(['Your payment is due on','Dec 3, 2030'],PROVIDERS['Amex US'].page)],['2030-12-03']);
 assert.deepEqual([...due(['Your payment is due on','Dec 3, 2030'],null)],[],'no page data, nothing read');
});

test('Amex page code does nothing without page data',async()=>{
 const clicked=amexDashboard('Open to manage your other accounts');
 assert.deepEqual(await amexCards('select','67890',[],null),[]);assert.equal(amexSavedOffers(null),false);assert.deepEqual(clicked,[]);
 assert.equal(discoverVisibleCards('Amex US',['en-US'],null).status,'no_data');
});

test('Amex page data outside the vocabulary or the packaged sets is rejected; packaged stays',async()=>{
 const {pub,priv}=await keyPair();
 const amex=edit=>newer(p=>{edit(p.recipes['Amex US'].steps);});
 const set=(steps,name)=>steps.find(s=>s.name===name);
 const cases={
  'selector type outside the vocabulary':[amex(steps=>{steps.push({type:'xpathList',name:'accounts',xpaths:{toggle:'//button'}});}),'step_not_allowed'],
  'new selector set':[amex(steps=>{steps.push({type:'selectorList',name:'enroll',selectors:{button:'#enroll'}});}),'step_not_allowed'],
  'new key in a set':[amex(steps=>{set(steps,'accounts').selectors.enroll='#enroll';}),'step_not_allowed'],
  'selector with a single quote':[amex(steps=>{set(steps,'accounts').selectors.toggle="[id='x']";}),'schema'],
  'path as a regular expression':[amex(steps=>{set(steps,'sharedOverview').paths=['/(payments)'];}),'schema'],
 };
 for(const [name,[payload,problem]] of Object.entries(cases)){
  const storage=memory();const {r,providers}=connector({publicKey:pub,fetch:serve(await rawSign(payload,priv)),storage});
  assert.ok(payloadProblems(payload,allowList(PACKAGED_RECIPES)).includes(problem),name);
  assert.deepEqual(await r.refresh(),{ok:false,reason:'schema'},name);
  assert.deepEqual(providers['Amex US'].page,PROVIDERS['Amex US'].page,name);assert.equal(storage.data[RECIPES_STORE].doc,undefined,name);
 }
});

test('no recipe opens a money or enrolment page on the shared Amex host',()=>{
 const saved=PROVIDERS['Amex US'].page;
 try{
  PROVIDERS['Amex US'].page={...saved,paths:{sharedOverview:['/payments','/transfer','/offers','/enroll']}};
  for(const path of ['/payments','/transfer','/enroll','/offers/enroll','/offers/activate'])assert.ok(!guidedPage('Amex US','https://global.americanexpress.com'+path),path);
 }finally{PROVIDERS['Amex US'].page=saved;}
});

// A synthetic Citi summary page: account details links named "Name-tail", one other account, and the page's own host and path.
const citiSummary=(hostname='online.citi.com',pathname='/US/ag/dashboard/summary')=>{const clicked=[];
 const a=(text,path)=>({innerText:text,textContent:text,href:`https://online.citi.com${path}?x=1`,getClientRects:()=>[{}],click:()=>clicked.push(text)});
 const links=[a('Wallaby Traveler-2345','/accountdetails'),a('Dingo Card-6789','/accountdetails'),a('Savings-9999','/US/ag/payments')];
 globalThis.location={hostname,pathname,origin:'https://online.citi.com',href:`https://online.citi.com${pathname}`};
 globalThis.getComputedStyle=()=>({visibility:'visible'});
 globalThis.document={documentElement:{lang:'en-US'},getElementById:()=>null,querySelectorAll:s=>s==='a[href]'?links:s.includes('accountdetails')?links.slice(0,2):[]};
 return clicked;};
const citiPageOf=p=>p.recipes['Citi US'].steps;

test('Citi US page data comes from the recipe and matches the values the code had before (#1192 migration)',()=>{
 const page=PROVIDERS['Citi US'].page;
 assert.deepEqual(page.selectors.accounts,{detailsLink:'a[href*="accountdetails"]'});
 assert.deepEqual(page.paths,{accountDetails:['/accountdetails'],summaryRoute:['/US/ag/dashboard/summary'],cardRoute:['/US/ag/dashboard/credit-card']});
 assert.deepEqual(page.labels.dashboardHost,{host:'online.citi.com'});assert.deepEqual(page.labels.cardLine,{tailSeparator:'-'});
 assert.deepEqual(page.labels.billing,{dueOn:'Payment due on',closing:'Statement closing'});
 assert.deepEqual(allowList(PACKAGED_RECIPES)['Citi US'].sets.billing,{type:'labelSet',keys:['closing','dueOn']});
});

test('a signed newer recipe that changes a Citi label is applied, and a synthetic page with the new wording parses (#1192)',async()=>{
 const {pub,priv}=await keyPair();
 const payload=newer(p=>{const steps=citiPageOf(p);steps.find(s=>s.name==='billing').labels={dueOn:'Payment due by',closing:'Statement closes'};});
 const {r,providers}=connector({publicKey:pub,fetch:serve(await signRecipes(JSON.stringify(payload),priv))});
 assert.deepEqual(await r.refresh(),{ok:true,version:payload.version});
 const page=providers['Citi US'].page;assert.equal(page.labels.billing.dueOn,'Payment due by');
 const sandbox={self:{}};vm.createContext(sandbox);vm.runInContext(readFileSync(new URL('../extension-next/reader.js',import.meta.url),'utf8'),sandbox);
 const read=(text,data)=>JSON.parse(JSON.stringify(sandbox.self.CardyReader.issuerBilling(text,'Citi US',{id:'x',tail:'2345',currency:'USD'},[],'C1',data)));
 const dates=items=>Object.fromEntries(items.filter(i=>i.date).map(i=>[i.key,i.date]));
 const wording='Wallaby Traveler Card - 2345\nCurrent Balance\n$12.34\nStatement closes Nov 25, 2030\nPayment due by Dec 19, 2030';
 assert.deepEqual(dates(read(wording,page)),{due:'2030-12-19',statementDate:'2030-11-25'});
 assert.deepEqual(dates(read(wording,PROVIDERS['Citi US'].page)),{},'the packaged wording does not match the new page');
 const old=wording.replace('Statement closes','Statement closing').replace('Payment due by','Payment due on');
 assert.deepEqual(dates(read(old,PROVIDERS['Citi US'].page)),{due:'2030-12-19',statementDate:'2030-11-25'});
 assert.deepEqual(dates(read(old,page)),{},'the new recipe no longer reads the old wording');
 // The date order (month first) and the credit-as-closing rule stay in code and still apply with the new labels.
 assert.equal(dates(read(wording.replace('Dec 19, 2030','12/03/2030').replace(/Payment due by/,'Payment Due Date\n'),page)).due,'2030-12-03');
});

test('Citi page code does nothing without page data',async()=>{
 const clicked=citiSummary();
 assert.deepEqual(await citiCards('list',null,[],null),[]);assert.deepEqual(await citiCards('select','2345',[],null),[]);assert.deepEqual(clicked,[]);
 assert.equal(discoverVisibleCards('Citi US',['en-US'],null).status,'no_data');
 const sandbox={self:{}};vm.createContext(sandbox);vm.runInContext(readFileSync(new URL('../extension-next/reader.js',import.meta.url),'utf8'),sandbox);
 const text='Wallaby Traveler Card - 2345\nCurrent Balance\n$12.34\nStatement closing Nov 25, 2030\nPayment due on Dec 19, 2030';
 assert.deepEqual(JSON.parse(JSON.stringify(sandbox.self.CardyReader.issuerBilling(text,'Citi US',{id:'x',tail:'2345',currency:'USD'},[],'C1',null))).filter(i=>i.date),[]);
 const guide=readFileSync(new URL('../extension-next/guide.js',import.meta.url),'utf8'),ctx={self:{},location:{pathname:'/US/ag/dashboard/summary'}};vm.createContext(ctx);
 vm.runInContext(guide.slice(0,guide.indexOf('(()=>{'))+';self.ready=cardyGuidePageReady;',ctx);
 const doc={body:{innerText:''},querySelectorAll:s=>s==='input[type=password]'?[]:[{innerText:'Wallaby Traveler-2345',textContent:'Wallaby Traveler-2345',getClientRects:()=>[{}]}]};
 ctx.getComputedStyle=()=>({visibility:'visible'});
 assert.equal(ctx.self.ready({bank:'Citi US',tails:[],page:null},doc),false);
 assert.equal(ctx.self.ready({bank:'Citi US',tails:[],page:PROVIDERS['Citi US'].page},doc),true);
});

test('Citi page code follows a changed route and link selector from a signed recipe (#1192)',async()=>{
 const {pub,priv}=await keyPair();
 const payload=newer(p=>{const steps=citiPageOf(p);steps.find(s=>s.name==='summaryRoute').paths=['/US/ag/dashboard/overview'];});
 const {r,providers}=connector({publicKey:pub,fetch:serve(await signRecipes(JSON.stringify(payload),priv))});
 assert.deepEqual(await r.refresh(),{ok:true,version:payload.version});
 citiSummary('online.citi.com','/US/ag/dashboard/overview');
 assert.deepEqual(await citiCards('list',null,[],providers['Citi US'].page),['2345','6789']);
 assert.deepEqual(await citiCards('list',null,[],PROVIDERS['Citi US'].page),[],'the packaged route no longer matches');
 const clicked=citiSummary();
 assert.deepEqual(await citiCards('list',null,[],PROVIDERS['Citi US'].page),['2345','6789']);
 assert.deepEqual(await citiCards('select','0001',[],PROVIDERS['Citi US'].page),[]);
 const sel=await citiCards('select','2345',[],PROVIDERS['Citi US'].page);assert.deepEqual(sel,{arriving:'https://online.citi.com/US/ag/dashboard/credit-card',tail:'2345'});
 await new Promise(r=>setTimeout(r,250));assert.deepEqual(clicked,['Wallaby Traveler-2345']);
 citiSummary('www.citi.com');assert.deepEqual(await citiCards('list',null,[],PROVIDERS['Citi US'].page),[],'another host is not the dashboard');
});

test('Citi page data outside the vocabulary or the packaged sets is rejected; packaged stays (#1192)',async()=>{
 const {pub,priv}=await keyPair();
 const citi=edit=>newer(p=>{edit(citiPageOf(p));});
 const set=(steps,name)=>steps.find(s=>s.name===name);
 const cases={
  'selector type outside the vocabulary':[citi(steps=>{steps.push({type:'xpathList',name:'accounts',xpaths:{detailsLink:'//a'}});}),'step_not_allowed'],
  'new selector set':[citi(steps=>{steps.push({type:'selectorList',name:'pay',selectors:{button:'#pay'}});}),'step_not_allowed'],
  'new key in a set':[citi(steps=>{set(steps,'accounts').selectors.pay='#pay';}),'step_not_allowed'],
  'selector with a single quote':[citi(steps=>{set(steps,'accounts').selectors.detailsLink="a[href='x']";}),'schema'],
  'selector with a brace':[citi(steps=>{set(steps,'accounts').selectors.detailsLink='a{color:red}';}),'schema'],
  'label as a regular expression-like list':[citi(steps=>{set(steps,'billing').labels.dueOn=['Payment due on'];}),'schema'],
  'label with a quote':[citi(steps=>{set(steps,'billing').labels.dueOn='Payment "due" on';}),'schema'],
  'path as a regular expression':[citi(steps=>{set(steps,'summaryRoute').paths=['/(payments)'];}),'schema'],
  'new host in the dashboard host':[citi(steps=>{set(steps,'dashboardHost').labels.origin='evil.test';}),'step_not_allowed'],
 };
 for(const [name,[payload,problem]] of Object.entries(cases)){
  const storage=memory();const {r,providers}=connector({publicKey:pub,fetch:serve(await rawSign(payload,priv)),storage});
  assert.ok(payloadProblems(payload,allowList(PACKAGED_RECIPES)).includes(problem),name);
  assert.deepEqual(await r.refresh(),{ok:false,reason:'schema'},name);
  assert.deepEqual(providers['Citi US'].page,PROVIDERS['Citi US'].page,name);assert.equal(storage.data[RECIPES_STORE].doc,undefined,name);
 }
});

test('no Citi recipe path allows a payment, transfer or settings page',()=>{
 const paths=Object.values(PROVIDERS['Citi US'].page.paths).flat();
 assert.deepEqual(paths.sort(),['/US/ag/dashboard/credit-card','/US/ag/dashboard/summary','/accountdetails']);
 for(const path of paths)assert.ok(!/pay|transfer|setting|profile|zelle|enroll|bill|wire/i.test(path),path);
 assert.ok(!/pay|transfer|setting|enroll/i.test(PROVIDERS['Citi US'].page.selectors.accounts.detailsLink));
 // The page-data paths open nothing: a payment page on a Citi host is outside the guided pages either way.
 assert.ok(!guidedPage('Citi US','https://evil.test/US/ag/dashboard/summary'));
});

test('gateway unreachable, erroring or empty: the packaged recipes stay',async()=>{
 const {pub}=await keyPair();
 for(const [fetch,reason] of [[serve(new Error('offline')),'unreachable'],[serve({error:{code:'gateway_busy'}},503),'unreachable'],[serve(null),'none'],[async()=>new Response('<html>',{status:200}),'unreachable']]){
  const {r,providers}=connector({publicKey:pub,fetch});
  assert.deepEqual(await r.refresh(),{ok:false,reason});
  assert.equal(r.version(),PACKAGED_RECIPES.version);assert.equal(providers['SC HK'].readPage.url,PROVIDERS['SC HK'].readPage.url);
 }
});

test('asks at most once a day',async()=>{
 const {pub}=await keyPair();const fetch=serve(null);const c=connector({publicKey:pub,fetch});
 await c.r.refresh();await c.r.refresh();assert.equal(fetch.calls.length,1);
 c.tick(RECIPES_EVERY_MS-1);assert.equal((await c.r.refresh()).reason,'checked_today');assert.equal(fetch.calls.length,1);
 c.tick(1);await c.r.refresh();assert.equal(fetch.calls.length,2);
});

test('the kill switch pauses a bank until a newer document lifts it',async()=>{
 const {pub,priv}=await keyPair();const storage=memory();
 const pause=await signRecipes(JSON.stringify(newer(p=>{p.paused=['Chase'];})),priv);
 const c=connector({publicKey:pub,fetch:serve(pause),storage});await c.r.refresh();
 assert.equal(c.r.paused('Chase'),true);assert.equal(c.r.paused('Amex US'),false);
 const restart=connector({publicKey:pub,storage});await restart.r.ready;assert.equal(restart.r.paused('Chase'),true);
 const lift=await signRecipes(JSON.stringify(newer(p=>{p.version+=1;})),priv);
 const c2=connector({publicKey:pub,fetch:serve(lift),storage});await c2.r.refresh({force:true});
 assert.equal(c2.r.paused('Chase'),false);
});

test('the background worker fails a paused bank closed before reading it',()=>{
 const src=readFileSync(new URL('../extension-next/background.js',import.meta.url),'utf8');
 assert.match(src,/await recipes\.ready;if\(recipes\.paused\(ctx\.bank\)\)\{await publish\(await engine\.fail\(ctx,'load_error',\{stage:'recipe',code:'reading_paused'\}\)\);return;\}\n if\(!guidedPage/);
});

test('the signing script refuses a document the connector would refuse, and never prints the key',async()=>{
 const {pub,priv}=await keyPair();
 await assert.rejects(signRecipes(JSON.stringify(PACKAGED_RECIPES),priv),/newer/);
 await assert.rejects(signRecipes(JSON.stringify(newer(p=>{p.recipes.Chase.hosts=['evil.test'];})),priv),/host_not_allowed/);
 await assert.rejects(signRecipes(JSON.stringify(newer()),{kty:'EC'}),e=>e.message==='signing key unusable');
 const doc=await signRecipes(JSON.stringify(newer()),priv);
 assert.deepEqual(await verifySigned(doc,pub),newer());assert.ok(!JSON.stringify(doc).includes(priv.d));
});

test('GET /v1/connector/recipes passes on the published document, or 204',async()=>{
 const {priv}=await keyPair();const doc=await signRecipes(JSON.stringify(newer()),priv);
 const get=async(value,headers={})=>{const env={INVITES:{get:async k=>k===RECIPES_KEY?value:null}};
  return handle(new Request('https://gateway.test'+ROUTES.connectorRecipes,{headers}),env,{log:()=>{}});};
 const r=await get(JSON.stringify(doc),{Origin:'chrome-extension://abcdefghijklmnopabcdefghijklmnop'});
 assert.equal(r.status,200);assert.deepEqual(await r.json(),doc);assert.equal(r.headers.get('Cache-Control'),'no-store');
 for(const value of [null,'','not json','[]',JSON.stringify({...doc,extra:1}),JSON.stringify({...doc,signature:'x'}),JSON.stringify({...doc,schema:2}),'x'.repeat(200000)]){
  const res=await get(value);assert.equal(res.status,204,String(value).slice(0,30));assert.equal(await res.text(),'');
 }
 const broken=await handle(new Request('https://gateway.test'+ROUTES.connectorRecipes),{INVITES:{get:async()=>{throw Error('kv down');}}},{log:()=>{}});
 assert.equal(broken.status,204);
 assert.equal(signedRecipes(JSON.stringify(doc)).payload,doc.payload);
 const post=await handle(new Request('https://gateway.test'+ROUTES.connectorRecipes,{method:'POST'}),{},{log:()=>{}});
 assert.equal(post.status,405);
});

// Citi US amount labels and no-payment wording as recipe data (#1331). Synthetic pages only.
const citiRead=(text,data)=>{
 const sandbox={self:{}};vm.createContext(sandbox);vm.runInContext(readFileSync(new URL('../extension-next/reader.js',import.meta.url),'utf8'),sandbox);
 return JSON.parse(JSON.stringify(sandbox.self.CardyReader.issuerBilling(text,'Citi US',{id:'x',tail:'2345',currency:'USD'},[],'C1',data)));
};
const citiAmounts=items=>Object.fromEntries(items.filter(i=>i.kind==='card').map(i=>[i.key,i.value]));
const citiPage='Wallaby Traveler Card - 2345\nCurrent Balance\n$1,234.56\nAvailable Credit\n$8,765.44\nCredit Limit:\n$10,000.00\nLast Statement Balance\n$321.00\nMinimum Payment Due\n$35.00';

test('Citi US amount labels and no-payment wording are packaged recipe data and give today\'s results (#1331)',()=>{
 const page=PROVIDERS['Citi US'].page;
 assert.deepEqual(Object.keys(page.labels.amounts).sort(),['available','balance','creditLimit','minimum','statement','statementShort']);
 assert.deepEqual(allowList(PACKAGED_RECIPES)['Citi US'].sets.amounts,{type:'labelSet',keys:['available','balance','creditLimit','minimum','statement','statementShort']});
 assert.deepEqual(citiAmounts(citiRead(citiPage,page)),{balance:1234.56,available:8765.44,creditLimit:10000,statement:321,minimum:35});
 const none=citiRead('Wallaby Traveler Card - 2345\nCurrent Balance\n$12.34\nYou don\u2019t have a payment due right now',page);
 assert.equal(none.find(i=>i.key==='paymentStatus')?.title,'You don\u2019t have a payment due right now');
});

test('a signed newer recipe that renames Citi amount labels and the no-payment line is applied (#1331)',async()=>{
 const {pub,priv}=await keyPair();
 const payload=newer(p=>{const steps=citiPageOf(p);
  steps.find(s=>s.name==='amounts').labels={balance:'Current Balance',available:'Available Credit',creditLimit:'Credit Limit:',statement:'Previous Statement Balance',statementShort:'Statement Balance',minimum:'Minimum Payment Due'};
  Object.assign(steps.find(s=>s.name==='noPayment').labels,{isRequired:'Nothing to pay this cycle'});});
 const {r,providers}=connector({publicKey:pub,fetch:serve(await signRecipes(JSON.stringify(payload),priv))});
 assert.deepEqual(await r.refresh(),{ok:true,version:payload.version});
 const page=providers['Citi US'].page;
 const text=citiPage.replace('Last Statement Balance','Previous Statement Balance').replace(/\nMinimum Payment Due\n\$35.00/,'')+'\nNothing to pay this cycle';
 const next=citiRead(text,page);
 assert.equal(citiAmounts(next).statement,321);
 assert.equal(next.find(i=>i.key==='paymentStatus')?.title,'Nothing to pay this cycle');
 const packaged=citiRead(text,PROVIDERS['Citi US'].page);
 assert.equal(citiAmounts(packaged).statement,undefined,'the packaged recipe does not read the new wording');
 assert.equal(packaged.find(i=>i.key==='paymentStatus'),undefined);
});

test('Citi amount label sets outside the packaged keys, non-string labels or a label used twice are rejected (#1331)',async()=>{
 const {pub,priv}=await keyPair();
 const citi=edit=>newer(p=>{edit(citiPageOf(p));});
 const set=(steps,name)=>steps.find(s=>s.name===name);
 const cases={
  'new key in amounts':[citi(steps=>{set(steps,'amounts').labels.pay='Pay now';}),'step_not_allowed'],
  'missing key in amounts':[citi(steps=>{delete set(steps,'amounts').labels.minimum;}),'step_not_allowed'],
  'new label set':[citi(steps=>{steps.push({type:'labelSet',name:'extraAmounts',labels:{balance:'Balance'}});}),'step_not_allowed'],
  'non-string label':[citi(steps=>{set(steps,'amounts').labels.balance=['Current Balance'];}),'schema'],
  'label used for two fields':[citi(steps=>{set(steps,'amounts').labels.available='current balance';}),'schema'],
  'no-payment label with a quote':[citi(steps=>{set(steps,'noPayment').labels.isDue='No "payment"';}),'schema'],
 };
 for(const [name,[payload,problem]] of Object.entries(cases)){
  const storage=memory();const {r,providers}=connector({publicKey:pub,fetch:serve(await rawSign(payload,priv)),storage});
  assert.ok(payloadProblems(payload,allowList(PACKAGED_RECIPES)).includes(problem),name);
  assert.deepEqual(await r.refresh(),{ok:false,reason:'schema'},name);
  assert.deepEqual(providers['Citi US'].page,PROVIDERS['Citi US'].page,name);
 }
});

test('Citi code gives no amount or no-payment status from a page without page data (#1331)',()=>{
 const text=citiPage+'\nNo payment is required';
 assert.deepEqual(citiRead(text,null),[]);
 const page=PROVIDERS['Citi US'].page,partial={...page,labels:{...page.labels,amounts:undefined}};
 assert.deepEqual(citiRead(text,partial),[]);
});

// BOA (#1311, Part of #1125).
const boaPageOf=p=>p.recipes.BOA.steps;
const boaSet=(p,name)=>boaPageOf(p).find(s=>s.name===name);
const boaRead=(text,data)=>{
 const sandbox={self:{}};vm.createContext(sandbox);vm.runInContext(readFileSync(new URL('../extension-next/reader.js',import.meta.url),'utf8'),sandbox);
 const items=JSON.parse(JSON.stringify(sandbox.self.CardyReader.issuerBilling(text,'BOA',{id:'x',tail:'1234',currency:'USD'},[],'C1',data)));
 return Object.fromEntries(items.map(i=>[i.key,i.key==='due'?i.date:['duePartial','paymentStatus'].includes(i.key)?i.title:i.value]));
};
const boaText='Numbat Voyager Visa - 1234\nCurrent balance:\n$1,234.56\nTotal credit available:\n$8,765.44\nTotal credit line:\n$10,000.00\nTotal Min Payment Due:\n$35.00 due Dec 19\nStatement Balance:\n$321.00';
// The overview as BOA prints it: a deposit group, a card group, and a payment link beside each card.
function withBoaOverview(run,{pathname='/accounts-home/',title='Credit cards',target='acctDetails',hostname='secure.bankofamerica.com'}={}){
 const origin='https://'+hostname,link=(innerText,path)=>({innerText,href:origin+path,getClientRects:()=>[1]});
 const group=(innerText,links)=>({querySelector:s=>s==='h3'?{innerText}:null,querySelectorAll:()=>links,getClientRects:()=>[1]});
 const details='/myaccounts/brain/redirect.go?target='+target;
 const groups=[group('Banking',[link('Synthetic Checking - 0001',details+'&card=0001')]),group(title,[link('Synthetic Numbat Visa - 1234',details+'&card=1234'),link('Pay - 1234','/payments/pay')])];
 const names=['location','document','getComputedStyle'],saved=names.map(n=>Object.getOwnPropertyDescriptor(globalThis,n));
 const put=(n,value)=>Object.defineProperty(globalThis,n,{value,configurable:true,writable:true});
 put('location',{hostname,pathname,origin,href:origin+pathname});put('getComputedStyle',()=>({visibility:'visible'}));
 put('document',{documentElement:{lang:'en-US'},getElementById:()=>null,querySelectorAll:s=>s==='[id^="account-card-container-"]'?groups:[]});
 return Promise.resolve().then(run).finally(()=>names.forEach((n,i)=>saved[i]?Object.defineProperty(globalThis,n,saved[i]):delete globalThis[n]));
}

test('BOA page data comes from the recipe and matches the values the code had before (#1311 migration)',async()=>{
 const page=PROVIDERS.BOA.page;
 assert.deepEqual(page.paths,{overviewRoute:['/accounts-home'],detailsLink:['/myaccounts/brain/redirect.go'],detailPages:['/myaccounts/']});
 assert.deepEqual(page.selectors.accounts,{group:'[id^="account-card-container-"]',groupHeading:'h3',detailHeading:'span,h1,h2'});
 assert.equal(boaOverviewUrl(page),'https://secure.bankofamerica.com/accounts-home/');
 assert.deepEqual(boaRead(boaText,page),{balance:1234.56,available:8765.44,creditLimit:10000,minimum:35,duePartial:'Dec 19',statement:321});
 // Every English wording the shared label patterns gave BOA still reads, as the same field.
 const wordings={balance:['Current balance','Outstanding balance','Total balance','Balance outstanding'],available:['Total credit available','Available credit','Available credit amount'],creditLimit:['Total credit line','Credit limit'],
  statement:['Statement balance','Remaining statement balance','Last statement balance','Statement closing balance'],minimum:['Total Min Payment Due','Total minimum payment due','Minimum payment due','Minimum payment','Minimum amount due','Minimum due']};
 for(const [key,list] of Object.entries(wordings))for(const label of list)assert.deepEqual(boaRead('Visa - 1234\n'+label+':\n$7.00',page),{[key]:7},label);
 for(const label of ['Payment due date','Due date','Next payment due','Your payment is due on'])assert.deepEqual(boaRead('Visa - 1234\n'+label+'\n12/19/2030',page),{due:'2030-12-19'},label);
 await withBoaOverview(async()=>{
  assert.deepEqual(discoverVisibleCards('BOA',['en-US'],page).cards,[{tail:'1234',name:'Synthetic Numbat Visa'}]);
  assert.deepEqual(await boaCards('list',null,[],page),['1234']);
  assert.match((await boaCards('select','1234',[],page)).href,/target=acctDetails&card=1234$/);
  assert.deepEqual(await boaCards('select','0001',[],page),[],'a deposit account is not selectable');
 });
 await withBoaOverview(async()=>assert.deepEqual(await boaCards('list',null,[],page),[]),{hostname:'www.bankofamerica.com'});
});

test('a signed newer recipe that changes BOA labels, route and details link is applied (#1311)',async()=>{
 const {pub,priv}=await keyPair();
 const payload=newer(p=>{
  Object.assign(boaSet(p,'amounts').labels,{statement:'Last bill',minimum:'Least you can send'});Object.assign(boaSet(p,'noPayment').labels,{due:'Nothing owed this cycle'});Object.assign(boaSet(p,'dueLabels').labels,{date:'Send by'});
  boaSet(p,'overviewRoute').paths=['/accounts-overview'];boaSet(p,'cardGroup').labels.many='Your cards';boaSet(p,'detailsTarget').labels.value='cardDetails';});
 const {r,providers}=connector({publicKey:pub,fetch:serve(await signRecipes(JSON.stringify(payload),priv))});
 assert.deepEqual(await r.refresh(),{ok:true,version:payload.version});
 const page=providers.BOA.page,old=PROVIDERS.BOA.page;
 const text='Visa - 1234\nLast bill\n$321.00\nLeast you can send\n$35.00 due Dec 19, 2030';
 assert.deepEqual(boaRead(text,page),{statement:321,minimum:35,due:'2030-12-19'});assert.deepEqual(boaRead(text,old),{},'the packaged wording does not match the new page');
 assert.deepEqual(boaRead('Visa - 1234\nSend by\n12/19/2030',page),{due:'2030-12-19'});
 assert.deepEqual(boaRead('Visa - 1234\nNothing owed this cycle',page),{paymentStatus:'Nothing owed this cycle'});
 assert.equal(boaOverviewUrl(page),'https://secure.bankofamerica.com/accounts-overview/');
 await withBoaOverview(async()=>{
  assert.deepEqual(await boaCards('list',null,[],page),['1234']);assert.deepEqual(discoverVisibleCards('BOA',['en-US'],page).cards.map(c=>c.tail),['1234']);
  assert.deepEqual(await boaCards('list',null,[],old),[],'the packaged route no longer matches');
 },{pathname:'/accounts-overview/',title:'Your cards',target:'cardDetails'});
});

test('BOA page code reads nothing without page data (#1311)',async()=>{
 assert.deepEqual(boaRead(boaText,null),{});assert.equal(boaOverviewUrl(null),null);
 await withBoaOverview(async()=>{assert.deepEqual(await boaCards('list',null,[],null),[]);assert.equal(discoverVisibleCards('BOA',['en-US'],null).status,'no_data');});
 const guide=readFileSync(new URL('../extension-next/guide.js',import.meta.url),'utf8'),ctx={self:{},location:{pathname:'/accounts-home/'},getComputedStyle:()=>({visibility:'visible'})};vm.createContext(ctx);
 vm.runInContext(guide.slice(0,guide.indexOf('(()=>{'))+';self.ready=cardyGuidePageReady;',ctx);
 const row={innerText:'Synthetic Numbat Visa - 1234',getClientRects:()=>[1]};
 const doc={body:{innerText:''},querySelectorAll:s=>s==='[id^="account-card-container-"]'?[{querySelectorAll:()=>[row]}]:[]};
 assert.equal(ctx.self.ready({bank:'BOA',tails:[],page:null},doc),false);assert.equal(ctx.self.ready({bank:'BOA',tails:[],page:PROVIDERS.BOA.page},doc),true);
});

test('BOA page data outside the vocabulary or the packaged sets is rejected; packaged stays (#1311)',async()=>{
 const {pub,priv}=await keyPair(),boa=edit=>newer(p=>{edit(p);});
 const cases={
  'a type outside the vocabulary':[boa(p=>{boaPageOf(p)[3]={type:'xpathList',name:'accounts',xpaths:{group:'//div'}};}),'step_not_allowed'],
  'a new set':[boa(p=>{boaPageOf(p).push({type:'selectorList',name:'pay',selectors:{button:'#pay'}});}),'step_not_allowed'],
  'a new key':[boa(p=>{boaSet(p,'accounts').selectors.pay='#pay';}),'step_not_allowed'],
  'one label for two fields':[boa(p=>{boaSet(p,'amounts').labels.available='current balance';}),'schema'],
  'a selector with a brace':[boa(p=>{boaSet(p,'accounts').selectors.group='a{color:red}';}),'schema'],
  'a path as a regular expression':[boa(p=>{boaSet(p,'overviewRoute').paths=['/(accounts|payments)'];}),'schema'],
  'a new host':[boa(p=>{p.recipes.BOA.hosts.push('evil.test');}),'host_not_allowed'],
 };
 for(const [name,[payload,problem]] of Object.entries(cases)){
  const storage=memory(),{r,providers}=connector({publicKey:pub,fetch:serve(await rawSign(payload,priv)),storage});
  assert.ok(payloadProblems(payload,allowList(PACKAGED_RECIPES)).includes(problem),name);
  assert.deepEqual(await r.refresh(),{ok:false,reason:'schema'},name);
  assert.deepEqual(providers.BOA.page,PROVIDERS.BOA.page,name);assert.equal(storage.data[RECIPES_STORE].doc,undefined,name);
 }
});

test('no signed recipe can send the BOA reader to a money, settings or sign-out page (#1311)',async()=>{
 const page=edit=>{const p=clone(PROVIDERS.BOA.page);edit(p);return p;};
 for(const path of ['/payments/pay','/transfer','/billpay','/zelle','/profile','/settings','/logoff','/sign-out'])assert.equal(boaOverviewUrl(page(p=>{p.paths.overviewRoute=[path];})),null,path);
 assert.equal(boaOverviewUrl(page(p=>{p.paths.overviewRoute=['#/accounts'];})),null,'a hash route is not an address');
 await withBoaOverview(async()=>{
  assert.deepEqual(await boaCards('select','1234',[],page(p=>{p.paths.detailsLink=['/payments/pay'];})),[]);
  assert.deepEqual(await boaCards('select','1234',[],page(p=>{p.labels.detailsTarget.value='billpay';})),[]);
 },{target:'billpay'});
});
