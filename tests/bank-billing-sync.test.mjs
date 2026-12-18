// The bank-read due date, yearless due date, autopay and no-payment status travel with account sync (stl00/Cardybara#721,
// owner decision 2026-12-01 in #626). Cross-device run against the gateway's account code (in-memory D1 and mail);
// synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {localGateway,memoryD1,memoryMail} from '../gateway/src/local.mjs';
import {createAccountClient,setSync} from '../src/accountClient.js';
import {startWalletSync} from '../src/walletSync.js';
import {readWalletDocument,replaceWalletDocument,migrateWalletDocument,WALLET_FORMAT_VERSION} from '../src/walletDocument.js';
import {readingsFromLive,mergeBankReadings} from '../src/bankReadings.js';
import {applyLive,mergeBankResult,LIVE_KEY} from '../src/live.js';
import {cardDue,latestNoPayment} from '../src/agentData.js';
import {collectorSnapshot} from '../src/collector.js';
import {checkAccountBody} from '../scripts/check-web.mjs';
import {guardWalletPuts} from './helpers/account-body.mjs';

const ORIGIN='https://app.cardybara.test',GATEWAY='https://gateway.test';
const MIGRATION=['0001_accounts','0002_passkeys','0003_plaid','0004_plaid_created'].map(f=>readFileSync(new URL(`../gateway/migrations/${f}.sql`,import.meta.url),'utf8')).join('\n');
const EMAIL='synthetic.user@example.test',PASSWORD='synthetic-pass-0001';
const T0=Date.parse('2026-11-17T12:00:00Z');
const AT='2026-11-17T10:00:00Z',LATER='2026-11-18T10:00:00Z';
const NOTICE='No payment is due';
const memory=()=>{const m=new Map();return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)};};
const ledgers={readBenefitEvents:async()=>[],readCostEvents:async()=>[],importBenefitEvents:async()=>{},importCostEvents:async()=>{}};
const bankCard=(id,tail)=>({id,bank:'Chase',name:'Synthetic Bank Card',tail,region:'US',currency:'USD',identitySource:'bank-page'});
const patch=(id,fields,at=AT,extra={})=>({id,capturedAt:at,fields,...extra});
const live=(...patches)=>({Chase:{attemptedAt:AT,status:'updated',patches}});
const readings=(...patches)=>readingsFromLive(live(...patches));
const fieldsOf=r=>r.banks.Chase.patches[0].fields;
const show=(cards,section)=>applyLive({cards,connections:[]},section.banks).cards;

async function setup(){
 const db=memoryD1();await db.exec(MIGRATION);
 const mail=memoryMail();
 const g=localGateway({vars:{ALLOWED_ORIGINS:ORIGIN,ACCOUNT_EMAIL_FROM:'Cardybara <no-reply@mail.cardybara.test>'},bindings:{DB:db,EMAIL:mail},log:()=>{},now:()=>T0});
 const fetchFn=async(url,init)=>g.handle(new Request(url,{method:init.method,body:init.body,headers:{Origin:ORIGIN,...init.headers}}));
 const lastCode=to=>/\b(\d{6})\b/.exec([...mail.sent].reverse().find(x=>x.to===to)?.text||'')?.[1]??null;
 return {db,fetchFn:guardWalletPuts(fetchFn),lastCode};
}
function device(srv){
 const storage=memory(),win=new EventTarget();
 const client=createAccountClient({gateway:GATEWAY,storage,fetchFn:srv.fetchFn,now:()=>T0,win});
 const read=()=>readWalletDocument({storage,...ledgers});
 const syncOnce=async()=>{
  const statuses=[];
  const stop=startWalletSync({gateway:GATEWAY,storage,win:new EventTarget(),doc:null,fetchFn:srv.fetchFn,readLocal:read,applyLocal:doc=>replaceWalletDocument(doc,{storage,...ledgers}),onStatus:s=>statuses.push(s)});
  const end=Date.now()+10000;while(!statuses.includes('synced')&&Date.now()<end)await new Promise(r=>setTimeout(r,5));
  stop();return statuses;
 };
 const registry=cards=>storage.setItem('cardybara-wallet-cards-v1',JSON.stringify(cards));
 const shown=()=>applyLive({cards:JSON.parse(storage.getItem('cardybara-wallet-cards-v1')||'[]'),connections:[]},JSON.parse(storage.getItem(LIVE_KEY)||'{}')).cards;
 return {storage,win,client,syncOnce,registry,shown};
}

