// Signing in to a different account on the same device must not merge the last account's wallet into it (stl00/Cardybara#1179).
// Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {localGateway,memoryD1,memoryMail} from '../gateway/src/local.mjs';
import {createAccountClient,syncIsOn,SYNC_CHANGE_EVENT} from '../src/accountClient.js';
import {guardWalletPuts} from './helpers/account-body.mjs';
import {startWalletSync,SYNC_STATE_KEY,SYNC_ACCOUNT_KEY} from '../src/walletSync.js';
import {readWalletDocument,replaceWalletDocument,DEVICE_ONLY} from '../src/walletDocument.js';
import {localWalletEmpty} from '../src/walletEmpty.js';
import {newWalletCard} from '../src/walletRegistry.js';
import {cardProducts} from '../src/productCatalog.js';
const bank=cardProducts[0].bank;

const ORIGIN='https://app.cardybara.test',GATEWAY='https://gateway.test';
const MIGRATION=['0001_accounts','0002_passkeys','0003_plaid'].map(f=>readFileSync(new URL(`../gateway/migrations/${f}.sql`,import.meta.url),'utf8')).join('\n');
const EA='account.a@example.test',EB='account.b@example.test',PASSWORD='synthetic-pass-0001';
const T0=Date.parse('2026-12-18T12:00:00Z');
const memory=()=>{const m=new Map();return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)};};
const ledgers={readBenefitEvents:async()=>[],readCostEvents:async()=>[],importBenefitEvents:async()=>{},importCostEvents:async()=>{}};

async function setup(){
 const db=memoryD1();await db.exec(MIGRATION);
 const mail=memoryMail();
 const g=localGateway({vars:{ALLOWED_ORIGINS:ORIGIN,ACCOUNT_EMAIL_FROM:'Cardybara <no-reply@mail.cardybara.test>'},bindings:{DB:db,EMAIL:mail},log:()=>{},now:()=>T0});
 const requests=[];
 const raw=async(url,init)=>{requests.push({url,method:init.method||'GET',body:init.body??null});return g.handle(new Request(url,{method:init.method,body:init.body,headers:{Origin:ORIGIN,...init.headers}}));};
 const lastCode=to=>/\b(\d{6})\b/.exec([...mail.sent].reverse().find(x=>x.to===to)?.text||'')?.[1]??null;
 return {fetchFn:guardWalletPuts(raw),requests,lastCode};
}
async function register(srv,email){
 const p=device(srv);
 await p.client.signUp(email,PASSWORD);await p.client.verify(email,srv.lastCode(email));
 return p;
}
// One browser profile: storage and client are reused across sign-outs and sign-ins, as on a real device.
function device(srv){
 const storage=memory(),win=new EventTarget();
 const client=createAccountClient({gateway:GATEWAY,storage,fetchFn:srv.fetchFn,now:()=>T0,win,walletEmpty:()=>localWalletEmpty({storage,readBenefits:ledgers.readBenefitEvents,readCosts:ledgers.readCostEvents})});
 const read=()=>readWalletDocument({storage,...ledgers});
 const syncOnce=async()=>{const statuses=[];const stop=startWalletSync({gateway:GATEWAY,storage,win:new EventTarget(),doc:null,fetchFn:srv.fetchFn,readLocal:read,applyLocal:d=>replaceWalletDocument(d,{storage,...ledgers}),onStatus:s=>statuses.push(s),interval:{set:()=>0,clear:()=>{}}});
  const end=Date.now()+10000;while(!statuses.includes('synced')&&Date.now()<end)await new Promise(r=>setTimeout(r,5));stop();return statuses;};
 const addCard=(name,tail,id)=>storage.setItem('cardybara-wallet-cards-v1',JSON.stringify([...JSON.parse(storage.getItem('cardybara-wallet-cards-v1')||'[]'),newWalletCard({bank,name,tail},id)]));
 return {storage,win,client,read,syncOnce,addCard};
}
const walletCalls=srv=>srv.requests.filter(r=>r.url.endsWith('/v2/account/wallet'));
const serverCards=async(srv,email,password=PASSWORD)=>{
 const p=device(srv);await p.client.signIn(email,password);
 const tok=JSON.parse(p.storage.getItem('cardybara-account-session-v1')).token;
 const r=await srv.fetchFn(GATEWAY+'/v2/account/wallet',{method:'GET',headers:{Authorization:'Bearer '+tok}});
 const j=await r.json();return JSON.stringify(j.document?.walletCards?.cards||[]);
};

