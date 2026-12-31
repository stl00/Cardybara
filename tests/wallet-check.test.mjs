// What the wallet check may send and when it runs (stl00/Cardybara#1618, docs/WALLET_CHECK.md). Synthetic wallets and a fake clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {CHECK_KEYS,CHECK_PATH,MAX_CHECK_BYTES,MAX_COUNT,RULES,checkProblems,checkReport,countsOf,countsText} from '../src/walletCheckReport.js';
import {GIVE_UP_MS,HOLD_MS,QUIET_MS,TICK_MS,WALLET_CHECK_KEY,checkDue,createWalletCheck,readWalletCheck,sendCheck} from '../src/walletCheck.js';
import {checkWallet} from '../src/walletInvariants.js';
import {DEVICE_ONLY} from '../src/walletDocument.js';
import {memory} from './helpers/synthetic-wallet.mjs';

const V='1.4.900',ZERO=Object.fromEntries(RULES.map(r=>[r,0]));

test('the allow-list: three keys, fixed rule codes, whole counts; anything else is refused',()=>{
 assert.deepEqual(CHECK_KEYS,['version','finished','counts']);
 assert.deepEqual(RULES,['duplicate_card','row_count_changed','bill_mixed','plaid_unplaced','partial_unnamed','handled_returned','bad_value']);
 const ok={version:V,finished:true,counts:ZERO};assert.deepEqual(checkProblems(ok),[]);
 for(const k of ['card','bank','issuer','tail','amount','due','accountId','deviceId','userId','at','url','text'])assert.deepEqual(checkProblems({...ok,[k]:'x'}),['unknown_key'],k);
 for(const bad of [{version:'1.4.900 Synthetic'},{version:null},{finished:1},{counts:null},{counts:[]},{counts:{...ZERO,'9001':1}},{counts:{bill_mixed:'300'}},{counts:{bill_mixed:-1}},{counts:{bill_mixed:1.5}},{counts:{bill_mixed:MAX_COUNT+1}},{counts:{}},{finished:false}])assert.notDeepEqual(checkProblems({...ok,...bad}),[],JSON.stringify(bad));
 assert.notDeepEqual(checkProblems(null),[]);assert.notDeepEqual(checkProblems([]),[]);
 assert.deepEqual(checkReport(V,null),{version:V,finished:false,counts:{}});
 assert.equal(checkReport(V,{...ZERO,bad_value:4000}).counts.bad_value,MAX_COUNT);
 assert.equal(checkReport('dev',ZERO),null,'no version, no report');assert.equal(checkReport(V,{...ZERO,bad_value:NaN}),null);
 const most=Object.fromEntries(RULES.map(r=>[r,MAX_COUNT]));
 assert.ok(JSON.stringify(checkReport('99999.99999.9999999',most)).length<=MAX_CHECK_BYTES);assert.deepEqual(countsOf(countsText(most)),most);
 assert.deepEqual(countsOf('duplicate_card=1,card_9001=3,bad_value=x'),{duplicate_card:1});
});

test('whatever the wallet holds, the request holds only the allow-listed keys and none of the wallet',async()=>{
 const secret='SECRET-9001-9001',evil=()=>({id:secret,bank:secret,name:secret,tail:'90019001',currency:secret,balance:secret,statement:NaN,due:secret,statementDate:secret,points:secret,updated:secret,detected:{tail:'39001',name:secret},
  fieldDates:{balance:secret,due:secret},fieldSources:{due:{method:secret}},[secret]:secret,toString:()=>secret});
 const facts=[
  {cards:[evil(),{...evil(),id:'x'}],read:[evil()],registry:[evil()],rows:[1,2],declined:[{manualId:secret,bankId:secret}],plaid:[{itemId:secret,accountId:secret,institution:secret,mask:'90019001',name:secret}],pairs:[[secret,{accountId:secret}]],
   jobs:[{bank:secret,status:'partial',error:secret,sections:{[secret]:{coverage:[{cardId:secret,missing:[secret]}]}}}],marks:[{key:secret,at:secret}],folded:[{from:secret,to:secret}],dismissed:[secret],removed:[{id:secret,bank:secret,tail:'39001'}],texts:[secret+' NaN'],today:'2026-06-20'},
  {cards:Array.from({length:300},evil),texts:[],today:secret},
 ];
 for(const f of facts){
  let counts=null;try{counts=checkWallet(f);}catch{}
  let call;await sendCheck('https://gateway.example',checkReport(V,counts),async(url,init)=>{call={url,init};return new Response(null,{status:204});});
  assert.equal(call.url,'https://gateway.example'+CHECK_PATH);
  assert.deepEqual(Object.keys(call.init).sort(),['body','cache','credentials','headers','method','referrerPolicy']);
  assert.deepEqual([call.init.credentials,call.init.referrerPolicy,Object.keys(call.init.headers)],['omit','no-referrer',['Content-Type']]);
  const body=JSON.parse(call.init.body);
  assert.deepEqual(Object.keys(body),CHECK_KEYS);assert.ok(Object.keys(body.counts).every(k=>RULES.includes(k)));
  assert.doesNotMatch(call.init.body,/SECRET|9001/);
 }
});

test('off is the default; only the exact value in this browser is on, and nothing can bring it from elsewhere',()=>{
 const s=memory();assert.equal(readWalletCheck(s),null);
 for(const v of ['1','true','null','[]','{"on":"yes"}','{"on":1}','{on:true}'])  {s.setItem(WALLET_CHECK_KEY,v);assert.equal(readWalletCheck(s),null,v);}
 s.setItem(WALLET_CHECK_KEY,'{"on":true}');assert.deepEqual(readWalletCheck(s),{on:true});
 assert.equal(readWalletCheck({getItem(){throw Error('blocked');}}),null);
 // Neither the synced document nor a backup knows the key.
 assert.ok(WALLET_CHECK_KEY in DEVICE_ONLY);
 for(const f of ['src/walletSync.js','src/main.jsx'])assert.ok(!readFileSync(new URL('../'+f,import.meta.url),'utf8').includes(WALLET_CHECK_KEY),f);
});

