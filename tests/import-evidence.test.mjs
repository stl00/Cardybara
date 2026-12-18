// Page content on imported backup rows (stl00/Cardybara#1012). An extension backup carries the evidence the bank
// reading was checked against; it must not stay in the stored import or reach the account, whose gateway refuses it.
// The sync runs against the gateway's own account code (in-memory D1 and mail). Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {localGateway,memoryD1,memoryMail} from '../gateway/src/local.mjs';
import {validWalletDocument} from '../gateway/src/walletSchema.js';
import {checkAccountBody} from '../scripts/check-web.mjs';
import {createAccountClient,setSync} from '../src/accountClient.js';
import {startWalletSync} from '../src/walletSync.js';
import {readWalletDocument,replaceWalletDocument,writeWalletDocument,cleanStoredImport,IMPORT_KEY} from '../src/walletDocument.js';
import {applyAgentRecords} from '../src/agentData.js';

const memory=()=>{const m=new Map();let writes=0;return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>{writes++;m.set(k,String(v));},removeItem:k=>m.delete(k),writes:()=>writes};};
const ledgers={readBenefitEvents:async()=>[],readCostEvents:async()=>[],importBenefitEvents:async()=>{},importCostEvents:async()=>{}};
const TEXT='SYNTHETIC-PAGE-TEXT',URL_='https://bank.example.test/synthetic-account-page';
const leaks=value=>[TEXT,URL_].filter(x=>JSON.stringify(value).includes(x));

// The rows the extension's export builds: its own reducer, plus the other page-content keys on every kind of row.
async function extensionBackup(){
 const base={asOf:'2026-11-17',cards:[{id:'card-a',bank:'Amex US',name:'Synthetic Bank Card',tail:'1111',region:'US',currency:'USD'}],rewards:[],transactions:[],offers:[],benefits:[],connections:[{bank:'Amex US',note:''}]};
 const record=(kind,extra)=>({kind,cardId:'card-a',bank:'Amex US',region:'US',currency:'USD',capturedAt:'2026-11-17T10:00:00.000Z',method:'rules',page:URL_,evidence:TEXT,...extra});
 const rows=applyAgentRecords(base,[
  record('card',{key:'balance',value:12.5}),
  record('billing',{key:'autopay',value:null,status:'on'}),
  record('reward',{key:'Membership Rewards',value:100,currency:'points'}),
  record('offer',{title:'Synthetic Offer',status:'added',date:'2026-12-31'}),
  record('benefit',{key:'entitlement',title:'Synthetic Entitlement',value:null}),
  record('benefit',{key:'used',title:'Synthetic Credit',value:5}),
 ]);
 rows.cards[0].fieldSources.paymentStatus={method:'rules-evidence-validated',page:URL_,evidence:TEXT};
 rows.rewards.push({id:'pool-a',card:'card-a',label:'Synthetic Points',amount:100});
 for(const list of ['cards','rewards','offers','benefits'])Object.assign(rows[list][0],{evidence:TEXT,pageText:TEXT,html:`<p>${TEXT}</p>`,fieldSources:{...rows[list][0].fieldSources,amount:{method:'rules',page:URL_},note:URL_}});
 // The backup file: read with the page's snapshot, as exportData does.
 return JSON.parse(JSON.stringify(await readWalletDocument({storage:memory(),snapshot:rows,...ledgers})));
}

test('the backup file is unchanged; the imported rows and the upload carry no page text or URL',async()=>{
 const backup=await extensionBackup();
 assert.deepEqual(leaks(backup),[TEXT,URL_],'the user\'s own file keeps what the extension read');
 assert.equal(validWalletDocument(backup),false);
 const storage=memory();
 const {snapshot}=await writeWalletDocument(backup,{storage,...ledgers});
 assert.deepEqual(leaks(snapshot),[]);
 assert.deepEqual(leaks(JSON.parse(storage.getItem(IMPORT_KEY))),[]);
 const doc=await readWalletDocument({storage,...ledgers});
 assert.deepEqual(leaks(doc),[]);
 assert.equal(validWalletDocument(JSON.parse(JSON.stringify(doc))),true);
 assert.equal(doc.cards[0].balance,12.5);
 assert.deepEqual(doc.cards[0].fieldSources.balance,{method:'rules-evidence-validated',region:'US'});
 assert.equal(doc.offers[0].name,'Synthetic Offer');
 assert.equal(doc.benefits[0].used,5);
 assert.equal(doc.rewardObservations[0].amount,100);
});

