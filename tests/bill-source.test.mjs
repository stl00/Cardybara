// A card's bill comes from one source and one billing cycle (stl00/Cardybara#1615, docs/BILLS.md). Everything goes through
// applyPlaid, the only place the two sources meet. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {applyPlaid} from '../src/plaidCards.js';
import {applyCardEdits} from '../src/cardEdits.js';
import {cardDue,latestNoPayment} from '../src/agentData.js';
import {paymentItem,paymentView,tileDue} from '../src/paymentStates.js';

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
 // Nothing dates the page's amounts, so they stay alone; July's statement closed after they were read, so it is later.
 'undated amounts':['bank','bank','plaid'],absent:['plaid','plaid','plaid'],
};
for(const [name,held] of Object.entries(HELD))for(const [i,[cycleName,cycle]] of [['older',MAY],['same',JUN],['newer',JUL]].entries())for(const order of ['plug-in first','Plaid first']){
 test(`plug-in ${name}, Plaid ${cycleName} cycle, ${order}`,()=>{
  // A statement cannot be read before it closes, so for July "Plaid first" is the same day, a few hours apart.
  const read='2026-06-20',plaidRead=cycle===JUL?'2026-07-16':order==='Plaid first'?'2026-06-18':'2026-06-22';
  const card=page(held,read),p=plaid(cycle,plaidRead),want=EXPECT[name][i];
  if(cycle===JUL&&order==='Plaid first')for(const k of Object.keys(card.fieldDates))card.fieldDates[k]=at(plaidRead).replace('T15','T18');
  const out=apply(card,p);
  if(cycle===JUL&&order==='Plaid first'&&name==='undated amounts')return assert.deepEqual(billOf(out),held,'read after the statement closed: nothing proves an order');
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
 assert.deepEqual(billOf(apply(page({statement:301,statementDate:'2026-06-15',due:'2026-07-10'}),plaid({...JUN,dueDate:'2026-08-10'}))),{statement:301,statementDate:'2026-06-15',due:'2026-07-10'},'no fill where the due dates disagree');
});

test('a date an earlier page read left behind does not decide the cycle',()=>{
 // The due date is fresh; the statement date is from April's page.
 const stale=page({statement:300,due:'2026-07-10',statementDate:'2026-04-15'},'2026-06-16',{statementDate:'2026-04-16'});
 assert.equal(apply(stale,plaid(MAY)).due,'2026-07-10');
 // The statement date is fresh; the due date is from May's page.
 const staleDue=page({statement:300,due:'2026-06-10',statementDate:'2026-06-15'},'2026-06-16',{due:'2026-05-16'});
 assert.deepEqual(billOf(apply(staleDue,plaid(MAY))),billOf(staleDue));
 // An amount left from the bill before is not completed with this bill's figures.
 const staleAmount=page({statement:200,due:'2026-07-10'},'2026-06-16',{statement:'2026-05-16'});
 assert.deepEqual(billOf(apply(staleAmount,plaid(JUN))),{statement:200,due:'2026-07-10'});
});

test('a statement date on one side and only a due date on the other',()=>{
 const held={statement:301,statementDate:'2026-06-15'};
 assert.deepEqual(billOf(apply(page(held),plaid({...JUN,statementDate:null}))),held,'could be the same bill, so nothing is mixed');
 assert.deepEqual(billOf(apply(page(held),plaid({...MAY,statementDate:null}))),held);
 assert.equal(apply(page(held),plaid({...JUL,statementDate:null},'2026-07-16')).due,'2026-08-10');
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
 let seed=1615;const rnd=()=>{seed=(seed*1103515245+12345)%2147483648;return seed/2147483648;},pick=a=>a[Math.floor(rnd()*a.length)];
 const add=(d,n)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10);
 const MONTH=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
 const seen={bank:0,plaid:0,mixed:0};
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
  const p=plaid({statementBalance:maybe(b.statement),minimumPayment:maybe(b.minimum),dueDate:maybe(b.due),statementDate:maybe(b.closed)},add(b.closed,1+Math.floor(rnd()*50)));
  const out=apply(card,p),keys=Object.keys(billOf(out)),mine=fromPlaid(out),bank=keys.filter(k=>!mine.includes(k));
  const say=()=>JSON.stringify({card,p,out});
  if(mine.length&&bank.length){
   seen.mixed++;
   for(const k of bank)assert.equal(cycleOf[k],j,'mixed fields share one cycle: '+k+' '+say());
  }else seen[mine.length?'plaid':'bank']++;
  if(bank.length)assert.deepEqual(bank.sort(),Object.keys(billOf(card)).sort(),'the page\'s bill is kept whole');
  // The page's bill, all of one cycle and dated, never gives way to an older or equal one, nor hides a later one Plaid dates too.
  const cycles=new Set(Object.values(cycleOf)),figures=['statement','minimum','due','duePartial'].some(k=>k in cycleOf);
  if(figures&&cycles.size===1&&['statementBalance','minimumPayment','dueDate'].some(k=>p[k]!=null)){
   const [i]=cycles;
   // A page without a date, read as its statement closed, can be taken for the bill before a Plaid one that gives only its due date.
   const dated=['due','duePartial','statementDate'].some(k=>k in cycleOf);
   if(j<i||j===i&&(dated||p.statementDate))assert.ok(bank.length,'an older or equal Plaid bill does not replace it '+say());
   if(j>i&&('statementDate' in cycleOf&&p.statementDate||('due' in cycleOf||'duePartial' in cycleOf)&&p.dueDate))assert.equal(bank.length,0,'a later one does '+say());
  }
  for(const other of ['2026-08-01','2027-06-01'])assert.deepEqual(billOf(apply(card,{...p,readAt:unix(other)})),billOf(out),'the read order does not matter');
  assert.deepEqual(apply(out,p),out,'twice equals once');
 }
 for(const [kind,count] of Object.entries(seen))assert.ok(count>100,kind+' is covered: '+count);
});
