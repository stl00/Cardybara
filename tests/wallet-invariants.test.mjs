// The rules that must hold for every wallet (stl00/Cardybara#1618, docs/WALLET_CHECK.md): each on a synthetic wallet that passes and
// one that fails, the wallets of #1614 and #1615, and generated wallets through connector, Plaid and sync in every order.
import test from 'node:test';
import assert from 'node:assert/strict';
import {badValues,billIsMixed,checkWallet,cyclesMixed,duplicateCards,handledReturned,partialUnnamed,plaidUnplaced,rowCountChanged} from '../src/walletInvariants.js';
import {RULES} from '../src/walletCheckReport.js';
import {applyPlaid,plaidCardKey} from '../src/plaidCards.js';
import {withOneBill} from '../src/billSource.js';
import {applyCardEdits} from '../src/cardEdits.js';
import {ISSUERS,TODAY,device,manualRow,orders,pageRow,plaidCard,seeded} from './helpers/synthetic-wallet.mjs';

const [I]=ISSUERS,[A,B]=I.products,ZERO=Object.fromEntries(RULES.map(r=>[r,0]));
const at=(day,h='15')=>`${day}T${h}:00:00.000Z`;
/** A shown card with fields read from the bank page on one day. */
const card=(fields={},{id='c1',day=TODAY,tail='9001',plaid=[],...over}={})=>({id,bank:I.bank,name:A.name,tail,currency:'USD',identitySource:'bank-page',...fields,
 fieldDates:Object.fromEntries(Object.keys(fields).map(k=>[k,at(day)])),fieldSources:Object.fromEntries(Object.keys(fields).map(k=>[k,{method:plaid.includes(k)?'plaid':'rules-evidence-validated'}])),...over});
const OLD={statementBalance:200,minimumPayment:25,statementDate:'2026-05-15',dueDate:'2026-06-10'},NEW={statement:300,minimum:35,due:'2026-07-10',statementDate:'2026-06-15'};

test('a healthy wallet: every rule is there and holds',()=>{
 const c=card({balance:12.5,...NEW}),p=plaidCard(I,A,'9001',OLD),pairs=[[c.id,p]],shown=applyPlaid({cards:[c]},[p],{pairs}).cards;
 assert.deepEqual(checkWallet({cards:shown,read:[c],registry:[c],rows:[1,1],plaid:[p],pairs,jobs:[{status:'updated'}],marks:[],texts:['$12.50'],today:TODAY}),ZERO);
 assert.deepEqual(checkWallet({cards:[],today:TODAY}),ZERO,'an empty wallet too');
});

test('1 duplicate_card: digits of either length, any bank; a declined pair and other cards are fine',()=>{
 for(const issuer of ISSUERS){
  const row=(tail,id)=>manualRow(issuer,issuer.products[0],tail,id);
  for(const [a,b,n] of [['9001','9001',1],['9001','39001',1],['39001','9001',1],['39001','39001',1],['19001','29001',0],['9001','9002',0]])assert.equal(duplicateCards([row(a,'x'),row(b,'y')]),n,`${issuer.bank} ${a}/${b}`);
  assert.equal(duplicateCards([row('9001','x'),row('39001','y')],{declined:[{manualId:'y',bankId:'x'}]}),0,'declined in either order');
  assert.equal(duplicateCards([row('9001','x'),row('19001','y'),row('29001','z')]),0,'which one the four digits are is the user\'s to say');
 }
 assert.equal(duplicateCards([manualRow(ISSUERS[0],A,'9001','x'),manualRow(ISSUERS[1],ISSUERS[1].products[0],'9001','y')]),0,'two banks');
 assert.equal(duplicateCards([card({},{tail:'1111',detected:{tail:'39001'}}),card({},{id:'c2'})]),1,'the bank digits under the user\'s correction count');
 // A third card that only ends alike hides nothing, and a row without digits breaks nothing.
 const own=(p,tail,id)=>manualRow(I,p,tail,id);
 assert.equal(duplicateCards([own(A,'1003','x'),own(A,'41003','y'),own(B,'81003','z')]),1);
 assert.equal(duplicateCards([own(A,'1003','x'),own(A,'41003','y'),{...own(B,'81003','z'),tail:undefined}]),1);
 // The wallet of #1614: a four-digit row and the page's five-digit row, not folded.
 const facts={cards:[manualRow(I,A,'9001','x'),pageRow(I,A,'39001')],today:TODAY};
 assert.equal(checkWallet(facts).duplicate_card,1);
 assert.equal(checkWallet({cards:facts.cards.slice(0,1),registry:facts.cards,today:TODAY}).duplicate_card,1,'also when only the stored rows hold it');
});