test('an import stored by the old code is cleaned on start-up, once',async()=>{
 const {formatVersion,...backup}=await extensionBackup();
 const old=Object.fromEntries(Object.entries(backup).filter(([k])=>['asOf','cards','rewards','transactions','offers','benefits','connections','rewardObservations','benefitEntitlements'].includes(k)));
 const storage=memory();
 storage.setItem(IMPORT_KEY,JSON.stringify(old));
 // Even before the start-up clean, what sync would upload is clean.
 assert.deepEqual(leaks(await readWalletDocument({storage,...ledgers})),[]);
 cleanStoredImport(storage);
 const once=storage.getItem(IMPORT_KEY),writes=storage.writes();
 assert.deepEqual(leaks(JSON.parse(once)),[]);
 assert.equal(JSON.parse(once).asOf,'2026-11-17');
 assert.equal(JSON.parse(once).cards[0].balance,12.5);
 cleanStoredImport(storage);
 assert.equal(storage.getItem(IMPORT_KEY),once);
 assert.equal(storage.writes(),writes,'a clean import is not written again');
 const empty=memory();cleanStoredImport(empty);assert.equal(empty.writes(),0);
});

test('a profile that imported such a backup syncs it, and a second profile gets the cards',async()=>{
 const ORIGIN='https://app.cardybara.test',GATEWAY='https://gateway.test',EMAIL='synthetic.user@example.test',PASSWORD='synthetic-pass-0001';
 const T0=Date.parse('2026-11-17T12:00:00Z');
 const db=memoryD1();await db.exec(['0001_accounts','0002_passkeys','0003_plaid','0004_plaid_created'].map(f=>readFileSync(new URL(`../gateway/migrations/${f}.sql`,import.meta.url),'utf8')).join('\n'));
 const mail=memoryMail();
 const g=localGateway({vars:{ALLOWED_ORIGINS:ORIGIN,ACCOUNT_EMAIL_FROM:'Cardybara <no-reply@mail.cardybara.test>'},bindings:{DB:db,EMAIL:mail},log:()=>{},now:()=>T0});
 const puts=[];
 const fetchFn=async(url,init)=>{
  const r=await g.handle(new Request(url,{method:init.method,body:init.body,headers:{Origin:ORIGIN,...init.headers}}));
  if(init.method==='PUT'&&String(url).endsWith('/v2/account/wallet'))puts.push({status:r.status,body:init.body});
  return r;
 };
 const device=()=>{
  const storage=memory(),client=createAccountClient({gateway:GATEWAY,storage,fetchFn,now:()=>T0,win:new EventTarget()});
  const syncOnce=async()=>{
   const statuses=[],stop=startWalletSync({gateway:GATEWAY,storage,win:new EventTarget(),doc:null,fetchFn,readLocal:()=>readWalletDocument({storage,...ledgers}),applyLocal:doc=>replaceWalletDocument(doc,{storage,...ledgers}),onStatus:s=>statuses.push(s)});
   const end=Date.now()+10000;while(!statuses.some(s=>s!=='syncing')&&Date.now()<end)await new Promise(r=>setTimeout(r,5));
   stop();return statuses.at(-1);
  };
  return {storage,client,syncOnce};
 };
 const B=device(),A=device();
 await writeWalletDocument(await extensionBackup(),{storage:B.storage,...ledgers});
 assert.equal((await B.client.signUp(EMAIL,PASSWORD)).ok,true);
 assert.equal((await B.client.verify(EMAIL,/\b(\d{6})\b/.exec(mail.sent.at(-1).text)[1])).ok,true);
 setSync(B.storage,true);
 assert.equal(await B.syncOnce(),'synced');
 assert.deepEqual(puts.map(p=>p.status),[200]);
 assert.deepEqual(leaks(puts[0].body),[]);
 assert.deepEqual(checkAccountBody(puts[0].body),[]);

 assert.equal((await A.client.signIn(EMAIL,PASSWORD)).ok,true);
 setSync(A.storage,true);
 assert.equal(await A.syncOnce(),'synced');
 assert.deepEqual(JSON.parse(A.storage.getItem(IMPORT_KEY)).cards.map(c=>c.id),['card-a']);
 // Neither side keeps pushing a difference that cleaning made.
 const sent=puts.length;
 assert.equal(await B.syncOnce(),'synced');assert.equal(await A.syncOnce(),'synced');
 assert.equal(puts.length,sent);
});
