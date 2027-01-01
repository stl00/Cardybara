import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {validateModel} from '../extension-next/agent-core.js';
import {PROVIDERS as PACKAGED_PROVIDERS} from '../extension-next/providers.js';
const chasePage=PACKAGED_PROVIDERS.Chase.page;
const amexPage=PACKAGED_PROVIDERS['Amex US'].page,citiPage=PACKAGED_PROVIDERS['Citi US'].page,boaPage=PACKAGED_PROVIDERS.BOA.page;
const pageOf=bank=>bank==='Citi US'?citiPage:bank==='BOA'?boaPage:amexPage;
const context={self:{}};vm.createContext(context);
vm.runInContext(fs.readFileSync(new URL('../extension-next/reader.js',import.meta.url),'utf8'),context);
const reader=context.self.CardyReader;
const fixture=JSON.parse(fs.readFileSync(new URL('./fixtures/banks/amex-ca-overview.json',import.meta.url),'utf8'));
const hsbcFixture=JSON.parse(fs.readFileSync(new URL('./fixtures/banks/hsbc-hk-card-details.json',import.meta.url),'utf8'));
test('HSBC zh-HK labels: a debt reads positive, and the current minimum and last statement stay apart',()=>{
 const f=JSON.parse(fs.readFileSync(new URL('./fixtures/banks/hsbc-hk-zh-card-details.json',import.meta.url),'utf8'));
 assert.deepEqual(JSON.parse(JSON.stringify(reader.parseAccount(f.text,f.bank,f.card,f.locale,'2030-01-01T00:00:00Z').fields)),f.expected);
 assert.deepEqual(JSON.parse(JSON.stringify(reader.issuerDue(f.text.split('\n'),f.bank,f.card,'C1',amexPage).map(i=>[i.key,i.date]))),[['due','2030-12-19']]);
});
test('HSBC detail labels preserve credit sign and explicit zero statement/minimum',()=>{
 const f=hsbcFixture;
 const r=reader.parseAccount(f.text,f.bank,f.card,f.locale,'2026-10-26T14:00:00Z');
 assert.deepEqual(JSON.parse(JSON.stringify(r.fields)),f.expected);
 const debt=reader.parseAccount(f.text.replace('25.00','-25.00'),f.bank,f.card,f.locale,'2026-10-26T14:00:00Z');
 assert.equal(debt.fields.balance,25);
});
test('HSBC detail parser does not guess missing billing fields or confuse currencies',()=>{
 const f=hsbcFixture;
 const r=reader.parseAccount(f.text.replace('Current amount due:\n0.00 HKD\n',''),f.bank,f.card,f.locale,'2026-10-26T14:00:00Z');
 assert.equal(r.fields.statement,undefined);assert.equal(r.fields.minimum,0);
 assert.equal(reader.parseAccount(f.text+'\nRMB 100.00',f.bank,f.card,f.locale,'2026-10-26T14:00:00Z'),null);
 assert.equal(reader.parseAccount(f.text,f.bank,{...f.card,tail:'5678'},f.locale,'2026-10-26T14:00:00Z'),null);
});
test('Canada distinguishes unpaid statement and current balance using the printed tooltip',()=>{
 const result=reader.parseAmexOverview(fixture.text,fixture.heading,[fixture.card],fixture.locale,'2026-10-24T12:00:00Z');
 assert.deepEqual(JSON.parse(JSON.stringify(result.fields)),fixture.expected);
 assert.equal(result.capturedAt,'2026-10-24T12:00:00Z');
});
test('Canada never takes the following current balance as a missing minimum',()=>{
 const text=fixture.text.replace('Minimum Amount Due\n$0.00','Minimum Amount Due');
 const result=reader.parseAmexOverview(text,fixture.heading,[fixture.card],fixture.locale,'2026-10-24T12:00:00Z');
 assert.equal(result.fields.minimum,undefined);assert.equal(result.fields.balance,456.78);
});
test('ambiguous outstanding label is not silently relabelled as a statement',()=>{
 const text=fixture.text.replace('More info on remaining_statement_balance_tooltip\n','');
 const result=reader.parseAmexOverview(text,fixture.heading,[fixture.card],fixture.locale,'2026-10-24T12:00:00Z');
 assert.equal(result.fields.statement,undefined);assert.equal(result.fields.balance,undefined);
});
test('a different selected card yields no patch',()=>{
 assert.equal(reader.parseAmexOverview(fixture.text,'Other card 98765',[fixture.card],fixture.locale,'2026-10-24T12:00:00Z'),null);
});