test('2 row_count_changed: any move after the first settle, up, down, or there and back',()=>{
 assert.equal(rowCountChanged([5,5,5]),0);assert.equal(rowCountChanged([]),0);
 // #1614: the duplicates went away about 23 s after the page had loaded.
 assert.equal(rowCountChanged([6,6,3]),3);assert.equal(rowCountChanged([3,4,3]),1);
});

test('3 bill_mixed: the three cases of #1615 fail as they were shown, and the right bill passes',()=>{
 const p=plaidCard(I,A,'9001',OLD),read=card({statement:300,minimum:35,due:'2026-07-10'},{day:'2026-06-16'}),shown=(f,from)=>card(f,{day:'2026-06-16',plaid:from});
 assert.equal(billIsMixed(shown({statement:200,minimum:25,due:'2026-06-10'},['statement','minimum','due']),read,p),true,'an older bill in place of the newer one');
 assert.equal(billIsMixed(shown({statement:200,minimum:25,due:'2026-07-10'},['statement','minimum']),read,{...p,dueDate:null}),true,'two cycles in one bill');
 assert.equal(billIsMixed(shown({statement:300,minimum:25,due:'2026-06-10'},['minimum','due']),read,p),true,'one newer field beside Plaid\'s');
 assert.equal(billIsMixed(applyPlaid({cards:[read]},[p],{pairs:[['c1',p]]}).cards[0],read,p),false);
});
test('3 bill_mixed: a mix is seen from the dates alone, without asking the code that picks the bill',()=>{
 const read=card({statement:300,minimum:35,due:'2026-07-10'},{day:'2026-06-16'}),old=plaidCard(I,A,'9001',{...OLD,statementBalance:null});
 const mixed=(f,plaid)=>card(f,{day:'2026-06-16',plaid});
 assert.equal(cyclesMixed(mixed({statement:300,minimum:25,due:'2026-06-10'},['minimum','due']),read,old),true);
 assert.equal(cyclesMixed(mixed({statement:300,minimum:25,due:'2026-07-10'},['minimum']),read,old),true);
 assert.equal(cyclesMixed(mixed({statement:200,minimum:25,due:'2026-06-10'},['statement','minimum','due']),read,plaidCard(I,A,'9001',OLD)),true);
 assert.equal(cyclesMixed(read,read,old),false);
});
test('3 bill_mixed: an older read still on screen is proof',()=>{
 const read=card({due:'2026-07-10',statement:300});read.fieldDates.due=at('2026-06-16');
 const shown=card({due:'2026-07-10',statement:300,minimum:25},{plaid:['minimum']});shown.fieldDates.due=at('2026-06-16');
 assert.equal(cyclesMixed(shown,read,plaidCard(I,A,'9001',OLD)),true);
});
test('3 bill_mixed: one source with dates of two bills, Plaid figures without a Plaid card, and what is fine',()=>{
 assert.equal(billIsMixed(card({statement:300,statementDate:'2026-06-15',due:'2026-06-10'}),card()),true,'due before its statement closed');
 assert.equal(billIsMixed(card({statement:300,statementDate:'2026-03-15',due:'2026-07-10'}),card()),true,'a statement of months ago');
 assert.equal(billIsMixed(card(NEW),card(NEW)),false);
 assert.equal(billIsMixed(card({statement:200},{plaid:['statement']}),card()),true);
 const typed={...card({...NEW,minimum:40}),manualBill:{minimum:at(TODAY)}};
 assert.equal(billIsMixed(typed,card(NEW),plaidCard(I,A,'9001',OLD)),false,'what the user typed may stand beside a reading');
 const old=(o={})=>{const c=card({statement:0,minimum:0,statementDate:'2026-06-15',due:'2026-06-10',...o});c.fieldDates.due=at('2026-05-16');return c;};
 assert.equal(billIsMixed(old(),old()),false,'nothing is billed: the old due date says nothing');
 assert.equal(billIsMixed(old({statement:300}),old({statement:300})),true,'a new amount with the old due date');
 // A later Plaid bill that did not win.
 const late=plaidCard(I,A,'9001',{statementBalance:400,minimumPayment:45,statementDate:'2026-07-15',dueDate:'2026-08-10'},'2026-07-16');
 assert.equal(billIsMixed(card(NEW),card(NEW),late),true);
});