test('cross-device: due date, yearless due date, autopay and no-payment status reach a second device and show there',async()=>{
 const srv=await setup(),ext=device(srv),web=device(srv);
 ext.registry([bankCard('bank-1','1111'),bankCard('bank-2','2222'),bankCard('bank-3','3333')]);
 ext.storage.setItem(LIVE_KEY,JSON.stringify({Chase:mergeBankResult(undefined,{bank:'Chase',status:'updated',attemptedAt:AT,patches:[
  patch('bank-1',{due:'2026-12-05',autopay:'on'},AT,{evidence:'raw page text'}),
  patch('bank-2',{duePartial:'Dec 9',autopay:'off'}),
  patch('bank-3',{paymentStatus:NOTICE})]})}));
 await ext.client.signUp(EMAIL,PASSWORD);await ext.client.verify(EMAIL,srv.lastCode(EMAIL));
 setSync(ext.storage,true,ext.win);
 assert.equal((await ext.syncOnce()).at(-1),'synced');
 assert.equal((await web.client.signIn(EMAIL,PASSWORD)).ok,true);
 setSync(web.storage,true,web.win);
 assert.equal((await web.syncOnce()).at(-1),'synced');

 for(const d of [ext,web]){
  const [one,two,three]=['bank-1','bank-2','bank-3'].map(id=>d.shown().find(c=>c.id===id));
  assert.equal(cardDue(one)?.date,'2026-12-05');assert.equal(one.autopay,'on');assert.equal(one.fieldDates.due,AT);
  assert.deepEqual(cardDue(two),{date:'2026-12-09',field:'duePartial',inferred:true,label:'Dec 9'},'the year comes from the read day');
  assert.equal(two.autopay,'off');assert.equal(two.fieldDates.duePartial,AT);
  assert.equal(three.paymentStatus,NOTICE);assert.equal(latestNoPayment(three),true);
 }
 const stored=JSON.stringify([...srv.db.tables.get('wallets')]);
 assert.ok(stored.includes('Dec 9'));
 assert.ok(!stored.includes('raw page text')&&!stored.includes('2026-12-09'),'no page text, and no year is added in the account copy');
});

test('the billing records the collector keeps reach the live store and so the synced readings',()=>{
 const record=(key,extra)=>({kind:'billing',bank:'Chase',cardId:'bank-1',key,currency:'USD',value:null,date:'',title:'',status:'unknown',evidence:'raw page text',capturedAt:AT,method:'rules',page:'https://example.test/',region:'US',...extra});
 const state={schema:2,revision:1,disabled:[],records:{},agentRecords:[record('due',{date:'2026-12-05'}),record('autopay',{status:'on'}),
  record('paymentStatus',{cardId:'bank-2',title:NOTICE,evidence:NOTICE}),record('due',{cardId:'unknown-card',date:'2026-12-05'})]};
 const out=collectorSnapshot(state,[bankCard('bank-1','1111'),bankCard('bank-2','2222')]);
 const section=readingsFromLive(out);
 assert.deepEqual(section.banks.Chase.patches.map(p=>[p.id,p.fields]),[['bank-1',{due:'2026-12-05',autopay:'on'}],['bank-2',{paymentStatus:NOTICE}]]);
 assert.deepEqual(section.banks.Chase.patches[0].fieldSources,{due:'rules',autopay:'rules'});
 assert.ok(!JSON.stringify(out).includes('raw page text'));
});