test('US unpaid statement zero remains distinct from nonzero current total',()=>{
 const f=JSON.parse(fs.readFileSync(new URL('./fixtures/banks/amex-us-remaining-statement.json',import.meta.url),'utf8'));
 const result=reader.parseAmexOverview(f.text,f.heading,[f.card],f.locale,'2026-10-25T12:00:00Z');
 assert.deepEqual(JSON.parse(JSON.stringify(result.fields)),f.expected);
});

test('HSBC authentication pages are distinguished from unread financial fields',()=>{
 assert.equal(reader.authState('HSBC HK','/security','Password | Log on | HSBC'),'needs_login');
 assert.equal(reader.authState('HSBC HK','/security','Username | Log on | HSBC'),'needs_login');
 assert.equal(reader.authState('HSBC HK','/security','Security code | Log on | HSBC'),'needs_confirmation');
 assert.equal(reader.authState('HSBC HK','/online/dashboard','Password | Log on | HSBC'),null);
 assert.equal(reader.authState('HSBC HK','/zh-hk/','滙豐香港'),'needs_login','an ended session lands on the public home page');
 assert.equal(reader.authState('HSBC HK','/zh-hk/online/dashboard/','主頁'),null);
 assert.equal(reader.authState('Chase','/security','Password | Log on | HSBC'),null);
});

