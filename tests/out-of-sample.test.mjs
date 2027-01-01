// Cards outside the development account must read too: page structure decides, names are data.
// All names and values are synthetic. This proves generalization over imagined layouts, not real accounts.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {discoverVisibleCards,normalizeDiscoveredCards} from '../extension-next/discovery.js';
import {redactStructureText} from '../scripts/dev-collector/structure-report.js';
import {PROVIDERS as PACKAGED_PROVIDERS} from '../extension-next/providers.js';
const chasePage=PACKAGED_PROVIDERS.Chase.page;
const amexPage=PACKAGED_PROVIDERS['Amex US'].page,citiPage=PACKAGED_PROVIDERS['Citi US'].page,boaPage=PACKAGED_PROVIDERS.BOA.page;
const pageOf=bank=>bank==='Citi US'?citiPage:bank==='BOA'?boaPage:amexPage;
const read=p=>fs.readFileSync(new URL(p,import.meta.url),'utf8');
const box={self:{}};vm.createContext(box);vm.runInContext(read('../extension-next/reader.js'),box);
const reader=box.self.CardyReader,copy=x=>JSON.parse(JSON.stringify(x));
const holdout=JSON.parse(read('./fixtures/banks/chase-holdout.json'));
const COLLECTION=fs.readdirSync(new URL('../extension-next/',import.meta.url)).filter(f=>f.endsWith('.js'));

