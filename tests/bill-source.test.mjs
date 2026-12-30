// A card's bill comes from one source and one billing cycle (stl00/Cardybara#1615, docs/BILLS.md). Everything goes through
// applyPlaid, the only place the two sources meet. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {applyPlaid} from '../src/plaidCards.js';
import {applyCardEdits} from '../src/cardEdits.js';
import {cardDue,latestNoPayment} from '../src/agentData.js';
import {PAYMENT_MARKS_KEY,paymentGroup,paymentItem,paymentView,readPaymentMarks,tileDue} from '../src/paymentStates.js';
import {billReminders} from '../src/reminders.js';
import {LIVE_KEY,applyLive} from '../src/live.js';
import {joinCards} from '../src/cardMerge.js';
import {runCardMerges} from '../src/cardMergeFlow.js';
import {WALLET_CARDS_KEY,mergeWalletCards,newWalletCard} from '../src/walletRegistry.js';

const BILL=['statement','minimum','due','duePartial','statementDate','paymentStatus'];
const at=day=>day+'T15:00:00.000Z',unix=day=>Date.parse(at(day))/1000;
/** A card as the plug-in leaves it: `fields` maps a field to its value, read on `day` or on its own day in `days`. */
const page=(fields,day='2026-06-16',days={})=>({id:'w1',bank:'Chase',currency:'USD',tail:'1234',name:'Synthetic',updated:day,...fields,
 fieldDates:Object.fromEntries(Object.keys(fields).map(k=>[k,at(days[k]||day)])),
 fieldSources:Object.fromEntries(Object.keys(fields).map(k=>[k,{method:'rules-evidence-validated'}]))});
const plaid=(extra={},readOn='2026-06-17')=>({itemId:'item_1',accountId:'acc_1',institution:'Chase',name:'Synthetic',mask:'1234',currency:'USD',balance:null,available:null,limit:null,
 statementBalance:null,statementDate:null,minimumPayment:null,dueDate:null,isOverdue:false,aprs:[],readAt:unix(readOn),...extra});
const apply=(card,p)=>applyPlaid({cards:[card]},[p],{pairs:[['w1',p]]}).cards[0];
const billOf=c=>Object.fromEntries(BILL.filter(k=>c[k]!=null).map(k=>[k,c[k]]));
const fromPlaid=c=>BILL.filter(k=>c[k]!=null&&c.fieldSources[k]?.method==='plaid');

// One bill a month: closes on the 15th, due on the 10th of the next month.
const MAY={statementBalance:200,minimumPayment:25,statementDate:'2026-05-15',dueDate:'2026-06-10'};
const JUN={statementBalance:300,minimumPayment:35,statementDate:'2026-06-15',dueDate:'2026-07-10'};
const JUL={statementBalance:400,minimumPayment:45,statementDate:'2026-07-15',dueDate:'2026-08-10'};
const asBill=c=>({statement:c.statementBalance,minimum:c.minimumPayment,due:c.dueDate,statementDate:c.statementDate});
const NEW={statement:300,minimum:35,due:'2026-07-10'};

test('the three reported cases: an older Plaid statement read later changes nothing',()=>{
 const old=plaid({...MAY,statementDate:null});
 assert.deepEqual(billOf(apply(page(NEW),old)),NEW,'1: the new bill is not replaced');
 assert.deepEqual(billOf(apply(page(NEW),{...old,dueDate:null})),NEW,'2: no due date from another cycle');
 assert.deepEqual(billOf(apply(page(NEW,'2026-06-16',{statement:'2026-06-18'}),old)),NEW,'3: one field read later does not split the bill');
});

// Plug-in bill of June × Plaid's cycle. `bank`: the plug-in's bill as it was; `plaid`: Plaid's whole bill; `fill`: the
// plug-in's figures with Plaid's for the rest.
const HELD={
 complete:{statement:301,minimum:36,due:'2026-07-10',statementDate:'2026-06-15'},
 'due only':{due:'2026-07-10'},
 'amounts and due':{statement:301,due:'2026-07-10'},
 'amounts and statement date':{statement:301,minimum:36,statementDate:'2026-06-15'},
 'yearless due':{statement:301,duePartial:'Jul 10'},
 'undated amounts':{statement:301,minimum:36},
 absent:{},
};
const EXPECT={
 complete:['bank','bank','plaid'],'due only':['bank','fill','plaid'],'amounts and due':['bank','fill','plaid'],
 'amounts and statement date':['bank','fill','plaid'],'yearless due':['bank','fill','plaid'],
 // Nothing dates the page's amounts but the day they were read: five days after June's statement closed.
 'undated amounts':['bank','fill','plaid'],absent:['plaid','plaid','plaid'],
};
for(const [name,held] of Object.entries(HELD))for(const [i,[cycleName,cycle]] of [['older',MAY],['same',JUN],['newer',JUL]].entries())for(const order of ['plug-in first','Plaid first']){
 test(`plug-in ${name}, Plaid ${cycleName} cycle, ${order}`,()=>{
  // A statement cannot be read before it closes, so for July "Plaid first" is the same day, a few hours apart.
  const read='2026-06-20',plaidRead=cycle===JUL?'2026-07-16':order==='Plaid first'?'2026-06-18':'2026-06-22';
  const card=page(held,read),p=plaid(cycle,plaidRead),want=EXPECT[name][i];
  if(cycle===JUL&&order==='Plaid first')for(const k of Object.keys(card.fieldDates))card.fieldDates[k]=at(plaidRead).replace('T15','T18');
  const out=apply(card,p);
  const {due,...rest}=asBill(cycle);
  assert.deepEqual(billOf(out),want==='bank'?held:want==='plaid'?asBill(cycle):{...rest,...(held.duePartial?{}:{due}),...held});
  assert.deepEqual(fromPlaid(out),BILL.filter(k=>out[k]!=null&&(want==='plaid'||want==='fill'&&!(k in held))));
  for(const k of fromPlaid(out))assert.equal(out.fieldDates[k],new Date(p.readAt*1000).toISOString(),'dated by Plaid\'s read');
  for(const k of BILL)if(out[k]==null)assert.ok(!(k in out.fieldDates)&&!(k in out.fieldSources),k+' leaves no date or source behind');
 });
}

