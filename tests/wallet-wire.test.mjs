// The shorter form sync sends (stl00/Cardybara#1145). Every id, rule, date and amount here is synthetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import {compactWalletWire,expandWalletWire} from '../src/walletWire.js';
import {migrateWalletDocument,isNewerWalletDocument,WALLET_FORMAT_VERSION} from '../src/walletDocument.js';
import {mergeWalletDocuments,createWalletSync} from '../src/walletSync.js';
import {validWalletDocument} from '../gateway/src/walletSchema.js';

const CARD='00000000-0001-4000-8000-000000000001',RULE='rule.synthetic.monthly-credit';
const ev=(n,over={})=>({schema:1,id:`00000000-0002-4000-8000-${String(n).padStart(12,'0')}`,key:JSON.stringify([CARD,RULE,'2026-01-01','2026-01-31']),status:'used',at:'2026-01-15T12:00:00.000Z',revisionId:`${RULE}@2026-01-01`,...over});
const usage={amount:15,value:12.5,limit:15,currency:'USD',title:'Synthetic statement credit',date:'2026-01-15'};
const doc=(events,marks)=>migrateWalletDocument({formatVersion:7,personalBenefits:{schema:1,events},paymentMarks:{schema:1,marks}});
const EVENTS=[
 ev(3),ev(1,{usage}),ev(2,{status:'partial',revisionId:null}),
 // Shapes the rows do not cover stay as they were: a dismissal, a four-year credit with its used day, an extra field.
 {schema:1,id:'00000000-0002-4000-8000-000000000004',key:JSON.stringify([CARD,RULE]),status:'dismissed',at:'2026-01-16T12:00:00.000Z',revisionId:null},
 {schema:1,id:'00000000-0002-4000-8000-000000000005',key:JSON.stringify([CARD,RULE,'four-year']),status:'used',at:'2026-01-17T12:00:00.000Z',usedOn:'2026-01-10',revisionId:null},
 ev(6,{note:'kept as it was'}),
];
const MARKS=[
 {key:JSON.stringify([CARD,'date','2026-01-25']),at:'2026-01-20T12:00:00.000Z'},
 // A yearless label is the bank's own text and may hold spaces.
 {key:JSON.stringify([CARD,'yearless','Due Jan 25']),at:'2026-01-21T12:00:00.000Z'},
 {key:JSON.stringify(['00000000-0001-4000-8000-000000000002','date','2026-01-26']),at:'2026-01-22T12:00:00.000Z'},
 // Written with a space after a comma: not the form a row gives back, so it stays as it was.
 {key:`["${CARD}", "date", "2026-01-27"]`,at:'2026-01-22T12:00:00.000Z'},
];

test('every benefit mark and handled bill comes back from the short form exactly, in one order',()=>{
 const full=doc(EVENTS,MARKS),wire=compactWalletWire(full);
 assert.equal(wire.personalBenefits.events.length,3,'only the marks the rows cannot hold stay as they were');
 assert.equal(wire.paymentMarks.marks.length,1);
 assert.deepEqual(migrateWalletDocument(JSON.parse(JSON.stringify(wire))),full);
 assert.deepEqual(full.personalBenefits.events.map(e=>e.id),[...full.personalBenefits.events.map(e=>e.id)].sort());
 // Expanding a full document changes nothing.
 assert.deepEqual(expandWalletWire(full),full);
});

test('the short form passes the server schema and its content check still sees named fields',()=>{
 const wire=compactWalletWire(doc(EVENTS,MARKS));
 assert.equal(validWalletDocument({...wire,formatVersion:WALLET_FORMAT_VERSION}),true);
 // Usage stays an object under its own keys, so a forbidden key name in it is still refused by the server.
 const bad=compactWalletWire(doc([ev(1,{usage:{...usage,html:'<b>x</b>'}})],[]));
 assert.equal(validWalletDocument(bad),false);
 // Rows hold only fixed-shape parts; text with a space in a fixed part cannot be written as a row.
 assert.equal(compactWalletWire(doc([ev(1,{status:'used later'})],[])).personalBenefits.events.length,1);
});

