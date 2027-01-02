// #1382: the connector reads Amex UK in pounds, on en-GB pages only, day first. Synthetic page text only; a real signed-in read stays unverified.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {PROVIDERS,ACTIVE_BANKS,ADDABLE_BANKS,allowed,guidedPage} from '../extension-next/providers.js';
import {discoverVisibleCards as discover,normalizeDiscoveredCards} from '../extension-next/discovery.js';
import {validateModel,billingObservation,billingTitle} from '../extension-next/agent-core.js';
import {mvpSummary,requiredReward} from '../extension-next/mvp.js';
import {manualOnly,bankProfile} from '../src/manualBanks.js';
import {newWalletCard} from '../src/walletRegistry.js';
import {planCardMerges} from '../src/cardMerge.js';
import {cardPresentation} from '../src/productCatalog.js';

const load=(lang='en-GB',extra={})=>{
 const context={self:{},document:{documentElement:{lang},body:{innerText:''},querySelectorAll:()=>[],...extra}};vm.createContext(context);
 vm.runInContext(fs.readFileSync(new URL('../extension-next/reader.js',import.meta.url),'utf8'),context);return context;
};
const reader=load().self.CardyReader;
const plain=v=>JSON.parse(JSON.stringify(v));
const f=JSON.parse(fs.readFileSync(new URL('./fixtures/amex-uk-overview.json',import.meta.url),'utf8'));
const page=PROVIDERS['Amex UK'].page;
const fieldsOf=items=>Object.fromEntries(items.map(i=>[i.key,['due','statementDate'].includes(i.key)?i.date:['paymentStatus','duePartial'].includes(i.key)?i.title:i.value]));
const billing=(text,card=f.card)=>plain(reader.issuerBilling(text,'Amex UK',card,[],'C1',page));
const snapshot=(items,extra={})=>({bank:'Amex UK',region:'UK',page:'https://global.americanexpress.com/dashboard',capturedAt:'2030-01-01T00:00:00Z',aliases:[{id:'C1',cardId:f.card.id,currency:'GBP'}],blocks:items.map(i=>({text:i.evidence})),links:[],...extra});

test('Amex UK is a connector provider: en-GB, GBP, UK, region paths from recipe data, no new host',()=>{
 const p=PROVIDERS['Amex UK'];
 assert.deepEqual([p.issuer,p.region,p.currency,p.locales,p.evidence],['Amex','UK','GBP',['en-GB'],'unverified']);
 assert.ok(ACTIVE_BANKS.includes('Amex UK')&&ADDABLE_BANKS.includes('Amex UK'));
 assert.equal(manualOnly('Amex UK'),false);assert.equal(bankProfile('Amex UK').currency,'GBP');
 assert.deepEqual(p.hosts,PROVIDERS['Amex US'].hosts,'the same hosts as every Amex region');
 assert.ok(allowed('Amex UK','https://www.americanexpress.com/en-gb/account/login'));
 assert.ok(allowed('Amex UK','https://www.americanexpress.com/uk/x'));
 assert.ok(!allowed('Amex UK','https://www.americanexpress.com/en-us/account/login'));
 assert.ok(!allowed('Amex US','https://www.americanexpress.com/en-gb/account/login'));
 assert.ok(guidedPage('Amex UK','https://global.americanexpress.com/dashboard'));
 assert.ok(!guidedPage('Amex UK','https://global.americanexpress.com/payment'));
 const manifest=JSON.parse(fs.readFileSync(new URL('../extension-next/manifest.json',import.meta.url),'utf8'));
 assert.ok(!JSON.stringify(manifest).includes('co.uk'),'no new host permission');
});

test('fixture: balance, statement, minimum and due date are read in pounds, day first',()=>{
 const parsed=plain(reader.parseAmexOverview(f.text,f.heading,[f.card],f.locale,'2030-01-01T00:00:00Z'));
 assert.deepEqual({balance:parsed.fields.balance,statement:parsed.fields.statement,minimum:parsed.fields.minimum},{balance:1234.56,statement:321,minimum:35});
 const items=billing(f.text);
 assert.deepEqual(fieldsOf(items),f.expected);
 assert.ok(items.every(i=>i.currency==='GBP'));
 const checked=validateModel({items,nextLinkId:null},snapshot(items));
 assert.deepEqual(checked.rejected,[]);assert.equal(checked.items.length,items.length);
});

