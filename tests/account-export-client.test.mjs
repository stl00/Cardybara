// Account export from the wallet (stl00/Cardybara#802): the client call, the file name and the saved file. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createAccountClient} from '../src/accountClient.js';
import {ACCOUNT_SESSION_KEY} from '../src/walletSync.js';
import {accountExportFileName,saveJsonFile} from '../src/accountExport.js';

const memory=()=>{const m=new Map();return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)};};
const json=(status,body)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
const BODY={account:{email:'synthetic.user@example.test',verified:true,createdAt:1},credentials:{passwordHash:'stored (PBKDF2-SHA256, not exportable)'},wallet:{revision:1,formatVersion:1,document:{formatVersion:1,cards:[]}}};

function setup(answer,{signedIn=true}={}){
 const storage=memory(),calls=[];
 if(signedIn)storage.setItem(ACCOUNT_SESSION_KEY,JSON.stringify({token:'synthetic-token',expiresAt:4e9,email:'synthetic.user@example.test'}));
 const fetchFn=async(url,init)=>{calls.push({url,...init});return answer();};
 return {client:createAccountClient({gateway:'https://gateway.test',storage,fetchFn,win:new EventTarget()}),calls,storage};
}

test('exportAccount sends GET /v2/account/export with the bearer token and no body, and answers the JSON body',async()=>{
 const {client,calls}=setup(()=>json(200,BODY));
 const r=await client.exportAccount();
 assert.deepEqual(r,{ok:true,data:BODY});
 assert.equal(calls.length,1);
 assert.equal(calls[0].url,'https://gateway.test/v2/account/export');
 assert.equal(calls[0].method,'GET');
 assert.equal(calls[0].body,undefined);
 assert.equal(calls[0].headers.Authorization,'Bearer synthetic-token');
 assert.equal(calls[0].headers['Content-Type'],undefined);
 assert.equal(calls[0].credentials,'omit');
});

test('exportAccount maps 401 to unauthorized, other failures to the usual codes, and needs a session',async()=>{
 assert.deepEqual(await setup(()=>json(401,{error:{code:'unauthorized'}})).client.exportAccount(),{ok:false,code:'unauthorized'});
 assert.deepEqual(await setup(()=>json(500,{})).client.exportAccount(),{ok:false,code:'error'});
 assert.deepEqual(await setup(()=>{throw new TypeError('offline');}).client.exportAccount(),{ok:false,code:'offline'});
 const out=setup(()=>json(200,BODY),{signedIn:false});
 assert.deepEqual(await out.client.exportAccount(),{ok:false,code:'unauthorized'});
 assert.equal(out.calls.length,0,'signed out: no request');
});

test('the export file name carries the local date only',()=>{
 assert.equal(accountExportFileName(new Date(2027,0,5,23,59)),'cardybara-account-export-2027-01-05.json');
 assert.doesNotMatch(accountExportFileName(),/@/);
});

test('saveJsonFile clicks a download link holding the pretty JSON and frees the URL afterwards',async()=>{
 const blobs=[],revoked=[],clicked=[];
 const urls={createObjectURL:b=>{blobs.push(b);return 'blob:synthetic';},revokeObjectURL:u=>revoked.push(u)};
 const body={children:[],appendChild(e){this.children.push(e);}};
 const doc={body,createElement:()=>{const a={click(){clicked.push({href:a.href,download:a.download});},remove(){body.children.splice(body.children.indexOf(a),1);}};return a;}};
 saveJsonFile('x.json',BODY,{doc,urls,revokeMs:200});
 assert.deepEqual(clicked,[{href:'blob:synthetic',download:'x.json'}]);
 assert.equal(body.children.length,0);
 assert.deepEqual(JSON.parse(await blobs[0].text()),BODY);
 assert.equal(blobs[0].type,'application/json');
 assert.deepEqual(revoked,[],'not revoked while the download may still be starting');
 await new Promise(r=>setTimeout(r,300));
 assert.deepEqual(revoked,['blob:synthetic']);
});

test('the account screen offers the download only in the signed-in view and saves through the shared helper',()=>{
 const src=readFileSync(new URL('../src/AccountSettings.jsx',import.meta.url),'utf8');
 const signedIn=src.slice(src.indexOf('}else if(account){'),src.indexOf("}else if(mode==='code'){"));
 assert.match(signedIn,/account-export-button/);
 assert.equal(src.split('account-export-button').length,2,'one export control');
 assert.doesNotMatch(src,/chrome\./);
});