test('3 bill_mixed: Plaid gives the last statement with the next due date',()=>{
 const p=plaidCard(I,A,'9001',{statementBalance:200,minimumPayment:25,statementDate:'2026-05-15',dueDate:'2026-07-10'});
 const read=card({statement:300,statementDate:'2026-06-15'});
 assert.equal(cyclesMixed({...read,...card({...NEW,minimum:undefined},{plaid:['due']})},read,p),false,'its due date is the bill on the page');
 assert.equal(cyclesMixed(card({statement:300,statementDate:'2026-06-15',minimum:25},{plaid:['minimum']}),read,p),true,'its minimum is not');
});
test('3 bill_mixed: whatever two sources hold, the bill the wallet shows is no fault',()=>{
 let s=7;const r=()=>(s=(s*1103515245+12345)%2147483648)/2147483648,pick=a=>a[Math.floor(r()*a.length)];
 const D=n=>new Date(Date.UTC(2026,3,1)+n*864e5).toISOString().slice(0,10);
 for(let i=0;i<20000;i++){
  const cycle=pick([0,30,61]),theirs=pick([0,30,61]),day=cycle+pick([3,8,15,22,28]),read=card();
  const put=(k,v,d=day)=>{read[k]=v;read.fieldDates[k]=at(D(d));read.fieldSources[k]={method:'rules-evidence-validated'};};
  if(r()<.7)put('statement',pick([0,100,250]));if(r()<.6)put('minimum',25);
  // Dates of this cycle, or left from the read a month before.
  if(r()<.5)r()<.3?put('due',D(cycle-5),day-30):put('due',D(cycle+pick([21,25])));
  if(r()<.5)r()<.3?put('statementDate',D(cycle-30),day-30):put('statementDate',D(cycle));
  const p={...plaidCard(I,A,'9001',{statementBalance:300,minimumPayment:30,statementDate:r()<.85?D(theirs+pick([0,1])):null,dueDate:r()<.85?D(theirs+pick([21,25,51,55])):null}),readAt:Date.parse(at(D(day+pick([0,2,20]))))/1000};
  assert.equal(billIsMixed(withOneBill(read,p,new Date(p.readAt*1000).toISOString()),read,p),false,JSON.stringify({read,p}));
 }
});

test('3 bill_mixed: what the wallet does on purpose is no fault',()=>{
 const run=(read,p,row)=>{const shown=applyPlaid({cards:[read]},[p],{pairs:[['c1',p]]}).cards;return billIsMixed(row?applyCardEdits(shown,[row])[0]:shown[0],read,p);};
 // The bank printed the due date without a year and the user typed it in full.
 assert.equal(run(card({statement:300,minimum:35,duePartial:'Jul 10'}),plaidCard(I,A,'9001',OLD),{cardId:'c1',bill:{due:'2026-07-10',at:at(TODAY)}}),false);
 // A statement date left from May beside June's amounts: dropped, and June's comes from Plaid.
 const stale=card({statement:300,minimum:35});stale.statementDate='2026-05-15';stale.fieldDates.statementDate=at('2026-05-16');stale.fieldSources.statementDate={method:'rules-evidence-validated'};
 assert.equal(run(stale,plaidCard(I,A,'9001',{statementBalance:300,minimumPayment:35,statementDate:'2026-06-15',dueDate:'2026-07-10'})),false);
 // An idle card: Plaid's own two dates are months apart.
 assert.equal(run(card(),plaidCard(I,A,'9001',{statementBalance:0,minimumPayment:0,statementDate:'2026-06-15',dueDate:'2026-03-10'})),false);
});