test('statement dates decide before due dates, and a few days apart is one cycle',()=>{
 const held={...HELD.complete};
 assert.deepEqual(billOf(apply(page(held),plaid({...JUN,statementDate:'2026-06-16',dueDate:'2026-07-11'}))),held,'an issue day and a weekend shift');
 assert.deepEqual(billOf(apply(page(held),plaid({...MAY,dueDate:'2026-07-10'}))),held,'Plaid gives the next due date with the last statement');
 assert.deepEqual(billOf(apply(page({statement:301,statementDate:'2026-06-15',due:'2026-07-10'}),plaid({...JUN,dueDate:'2026-08-10'}))),{statement:301,minimum:35,statementDate:'2026-06-15',due:'2026-07-10'},'the same statement gives the minimum, and the page keeps its due date');
});

test('a date an earlier page read left behind does not decide the cycle',()=>{
 // The due date is fresh; the statement date is from April's page.
 const stale=page({statement:300,due:'2026-07-10',statementDate:'2026-04-15'},'2026-06-16',{statementDate:'2026-04-16'});
 assert.equal(apply(stale,plaid(MAY)).due,'2026-07-10');
 const may=page({statement:301,due:'2026-07-10',statementDate:'2026-05-15'},'2026-06-16',{statementDate:'2026-05-16'});
 assert.equal(apply(may,plaid(JUN)).statement,301,'the same cycle by its fresh due date');
 // The statement date is fresh; the due date is from May's page.
 const staleDue=page({statement:300,due:'2026-06-10',statementDate:'2026-06-15'},'2026-06-16',{due:'2026-05-16'});
 assert.deepEqual(billOf(apply(staleDue,plaid(MAY))),{statement:300,statementDate:'2026-06-15'},'a due date before the closing day is not this bill\'s');
});

test('figures a partial read left from the bill before never stand beside this bill',()=>{
 const may='2026-05-16',june=asBill(JUN);
 const leftovers=[
  page({statement:200,minimum:25,due:'2026-07-10'},'2026-06-16',{statement:may,minimum:may}),
  page({statement:300,minimum:35,due:'2026-06-10',statementDate:'2026-06-15'},'2026-06-16',{due:may}),
  page({statement:200,minimum:25,due:'2026-06-10',statementDate:'2026-06-15'},may,{statementDate:'2026-06-16'}),
  page({statement:300,minimum:35,due:'2026-06-10'},'2026-06-18',{due:may}),
 ];
 for(const card of leftovers)assert.deepEqual(billOf(apply(card,plaid(JUN))),june);
 assert.deepEqual(billOf(apply(leftovers[0],plaid({...JUN,statementDate:null}))),NEW,'also without a closing day');
 assert.deepEqual(billOf(apply(leftovers[0],plaid(MAY))),{due:'2026-07-10'},'last month\'s amounts are not this bill\'s');
 // Superseded readings do not stop a fill.
 assert.deepEqual(billOf(apply(page({due:'2026-07-10',paymentStatus:'No payment due'},'2026-06-20',{paymentStatus:'2026-05-25'}),plaid(JUN))),june);
 assert.equal(apply(page({due:'2026-06-10',duePartial:'Jul 10'},'2026-06-20',{due:may}),plaid(JUN)).statement,300);
});

test('a page that gives only a newer statement date leaves the bill unread, not last month\'s',()=>{
 const card=page({statementDate:'2026-06-15'});
 assert.deepEqual(billOf(apply(card,plaid(MAY))),{statementDate:'2026-06-15'});
 for(const cycle of [JUN,JUL])assert.deepEqual(billOf(apply(card,plaid(cycle))),asBill(cycle));
});