// Names allowed per file, each justified where it appears. A new name or a new file fails the test.
const ALLOWED={
 'mvp.js':['Membership Rewards','Ultimate Rewards','美國運通積分','美国运通积分','Hilton','Marriott','Bonvoy','SkyMiles','Reward Dollars','Aeroplan','Cash Rewards'], // MVP scope and Amex brand list
 'agent-snapshot.js':['Membership Rewards','美國運通積分','美国运通积分','RewardCash'], // required programme; other programme code, off in MVP scope
 'reader.js':['Membership Rewards','Ultimate Rewards','美國運通積分','美国运通积分'], // same
 'bank-adapters.js':['美國運通積分','美国运通积分','Ultimate Rewards','IHG','IHG One Rewards','MileagePlus','獎賞錢','奖赏钱','RewardCash','Asia Miles','亞洲萬里通','亚洲万里通','Membership Rewards'] // spelling aliases, never decide what is read
 ,'recipes-packaged.js':['Membership Rewards','Ultimate Rewards','美國運通積分','美国运通积分'] // the Amex and Chase page texts reader.js and agent-snapshot.js match, as recipe data (#1175)
};
test('no product or programme name enters collection logic beyond the justified list',()=>{
 const entities=JSON.parse(read('../src/data/knowledge/entities.json')),products=JSON.parse(read('./fixtures/wallet-products.json'));
 const names=new Set(['Sapphire','Freedom','Aeroplan','MileagePlus','IHG','Ultimate Rewards','Membership Rewards','RewardCash','Atmos','Hilton','Bonvoy','SkyMiles','Asia Miles','亞洲萬里通','亚洲万里通','美國運通積分','美国运通积分','獎賞錢','奖赏钱','Platinum','Centurion','Marriott','Reward Dollars','Cash Rewards','Travel Rewards','Venture','Cathay',...entities.programmes.map(p=>p.name),...products.cards.map(c=>c.name)].filter(n=>typeof n==='string'&&n.length>2));
 const found=[];
 for(const file of COLLECTION){const text=read('../extension-next/'+file).toLowerCase();for(const name of names)if(text.includes(name.toLowerCase())&&!(ALLOWED[file]||[]).some(ok=>ok.toLowerCase()===name.toLowerCase()))found.push(file+': '+name);}
 assert.deepEqual(found,[]);
});
test('hold-out names appear nowhere else',()=>{
 const others=[...COLLECTION.map(f=>read('../extension-next/'+f)),...fs.readdirSync(new URL('./fixtures/banks/',import.meta.url)).filter(f=>f!=='chase-holdout.json').map(f=>read('./fixtures/banks/'+f)),read('./fixtures/wallet-products.json'),read('../src/data/knowledge/entities.json')].join('\n');
 for(const name of ['Quokka','Zephyrine'])assert.ok(!others.includes(name),name);
});
const mapped=items=>Object.fromEntries(items.map(i=>[i.kind==='reward'?'reward':i.key,i.key==='due'?i.date:i.key==='autopay'?i.status:i.value]));
test('Chase hold-out cards read every billing field and Ultimate Rewards from structure alone',()=>{
 for(const [i,card] of holdout.cards.entries()){const r=reader.chaseDetail(holdout.details[i],card,'C1',chasePage);assert.equal(r.rejected.length,0);assert.deepEqual(mapped(r.items),holdout.expected[i]);}
 const partner=reader.chaseDetail(holdout.details[1],holdout.cards[1],'C1',chasePage);assert.ok(!partner.items.some(i=>i.kind==='reward'));assert.deepEqual([...partner.otherProgrammes],['unnamed'],'reported, not dropped');
});
test('Chase results do not change with product name, card type or tail',()=>{
 const page=(name,tail='3141')=>({title:name+' (...'+tail+')',fields:{currentBalance:'$10.50','remainingStatementBalance-dataItem':'Remaining statement balance\n$4.25','minimumPaymentDue-dataItem':'Minimum payment due\n$2.00','nextPaymentDueDate-dataItem':'Payment due date\nDec 3, 2031','ultimateRewards-dataItem':'Ultimate Rewards® points\n9,876'}});
 const card=(tail='3141')=>({id:'x',bank:'Chase',tail,currency:'USD'}),base=mapped(reader.chaseDetail(page('Plain'),card(),'C1',chasePage).items);
 for(const name of ['Quokka Business Ink','Authorized User Card','カード','No Annual Fee'])assert.deepEqual(mapped(reader.chaseDetail(page(name),card(),'C1',chasePage).items),base,name);
 assert.deepEqual(mapped(reader.chaseDetail(page('Plain','9999'),card('9999'),'C1',chasePage).items),base,'another tail');
});
function fakePage(texts,{group=false}={}){
 const el=text=>({innerText:text,getClientRects:()=>[1],shadowRoot:null});
 const previous={document:globalThis.document,getComputedStyle:globalThis.getComputedStyle};
 globalThis.getComputedStyle=()=>({visibility:'visible'});
 globalThis.document={documentElement:{lang:'en-US'},getElementById:id=>id==='CARD_ACCOUNTS'&&group?{}:null,querySelectorAll:s=>s==='input[type=password]'||s==='*'?[]:texts.map(el)};
 return ()=>{globalThis.document=previous.document;globalThis.getComputedStyle=previous.getComputedStyle;};
}
test('discovery takes any masked account whatever its product name, and skips only non-card accounts and other mentions',()=>{
 const run=(bank,...texts)=>{const restore=fakePage(texts);try{return discoverVisibleCards(bank,['en-US'],PACKAGED_PROVIDERS[bank].page);}finally{restore();}};
 for(const bank of ['BOA','HSBC HK','SC HK','Citi US']){
  for(const name of ['Quokka Voyager','Zephyrine 商務','No Keyword Here','Business Advantage','Priority Banking Card','Secured Deposit Card','CD Rewards Card','Thank You Visa','Miles From Home Mastercard'])assert.deepEqual(run(bank,name+' ending in 3141').cards,[{tail:'3141',name:name+' ending in 3141'}],bank+' '+name);
  for(const name of ['Total Checking','Savings Plus','Home Mortgage','支票賬戶','儲蓄戶口','Adv Plus Banking','Money Market','HKD Current Account','Integrated Account','往來戶口','基金戶口','Home Equity Line','Debit Card','Home Equity Line of Credit','Visa Debit','Mastercard Debit','Credit Union Savings','Credit Line of Credit']){const r=run(bank,name+' ending in 3141');assert.equal(r.status,'no_data',bank+' '+name);assert.equal(r.skipped,1,'counted, not silently lost');}
  // The name may sit on its own line.
  for(const text of ['Total Checking\n...3141','活期儲蓄\n尾號 3141','Visa Debit\n...3141'])assert.equal(run(bank,text).status,'no_data',text);
  assert.equal(run(bank,'Quokka Voyager\n...3141').cards[0].tail,'3141');
  // A mention of a number is not an account.
  for(const text of ['We sent a code to your phone number ending in 3141','Payment from account ending in 3141','Payment from Visa ending in 3141','Statement ending 2031','Learn more... 2026','Mobile number ending in 3141','Email ••3141'])assert.equal(run(bank,text).status,'no_data',text);
  // Other words in the row do not lose a real card.
  for(const text of ['Quokka Visa ending in 3141\nPlan with My Flex Loan','Quokka Card ending in 3141\nAutopay from Savings','信用卡 尾號 3141\n定期回贈'])assert.equal(run(bank,text).cards.length,1,text);
 }
 // The same row matched twice counts once.
 assert.equal(run('BOA','Total Checking ending in 3141','Total Checking ending in 3141').skipped,1);
 // Inside a bank's card group and on Amex, structure already decides.
 assert.equal(run('Amex US','Debit-looking Name ••••31415').cards[0].tail,'31415');
 assert.equal(run('Amex US','Quokka Savings\n••••3141').status,'no_data','Amex lists deposit accounts beside its cards');
 assert.equal(run('Amex US','Quokka Savings Card ••••31415').cards[0].tail,'31415');
 const many=Array.from({length:25},(_,i)=>'Card '+String.fromCharCode(65+i)+' ending in '+(1000+i));
 assert.equal(run('BOA',...[...many].reverse()).cards.length,25);
 assert.equal(run('BOA','Quokka 4111 1111 1111 1111 ending in 1111').status,'no_data','full numbers never pass');
});
test('BOA discovery uses the Credit cards group and keeps deposit accounts out, whatever the product is called',()=>{
 const link=([text,href='https://secure.bankofamerica.com/myaccounts/brain/redirect.go?target=acctDetails&x=1'])=>({innerText:text,href,getClientRects:()=>[1]}),group=(title,links)=>({querySelector:()=>({innerText:title}),querySelectorAll:()=>links.map(link),getClientRects:()=>[1]});
 const previous={document:globalThis.document,getComputedStyle:globalThis.getComputedStyle};globalThis.getComputedStyle=()=>({visibility:'visible'});
 globalThis.document={documentElement:{lang:'en-US'},getElementById:()=>null,querySelectorAll:s=>s==='input[type=password]'||s==='*'?[]:s.startsWith('[id^="account-card-container-"]')?[group('Banking',[['Total Savings - 0001']]),group('Credit cards',[['Quokka Banking Card - 3141'],['Zephyrine - 2718'],['Statement Date - 9999 link text that is far too long to be a card name in any wallet at all, which proves the length bound here - 1111'],['Pay - 4444','https://secure.bankofamerica.com/payments/pay']])]:[]};
 try{assert.deepEqual(discoverVisibleCards('BOA',['en-US'],boaPage).cards,[{tail:'3141',name:'Quokka Banking Card'},{tail:'2718',name:'Zephyrine'}]);}finally{globalThis.document=previous.document;globalThis.getComputedStyle=previous.getComputedStyle;}
});
test('structure report text keeps generic labels and hides names, tails and values',()=>{
 for(const [id,want] of [['accounts-name-link-button-100','accounts-name-link-button-#'],['currentBalance','currentBalance'],['holder-Alex-Example','#-#-#'],['card3141','#'],['/web/auth/dashboard','/web/auth/dashboard'],['/account/ab12cd34ef','/account/#'],['#/dashboard/summary/100/CARD/BAC','#/dashboard/summary/#/CARD/#']])assert.equal(redactStructureText(id,true),want,id);
 for(const [text,want] of [['Current balance','Current balance'],['Minimum payment due','Minimum payment due'],['$1,234.56','$#,###.##'],['HK$67.89','HK$##.##'],['...3141','...####'],['Dec 19, 2030','Dec ##, ####'],['Quokka Voyager','[word] [word]'],['Welcome, Alex Example','[word] [word] [word]'],['現時結欠','現時結欠'],['王小明','[字]'],['Quokka 積分','[word] 積分']])assert.equal(redactStructureText(text),want,text);
 for(const secret of ['Alex','Quokka','1234','3141','4111','１２３４','٣١٤١'])assert.ok(!redactStructureText('Alex Quokka 1234 ...3141 4111 1111 １２３４ ٣١٤١').includes(secret),secret);
});