test('points are a Membership Rewards reading, never pounds',()=>{
 const reward={kind:'reward',cardId:'C1',key:'Membership Rewards® Points',title:'Membership Rewards® Points',value:f.points,currency:'points',date:'',status:'unknown',evidence:'[C1]\nMembership Rewards® Points\n12,345'};
 const checked=validateModel({items:[reward],nextLinkId:null},snapshot([reward]));
 assert.deepEqual(checked.rejected,[]);assert.equal(checked.items[0].value,12345);
 assert.ok(requiredReward('Amex UK','Membership Rewards® Points'));
 assert.notEqual(mvpSummary([],[{id:f.card.id,bank:'Amex UK'}]).reward.status,'ok','no reading yet, no points');
});

test('day-first numeric dates: read under en-GB, and 04/03 is 4 March, never 3 April',()=>{
 const due=t=>plain(reader.issuerDue(t.split('\n'),'Amex UK',f.card,'C1',page)).map(i=>[i.key,i.date||i.title]);
 assert.deepEqual(due('Your Payment is Due on\n04/03/2030'),[['due','2030-03-04']]);
 assert.deepEqual(due('Your Payment is Due on\n19/11/2030'),[['due','2030-11-19']]);
 assert.deepEqual(due('Your Payment is Due on\n19 November 2030'),[['due','2030-11-19']]);
 assert.deepEqual(due('Payment Due Date\n4 Mar 2030'),[['due','2030-03-04']]);
 assert.deepEqual(due('Your Payment is Due on\n31/02/2030'),[],'an impossible date');
 assert.deepEqual(due('Your Payment is Due on\n13/13/2030'),[],'month 13');
 // Another bank's order is unchanged: Amex US stays month first, and a bank with no known order leaves a numeric date unknown.
 assert.deepEqual(plain(reader.issuerDue(['Payment Due Date','04/03/2030'],'Amex US',{tail:'12345',currency:'USD'},'C1',PROVIDERS['Amex US'].page)).map(i=>i.date),['2030-04-03']);
 assert.deepEqual(plain(reader.issuerDue(['Payment Due Date','04/03/2030'],'Amex HK',{tail:'12345',currency:'HKD'},'C1',null)),[]);
 const item=(date,currency='GBP')=>({kind:'billing',cardId:'C1',key:'due',title:'Payment due date',value:null,currency,date,status:'unknown',evidence:'[C1]\nYour Payment is Due on\n04/03/2030'});
 const run=(date,bank='Amex UK',currency='GBP')=>validateModel({items:[item(date,currency)],nextLinkId:null},snapshot([item(date,currency)],{bank,aliases:[{id:'C1',cardId:'x',currency}]})).items.length;
 assert.equal(run('2030-03-04'),1);assert.equal(run('2030-04-03'),0);
 assert.equal(run('2030-04-03','Amex US','USD'),1,'the same text is month first under Amex US');
});

test('a yearless UK due date stays a printed day and month, and nothing guesses a year',()=>{
 const due=t=>plain(reader.issuerDue(t.split('\n'),'Amex UK',f.card,'C1',page)).map(i=>[i.key,i.date||i.title]);
 assert.deepEqual(due('Your Payment is Due on\n19 November'),[['duePartial','19 November']]);
 assert.deepEqual(due('Your Payment is Due on\nNovember 19'),[],'month first is not a UK wording');
 const item=(title,evidence)=>({kind:'billing',key:'duePartial',title,value:null,date:'',status:'unknown',evidence});
 assert.equal(billingObservation(item('19 November','[C1]\nYour Payment is Due on\n19 November')),true);
 assert.equal(billingObservation(item('19 November','[C1]\nYour Payment is Due on\n18 November')),false);
 assert.equal(billingObservation(item('30 February','[C1]\nYour Payment is Due on\n30 February')),false);
 assert.equal(billingTitle('duePartial','19 Nov'),true);assert.equal(billingTitle('duePartial','30 Apr'),true);assert.equal(billingTitle('duePartial','31 Apr'),false);assert.equal(billingTitle('duePartial','32 Nov'),false);
});