test('Plaid\'s closing day a few days late does not drop the page\'s own bill',()=>{
 const read=page({statement:301,minimum:36,due:'2026-07-10'},'2026-06-15');
 assert.deepEqual(billOf(apply(read,plaid({...JUN,statementDate:'2026-06-16',dueDate:null}))),{statement:301,minimum:36,due:'2026-07-10',statementDate:'2026-06-16'});
 const printed=page({statement:301,due:'2026-07-10',statementDate:'2026-06-15'},'2026-06-16');
 assert.deepEqual(billOf(apply(printed,plaid({...JUN,statementDate:'2026-06-18',dueDate:null}))),{statement:301,minimum:35,due:'2026-07-10',statementDate:'2026-06-15'});
 // Read apart from the date, between the two closing days.
 const apart=page({minimum:36,statementDate:'2026-06-15'},'2026-06-20',{minimum:'2026-06-17'});
 assert.equal(apply(apart,plaid({...JUN,statementDate:'2026-06-18',dueDate:null})).minimum,36);
 // Due dates a week apart: the earlier one says when this bill was on the page.
 assert.equal(apply(page({statement:301,due:'2026-07-10'},'2026-06-25',{statement:'2026-06-21'}),plaid({statementBalance:300,dueDate:'2026-07-17'})).statement,301);
 // 48 days after a late issue day is the next bill's due date.
 assert.deepEqual(billOf(apply(page({statement:300,due:'2026-07-06'},'2026-06-17'),plaid({...MAY,statementDate:'2026-05-19',dueDate:null}))),{statement:300,due:'2026-07-06'});
});

test('Plaid\'s last statement with the next due date is not taken for the new bill',()=>{
 const rolled=plaid({...MAY,dueDate:'2026-07-10'},'2026-06-22');
 for(const held of [{statement:301,due:'2026-07-10'},{due:'2026-07-10'},{statement:301,duePartial:'Jul 10'}])assert.deepEqual(billOf(apply(page(held,'2026-06-20'),rolled)),held);
 assert.deepEqual(billOf(apply(page({statement:201,statementDate:'2026-05-15'},'2026-05-20'),rolled)),asBill({...MAY,dueDate:'2026-07-10'}),'nor filled beside the page\'s old amount: Plaid\'s whole bill keeps the date');
 assert.deepEqual(billOf(apply(page({}),rolled)),asBill({...MAY,dueDate:'2026-07-10'}),'alone, Plaid\'s bill is shown as Plaid gives it');
});

test('a passed date takes what was read with it along',()=>{
 const card=page({statement:200,due:'2026-06-10',minimum:35},'2026-07-04',{statement:'2026-05-16',due:'2026-05-16'});
 assert.deepEqual(billOf(apply(card,plaid(MAY,'2026-07-05'))),{minimum:35});
});

test('dates from two bills ago do not let a bill between them replace a newer amount',()=>{
 const card=page({statement:400,due:'2026-06-10',statementDate:'2026-05-15'},'2026-07-20',{due:'2026-05-16',statementDate:'2026-05-16'});
 assert.deepEqual(billOf(apply(card,plaid(JUN,'2026-07-21'))),{statement:400});
 const together=page({statement:200,due:'2026-06-10',statementDate:'2026-05-15'},'2026-07-20');
 assert.equal(apply(together,plaid(MAY,'2026-07-21')).due,'2026-06-10','read together they are one bill, as on a card with no new statement');
});

test('a read with only an amount does not take the due date and its reminder away',()=>{
 for(const held of [{statement:300},{minimum:35},{minimum:0},{statement:300,minimum:35}]){
  const out=apply(page(held,'2026-07-04'),plaid(JUN,'2026-07-05')),view=paymentView([out],[],'2026-07-05');
  assert.equal(out.due,'2026-07-10');assert.equal(view.action,1,JSON.stringify(held));
 }
});

test('the days around a closing day, for a page without a date',()=>{
 const held={statement:301},all=asBill(JUN),fill={...all,statement:301};
 // Closed on 15 June; the page can be a day late; from 11 July the next statement cannot be ruled out, and after 18 July it
 // must be out. In between the bill with a due date is shown.
 for(const [read,want] of [['2026-06-14',all],['2026-06-15',all],['2026-06-16',all],['2026-06-17',fill],['2026-07-10',fill],['2026-07-11',all],['2026-07-18',all],['2026-07-19',held]])
  assert.deepEqual(billOf(apply(page(held,read),plaid(JUN,'2026-07-14'))),want,read);
 // Only a due date: closed 21 days before it at the latest.
 const p=plaid({...JUN,statementDate:null},'2026-07-14'),{statementDate,...undated}=all;
 for(const [read,want] of [['2026-06-16',undated],['2026-06-17',undated],['2026-06-20',undated],['2026-06-21',{...undated,statement:301}],['2026-07-10',{...undated,statement:301}],['2026-07-11',undated],['2026-07-22',undated],['2026-07-23',held]])
  assert.deepEqual(billOf(apply(page(held,read),p)),want,read);
});