test('account B signing in on A\'s device: nothing is uploaded until B chooses to merge, then A\'s cards go to B',async()=>{
 const srv=await setup();
 await register(srv,EB);
 const D=device(srv);
 D.addCard('Synthetic Alpha','1111','card-a');
 await D.client.signUp(EA,PASSWORD);await D.client.verify(EA,srv.lastCode(EA));
 assert.equal(syncIsOn(D.storage),true);
 await D.syncOnce();
 assert.ok(JSON.parse(D.storage.getItem(SYNC_ACCOUNT_KEY)).last,'the device remembers which account it synced');
 await D.client.signOut();
 assert.equal(syncIsOn(D.storage),false);

 const before=walletCalls(srv).length;
 assert.equal((await D.client.signIn(EB,PASSWORD)).ok,true);
 assert.equal(syncIsOn(D.storage),false,'sync waits for the choice');
 assert.equal(await D.client.accountChoicePending(),true);
 assert.deepEqual((await D.syncOnce()).filter(s=>s==='synced'),[],'no sync runs');
 assert.equal(walletCalls(srv).length,before,'no wallet request at all');
 assert.equal(await serverCards(srv,EB),'[]','B holds none of A\'s cards');
 assert.ok(!walletCalls(srv).slice(before).some(r=>String(r.body).includes('Synthetic Alpha')));
 // turning the switch on does not skip the choice either
 assert.deepEqual(await D.client.setSyncEnabled(true),{ok:false,code:'choice'});
 assert.equal(syncIsOn(D.storage),false);

 await D.client.mergeIntoAccount();
 assert.equal(syncIsOn(D.storage),true);
 await D.syncOnce();
 assert.equal(await D.client.accountChoicePending(),false);
 assert.match(await serverCards(srv,EB),/Synthetic Alpha/,'after merge B has A\'s card');
});

test('keep separate: sync stays off, 0 wallet requests, the local wallet is unchanged',async()=>{
 const srv=await setup();
 await register(srv,EB);
 const D=device(srv);D.addCard('Synthetic Alpha','1111','card-a');
 await D.client.signUp(EA,PASSWORD);await D.client.verify(EA,srv.lastCode(EA));
 await D.syncOnce();await D.client.signOut();
 await D.client.signIn(EB,PASSWORD);
 const local=JSON.stringify(await D.read()),before=walletCalls(srv).length;
 await D.client.keepSeparate();
 assert.equal(syncIsOn(D.storage),false);
 assert.equal(await D.client.accountChoicePending(),false,'the choice is made');
 await D.syncOnce();
 assert.equal(walletCalls(srv).length,before);
 assert.equal(JSON.stringify(await D.read()),local);
});

test('unchanged paths: same account signs back in with no prompt; a never-synced wallet uploads; an empty device switches freely',async()=>{
 const srv=await setup();
 await register(srv,EB);
 const D=device(srv);D.addCard('Synthetic Alpha','1111','card-a');
 await D.client.signUp(EA,PASSWORD);await D.client.verify(EA,srv.lastCode(EA));
 await D.syncOnce();await D.client.signOut();
 await D.client.signIn(EA,PASSWORD);
 assert.equal(syncIsOn(D.storage),true,'A back in as A: no prompt');
 assert.equal(await D.client.accountChoicePending(),false);
 // never synced: no marker, unions as #579 decided
 const N=device(srv);N.addCard('Synthetic Beta','2222','card-b');
 await N.client.signIn(EB,PASSWORD);
 assert.equal(syncIsOn(N.storage),true);
 // an empty wallet has nothing to merge
 const E=device(srv);
 await E.client.signIn(EA,PASSWORD);await E.syncOnce();await E.client.signOut();
 for(const k of ['cardybara-wallet-cards-v1'])E.storage.removeItem(k);
 await E.client.signIn(EB,PASSWORD);
 assert.equal(syncIsOn(E.storage),true);
});

test('the marker holds a hash, not the email, and is device-only',async()=>{
 const srv=await setup();
 const D=device(srv);D.addCard('Synthetic Alpha','1111','card-a');
 await D.client.signUp(EA,PASSWORD);await D.client.verify(EA,srv.lastCode(EA));
 await D.syncOnce();
 const raw=D.storage.getItem(SYNC_ACCOUNT_KEY);
 assert.ok(!raw.includes('example.test')&&!raw.includes('account.a'));
 assert.ok(SYNC_ACCOUNT_KEY in DEVICE_ONLY);
 assert.ok(!JSON.stringify(await D.read()).includes(JSON.parse(raw).last),'not in the wallet document');
 assert.ok(!D.storage.getItem(SYNC_STATE_KEY).includes(JSON.parse(raw).last));
});