test('4 plaid_unplaced: a card that should be in the wallet and is not, or fills two; the listed ones are fine',()=>{
 const p=plaidCard(I,A,'39001'),c=card({},{tail:'39001'}),of=o=>plaidUnplaced({cards:[c],plaid:[p],pairs:[[c.id,p]],...o});
 assert.equal(of({}),0);
 assert.equal(of({pairs:[]}),1,'its row is there and not filled');
 assert.equal(of({cards:[],pairs:[]}),1,'it has no row');
 assert.equal(of({pairs:[['gone',p]]}),1,'it fills a row that is not shown');
 assert.equal(of({cards:[c,card({},{id:'c2'})],pairs:[[c.id,p],['c2',p]]}),1,'it fills two');
 // #1614: two rows for one card, so neither is filled. Two real cards that end alike: the panel asks.
 const q=plaidCard(I,A,'9001');
 assert.equal(plaidUnplaced({cards:[card({},{tail:'19001'}),card({},{id:'c2',tail:'29001'})],plaid:[q],pairs:[]}),0);
 const two=[card(),card({},{id:'c2',tail:'39001'})];assert.equal(duplicateCards(two),1,'found as the duplicate it is');
 assert.equal(of({cards:[],pairs:[],dismissed:[plaidCardKey(p)]}),0,'the user removed it');
 assert.equal(of({cards:[],pairs:[],removed:[{id:'r',bank:I.bank,tail:'39001'}]}),0,'removed on another device');
 assert.equal(plaidUnplaced({cards:[],plaid:[plaidCard(I,A,'33')],pairs:[]}),0,'too few digits to place');
 assert.equal(of({cards:[{...c,currency:'HKD'}],pairs:[]}),0,'its row holds another currency');
 assert.equal(of({plaid:[p,{...p,accountId:'again'}]}),0,'the same card linked twice');
});

test('5 partial_unnamed: a partial read names a field that this run did not read',()=>{
 const job=(row,over={})=>[{bank:I.bank,status:'partial',sections:{card:{status:'partial',coverage:[{cardId:'c1',...row}]}},...over}],since=Date.parse(at(TODAY,'14'));
 const held=card({balance:1,statement:2,minimum:3,duePartial:'Jul 10'});
 assert.equal(partialUnnamed(job({missing:['due'],complete:false}),[card({balance:1,statement:2,minimum:3})],since),0);
 // #1617: a due date printed without a year is a due date.
 assert.equal(partialUnnamed(job({missing:['due'],complete:false}),[held],since),1);
 assert.equal(partialUnnamed(job({missing:['due'],complete:false}),[held],since+86400000),0,'read by an earlier run: missing from this one');
 assert.equal(partialUnnamed(job({missing:[],complete:false}),[held],since),1,'not complete, and no field named');
 assert.equal(partialUnnamed(job({missing:[],complete:true}),[held],since),1,'partial with every card complete');
 assert.equal(partialUnnamed(job({missing:[],complete:true},{cardErrors:[{cardIds:['c1'],error:'document_changed'}]}),[held],since),0,'the failed card is named');
 assert.equal(partialUnnamed([{status:'updated',sections:{}}],[held],since),0);
 assert.equal(partialUnnamed(job({missing:['due'],complete:false},{finishedAt:Date.parse(at(TODAY))-1}),[held],since),0,'read later, on another computer');
 assert.equal(partialUnnamed(undefined,[held]),0,'no connector');
});

test('6 handled_returned: a mark covers its cycle, also after the row was folded; the next bill is a new one',()=>{
 const mark=(id,day)=>({key:JSON.stringify([id,'date',day]),at:at(TODAY,'10')}),bill=due=>[card({statement:300,minimum:35,due})];
 assert.equal(handledReturned(bill('2026-07-10'),[mark('c1','2026-07-10')],[],TODAY),0);
 assert.equal(handledReturned(bill('2026-07-10'),[mark('c1','2026-07-09')],[],TODAY),1,'the same bill dated a day apart');
 assert.equal(handledReturned(bill('2026-07-10'),[mark('old','2026-07-10')],[{from:'old',to:'c1'}],TODAY),1,'the mark stayed on the row that went away');
 assert.equal(handledReturned(bill('2026-07-10'),[mark('c1','2026-06-10'),mark('other','2026-07-10')],[],TODAY),0,'last month\'s mark, and another card\'s');
 assert.equal(handledReturned(bill('2026-07-10'),[{key:'not json',at:at(TODAY)}],[],TODAY),0);
});

test('7 bad_value: amounts, dates and words that must never be shown',()=>{
 assert.equal(badValues([card({balance:0,...NEW})],['Due Jul 10, $300.00']),0);
 for(const bad of [{balance:NaN},{minimum:Infinity},{statement:'300'},{due:'2026-02-30'},{statementDate:'soon'}])assert.equal(badValues([card(bad)]),1,JSON.stringify(bad));
 assert.equal(badValues([{...card({balance:1}),fieldDates:{balance:'Invalid Date'}}]),1);
 assert.equal(badValues([{...card(),name:undefined}]),1);
 for(const text of ['$NaN','due undefined','Invalid Date','[object Object]'])assert.equal(badValues([],[text]),1,text);
});