test('an amount read around the closing day, apart from the date, may be the last bill\'s and gives way to Plaid\'s',()=>{
 for(const [read,want] of [['2026-06-15',300],['2026-06-16',300],['2026-06-17',301]])
  assert.deepEqual(billOf(apply(page({statement:301,due:'2026-07-10'},'2026-06-20',{statement:read}),plaid(JUN))),{...asBill(JUN),statement:want},read);
 // Without a closing day it can have closed as late as 21 days before the due date.
 for(const [read,want] of [['2026-06-20',300],['2026-06-21',301]])
  assert.equal(apply(page({statement:301,due:'2026-07-10'},'2026-06-25',{statement:read}),plaid({...JUN,statementDate:null},'2026-06-26')).statement,want,read);
});

test('a page with its own date is not judged by the day it was read',()=>{
 for(const read of ['2026-06-15','2026-06-17','2026-06-20']){
  const card=due=>page({statement:301,minimum:36,due},read),late=plaid({...JUN,statementDate:'2026-06-16',dueDate:null});
  // 21 days to pay, and Plaid's closing day a day late.
  assert.deepEqual(billOf(apply(card('2026-07-06'),late)),{statement:301,minimum:36,due:'2026-07-06',statementDate:'2026-06-16'},read);
  assert.deepEqual(billOf(apply(card('2026-06-26'),late)),{statement:301,minimum:36,due:'2026-06-26'},read+', not certain: the page\'s whole bill stays');
 }
});

test('seven days apart is one cycle, eight is not',()=>{
 const held={statement:301,due:'2026-07-10'};
 assert.equal(apply(page(held),plaid({statementBalance:300,dueDate:'2026-07-17'})).statement,301);
 assert.equal(apply(page(held),plaid({statementBalance:300,dueDate:'2026-07-18'})).statement,300);
 assert.equal(apply(page(held),plaid({statementBalance:300,dueDate:'2026-07-02'})).statement,301);
});

test('a statement date on one side and only a due date on the other',()=>{
 const held={statement:301,statementDate:'2026-06-15'};
 assert.deepEqual(billOf(apply(page(held),plaid({...JUN,statementDate:null}))),{...asBill(JUN),...held},'25 days after closing can only be that bill');
 assert.deepEqual(billOf(apply(page(held),plaid({...MAY,statementDate:null}))),held);
 assert.equal(apply(page(held),plaid({...JUL,statementDate:null},'2026-07-16')).due,'2026-08-10');
});

test('42 days after the page\'s closing day is the next bill, up to 41 the same, and both ways round',()=>{
 const held={statement:301,statementDate:'2026-06-15'},on=dueDate=>billOf(apply(page(held),plaid({statementBalance:999,dueDate})));
 assert.equal(on('2026-08-03').statement,999);assert.deepEqual(on('2026-08-02'),{statement:999,due:'2026-08-02'},'48 days: the next one, from a closing day dated late');
 assert.deepEqual(on('2026-07-27'),{statement:999,due:'2026-07-27'},'42 days');assert.deepEqual(on('2026-07-26'),{...held,due:'2026-07-26'});
 assert.deepEqual(on('2026-06-29'),{...held,due:'2026-06-29'});assert.deepEqual(on('2026-06-28'),{statement:999,due:'2026-06-28'},'13 days: not certain');
 const dueOnly={statement:301,due:'2026-07-10'},closed=statementDate=>billOf(apply(page(dueOnly,'2026-06-20'),plaid({statementBalance:999,statementDate})));
 assert.deepEqual(closed('2026-05-15'),dueOnly);assert.deepEqual(closed('2026-06-15'),{...dueOnly,statementDate:'2026-06-15'});
 assert.deepEqual(closed('2026-07-15'),{statement:999,statementDate:'2026-07-15'});
});

test('a year end: a yearless January due date is after a December one',()=>{
 const card=page({statement:300,duePartial:'Jan 10'},'2026-12-16');
 assert.deepEqual(billOf(apply(card,plaid({statementBalance:200,dueDate:'2026-12-10'},'2026-12-17'))),{statement:300,duePartial:'Jan 10'});
 assert.equal(apply(card,plaid({statementBalance:400,dueDate:'2027-02-10'},'2027-01-17')).due,'2027-02-10');
});

test('a bank answer that nothing is due stays until Plaid has a later statement',()=>{
 const paid=page({due:'2026-07-10',paymentStatus:'No payment due'},'2026-06-16',{paymentStatus:'2026-07-02'});
 for(const p of [plaid(MAY,'2026-07-03'),plaid(JUN,'2026-07-03'),plaid({...JUN,statementDate:null},'2026-07-03')]){
  const out=apply(paid,p);
  assert.ok(latestNoPayment(out));assert.deepEqual(billOf(out),billOf(paid),'nothing is filled into it');
 }
 const early=day=>page({paymentStatus:'No payment due'},day);
 // Without a closing day the statement can have closed as late as 21 days before the due date.
 for(const [p,shown,before] of [[plaid(JUN,'2026-06-25'),'2026-06-17','2026-06-16'],[plaid({...JUN,statementDate:null},'2026-06-25'),'2026-06-21','2026-06-20']]){
  assert.ok(latestNoPayment(apply(early(shown),p)),'paid early');
  assert.equal(apply(early(before),p).due,'2026-07-10','the page may not have shown the new statement yet');
 }
 for(const p of [plaid(JUL,'2026-07-16'),plaid({...JUL,statementDate:null},'2026-07-16')]){
  const out=apply(paid,p);
  assert.equal(latestNoPayment(out),false);assert.equal(out.paymentStatus,undefined);assert.equal(cardDue(out).date,'2026-08-10','the next bill is not hidden');
 }
});