test('a malformed short form is refused, not read as empty',()=>{
 const wire=compactWalletWire(doc(EVENTS,MARKS));
 const broken=[
  {...wire,personalBenefits:{...wire.personalBenefits,cycles:[{...wire.personalBenefits.cycles[0],marks:['only three parts']}]}},
  {...wire,personalBenefits:{...wire.personalBenefits,cycles:'x'}},
  {...wire,paymentMarks:{...wire.paymentMarks,cards:[{card:CARD,marks:['week 2026-01-20T12:00:00.000Z 2026-01-25']}]}},
 ];
 for(const d of broken)assert.throws(()=>migrateWalletDocument(d),/invalid_wallet_document/);
});

test('older documents and backups still read, and a build older than this one does not write over a newer copy',()=>{
 assert.equal(WALLET_FORMAT_VERSION,15);
 const v7={formatVersion:7,personalBenefits:{schema:1,events:[ev(2),ev(1)]},paymentMarks:{schema:1,marks:MARKS.slice(0,2)}};
 const d=migrateWalletDocument(v7);
 assert.equal(d.formatVersion,15);
 assert.deepEqual(d.personalBenefits.events.map(e=>e.id),[ev(1).id,ev(2).id]);
 assert.equal(d.paymentMarks.marks.length,2);
 // A version 7 build compares against its own version, which is how it refuses this one.
 assert.equal(isNewerWalletDocument({formatVersion:WALLET_FORMAT_VERSION+1}),true);
 assert.equal(isNewerWalletDocument({formatVersion:15}),false);
});

test('sync sends the short form, and a copy read back does not count as a local change',async()=>{
 const server={revision:0,document:null,formatVersion:null,puts:[]};
 const transport={
  get:async()=>({revision:server.revision,formatVersion:server.formatVersion,document:server.document,updatedAt:null}),
  put:async body=>{server.puts.push(body);server.revision++;server.document=JSON.parse(JSON.stringify(body.document));server.formatVersion=body.formatVersion;return {ok:true,revision:server.revision};},
 };
 const storage=(()=>{const m=new Map();return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,String(v))};})();
 storage.setItem('cardybara-sync-v1',JSON.stringify({on:true,revision:0,base:null,changedAt:null}));
 // This device's stores give the events in the order they were written, not by id.
 const local={...doc(EVENTS,MARKS)};
 local.personalBenefits={...local.personalBenefits,events:[...local.personalBenefits.events].reverse()};
 let applied=0;
 const engine=createWalletSync({transport,readLocal:async()=>local,applyLocal:async()=>{applied++;},storage,isOn:()=>true,timers:{set:()=>0,clear:()=>{}}});
 assert.equal(await engine.sync(true),'synced');
 assert.equal(server.puts.length,1);
 assert.equal(server.formatVersion,15);
 assert.ok(Array.isArray(server.document.personalBenefits.cycles));
 assert.equal(await engine.check(),false,'the copy just sent is the copy this device has');
 assert.equal(await engine.sync(true),'synced');
 assert.equal(server.puts.length,1,'no second upload of the same wallet');
 // Another device reads the server copy back in full.
 const merged=mergeWalletDocuments({base:null,local:migrateWalletDocument({formatVersion:8}),remote:migrateWalletDocument(server.document),localNewer:false});
 assert.equal(merged.personalBenefits.events.length,EVENTS.length);
 assert.equal(merged.paymentMarks.marks.length,MARKS.length);
});