// Hold-outs for the other regions: invented names found nowhere in collection code, varying name and tail length.
const fixtureOf=name=>JSON.parse(read('./fixtures/banks/'+name+'.json'));
test('hold-out names for Amex and HSBC appear nowhere in collection code or fixtures',()=>{
 const code=COLLECTION.map(f=>read('../extension-next/'+f)).join('\n');const fixtures=fs.readdirSync(new URL('./fixtures/banks/',import.meta.url)).map(f=>read('./fixtures/banks/'+f)).join('\n');for(const name of ['Axolotl','Gecko']){assert.ok(!code.includes(name),name);assert.ok(!fixtures.includes(name),name);}
});
test('Amex US and HK billing does not change with product name or tail length',()=>{
 for(const name of ['amex-us-remaining-statement','amex-hk-mvp']){
  const f=fixtureOf(name),from=f.heading.split(/\s*[•*]/)[0],read=(text,heading,card)=>JSON.parse(JSON.stringify(reader.parseAmexOverview(text,heading,[card],f.locale,'2030-01-01T00:00:00Z')?.fields||{}));
  assert.deepEqual(read(f.text,f.heading,f.card),f.expected,name);
  for(const product of ['Axolotl Business Reserve','Gecko Authorized User'])assert.deepEqual(read(f.text.replaceAll(from,product),f.heading.replace(from,product),f.card),f.expected,name+' '+product);
  const shortTail={...f.card,tail:'4242'};assert.deepEqual(read(f.text.replaceAll(f.card.tail,'4242').replaceAll(from,'Axolotl'),f.heading.replace(f.card.tail,'4242').replace(from,'Axolotl'),shortTail),f.expected,name+' four-digit tail');
 }
});
test('Amex HK reads Membership Rewards whatever the card is called, and another card in scope gives nothing',()=>{
 const f=fixtureOf('amex-hk-mvp'),keys=text=>JSON.parse(JSON.stringify(reader.amexHkMvp(text,f.card,'overview')));
 const base=keys(f.text),renamed=keys(f.text.replaceAll('Unseen card','Axolotl Reserve'));
 assert.deepEqual(renamed.map(i=>[i.key,i.value,i.date]),base.map(i=>[i.key,i.value,i.date]));assert.ok(base.some(i=>i.kind==='reward'&&i.value===0),'a printed zero stays a reading');
 assert.equal(keys(f.text+'\nOther card ••••24680').length,0);
});
test('HSBC billing does not change with product name or tail',()=>{
 const f=fixtureOf('hsbc-hk-card-details'),read=(text,card)=>JSON.parse(JSON.stringify(reader.parseAccount(text,f.bank,card,f.locale,'2030-01-01T00:00:00Z')?.fields||{}));
 assert.deepEqual(read(f.text,f.card),f.expected);const product=f.text.split('\n')[0];assert.deepEqual(read(f.text.replace(product,'Gecko Premier Business'),f.card),f.expected);
 assert.deepEqual(read(f.text.replaceAll(f.card.tail,'86420').replace(product,'Axolotl'),{...f.card,tail:'86420'}),f.expected,'five-digit tail');
});
test('a CNY amount in an HKD card\'s scope reads nothing',()=>{
 const f=fixtureOf('hsbc-hk-card-details');assert.equal(reader.parseAccount(f.text+'\nCNY 5.00',f.bank,f.card,f.locale,'2030-01-01T00:00:00Z'),null);
});