test('due on the first opening of a version, then once a day',()=>{
 const now=Date.parse('2026-06-20T12:00:00Z'),at=h=>new Date(now-h*3600e3).toISOString();
 assert.equal(checkDue(null,V,now),false);assert.equal(checkDue({on:true},V,now),true);
 assert.equal(checkDue({on:true,finished:true,version:V,at:at(23)},V,now),false);assert.equal(checkDue({on:true,finished:true,version:V,at:at(25)},V,now),true);
 assert.equal(checkDue({on:true,finished:true,version:'1.4.899',at:at(1)},V,now),true);
 assert.equal(checkDue({on:true,finished:false,version:V,at:at(1)},V,now),true,'an unfinished one is tried again');
 assert.equal(checkDue({on:true,finished:true,version:V,at:at(-5)},V,now),true,'a clock that went back');
});

/** Runs the check second by second; `at(ms)` is what the page shows then. */
async function run(at,{on='{"on":true}',send=async()=>true,check=rows=>({...ZERO,row_count_changed:Math.max(...rows)-Math.min(...rows)}),until=GIVE_UP_MS+5000}={}){
 const storage=memory(),sent=[];if(on)storage.setItem(WALLET_CHECK_KEY,on);
 let t=0;const start=Date.parse('2026-06-20T12:00:00Z');
 const c=createWalletCheck({version:V,storage,now:()=>start+t,look:()=>at(t,storage),check,send:async b=>{sent.push({t,b});return send(b);}});
 for(;t<=until;t+=TICK_MS)if(await c.tick())break;
 return {sent,storage,ended:t};
}
const show=(...ids)=>({ready:true,ids});
test('it waits for the sources to settle, holds a minute, then reports once and keeps the result here',async()=>{
 const {sent,storage}=await run(t=>({ready:t>=20000,ids:t<20000?[]:['a','b']}));
 assert.equal(sent.length,1);assert.equal(sent[0].t,20000+QUIET_MS+HOLD_MS);
 assert.deepEqual(sent[0].b,{version:V,finished:true,counts:ZERO});
 assert.deepEqual(readWalletCheck(storage),{on:true,at:'2026-06-20T12:01:23.000Z',...sent[0].b});
 assert.equal((await run(()=>show('a'),{on:JSON.stringify({on:true,finished:true,version:V,at:'2026-06-20T11:00:00Z'})})).sent.length,0,'done today already');
});
test('rows that go away inside the minute are counted; a card the user adds starts the minute again',async()=>{
 const fold=await run(t=>t<23000?show('a','b','b2'):show('a','b'));
 assert.equal(fold.sent[0].b.counts.row_count_changed,1);
 const own=await run(t=>({...(t<30000?show('a'):show('a','n')),own:(gone,added)=>!gone.length&&added[0]==='n'}));
 assert.equal(own.sent[0].b.counts.row_count_changed,0);assert.ok(own.sent[0].t>=30000+HOLD_MS);
});
test('a bank read under way starts it again; what never settles is reported as not finished, never as healthy',async()=>{
 assert.equal((await run(t=>({ready:!(t>=30000&&t<50000),ids:['a']}))).sent[0].t,50000+QUIET_MS+HOLD_MS);
 const never=await run(()=>({ready:false,ids:[]}));
 assert.deepEqual(never.sent,[{t:GIVE_UP_MS,b:{version:V,finished:false,counts:{}}}]);
 const broken=await run(()=>show('a'),{check(){throw Error('rule');}});
 assert.deepEqual(broken.sent[0].b,{version:V,finished:false,counts:{}});
});
test('sleep, a hidden page and a clock that moves start the minute again and use up no time',async()=>{
 const storage=memory(),sent=[];storage.setItem(WALLET_CHECK_KEY,'{"on":true}');
 let t=0,hidden=false;const c=createWalletCheck({version:V,storage,now:()=>Date.parse('2026-06-20T12:00:00Z')+t,look:()=>({hidden,ready:true,ids:['a']}),check:()=>ZERO,send:async b=>{sent.push(b);return true;}});
 const go=async s=>{for(let i=0;i<s;i++){t+=TICK_MS;if(await c.tick())return true;}return false;};
 assert.equal(await go(20),false);
 t+=3600e3;assert.equal(await go(60),false,'an hour asleep is not a minute watched');
 t-=1800e3;assert.equal(await go(60),false);
 hidden=true;assert.equal(await go(3600),false,'an hour in another tab');assert.equal(sent.length,0);
 hidden=false;assert.equal(await go(70),true);assert.deepEqual(sent,[{version:V,finished:true,counts:ZERO}]);
});
test('a refused or lost report leaves no record; switched off half way, it sends nothing',async()=>{
 const lost=await run(()=>show('a'),{send:async()=>false});
 assert.equal(lost.sent.length,1);assert.deepEqual(readWalletCheck(lost.storage),{on:true});
 const off=await run((t,s)=>{if(t===40000)s.removeItem(WALLET_CHECK_KEY);return show('a');});
 assert.equal(off.sent.length,0);assert.equal(off.storage.getItem(WALLET_CHECK_KEY),null);
 assert.equal(await sendCheck('https://gateway.example',{},async()=>{throw Error('offline');}),false);
 assert.equal(await sendCheck('https://gateway.example',{},async()=>new Response('',{status:200})),false);
});