// --- Generated wallets ---
const CYCLES=[{closed:'2026-04-15',due:'2026-05-10'},{closed:'2026-05-15',due:'2026-06-10'},{closed:'2026-06-15',due:'2026-07-10'}];
/** A wallet of up to six cards, each known to some of: the user, the bank page, Plaid; with digits and bills of any cycle. */
function generate(seed){
 const r=seeded(seed),own=[],found=[],plaid=[],readings={},real=1+r.int(6);
 for(let n=0;n<real;n++){
  // Distinct last fours: two cards of one bank that share them are the user's to tell apart, not the wallet's.
  const issuer=r.pick(ISSUERS),product=r.pick(issuer.products),four=String(1000+n*1111+r.int(1000)),five=r.chance(.5)?String(1+r.int(9))+four:four,digits=()=>r.chance(.5)?four:five;
  const by=[r.chance(.5),r.chance(.6),r.chance(.6)];if(!by.some(Boolean))by[r.int(3)]=true;
  if(by[0])own.push(manualRow(issuer,product,digits(),`own-${n}`));
  if(by[1]){
   const row=pageRow(issuer,product,five),c=r.pick(CYCLES),fields={balance:r.int(90000)/100};found.push(row);
   if(r.chance(.8))fields.statement=r.int(90000)/100;if(r.chance(.7))fields.minimum=35;if(r.chance(.7)){if(r.chance(.3))fields.duePartial=new Date(c.due).toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'UTC'});else fields.due=c.due;}if(r.chance(.5))fields.statementDate=c.closed;
   readings[row.id]={fields,day:r.pick(['2026-06-16',TODAY])};
  }
  if(by[2]){const c=r.pick(CYCLES);plaid.push(plaidCard(issuer,product,four,{statementBalance:r.chance(.8)?r.int(90000)/100:null,minimumPayment:r.chance(.8)?25:null,dueDate:r.chance(.8)?c.due:null,statementDate:r.chance(.7)?c.closed:null},r.pick(['2026-06-17',TODAY])));}
 }
 return {own,found,plaid,readings,real};
}
test('generated wallets: every rule holds after connector, Plaid and sync in every order, on two devices',async()=>{
 for(let seed=1;seed<=40;seed++){
  const w=generate(seed);
  for(const order of orders(['connector','plaid','sync'])){
   const d=device(w),phone=device({srv:d.srv,plaid:w.plaid}),say=JSON.stringify({seed,order});
   const step=async(x,s)=>{await x[s]();x.addPlaid();};
   for(const s of order)await step(d,s);
   // The first settle: each source has answered once, on both devices (a card added on the other one later is a new card,
   // not a row that moved). What follows is what the next minute does.
   await step(phone,'plaid');await step(phone,'sync');await step(d,'sync');const rows=[d.shown().length];
   for(const s of ['connector','sync','sync']){await step(d,s);rows.push(d.shown().length);}
   await step(phone,'sync');
   assert.deepEqual(checkWallet(d.facts({rows})),ZERO,say);
   assert.deepEqual(checkWallet(phone.facts()),ZERO,say+' phone');
  }
 }
});
test('generated wallets, broken on purpose: a duplicated row and a bill of another cycle are found',async()=>{
 let doubled=0,mixed=0;
 for(let seed=1;seed<=40;seed++){
  const w=generate(seed),d=device(w);await d.connector();await d.plaid();d.addPlaid();const f=d.facts();
  const c=f.cards[0],twin={...c,id:'twin',tail:c.tail.length===5?c.tail.slice(1):'7'+c.tail};
  assert.ok(checkWallet({...f,cards:[...f.cards,twin]}).duplicate_card>=1,'seed '+seed);doubled++;
  const at=f.cards.findIndex(x=>x.statement!=null&&x.due!=null);
  if(at<0)continue;
  const cards=f.cards.map((x,i)=>i===at?{...x,statementDate:x.due}:x);
  assert.equal(checkWallet({...f,cards}).bill_mixed,1,'seed '+seed);mixed++;
 }
 assert.ok(doubled===40&&mixed>10,`${mixed} bills`);
});