test('invalid or unknown values are dropped on the way out and on the way in',()=>{
 const bad=[{due:'2026-02-30'},{due:'Dec 9'},{due:20261205},{duePartial:'2026-12-05'},{duePartial:'Dec 9 pay now'},{duePartial:'Feb 30'},
  {autopay:'maybe'},{autopay:true},{paymentStatus:'Pay immediately'},{paymentStatus:NOTICE+' <script>'},{nextDue:'2026-12-05'},{note:'text'}];
 for(const fields of bad){
  assert.deepEqual(readings(patch('a',fields)).banks,{},JSON.stringify(fields));
  const inbound=migrateWalletDocument({formatVersion:3,bankReadings:{schema:1,banks:live(patch('a',{balance:1,...fields}))}});
  assert.deepEqual(fieldsOf(mergeBankReadings(inbound.bankReadings,undefined)),{balance:1},JSON.stringify(fields));
  assert.deepEqual(Object.keys(show([bankCard('a','1111')],{banks:live(patch('a',fields))})[0]).filter(k=>k in fields),[],JSON.stringify(fields));
 }
 for(const v of ['11月23日','11月 23日','Nov 6','November 19'])assert.deepEqual(fieldsOf(readings(patch('a',{duePartial:v}))),{duePartial:v});
 for(const v of ['暫時毋須付款','暂时毋须付款。','No payment required','You don’t have a payment due right now.'])assert.deepEqual(fieldsOf(readings(patch('a',{paymentStatus:v}))),{paymentStatus:v});
});

test('a later reading wins in either direction, field by field',()=>{
 const old=readings(patch('a',{due:'2026-11-05',autopay:'off'},AT)),fresh=readings(patch('a',{due:'2026-12-05',autopay:'on'},LATER));
 for(const m of [mergeBankReadings(old,fresh),mergeBankReadings(fresh,old)]){
  assert.deepEqual(fieldsOf(m),{due:'2026-12-05',autopay:'on'});
  assert.equal(m.banks.Chase.patches[0].fieldCapturedAt.due,LATER);
 }
});

test('an older no-payment status does not override a later due date',()=>{
 const m=mergeBankReadings(readings(patch('a',{due:'2026-12-05'},LATER)),readings(patch('a',{paymentStatus:NOTICE},AT)));
 const [c]=show([bankCard('a','1111')],m);
 assert.equal(latestNoPayment(c),false);assert.equal(cardDue(c).date,'2026-12-05');
 // An older reading never replaces a newer value the card already holds.
 const [held]=show([{...bankCard('a','1111'),due:'2027-01-05',fieldDates:{due:'2026-11-20T00:00:00Z'}}],m);
 assert.equal(held.due,'2027-01-05');
});

test('a document without these fields still reads, and an older build cannot write over them',()=>{
 const old=migrateWalletDocument({formatVersion:3,bankReadings:readings(patch('a',{balance:5}))});
 assert.equal(old.formatVersion,WALLET_FORMAT_VERSION);
 assert.deepEqual(fieldsOf(old.bankReadings),{balance:5});
 const fresh=readings(patch('a',{due:'2026-12-05',autopay:'on'}));
 assert.deepEqual(fieldsOf(mergeBankReadings(old.bankReadings,fresh)),{balance:5,due:'2026-12-05',autopay:'on'});
 // Builds up to format 3 drop the new fields when they merge, so the document they would receive is newer than they know.
 assert.ok(WALLET_FORMAT_VERSION>3);
});

test('the web check accepts the new readings and refuses anything else in them',()=>{
 const body=fields=>({document:{bankReadings:{schema:1,banks:live({id:'a',capturedAt:AT,fields,fieldCapturedAt:{}})}}});
 assert.deepEqual(checkAccountBody(body({balance:1,due:'2026-12-05',duePartial:'Dec 9',autopay:'on',paymentStatus:NOTICE})),[]);
 for(const fields of [{due:'soon'},{duePartial:'call the bank'},{autopay:'yes'},{paymentStatus:'Pay now'},{balance:'1'},{note:'x'}])assert.equal(checkAccountBody(body(fields)).length,1,JSON.stringify(fields));
 const extra=body({balance:1});extra.document.bankReadings.banks.Chase.patches[0].tabId=3;
 assert.equal(checkAccountBody(extra).length,1);
});