// Names a version has never seen, per bank: each case failed before collection read structure alone.
test('a Chase co-brand programme is named by its label shape, not a list',()=>{
 for(const label of ['Quokka Stays points','Zephyrine Air Miles','MileagePlus® Miles','IHG One Rewards points'])assert.equal(reader.chasePartnerLabel(['Pay card','Redeem points',label,'Benefits & travel']),label,label);
 // Actions, generic wording and the required programme name nothing; two candidates are ambiguous.
 assert.equal(reader.chasePartnerLabel(['MileagePlus® Miles','MileagePlus Miles','mileageplus  miles','Buy miles','Combine points','Gift points']),'MileagePlus® Miles','one programme spelled several ways, beside actions');
 for(const labels of [['Buy miles'],['Redeem points','Pay with points','Your points','Points'],['Ultimate Rewards® points'],['Quokka Stays points','Zephyrine Air Miles'],[]])assert.equal(reader.chasePartnerLabel(labels),null,labels.join('|'));
 const page={title:'Quokka Stays Card (...3141)',rewardLabel:reader.chasePartnerLabel(['Quokka Stays points']),fields:{currentBalance:'$10.50','partnerRewards-dataItem':'543'}},card={id:'x',bank:'Chase',tail:'3141',currency:'USD'};
 assert.deepEqual(copy(reader.chaseDetail(page,card,'C1',chasePage).items).filter(i=>i.kind==='reward').map(i=>[i.key,i.value]),[['Quokka Stays points',543]]);
});
test('a Chase Ultimate Rewards row in an unknown form is reported, not dropped or guessed',()=>{
 const card={id:'x',bank:'Chase',tail:'3141',currency:'USD'},page=text=>({title:'Plain (...3141)',fields:{currentBalance:'$10.50','ultimateRewards-dataItem':text}});
 for(const text of ['Zephyrine balance\n9,876','Ultimate Rewards® points\n9,876\n1,234']){const r=copy(reader.chaseDetail(page(text),card,'C1',chasePage));assert.ok(!r.items.some(i=>i.kind==='reward'),text);assert.deepEqual(r.rejected,['reward_label'],text);}
 assert.deepEqual(copy(reader.chaseDetail(page('Ultimate Rewards® points\n9,876'),card,'C1',chasePage)).rejected,[]);
});
test('a card name that holds digits does not hide its own billing',()=>{
 for(const [name,product] of [['boa-card-details','Numbat Voyager'],['citi-card-details','Wallaby Traveler']]){
  const f=fixtureOf(name),fields=items=>Object.fromEntries(copy(items).map(i=>[i.key,i.key==='due'?i.date:i.key==='duePartial'?i.title:i.value])),base=fields(reader.issuerBilling(f.text,f.bank,f.card,[],'C1',pageOf(f.bank)));
  for(const renamed of ['Quokka 2500','Zephyrine 1-2-3 Card','Gecko 8888 Elite']){const text=f.text.replace(product,renamed),head=text.split('\n')[0].replace(/\s*-\s*\d{4,5}$/,'');assert.deepEqual(fields(reader.issuerBilling(text,f.bank,{...f.card,name:head},[],'C1',pageOf(f.bank))),base,name+' '+renamed);}
  // Without the card's own name, an unexplained number still stops the read: a wrong card is worse than a missing field.
  assert.deepEqual(fields(reader.issuerBilling(f.text.replace(product,'Quokka 2500'),f.bank,f.card,[],'C1',pageOf(f.bank))),{},name);
  // The name excuses only its own heading line.
  assert.deepEqual(fields(reader.issuerBilling(f.text.replace(product,'Quokka 2500')+'\nQuokka 2500',f.bank,{...f.card,name:'Quokka 2500'},[],'C1',pageOf(f.bank))),{},name+' elsewhere');
  // A shorter name never swallows part of a longer number beside it.
  assert.deepEqual(fields(reader.issuerBilling(f.text.replace(product,'Quokka 2567'),f.bank,{...f.card,name:'Quokka 25'},[],'C1',pageOf(f.bank))),{},name+' partial name');
 }
});
test('HSBC names a listed card from its own row whatever digits its name holds',()=>{
 const row=text=>({innerText:text,getClientRects:()=>[1]}),previous={document:globalThis.document,getComputedStyle:globalThis.getComputedStyle};globalThis.getComputedStyle=()=>({visibility:'visible'});
 globalThis.document={documentElement:{lang:'en-US'},getElementById:()=>null,querySelectorAll:s=>s==='[id^="account-container-"],button[id^="dropdown-item-"]'?[row('Axolotl Signature 360\n4000-0000-0000-2718\nHKD\n1,234.56'),row('HK$1,234.56\nGecko 銀聯雙幣\n4000-0000-0000-3141\nCNY\n12.00'),row('Integrated Account\n123-456789-833\nHKD\n5.00')]:[]};
 try{assert.deepEqual(discoverVisibleCards('HSBC HK',['en-US']),{status:'found',cards:[{tail:'2718',name:'Axolotl Signature 360',currency:'HKD'},{tail:'3141',name:'Gecko 銀聯雙幣',currency:'CNY'}]});}finally{globalThis.document=previous.document;globalThis.getComputedStyle=previous.getComputedStyle;}
});
test('Citi discovery takes any card link whatever its product name or tail length',()=>{
 const a=(text,href='https://online.citi.com/US/ag/accountdetails?x=1')=>({innerText:text,href,getClientRects:()=>[1]}),previous={document:globalThis.document,getComputedStyle:globalThis.getComputedStyle};globalThis.getComputedStyle=()=>({visibility:'visible'});
 globalThis.document={documentElement:{lang:'en-US'},getElementById:()=>null,querySelectorAll:s=>s==='a[href*="accountdetails"]'?[a('Axolotl Strata Elite-2718'),a('Gecko 1-2-3 Card-31415'),a('Quokka Debit-1111'),a('Gecko Checking-9999','https://online.citi.com/US/ag/accountdetails/bank')]:[]};
 try{assert.deepEqual(discoverVisibleCards('Citi US',['en-US'],citiPage).cards,[{tail:'2718',name:'Axolotl Strata Elite'},{tail:'31415',name:'Gecko 1-2-3 Card'}]);}finally{globalThis.document=previous.document;globalThis.getComputedStyle=previous.getComputedStyle;}
});
test('a card listed several times on one page counts once toward the discovery bound',()=>{
 const rows=Array.from({length:30},(_,i)=>({tail:String(31000+i),name:'Axolotl '+i}));
 assert.equal(normalizeDiscoveredCards('Amex US',[...rows,...rows,...rows]).length,30,'heading, tile and switcher');
 assert.equal(normalizeDiscoveredCards('Amex US',[{tail:'31415',name:'Axolotl Reserve'},{tail:'31415',name:''}])[0].name,'Axolotl Reserve','a later unnamed row keeps the name');
 assert.throws(()=>normalizeDiscoveredCards('Amex US',Array.from({length:41},(_,i)=>({tail:String(31000+i),name:'x'}))),/invalid_discovery/,'distinct cards stay bounded');
});