test('live amounts still take the newest read, whichever source the bill came from',()=>{
 const card=page({...NEW,balance:900,available:100,creditLimit:1000},'2026-06-16',{available:'2026-06-20'});
 const out=apply(card,plaid({...MAY,balance:950,available:50,limit:1000}));
 assert.deepEqual([out.balance,out.available,out.due],[950,100,'2026-07-10']);
 assert.deepEqual([out.fieldSources.balance.method,out.fieldSources.available.method,out.fieldSources.due.method],['plaid','rules-evidence-validated','rules-evidence-validated']);
 assert.equal(out.fieldDates.balance,at('2026-06-17'));
});

test('what an earlier pass took from Plaid is not taken for the page\'s reading',()=>{
 const filled=apply(page({due:'2026-07-10'},'2026-06-20'),plaid(JUN));
 assert.deepEqual(fromPlaid(filled),['statement','minimum','statementDate']);
 assert.deepEqual(billOf(apply(filled,plaid(MAY))),{due:'2026-07-10'});
 assert.deepEqual(billOf(apply(apply(page({}),plaid(JUN)),plaid({...JUN,minimumPayment:null}))),{statement:300,due:'2026-07-10',statementDate:'2026-06-15'});
});

test('a Plaid card with no bill leaves the card\'s bill alone; a typed bill is still laid on top',()=>{
 assert.deepEqual(billOf(apply(page(NEW),plaid({balance:5}))),NEW);
 const typed=[{cardId:'w1',bill:{at:at('2026-06-19'),statement:310,minimum:40,due:'2026-07-12'}}];
 const [out]=applyCardEdits([apply(page(NEW),plaid(MAY))],typed);
 assert.deepEqual([out.statement,out.minimum,out.due],[310,40,'2026-07-12']);
});

test('a handled bill does not come back, and the overview counts the chosen bill',()=>{
 const today='2026-06-18',before=paymentItem(page(NEW),[],today),marks=[{key:before.key,at:at('2026-06-16')}];
 const out=apply(page(NEW),plaid(MAY)),item=paymentItem(out,marks,today);
 assert.equal(item.key,before.key);assert.ok(item.handled);
 assert.equal(tileDue(out,marks,today),null);
 assert.equal(paymentView([out],marks,today).action,0);
 assert.equal(paymentView([out],[],today).items[0].state,'due','unmarked, it is June\'s bill, not May\'s overdue one');
 const next=paymentItem(apply(page(NEW),plaid(JUL,'2026-07-16')),marks,'2026-07-16');
 assert.equal(next.handled,false);assert.equal(next.cycle.date,'2026-08-10');
});