test('pounds are accepted, a bare dollar sign on a UK page is refused, and a pound sign fits no other currency',()=>{
 const m=(text,currency='GBP')=>reader.money(text,currency,'en-GB');
 assert.equal(m('£1,234.56'),1234.56);assert.equal(m('GBP 12.00'),12);assert.equal(m('-£5.00'),-5);assert.equal(m('£5.00 CR'),-5);
 assert.equal(m('$12.00'),null);assert.equal(m('US$12.00'),null);assert.equal(m('12.00 $'),null);assert.equal(m('HK$12.00'),null);
 assert.equal(m('£12.00','USD'),null);assert.equal(m('£12.00','HKD'),null);assert.equal(m('£12.00','CAD'),null);assert.equal(m('GBP 12.00','USD'),null);
 assert.equal(reader.money('$12.00','USD','en-US'),12,'US is unchanged');
 // A UK page whose amounts carry dollar signs reads nothing.
 assert.deepEqual(billing(f.text.replaceAll('£','$')).filter(i=>i.kind==='card'),[]);
 // A pound-priced card page holding a dollar amount next to the field reads that field as unknown, not as pounds.
 const mixed=billing(f.text.replace('£35.00','$35.00'));assert.equal(fieldsOf(mixed).minimum,undefined);assert.equal(fieldsOf(mixed).balance,1234.56);
 // And a GBP amount is never accepted for a card whose currency is USD.
 assert.deepEqual(plain(reader.issuerBilling(f.text,'Amex US',{...f.card,currency:'USD'},[],'C1',PROVIDERS['Amex US'].page)).filter(i=>i.kind==='card'),[]);
 const wrong=billing(f.text).find(i=>i.key==='balance');
 assert.equal(validateModel({items:[{...wrong,currency:'USD'}],nextLinkId:null},snapshot([wrong])).items.length,0,'a card item in another currency is rejected');
});

test('a UK page opened under Amex US, or a US page under Amex UK, stores nothing',()=>{
 for(const [bank,lang] of [['Amex UK','en-US'],['Amex UK','en-CA'],['Amex UK','zh-HK'],['Amex UK',''],['Amex US','en-GB'],['Amex HK','en-GB'],['Amex CA','en-GB']]){
  const {self:{CardyReader:r},document}=load(lang);
  const read=plain(r.read(bank,[{id:'x',bank,tail:'12345',currency:PROVIDERS[bank].currency}],PROVIDERS[bank].locales,PROVIDERS[bank].page));
  assert.deepEqual(read,{status:'ambiguous',patches:[]},`${bank} on ${lang||'(no lang)'}`);
  const previous=globalThis.document;globalThis.document=document;
  try{assert.deepEqual(plain(discover(bank,PROVIDERS[bank].locales,PROVIDERS[bank].page)),{status:'ambiguous',cards:[]},`${bank} discovery on ${lang||'(no lang)'}`);}finally{globalThis.document=previous;}
 }
 const previous=globalThis.document;globalThis.document={documentElement:{lang:'en-GB'},querySelectorAll:()=>[],body:{innerText:''}};
 try{assert.notEqual(discover('Amex UK',PROVIDERS['Amex UK'].locales,PROVIDERS['Amex UK'].page).status,'ambiguous');}finally{globalThis.document=previous;}
 assert.deepEqual(plain(reader.parseAmexOverview(f.text,f.heading,[{...f.card,bank:'Amex UK'}],'en-US','2030-01-01T00:00:00Z')).fields.balance,1234.56,'parsing alone is locale-free; the gate is read() and discovery');
});

test('discovered UK cards are GBP cards of the UK bank; a USD card is refused',()=>{
 const [c]=normalizeDiscoveredCards('Amex UK',[{tail:'12345',name:'Synthetic Gold'}]);
 assert.deepEqual([c.bank,c.region,c.currency,c.id],['Amex UK','UK','GBP','discovered-amex-uk-12345']);
 assert.deepEqual(normalizeDiscoveredCards('Amex UK',[{tail:'12345',name:'X',currency:'USD'}]),[]);
});

test('a card added by hand merges with the card the bank page lists, and is not duplicated',()=>{
 const manual=newWalletCard({bank:'Amex UK',name:'Amex Gold UK',tail:'5555'},'m1');
 assert.deepEqual([manual.currency,manual.region,manual.identitySource],['GBP','UK','manual']);
 const read={...normalizeDiscoveredCards('Amex UK',[{tail:'5555',name:'Preferred Rewards Gold Credit Card'}])[0],balance:1.23};
 const plan=planCardMerges({manual:[manual],bank:[read]});
 assert.deepEqual(plan,{merges:[{manualId:'m1',bankId:read.id}],ambiguous:[]});
 assert.equal(cardPresentation(read).match.product?.id,cardPresentation(manual).match.product?.id);
 // A different tail is another card.
 assert.deepEqual(planCardMerges({manual:[manual],bank:[{...read,tail:'6666',id:'b2'}]}).merges,[]);
});