// Format 9 (#1163): the cost ledger, bank and point readings, typed balances and amounts used.
const CARD2='00000000-0001-4000-8000-000000000002',AT='2026-12-01T12:00:00.000Z',LATER='2026-12-02T08:30:00.000Z';
const cost=(n,kind,cardId,value)=>({schema:1,id:`00000000-0003-4000-8000-${String(n).padStart(12,'0')}`,kind,cardId,key:JSON.stringify(kind==='fee'?['fee',cardId,value.start]:['account',cardId]),at:AT,value});
const fee=start=>({start,end:'2027-02-28',currency:'USD',listedFee:95,charged:null,refund:0,waiver:'unknown',note:'Synthetic note, with spaces',deleted:false});
const patch=(id,over={})=>({id,capturedAt:AT,fields:{balance:12.5,due:'2026-12-25',autopay:'on'},fieldCapturedAt:{balance:AT,due:AT,autopay:AT},fieldSources:{balance:'rules.a',due:'rules.a',autopay:'rules.a'},...over});
const nine=()=>({
 costLedger:{schema:1,events:[cost(1,'fee',CARD,fee('2026-03-01')),cost(2,'account',CARD2,{creditLimit:null,noPresetLimit:true,limitGroup:''}),cost(3,'fee',CARD,fee('2025-03-01'))]},
 bankReadings:{schema:1,banks:{'Amex US':{attemptedAt:LATER,status:'partial',patches:[
  // A field read at another time, from another source, and one with no source at all.
  patch(CARD,{fieldCapturedAt:{balance:AT,due:LATER,autopay:AT},fieldSources:{balance:'rules.a',due:'rules.b'}}),
  patch(CARD2),
  {id:'card-3',capturedAt:AT,fields:{balance:0},fieldCapturedAt:{balance:AT}},
 ]}}},
 rewardReadings:{schema:1,rows:[
  {card:CARD,bank:'Chase',label:'Synthetic Ultimate Rewards® (bonus)',amount:1000.5,unit:'points',capturedAt:AT,method:'rules'},
  {card:CARD,bank:'Chase',label:'Synthetic miles',amount:0,unit:'miles',capturedAt:LATER},
  {card:CARD2,bank:'Amex US',label:'Synthetic Membership Rewards',amount:5,unit:'MR',capturedAt:AT,method:'ai'},
 ]},
 manualBalances:{schema:1,rows:[
  {card:CARD,programmeId:'programme.amex-membership-rewards-us',amount:1200,at:AT},
  {card:CARD,programmeId:'programme.chase-ultimate-rewards',amount:null,at:LATER},
  {card:CARD2,programmeId:'programme.amex-membership-rewards-us',amount:0,at:AT},
 ]},
 personalBenefits:{schema:1,events:[ev(1,{usage}),ev(2,{usage:{...usage,value:null,title:''}})]},
});
const wire9=()=>compactWalletWire(migrateWalletDocument({formatVersion:8,...nine()}));

test('the cost ledger, readings, typed balances and amounts used go short and come back in full',()=>{
 const full=migrateWalletDocument({formatVersion:8,...nine()}),wire=wire9();
 assert.equal(wire.costLedger.events,undefined);
 assert.equal(wire.bankReadings.banks['Amex US'].patches,undefined);
 assert.equal(wire.rewardReadings.rows,undefined);
 assert.equal(wire.manualBalances.rows,undefined);
 assert.equal(wire.personalBenefits.cycles[0].marks.every(m=>Object.keys(m[1]).join()==='title'),true);
 assert.equal(validWalletDocument(wire),true);
 assert.deepEqual(expandWalletWire(JSON.parse(JSON.stringify(wire))),full);
 assert.deepEqual(migrateWalletDocument(JSON.parse(JSON.stringify(wire))),full);
});

test('a section the short form would not give back exactly is sent as it was',()=>{
 const odd=nine();
 odd.costLedger.events[0].key='["fee","another card","2026-03-01"]';
 odd.bankReadings.banks['Amex US'].patches[0].fieldCapturedAt={balance:AT};
 odd.rewardReadings.rows[0].unit='reward points';
 odd.manualBalances.rows.reverse();
 odd.personalBenefits.events[0].usage={...usage,extra:'kept'};
 const full=migrateWalletDocument({formatVersion:8,...odd}),wire=compactWalletWire(full);
 for(const name of ['costLedger','bankReadings','rewardReadings','manualBalances'])assert.deepEqual(wire[name],full[name],name);
 assert.deepEqual(migrateWalletDocument(JSON.parse(JSON.stringify(wire))),full);
});