test('over generated readings: one source or one proven cycle, no order of arrival, and twice equals once',()=>{
 // mulberry32: no short period, so the wallets differ.
 let seed=1615;const rnd=()=>{seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;},pick=a=>a[Math.floor(rnd()*a.length)];
 const add=(d,n)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10);
 const MONTH=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
 const seen={bank:0,plaid:0,mixed:0,kept:0};
 for(let n=0;n<4000;n++){
  // Bills 28-31 days apart, due 21-25 days after closing. An amount names its bill, so a mix can be seen.
  const grace=21+Math.floor(rnd()*5),closes=[add('2026-09-01',Math.floor(rnd()*28))];
  for(let i=0;i<5;i++)closes.push(add(closes.at(-1),28+Math.floor(rnd()*4)));
  const bill=i=>({closed:closes[i],due:add(closes[i],grace),statement:1000+i,minimum:100+i});
  const current=day=>closes.findLastIndex(c=>c<day);
  // The page is read once or twice; each read may miss fields, and the newest reading of each field is kept.
  const card=page({}),cycleOf={};
  for(const day of [add(closes[1],1+Math.floor(rnd()*30)),add(closes[2],1+Math.floor(rnd()*60))].slice(Math.floor(rnd()*2))){
   const i=current(day),b=bill(i),yearless=rnd()<.3;
   const read={statement:b.statement,minimum:b.minimum,statementDate:b.closed,...(yearless?{duePartial:`${MONTH[+b.due.slice(5,7)-1]} ${+b.due.slice(8)}`}:{due:b.due})};
   for(const [k,v] of Object.entries(read))if(rnd()<.6){card[k]=v;card.fieldDates[k]=at(day);card.fieldSources[k]={method:'rules-evidence-validated'};cycleOf[k]=i;}
  }
  const j=Math.floor(rnd()*5),b=bill(j),maybe=v=>rnd()<.75?v:null;
  // Plaid's closing day can be up to two days late, and its due date can already be the next one.
  const issued=add(b.closed,rnd()<.7?0:1+Math.floor(rnd()*2)),rolled=rnd()<.15;
  const p=plaid({statementBalance:maybe(b.statement),minimumPayment:maybe(b.minimum),dueDate:maybe(rolled?bill(j+1).due:b.due),statementDate:rolled?issued:maybe(issued)},add(b.closed,1+Math.floor(rnd()*50)));
  const out=apply(card,p),keys=Object.keys(billOf(out)),mine=fromPlaid(out),bank=keys.filter(k=>!mine.includes(k));
  const say=()=>JSON.stringify({card,p,out});
  if(mine.length&&bank.length){
   seen.mixed++;
   // A due date that Plaid already moved on belongs to the next bill, and fills that one alone.
   const of=rolled&&mine.join()==='due'?j+1:j;
   for(const k of bank)assert.equal(cycleOf[k],of,'mixed fields share one cycle: '+k+' '+say());
  }else seen[mine.length?'plaid':'bank']++;
  const figures=['statement','minimum','due','duePartial'].filter(k=>k in cycleOf),newest=Math.max(...Object.values(cycleOf));
  const plaidBill=['statementBalance','minimumPayment','dueDate'].some(k=>p[k]!=null);
  for(const k of bank)assert.equal(out[k],card[k],'the page\'s own value');
  if(plaidBill&&figures.length){
   // Plaid's bill never replaces a newer one, and with its closing day known it is not hidden by an older one.
   // A Plaid bill without any date cannot be placed; it is used only when the page has no current figure.
   const placed=p.statementDate||p.dueDate||figures.some(k=>cycleOf[k]===newest);
   // The exception: the page's bill has no due date and nothing proves it later, and the statement after Plaid's need not be out yet.
   const lastRead=figures.map(k=>card.fieldDates[k].slice(0,10)).sort().at(-1),ahead=p.dueDate&&lastRead<=(p.statementDate?add(p.statementDate,33):add(p.dueDate,12));
   if(j<newest&&placed&&mine.length&&!bank.length){assert.ok(ahead&&out.due===p.dueDate,'an older Plaid bill gives nothing '+say());seen.kept++;}
   // Such a due date is lost only to a later bill: one with a newer closing day than Plaid's.
   if(ahead&&!out.due&&!out.duePartial){assert.ok(out.statementDate&&j<cycleOf.statementDate,'the due date is lost '+say());}
   if(j<newest&&placed&&bank.length)assert.ok(!mine.length||rolled&&mine.join()==='due','an older Plaid bill gives nothing '+say());
   if(p.statementDate&&j>=newest)for(const k of bank)assert.equal(cycleOf[k],j,'no older reading beside or instead of it: '+k+' '+say());
  }
  for(const other of ['2026-08-01','2027-06-01']){
   const again=apply(card,{...p,readAt:unix(other)});
   assert.deepEqual(billOf(again),billOf(out),'the read order does not matter');assert.equal(cardDue(again)?.date,cardDue(out)?.date,'nor for the due date in use '+say());
  }
  assert.deepEqual(apply(out,p),out,'twice equals once');
 }
 for(const [kind,count] of Object.entries(seen))assert.ok(count>(kind==='kept'?5:100),kind+' is covered: '+count);
});

test('a four-digit row and its five-digit bank page row (#1614) become one row with one whole bill',async()=>{
 const patch=(id,day,fields)=>({id,capturedAt:at(day),fields,fieldCapturedAt:Object.fromEntries(Object.keys(fields).map(k=>[k,at(day)])),fieldSources:{}});
 const JUNE={statement:301,due:'2026-07-10',statementDate:'2026-06-15'};
 for(const [cycle,want] of [[{...MAY,statementDate:null},JUNE],[JUN,{...JUNE,minimum:35}],[JUL,asBill(JUL)]])for(const readOn of ['2026-07-16','2026-07-20']){
  const m=new Map(),storage={getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)};
  const own=newWalletCard({bank:'Chase',name:'Synthetic',tail:'9001',currency:'USD'},'m1'),found={...newWalletCard({bank:'Chase',name:'Synthetic',tail:'39001',currency:'USD'},'discovered-chase-39001'),identitySource:'bank-page'};
  // The manual row still holds May's minimum; the bank page row holds June's bill without a minimum.
  storage.setItem(LIVE_KEY,JSON.stringify({Chase:{status:'complete',attemptedAt:at('2026-06-16'),patches:[patch('m1','2026-05-20',{statement:201,minimum:26,due:'2026-06-10'}),patch(found.id,'2026-06-16',JUNE)]}}));
  storage.setItem(PAYMENT_MARKS_KEY,JSON.stringify([{key:JSON.stringify(['m1','date','2026-07-10']),at:at('2026-06-17')}]));
  storage.setItem(WALLET_CARDS_KEY,JSON.stringify(joinCards([own],[found],{}).registry));
  await runCardMerges({storage,io:{readCostEvents:async()=>[],readBenefitEvents:async()=>[],rewriteCostEvents:async()=>{},rewriteBenefitEvents:async()=>{}}});
  const wallet=applyLive({...mergeWalletCards({cards:[]},JSON.parse(storage.getItem(WALLET_CARDS_KEY)),{}),connections:[]},JSON.parse(storage.getItem(LIVE_KEY)));
  assert.deepEqual(wallet.cards.map(c=>c.id),[found.id],'one row, the bank page\'s');
  const out=applyPlaid(wallet,[plaid({...cycle,mask:'9001'},readOn)]).cards;
  assert.equal(out.length,1);assert.ok(out[0].plaid,'Plaid\'s four digits match the row');
  assert.deepEqual(billOf(out[0]),want);
  // June's bill stays handled under the merged row; July's bill is a new one to pay.
  assert.equal(paymentView(out,readPaymentMarks(storage),'2026-07-05').action,cycle===JUL?1:0);
  assert.equal(paymentView(out,[],'2026-07-05').action,1);
 }
});