test('HSBC transaction columns determine sign without guessing merchant semantics',()=>{
 const card=hsbcFixture.card;const row={date:'04 Oct 2026',tail:card.tail,description:'Merchant',amountIn:'',amountOut:'25.00 HKD'};
 const r=reader.hsbcTransactionRows([row,{...row,description:'PAYMENT',amountIn:'30.00 HKD',amountOut:''},row],card);
 assert.deepEqual(Array.from(r.items,i=>i.value),[25,-30,25]);assert.ok(r.items.every(i=>i.status==='unknown'));assert.notEqual(r.items[0].key,r.items[2].key);assert.equal(r.items[0].date,'2026-10-04');
 for(const change of [{tail:'5678'},{date:'04 Oct'},{date:'31 Feb 2026'},{amountIn:'3.00 HKD'},{amountOut:'25.00 CAD'},{amountOut:'-25.00 HKD'}])assert.equal(reader.hsbcTransactionRows([{...row,...change}],card).items.length,0);
});
test('HK transaction rows use printed statement years, signed amounts and posting state',()=>{
 const card={id:'hk-test',currency:'HKD'},row={date:'6月28日',description:'TEST CREDIT',status:'入賬交易',amount:'-HK$600.00'};
 const r=reader.amexHkTransactionRows([row,row],card,'2026年6月29日 至 2026年7月28日');
 assert.equal(r.items.length,2);assert.equal(r.items[0].date,'2026-06-28');assert.equal(r.items[0].value,-600);assert.equal(r.items[0].status,'posted');assert.notEqual(r.items[0].key,r.items[1].key);
 assert.equal(reader.amexHkTransactionRows([row],card,'6月29日 至 7月28日').items.length,0);
 assert.equal(reader.amexHkTransactionRows([{...row,date:'2月30日'}],card,'2026年2月1日 至 2026年3月1日').items.length,0);
 assert.equal(reader.amexHkTransactionRows([row],card,'2025年6月29日 至 2026年6月28日').items.length,0);
 assert.equal(reader.amexHkTransactionRows([{...row,amount:'USD 600.00'}],card,'2026年6月29日 至 2026年7月28日').items.length,0);
});
test('HK unpaid statement remains distinct from a credit statement closing balance',()=>{
 const card={id:'hk',tail:'12345',currency:'HKD'};
 const r=reader.parseAccount('Card 12345\n未繳付月結單結欠\nHK$0.00\n月結單結欠\n6月 29o - 7月 28o\n-HK$1,357.90\n總結欠\n-HK$1,357.90\n信用限額\nHK$25,000.00','Amex HK',card,'zh-HK','2026-10-26T14:00:00Z');
 assert.equal(r.fields.statement,0);assert.equal(r.fields.statementClosing,-1357.9);assert.equal(r.fields.balance,-1357.9);assert.equal(r.fields.creditLimit,25000);
});
test('Chase detail keeps current debt, remaining bill, historical bill, due date and autopay separate',()=>{
 const card={id:'freedom',tail:'1234',currency:'USD'},p={title:'Freedom Unlimited (...1234)',fields:{currentBalance:'$44.98\n|\nShow details','lastStatementBalance-dataItem':'Last statement balance\n$44.98','remainingStatementBalance-dataItem':'$0.00','minimumPaymentDue-dataItem':'$20.00','autoPay-dataItem':'Automatic payments\nOn\n|\nDetails','ultimateRewards-dataItem':'Ultimate Rewards® points\n35,612\n|Redeem'},dataItems:[{key:'nextPaymentDueDate-dataItem',text:'Payment due date\nNov 19, 2026'}],tables:[]};
 const r=reader.chaseDetail(p,card,'C1',chasePage);assert.equal(r.items.find(i=>i.key==='statement').value,0);assert.equal(r.items.find(i=>i.key==='statementClosing').value,44.98);assert.equal(r.items.find(i=>i.key==='due').date,'2026-11-19');assert.equal(r.items.find(i=>i.key==='autopay').status,'on');assert.equal(r.items.find(i=>i.kind==='reward').value,35612);
 assert.equal(reader.chaseDetail(p,{...card,tail:'5678'},'C1',chasePage).items.length,0);
});
test('Chase transaction dates are fully evidenced and repeated credits remain separate',()=>{
 const row={date:'10/18/2026',description:'TEST REFUND\nTEST REFUND',amount:'−$23.74'},card={currency:'USD'};
 const r=reader.chaseTransactions([row,row],card);assert.equal(r.items.length,2);assert.equal(r.items[0].date,'2026-10-18');assert.equal(r.items[0].value,-23.74);assert.equal(r.items[0].status,'unknown');assert.notEqual(r.items[0].key,r.items[1].key);
 for(const date of ['10/18','02/30/2026','Oct 18'])assert.equal(reader.chaseTransactions([{...row,date}],card).items.length,0);
});
test('Chase offer summaries distinguish already added offers and reject unsupported status',()=>{
 const card={currency:'USD'},a=reader.chaseOffer({label:'1 of 20 Shop Name Up to 5% back Expiring soon Add Offer'},card,'C1','',chasePage),b=reader.chaseOffer({label:'19 of 20 Test Video $11 cash back 9 days left Success Added'},card,'C1','',chasePage);
 assert.equal(a.title,'Shop Name');assert.equal(a.status,'available');assert.equal(b.title,'Test Video');assert.equal(b.status,'added');assert.equal(b.date,'');assert.equal(reader.chaseOffer({label:'1 of 20 Shop Name 5% cash back'},card,'C1','',chasePage),null);
});
test('Chase benefit states require printed evidence and period gauge keeps 150 distinct from annual 300',()=>{
 const c={currency:'USD'},e=reader.chaseBenefitText('Complimentary membership*\nActivation required',c,'C1',chasePage);assert.equal(e.status,'requires_activation');assert.equal(e.value,null);
 assert.equal(reader.chaseBenefitText('Complimentary membership*\nActivated\nActivation required',c,'C1',chasePage),null);
 const items=reader.chaseBenefitGauge('$300 Annual Dining Credit*','$0/$150','Good through 12/31/2026',c,'C1','',chasePage);assert.equal(items[0].key,'credit_progress');assert.equal(items[0].value,0);assert.equal(items[1].key,'credit_limit');assert.equal(items[1].value,150);assert.equal(items[0].date,'2026-12-31');
});