test('a malformed short form of the new sections is refused, not read as empty',()=>{
 for(const breakIt of [
  w=>{w.costLedger.cards[0].events[0].kind='other'},
  w=>{w.costLedger.events=[]},
  w=>{w.bankReadings.banks['Amex US'].short[0].read.sources={nothing:'x'}},
  w=>{w.rewardReadings.cards[0].rows[0]='1000 points'},
  w=>{w.manualBalances.programmes[0].rows[0]=`${CARD} many ${AT}`},
  w=>{w.personalBenefits.cycles[0].marks[0][1]={}},
 ]){
  const bad=wire9();breakIt(bad);
  assert.throws(()=>migrateWalletDocument(bad),/invalid_wallet_document/,String(breakIt));
 }
});

test('a version 8 copy with the amount used as an object still reads',()=>{
 const wire=wire9();
 wire.personalBenefits.cycles[0].marks=wire.personalBenefits.cycles[0].marks.map(([row,{title}])=>{
  // Both synthetic marks are `used`, which format 9 leaves out, on a whole month, one word since format 12: id, month,
  // time, then amount, value, limit, ... Version 8 wrote the first and last day.
  const [id,month,at,,value]=row.split(' ');assert.equal(month,'2026-01');
  return [`${id} 2026-01-01 2026-01-31 used ${at}`,{...usage,value:value==='null'?null:usage.value,title}];
 });
 assert.deepEqual(migrateWalletDocument({...wire,formatVersion:8}).personalBenefits,migrateWalletDocument({formatVersion:8,...nine()}).personalBenefits);
});

test('the used status and the date kind are left out, and a version 8 row that spells them still reads',()=>{
 const wire=compactWalletWire(doc([ev(1)],MARKS));
 assert.equal(wire.personalBenefits.cycles[0].marks[0].split(' ').length,3);
 assert.equal(wire.paymentMarks.cards[0].marks[0],'2026-01-20T12:00:00.000Z 2026-01-25');
 wire.personalBenefits.cycles[0].marks=[`${ev(1).id} 2026-01-01 2026-01-31 used ${ev(1).at}`];
 wire.paymentMarks.cards[0].marks[0]='date 2026-01-20T12:00:00.000Z 2026-01-25';
 assert.deepEqual(migrateWalletDocument({...wire,formatVersion:8}),migrateWalletDocument(doc([ev(1)],MARKS)));
});

test('format 12: a whole calendar month is one word in a row; other cycles and format 8 to 11 rows read as before',()=>{
 const key=(a,b)=>JSON.stringify([CARD,RULE,a,b]);
 const events=[ev(1,{key:key('2028-02-01','2028-02-29')}),ev(2,{key:key('2027-02-01','2027-02-28'),status:'partial'}),ev(3,{key:key('2026-12-01','2026-12-31'),usage}),
  ev(4,{key:key('2026-01-01','2026-03-31')}),ev(5,{key:key('2026-02-01','2026-02-27')}),ev(6,{key:key('2026-03-15','2027-03-14')}),ev(7,{key:key('2026-04-02','2026-04-30')})];
 const full=doc(events,[]),wire=compactWalletWire(full),rows=wire.personalBenefits.cycles.flatMap(c=>c.marks).map(m=>Array.isArray(m)?m[0]:m);
 assert.deepEqual(rows.map(r=>r.split(' ')[1]),['2028-02','2027-02','2026-12','2026-01-01','2026-02-01','2026-03-15','2026-04-02']);
 assert.deepEqual(expandWalletWire(JSON.parse(JSON.stringify(wire))),full);
 const id=n=>ev(n).id,at='2026-01-15T12:00:00.000Z',rowOf=marks=>({...wire,formatVersion:11,personalBenefits:{schema:1,events:[],cycles:[{card:CARD,rule:RULE,revisionId:null,marks}]}});
 const back=migrateWalletDocument(rowOf([`${id(1)} 2026-01-01 2026-01-31 ${at}`,`${id(2)} 2026-01-01 2026-01-31 unused ${at}`])).personalBenefits.events;
 assert.deepEqual(back.map(e=>[e.key,e.status]),[[key('2026-01-01','2026-01-31'),'used'],[key('2026-01-01','2026-01-31'),'unused']]);
 for(const bad of [`${id(1)} 2026-13 ${at}`,`${id(1)} 2026-1 ${at}`,`${id(1)} ${at}`])assert.throws(()=>migrateWalletDocument(rowOf([bad])),/invalid_wallet_document/);
});