test('an amount without a date does not take a due date that is still ahead away',()=>{
 const today='2026-07-05',settings={bills:true,billDays:7};
 const tells=card=>({view:paymentView([card],[],today),tile:tileDue(card,[],today),reminders:billReminders([card],[],settings,today)});
 // The page's amount could be of either bill: Plaid gives no closing day, or the page's own closing day settles nothing.
 for(const [label,card,p] of [
  ['no closing day at all',page({statement:301},'2026-06-18'),{...JUN,statementDate:null}],
  ['the page read long before',page({statement:301},'2026-05-20'),{...JUN,statementDate:null}],
  ['a closing day the due date does not fit',page({statement:301,statementDate:'2026-06-28'},'2026-06-29'),{...JUN,statementDate:null}],
 ])for(const readOn of ['2026-06-17','2026-07-04']){
  const out=apply(card,plaid(p,readOn)),{statementDate,...want}=asBill(JUN);
  assert.deepEqual(billOf(out),want,label+': Plaid\'s whole bill, with its due date');assert.deepEqual(fromPlaid(out).sort(),['due','minimum','statement']);
  const t=tells(out);assert.equal(t.view.items[0].state,'due');assert.equal(t.view.urgent,1);assert.deepEqual(t.tile,{kind:'date',date:'2026-07-10'});assert.equal(t.reminders.length,1,label);
 }
 // Just past due and still the same statement: overdue, not unknown.
 const late=apply(page({statement:301},'2026-07-08'),plaid({...JUN,dueDate:'2026-07-06'},'2026-07-08'));
 const missed=apply(page({statement:301},'2026-07-13'),plaid({...JUN,statementDate:null},'2026-07-13'));
 assert.equal(billReminders([missed],[],settings,'2026-07-13')[0].kind,'overdue','a missed bill is still told');
 assert.equal(late.due,'2026-07-06');assert.equal(paymentItem(late,[],'2026-07-08').state,'overdue');
});

test('when no due date can be shown, the card says that it is unknown, never that nothing is due',()=>{
 // A later statement than Plaid's, printed without a due date; and one read when the statement after Plaid's must be out.
 for(const [card,p] of [[page({statement:301,statementDate:'2026-06-15'},'2026-06-20'),MAY],[page({statement:301},'2026-07-23'),{...JUN,statementDate:null}]]){
  const out=apply(card,plaid(p,'2026-07-23')),item=paymentItem(out,[],'2026-07-23'),view=paymentView([out],[],'2026-07-23');
  assert.equal(out.statement,301);assert.equal(out.due,undefined);
  assert.equal(item.state,'unknown');assert.equal(item.dueReason,'not_found');assert.equal(paymentGroup(item),'unknown');
  assert.deepEqual(tileDue(out,[],'2026-07-23'),{kind:'unknown_due'});
  assert.equal(view.refresh.length,1,'the overview counts it as one to check');
 }
});