const issuer=name=>JSON.parse(fs.readFileSync(new URL('./fixtures/banks/'+name+'.json',import.meta.url),'utf8'));
const fieldsOf=items=>Object.fromEntries(items.map(i=>[i.key,['due','statementDate'].includes(i.key)?i.date:['paymentStatus','duePartial'].includes(i.key)?i.title:i.value]));
for(const name of ['boa-card-details','boa-no-payment','sc-hk-zh-card-details','sc-hk-en-card-details','citi-card-details','citi-no-payment','citi-credit-balance'])test('issuer rules read billing fields and pass the validator: '+name,()=>{
 const f=issuer(name),items=JSON.parse(JSON.stringify(reader.issuerBilling(f.text,f.bank,f.card,[],'C1',pageOf(f.bank))));
 assert.deepEqual(fieldsOf(items),f.expected);
 const snapshot={bank:f.bank,region:f.bank==='SC HK'?'HK':'US',page:'https://example.test/account',capturedAt:'2030-01-01T00:00:00Z',aliases:[{id:'C1',cardId:f.card.id,currency:f.card.currency}],blocks:items.map(i=>({text:i.evidence})),links:[]};
 const checked=validateModel({items,nextLinkId:null},snapshot);assert.deepEqual(checked.rejected,[]);assert.equal(checked.items.length,items.length);
 // Results do not change with the product name.
 const renamed=f.text.replace(/Numbat Voyager|Bilby|Kakapo|Tuatara|Wallaby Traveler|Dingo/,'Another Product');assert.deepEqual(fieldsOf(reader.issuerBilling(renamed,f.bank,f.card,[],'C1',pageOf(f.bank))),f.expected);
});
test('a Citi US credit statement balance is the statement closing balance, by sign alone (#982)',async()=>{
 const {mvpSummary}=await import('../extension-next/mvp.js'),{applyAgentRecords}=await import('../src/agentData.js');
 const f=issuer('citi-credit-balance'),items=JSON.parse(JSON.stringify(reader.issuerBilling(f.text,f.bank,f.card,[],'C1',pageOf(f.bank))));
 assert.equal(items.some(i=>i.key==='statement'),false,'no statement amount is invented from a credit');
 const snapshot={bank:f.bank,region:'US',page:'https://example.test/account',capturedAt:'2030-01-01T00:00:00Z',aliases:[{id:'C1',cardId:f.card.id,currency:f.card.currency}],blocks:items.map(i=>({text:i.evidence})),links:[]};
 const checked=validateModel({items,nextLinkId:null},snapshot);assert.deepEqual(checked.rejected,[]);
 const card={id:f.card.id,bank:f.bank,currency:'USD',tail:f.card.tail};
 assert.equal(mvpSummary(checked.items,[card]).card.coverage[0].missing.includes('statement'),false);
 const c=applyAgentRecords({cards:[card]},checked.items.map(i=>({...i,cardId:f.card.id,bank:f.bank,method:'rules',page:snapshot.page,region:'US',capturedAt:'2030-01-02T00:00:00Z'}))).cards[0];
 assert.equal(c.statementClosing,-45);assert.equal(c.balance,-45);assert.equal(c.statement,undefined);
 // A zero or positive amount keeps today's mapping.
 for(const amount of ['$0.00','$45.00']){const r=fieldsOf(reader.issuerBilling(f.text.replace('Last Statement Balance\n-$45.00','Last Statement Balance\n'+amount),f.bank,f.card,[],'C1',pageOf(f.bank)));assert.equal(r.statement,amount==='$0.00'?0:45);assert.equal(r.statementClosing,undefined);}
 // The change is scoped to Citi US: BOA keeps its mapping.
 assert.equal(fieldsOf(reader.issuerBilling(f.text,'BOA',f.card,[],'C1',boaPage)).statement,-45);
});
test('issuer rules never mix cards or guess',()=>{
 // Only a known help word is skipped: any other word leaves a value unpaired.
 assert.equal(fieldsOf(reader.issuerBilling('Visa ending in 1234\nMinimum Payment Due:\nNone\n$500.00','BOA',{id:'x',tail:'1234',currency:'USD'},[],'C1',boaPage)).minimum,undefined);
 assert.equal(fieldsOf(reader.issuerBilling('Visa ending in 1234\nStatement Balance:\nPending\n$500.00','BOA',{id:'x',tail:'1234',currency:'USD'},[],'C1',boaPage)).statement,undefined);
 // Only a real month and day with its own label passes the validator.
 const dueItem=(title,evidence)=>({kind:'billing',cardId:'C1',key:'duePartial',title,value:null,currency:'USD',date:'',status:'unknown',evidence});
 const dueSnap=evidence=>({bank:'BOA',region:'US',page:'https://example.test',capturedAt:'2030-01-01T00:00:00Z',aliases:[{id:'C1',cardId:'x',currency:'USD'}],blocks:[{text:evidence}],links:[]});
 const passes=(title,evidence)=>validateModel({items:[dueItem(title,evidence)],nextLinkId:null},dueSnap(evidence)).items.length===1;
 assert.equal(passes('Nov 19','Total Min Payment Due:\n$35.00 due Nov 19'),true);
 for(const [title,evidence] of [['Feb 31','Total Min Payment Due:\n$35.00 due Feb 31'],['Janitor 5','Total Min Payment Due:\n$35.00 due Janitor 5'],['Nov 19','No payment due\nwas due Nov 19']])assert.equal(passes(title,evidence),false,title);
 // A full date printed with the minimum is a due date; a yearless one is never completed.
 assert.equal(fieldsOf(reader.issuerBilling('Visa ending in 1234\nTotal Min Payment Due:\nlayer\n$35.00 due Dec 19, 2030','BOA',{id:'x',tail:'1234',currency:'USD'},[],'C1',boaPage)).due,'2030-12-19');
 const f=issuer('boa-card-details'),boa=(t,others=[])=>fieldsOf(reader.issuerBilling(t,'BOA',f.card,others,'C1',boaPage)),sc=issuer('sc-hk-en-card-details'),hk=t=>fieldsOf(reader.issuerBilling(t,'SC HK',sc.card));
 for(const other of ['Visa - 5678','XXXX-XXXX-XXXX-5678','…5678','(-5678)','Ending in: 5678','Another Visa ending in 5678','••••5678','...5678','Visa x5678','*5678','• 5678','(5678)','#5678','Plain 5678 row','ends in 5678','ending with 5678','末四位 5678','尾数 5678','后四位 5678','••••5678.','ending in 5678,'])assert.deepEqual(boa(f.text+'\n'+other+'\nCurrent Balance\n$5.00'),{},other);
 for(const other of ['ending in 2030','••••2030','尾號 2030','XXXX-XXXX-XXXX-2045','Visa 5678,','Visa/5678'])assert.deepEqual(boa(f.text+'\n'+other+'\nCurrent Balance\n$5.00'),{},other);
 assert.deepEqual(boa(f.text+'\nVisa 2030',['2030']),{},'a year-shaped tail already in the wallet');
 // Phone numbers, dates, ranges, amounts and years neither identify a card nor stand in for another one.
 assert.deepEqual(boa('Visa 5678\nCall 1-800-555-1234\nCurrent Balance\n$5.00'),{},'a phone number does not identify the card');
 for(const noise of ['Call 1-800-432-1000','Call 2886-8888','01-01-2030','© 2000-2030','Statement ending 2030','Dec 19, 2030','$1,234.56','1234.56'])assert.equal(boa('Visa ending in 1234\nCurrent Balance\n$5.00\n'+noise).balance,5,noise);
 assert.equal(JSON.parse(JSON.stringify(reader.issuerBilling('Visa ending in 1234\nMinimum Payment Due\n$5.00\nCredit Limit\n$35.00','BOA',f.card,[],'C1',boaPage))).find(i=>i.key==='minimum').evidence.includes('5.00'),true);
 const window=JSON.parse(JSON.stringify(reader.issuerBilling('Visa ending in 1234\nMinimum Payment Due\n$35.00\nNote\nMinimum Payment Due\n$35.00','BOA',f.card,[],'C1',boaPage))).find(i=>i.key==='minimum');assert.match(window.evidence,/35\.00/);
 assert.deepEqual(boa('No card here\nCurrent Balance\n$5.00'),{},'card not identified');
 assert.equal(boa('Visa ending in 1234\nCurrent Balance\n-$1,234.56').balance,-1234.56,'a negative amount is not a card number');
 assert.deepEqual(boa('Visa ending in 1234\nCurrent Balance\n$5.00'),{balance:5},'nothing invented');
 assert.equal(boa('Visa ending in 1234\nPayment Due Date\nDec 19').due,undefined,'yearless English date');
 assert.equal(boa('Visa ending in 1234\nPayment Due Date\n12/19/2030\nDue Date\n12/20/2030').due,undefined,'conflicting dates');
 assert.equal(hk(sc.text).due,'2030-12-19');assert.equal(hk(sc.text.replace('19/12/2030','03/04/2030')).due,'2030-04-03','SC HK prints day first');
 assert.equal(boa('Visa ending in 1234\nMinimum Payment Due\n$5.00\nNo payment due').paymentStatus,undefined);assert.equal(boa('Visa ending in 1234\nPayment Due Date\n12/19/2030\nNo payment due').paymentStatus,undefined);
 // Evidence is the labelled line carrying the value, and only forms the validator accepts are parsed.
 const late=JSON.parse(JSON.stringify(reader.issuerBilling('Visa ending in 1234\nMinimum Payment Due\nNot available\nMinimum Payment Due\n$5.00','BOA',f.card,[],'C1',boaPage))).find(i=>i.key==='minimum');assert.match(late.evidence,/5\.00/);
 for(const form of ['Dec. 19, 2030','Sept 19, 2030','19 Dec, 2030','19 Dec. 2030'])assert.equal(boa('Visa ending in 1234\nPayment Due Date\n'+form).due,undefined,form);
 assert.equal(fieldsOf(reader.issuerBilling('尾號 8765\n還款到期日\n12月19日','SC HK',sc.card)).duePartial,'12月19日');
 assert.equal(fieldsOf(reader.issuerBilling('尾號 8765\n最後還款日期\n12月19日','SC HK',sc.card)).duePartial,undefined,'only labels the validator accepts');
 // Other banks without a known order accept no numeric date.
 assert.equal(reader.issuerDue(['Payment Due Date','03/04/2030'],'HSBC HK',{tail:'1',currency:'HKD'}).length,0);
 const snapshot={bank:'SC HK',region:'HK',page:'https://example.test/account',capturedAt:'2030-01-01T00:00:00Z',aliases:[{id:'C1',cardId:'x',currency:'HKD'}],blocks:[{text:'Payment Due Date\n04/03/2030'},{text:'Payment Due Date\n19/12/2030'}],links:[]};
 // Day first at SC HK: the month-first reading of the same text does not pass.
 const item=(date,evidence)=>({kind:'billing',cardId:'C1',key:'due',title:'Payment due date',value:null,currency:'HKD',date,status:'unknown',evidence});
 assert.equal(validateModel({items:[item('2030-04-03','Payment Due Date\n04/03/2030')],nextLinkId:null},snapshot).items.length,0);assert.equal(validateModel({items:[item('2030-03-04','Payment Due Date\n04/03/2030')],nextLinkId:null},snapshot).items.length,1);assert.equal(validateModel({items:[item('2030-12-19','Payment Due Date\n19/12/2030')],nextLinkId:null},snapshot).items.length,1);
});
test('Amex HK statement: the remaining balance when printed, otherwise the statement balance',()=>{
 const card={id:'hk',bank:'Amex HK',tail:'13579',currency:'HKD'},run=text=>JSON.parse(JSON.stringify(reader.amexHkMvp('••••13579\n'+text,card))).map(i=>[i.key,i.value]);
 assert.deepEqual(Object.fromEntries(run('月結單結欠\nMore info on statement_balance_tooltip\nHK$30.00\n總結欠\nMore info on total_balance_tooltip\nHK$123.45')),{statement:30,statementClosing:30,balance:123.45});
 assert.equal(Object.fromEntries(run('月結單結欠\nHK$30.00\n未繳付月結單結欠\nHK$23.45\n總結欠\nHK$123.45')).statement,23.45);
 assert.deepEqual(run('總結欠\nHK$123.45'),[['balance',123.45]],'neither printed, so unknown');
 assert.equal(Object.fromEntries(run('未繳付月結單結欠\n待更新\n月結單結欠\nHK$30.00\n總結欠\nHK$123.45')).statement,undefined,'a printed remaining balance that cannot be read stays unknown');
 assert.equal(Object.fromEntries(run('月結單結欠\n-HK$30.00\n總結欠\nHK$123.45')).statement,undefined,'a credit is not an amount owed');
 const noPay=run('未繳付月結單結欠\nHK$0.00\n暫時毋須付款\n總結欠\n-HK$1,234.50');assert.deepEqual(noPay.find(i=>i[0]==='balance'),['balance',-1234.5]);assert.ok(noPay.some(i=>i[0]==='paymentStatus'));
});
test('Amex US prints its due date on the next line, and a missing year stays missing',()=>{
 const due=text=>JSON.parse(JSON.stringify(reader.issuerDue(text.split('\n'),'Amex US',{tail:'12345',currency:'USD'},'C1',amexPage))).map(i=>[i.key,i.date||i.title]);
 assert.deepEqual(due('Your Payment is Due on\nNovember 19'),[['duePartial','November 19']]);
 assert.deepEqual(due('Your Payment is Due on\nNovember 19, 2030'),[['due','2030-11-19']]);
 assert.deepEqual(due('Your Payment is Due on\nMake Payment'),[]);
});
test('the validator accepts a yearless Amex US due date only as printed',async()=>{
 const {billingObservation}=await import('../extension-next/agent-core.js'),item=(title,evidence)=>({kind:'billing',key:'duePartial',title,value:null,date:'',status:'unknown',evidence});
 assert.equal(billingObservation(item('November 19','[C1]\nYour Payment is Due on\nNovember 19')),true);
 assert.equal(billingObservation(item('November 19','[C1]\nYour Payment is Due on\nNovember 18')),false);
 assert.equal(billingObservation(item('February 30','[C1]\nYour Payment is Due on\nFebruary 30')),false);
});
test('Amex US billing from its card page, with the wording it prints',()=>{
 const card={id:'us',bank:'Amex US',tail:'12345',currency:'USD'},run=(text,other=[])=>JSON.parse(JSON.stringify(reader.issuerBilling(text,'Amex US',card,other,'C1',amexPage)));
 const owed='Quokka ••••12345\nStatement Balance\nMore info on statement_balance_tooltip\n$321.00\nSep 22 - Oct 21\nYour Payment is Due on\nNovember 19\nMinimum Payment Due\nMore info on minimum_payment_due_tooltip\n$35.00\nTotal Balance\nMore info on total_balance_tooltip\n$1,234.56';
 assert.deepEqual(Object.fromEntries(run(owed).map(i=>[i.key,i.value??i.title])),{balance:1234.56,statement:321,minimum:35,duePartial:'November 19'});
 assert.deepEqual(run(owed+'\nOther ••••67890',['67890']),[],'another registered card on the page stops it');
 const clear=run('Quokka ••••12345\nRemaining Statement Balance\n$0.00\nPayment not required at this time\nTotal Balance\n$67.89');assert.equal(clear.find(i=>i.key==='paymentStatus')?.title,'Payment not required at this time');assert.equal(clear.find(i=>i.key==='statement')?.value,0);
 assert.ok(!run(owed+'\nPayment not required at this time').some(i=>i.key==='paymentStatus'),'a minimum or due date outranks the notice');
});
test('Amex US due date: labelled full date only',()=>{
 const due=text=>JSON.parse(JSON.stringify(reader.issuerDue(text.split('\n'),'Amex US',{tail:'12345',currency:'USD'},'C1',amexPage)));
 assert.equal(due('Payment Due Date\nDec 19, 2030')[0].date,'2030-12-19');assert.equal(due('Payment Due Date\n12/03/2030')[0].date,'2030-12-03');assert.equal(due('Payment Due Date\nDec 19').length,0);assert.equal(due('Minimum Amount Due\n$0.00').length,0);
});
test('Citi US reads month-first dates, leaves missing fields unknown and reports rewards as not collected',async()=>{
 const f=issuer('citi-card-details'),citi=t=>fieldsOf(reader.issuerBilling(t,'Citi US',f.card,[],'C1',citiPage));
 assert.equal(citi('Card ending in 2345\nPayment Due Date\n12/03/2030').due,'2030-12-03');
 assert.equal(citi('Card - 2345\nPayment due on Dec 3, 2030').due,'2030-12-03');assert.deepEqual(JSON.parse(JSON.stringify(reader.issuerDue(['Payment due on Dec 3, 2030'],'BOA',{tail:'2345',currency:'USD'},'C1',boaPage))),[],'one bank\'s wording does not reach another');assert.equal(citi('Card - 2345\nPayment due on Dec 3').due,undefined,'no year, no date');
 assert.deepEqual(citi('Card ending in 2345\nCurrent Balance\n$5.00'),{balance:5},'nothing invented');
 assert.deepEqual(citi('Card ending in 2345\nCurrent Balance\n$5.00\nOther Card ending in 6789'),{},'another card in scope');
 const {mvpSummary}=await import('../extension-next/mvp.js'),r=mvpSummary([],[{id:'a',bank:'Citi US'}]);assert.equal(r.reward.status,'not_collected');
});
test('Citi US is a registered provider with exact hosts',async()=>{
 const {PROVIDERS,ACTIVE_BANKS,allowed,guidedPage}=await import('../extension-next/providers.js'),manifest=JSON.parse(fs.readFileSync(new URL('../extension-next/manifest.json',import.meta.url),'utf8'));
 assert.ok(ACTIVE_BANKS.includes('Citi US'));assert.equal(PROVIDERS['Citi US'].currency,'USD');assert.deepEqual(PROVIDERS['Citi US'].locales,['en-US']);
 for(const host of PROVIDERS['Citi US'].hosts)assert.ok(manifest.host_permissions.includes('https://'+host+'/*'),host);
 assert.equal(allowed('Citi US',PROVIDERS['Citi US'].url),true);assert.equal(guidedPage('Citi US','https://online.citi.com/US/ag/dashboard'),true);
 for(const url of ['https://citi.com.evil.test/','https://evil.test/www.citi.com','http://online.citi.com/','https://online.citi.com:8443/','https://creditcards.citi.com/','https://online.citi.com/US/logout','https://user:x@online.citi.com/'])assert.equal(allowed('Citi US',url),false,url);
 const seed=JSON.parse(fs.readFileSync(new URL('../public/data.example.json',import.meta.url),'utf8'));assert.ok(seed.connections.some(c=>c.bank==='Citi US'));
});