// BOA, Citi US and SC HK: the issuer billing reader, held to the same structure-first rule.
const ISSUER_HOLDOUTS=['boa-holdout','citi-holdout','sc-hk-en-holdout','sc-hk-zh-holdout'],ISSUER_NAMES=['Pangolin','Okapi','Tarsier','Kinkajou'];
const ISSUER_FIXTURES=[...ISSUER_HOLDOUTS,'boa-card-details','boa-no-payment','citi-card-details','citi-no-payment','sc-hk-en-card-details','sc-hk-zh-card-details'];
const billingOf=items=>Object.fromEntries(copy(items).map(i=>[i.key,['due','statementDate'].includes(i.key)?i.date:['paymentStatus','duePartial'].includes(i.key)?i.title:i.value]));
const issuerRead=(f,text=f.text,card=f.card)=>billingOf(reader.issuerBilling(text,f.bank,card,[],'C1',pageOf(f.bank)));
// The product name is whatever sits before the masked number on the heading line, or the line above "Card ending in".
const productOf=f=>{const [first,second]=f.text.split('\n');return /^Card ending in/.test(first)?null:/^Card ending in/.test(second||'')?first:first.replace(/\s*(?:-\s*\d{4,5}|ending in \d{4,5}|信用卡 尾號 \d{4,5}|尾號 \d{4,5})$/,'');};
const renamed=(f,name)=>{const product=productOf(f);return product?f.text.replace(product,name):name+'\n'+f.text;};
test('hold-out names for BOA, Citi and SC HK appear nowhere in collection code or other fixtures',()=>{
 const code=COLLECTION.map(f=>read('../extension-next/'+f)).join('\n');
 const others=fs.readdirSync(new URL('./fixtures/banks/',import.meta.url)).filter(f=>!ISSUER_HOLDOUTS.includes(f.replace(/\.json$/,''))).map(f=>read('./fixtures/banks/'+f)).join('\n');
 for(const name of ISSUER_NAMES){assert.ok(!code.includes(name),name);assert.ok(!others.includes(name),name);}
});
test('BOA, Citi and SC HK hold-out cards read every billing field from structure alone',()=>{
 for(const name of ISSUER_HOLDOUTS){const f=fixtureOf(name);assert.ok(ISSUER_NAMES.some(n=>f.text.includes(n)),name);assert.deepEqual(issuerRead(f),f.expected,name);}
});
test('BOA, Citi and SC HK billing does not change with product name or card type',()=>{
 for(const name of ISSUER_FIXTURES){const f=fixtureOf(name);
  for(const product of ['Pangolin Secured','Okapi Business Rewards','Tarsier Authorized User','Kinkajou 白金卡','No Keyword Here'])assert.deepEqual(issuerRead(f,renamed(f,product)),f.expected,name+' '+product);
  // A page that prints no product name at all reads the same.
  const product=productOf(f);if(product)assert.deepEqual(issuerRead(f,f.text.replace(product+'\n','').replace(product,'Card')),f.expected,name+' no name');
 }
});
test('BOA, Citi and SC HK billing does not change with a four- or five-digit tail',()=>{
 for(const name of ISSUER_FIXTURES){const f=fixtureOf(name);
  for(const tail of ['9876','31415','2025']){if(tail===f.card.tail)continue;assert.deepEqual(issuerRead(f,f.text.replaceAll(f.card.tail,tail),{...f.card,tail}),f.expected,name+' tail '+tail);}
  // A tail shorter than any of these banks prints is not this card.
  assert.deepEqual(issuerRead(f,f.text.replaceAll(f.card.tail,'314'),{...f.card,tail:'314'}),{},name+' three digits');
 }
});
test('BOA, Citi and SC HK read only their own card, whatever order other cards are listed in',()=>{
 for(const name of ISSUER_FIXTURES){const f=fixtureOf(name),other=f.bank==='SC HK'?'Card ending in 2468\nCurrent Balance:\nHKD 5.00':'Pangolin Cash ending in 2468\nCurrent Balance\n$5.00';
  // Another card's number in the same scope means the scope is not this card's: nothing is read, nothing guessed.
  assert.deepEqual(issuerRead(f,f.text+'\n'+other),{},name+' other card after');
  assert.deepEqual(issuerRead(f,other+'\n'+f.text),{},name+' other card before');
  assert.deepEqual(billingOf(reader.issuerBilling(f.text,f.bank,f.card,['2468'],'C1',pageOf(f.bank))),f.expected,name+' a listed card not on this page');
  assert.deepEqual(billingOf(reader.issuerBilling(f.text,f.bank,{...f.card,tail:'2468'},[],'C1',pageOf(f.bank))),{},name+' the page of another card');
 }
});
test('SC HK billing does not change with page language or currency notation',()=>{
 const card={id:'x',bank:'SC HK',tail:'1618',currency:'HKD'},want={balance:2468.1,available:7531.9,statement:1357.9,minimum:41,due:'2031-03-07'};
 const en=(cur,date)=>`Card ending in 1618\nCurrent Balance:\n${cur}2,468.10 DR\nAvailable Credit Limit:\n${cur}7,531.90\nBilled Balance:\n${cur}1,357.90\nMinimum Payment Due:\n${cur}41.00\nPayment Due Date:\n${date}`;
 const zhHant='Tarsier 信用卡 尾號 1618\n現時結欠\nHK$2,468.10\n可用信貸額\nHK$7,531.90\n月結單結欠\nHK$1,357.90\n最低還款額\nHK$41.00\n還款到期日\n2031年3月7日';
 const zhHans='Tarsier 信用卡 尾号 1618\n现时结欠\nHK$2,468.10\n可用信贷额\nHK$7,531.90\n月结单结欠\nHK$1,357.90\n最低还款额\nHK$41.00\n还款到期日\n2031年3月7日';
 for(const [label,text] of [['en HKD',en('HKD ','07/03/2031')],['en HK$',en('HK$','07/03/2031')],['en ISO date',en('HKD ','2031-03-07')],['zh-Hant',zhHant],['zh-Hans',zhHans]])assert.deepEqual(billingOf(reader.issuerBilling(text,'SC HK',card)),want,label);
 // SC HK prints day first: the same digits never become 3 July.
 assert.equal(billingOf(reader.issuerBilling(en('HKD ','07/03/2031'),'SC HK',card)).due,'2031-03-07');
 // A card in another currency takes no HKD amount from this page.
 const usd=billingOf(reader.issuerBilling(en('HKD ','07/03/2031'),'SC HK',{...card,currency:'USD'}));for(const key of ['balance','available','statement','minimum'])assert.equal(usd[key],undefined,key);
});