test('the fallback to Plaid\'s bill stops where the page or Plaid\'s own dates say more',()=>{
 const noClosing={...JUN,statementDate:null},state=(card,p,today)=>paymentItem(apply(card,plaid(p,today)),[],today).state;
 // The bank shows a statement of zero: nothing is billed, whatever Plaid still holds.
 assert.equal(state(page({statement:0,minimum:0},'2026-07-17'),JUN,'2026-07-17'),'nothing_billed');
 assert.equal(state(page({statement:0},'2026-06-21'),noClosing,'2026-07-05'),'nothing_billed');
 assert.equal(state(page({statement:0,minimum:0},'2026-06-18'),noClosing,'2026-07-05'),'due','a zero read this early can be the bill before');
 assert.equal(state(page({statement:null,minimum:0},'2026-07-12'),{...JUN,dueDate:'2026-07-14'},'2026-07-12'),'due','an empty statement is not a zero one');
 // Plaid's due date is before its own closing day: it is the earlier bill's, and nobody is told that this one is overdue.
 for(const held of [{statement:301,minimum:36,statementDate:'2026-06-15'},{statement:301}])
  assert.equal(state(page(held,'2026-06-20'),{...JUN,dueDate:'2026-06-10'},'2026-06-22'),'unknown');
 // Plaid's last statement with the next due date: the page's new bill keeps its amounts and gets that date only.
 for(const held of [{statement:301,minimum:36},{statement:301,statementDate:'2026-06-15'}])
  assert.deepEqual(billOf(apply(page(held,'2026-06-20'),plaid({...MAY,dueDate:'2026-07-10'}))),{...held,due:'2026-07-10'});
 // The same whichever read came last, also beside a due text that holds no date.
 for(const readOn of ['2026-06-18','2026-06-22']){
  const out=apply(page({statement:301,duePartial:'See statement'},'2026-06-20'),plaid({...MAY,dueDate:'2026-07-10'},readOn));
  assert.equal(cardDue(out)?.date,'2026-07-10');assert.equal(paymentItem(out,[],'2026-07-05').state,'due');
 }
 // A due date two bills ahead is of neither.
 assert.equal(apply(page({statement:301},'2026-06-25'),plaid({...MAY,statementDate:'2026-05-22',dueDate:'2026-08-04'})).due,undefined);
 // A leftover of the old bill beside the new amount: the date is not put on the pair.
 assert.equal(apply(page({statement:301,minimum:26},'2026-06-20',{minimum:'2026-05-25'}),plaid({...MAY,dueDate:'2026-07-10'})).due,undefined);
 // Nor on an amount read after that due date, which can be of the bill after.
 assert.equal(apply(page({statement:401,statementDate:'2026-06-15'},'2026-06-16',{statement:'2026-07-16'}),plaid({...MAY,dueDate:'2026-07-10'})).due,undefined);
 // Plaid's closing day four days late: July's amount does not get June's due date.
 const late=apply(page({statement:401,minimum:46},'2026-07-14'),plaid({...JUN,statementDate:'2026-06-19'},'2026-07-14'));
 assert.deepEqual(billOf(late),{...asBill(JUN),statementDate:'2026-06-19'});
 // Without a due date Plaid has nothing to rescue, even when the page's read day is unknown.
 const undated=page({statement:301,minimum:36});undated.fieldDates={};delete undated.updated;
 assert.deepEqual(billOf(apply(undated,plaid({...MAY,minimumPayment:null,dueDate:null}))),{statement:301,minimum:36});
});

test('"nothing is due" printed with a closing day is about that statement',()=>{
 const said=(day,days={})=>page({paymentStatus:'No payment due',minimum:0,statementDate:'2026-06-15'},day,days),view=(card,p)=>paymentItem(apply(card,plaid(p,'2026-07-05')),[],'2026-07-05').state;
 for(const p of [JUN,{...JUN,statementDate:null}])for(const day of ['2026-06-16','2026-06-18','2026-06-20','2026-06-21'])assert.equal(view(said(day),p),'no_payment',day);
 // A closing day the page prints late does not hide the next bill, whether the page says nothing is due or shows zero.
 for(const held of [{paymentStatus:'No payment due',minimum:0},{statement:0,minimum:0}])for(const printed of ['2026-06-15','2026-06-16','2026-06-21'])
  assert.equal(paymentItem(apply(page({...held,statementDate:printed},'2026-06-22'),plaid({...JUN,statementDate:null,dueDate:'2026-08-03'},'2026-07-20')),[],'2026-07-30').state,'due',printed);
 // The next bill still shows, and a closing day left from another read proves nothing.
 assert.equal(apply(said('2026-06-18'),plaid(JUL,'2026-07-16')).due,'2026-08-10');
 assert.equal(view(said('2026-06-18',{statementDate:'2026-06-16'}),{...JUN,statementDate:null}),'due');
});

test('a due text without a date is no figure: any page and Plaid bill give one answer, once or twice, in any order',()=>{
 const only=(o,keys)=>Object.fromEntries(keys.map(k=>[k,o[k]]));
 let seen=0;
 for(const text of ['See statement','Pending'])for(const fields of [{},{statement:301},{minimum:36},{statementDate:'2026-06-15'},{statement:301,statementDate:'2026-06-15'}])for(const read of ['2026-06-16','2026-06-20','2026-07-12'])
 for(const cycle of [MAY,JUN,JUL,{...MAY,dueDate:'2026-07-10'},{...JUN,statementDate:null},{...JUN,dueDate:null}])for(const keys of [['statementBalance','minimumPayment','statementDate','dueDate'],['dueDate','statementDate']]){
  const card=page({...fields,duePartial:text},read),p=plaid(only(cycle,keys)),out=apply(card,p),say=JSON.stringify({fields,read,p});
  const twice=apply(out,p),later=apply(card,{...p,readAt:unix('2026-08-20')});
  assert.deepEqual(twice,out,'twice '+say);assert.deepEqual(billOf(later),billOf(out),'order '+say);assert.equal(cardDue(later)?.date,cardDue(out)?.date,'due '+say);
  if(cardDue(out))seen++;
 }
 assert.ok(seen>100);
 const next=plaid({...MAY,dueDate:'2026-07-10'});
 assert.deepEqual(billOf(apply(page({duePartial:'See statement',statementDate:'2026-06-15'},'2026-06-20'),next)),{statementDate:'2026-06-15',due:'2026-07-10'});
});
