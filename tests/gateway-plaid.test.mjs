// Gateway Plaid routes (PLAID_PLAN.md): Link session -> page -> exchange -> first sync and liabilities; the access token
// stored only encrypted and never answered; duplicate Items refused before the exchange; update mode without an exchange;
// /transactions/sync paging, removals and the mutation restart; webhooks verified (ES256 JWT, body hash, age) and acted on;
// /item/remove on disconnect and on account deletion; log lines free of tokens. Plaid is a fake API in this file; synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {generateKeyPair,exportJWK,SignJWT} from 'jose';
import {localGateway,memoryD1,memoryMail} from '../gateway/src/local.mjs';
import {ROUTES} from '../gateway/src/gateway.js';
import {TABLES} from '../gateway/src/accounts.js';
import {clearWebhookKeys,openToken,plaidConfigured,REFRESH_COOLDOWN_SECONDS} from '../gateway/src/plaid.js';

const ORIGIN='chrome-extension://abcdefghijklmnopabcdefghijklmnop';
const GW='https://gateway.test';
const MIGRATION=['0001_accounts','0002_passkeys','0003_plaid','0004_plaid_created'].map(f=>readFileSync(new URL(`../gateway/migrations/${f}.sql`,import.meta.url),'utf8')).join('\n');
const EMAIL='synthetic.user@example.test',PASSWORD='synthetic-pass-0001';
const T0=Date.parse('2026-11-16T12:00:00Z');
const ACCESS='access-sandbox-synthetic-0001',PUBLIC='public-sandbox-synthetic-0001',ITEM='item_synthetic_0001';
const PLAID_VARS={PLAID_ENV:'sandbox',PLAID_CLIENT_ID:'synthetic-client-id',PLAID_SECRET:'synthetic-plaid-secret'};

const txn=(id,date,amount,extra={})=>({transaction_id:id,account_id:'acc_card_1',date,amount,iso_currency_code:'USD',merchant_name:'Synthetic Merchant',name:'SYNTHETIC MERCHANT',pending:false,pending_transaction_id:null,personal_finance_category:{primary:'GENERAL_MERCHANDISE',detailed:'GENERAL_MERCHANDISE_OTHER',confidence_level:'HIGH'},...extra});
const ACCOUNTS=[
 {account_id:'acc_card_1',name:'Synthetic Credit Card',official_name:'Synthetic Rewards Card',mask:'3333',type:'credit',subtype:'credit card',balances:{current:410.5,available:1589.5,limit:2000,iso_currency_code:'USD',unofficial_currency_code:null}},
 {account_id:'acc_chk_1',name:'Synthetic Checking',official_name:null,mask:'0000',type:'depository',subtype:'checking',balances:{current:100,available:100,limit:null,iso_currency_code:'USD',unofficial_currency_code:null}},
];
const CREDIT=[{account_id:'acc_card_1',aprs:[{apr_type:'purchase_apr',apr_percentage:24.99,balance_subject_to_apr:400,interest_charge_amount:8.1},{apr_type:'cash_apr',apr_percentage:29.99,balance_subject_to_apr:null,interest_charge_amount:null}],
 is_overdue:false,last_payment_amount:120,last_payment_date:'2026-10-20',last_statement_issue_date:'2026-11-01',last_statement_balance:390.25,minimum_payment_amount:35,next_payment_due_date:'2026-11-26'}];

/** A fake Plaid API: records every call, answers from `state`, and serves the webhook verification key. */
function fakePlaid({origin='https://sandbox.plaid.com'}={}){
 const calls=[],state={pages:[{added:[txn('t1','2026-11-10',12.5),txn('t2','2026-11-11',40)],modified:[],removed:[],has_more:true,next_cursor:'c1'},
  {added:[txn('t3','2026-11-12',7.25)],modified:[],removed:[],has_more:false,next_cursor:'c2',transactions_update_status:'HISTORICAL_UPDATE_COMPLETE'}],
  mutateOnce:false,liabilitiesError:null,removeError:null,exchanges:0,key:null};
 const ok=body=>new Response(JSON.stringify({request_id:'req-'+calls.length,...body}),{status:200,headers:{'Content-Type':'application/json'}});
 const err=(code,type='ITEM_ERROR',status=400)=>new Response(JSON.stringify({error_type:type,error_code:code,error_message:state.errorMessage||'synthetic',display_message:null,request_id:'req-err-'+calls.length}),{status});
 async function fetch(url,init){
  const u=new URL(url);
  assert.equal(u.origin,origin,'only the configured environment host is called');
  const body=JSON.parse(init.body);
  assert.equal(init.headers['Plaid-Version'],'2020-09-14');
  assert.equal(body.client_id,'synthetic-client-id');assert.equal(body.secret,'synthetic-plaid-secret');
  calls.push({path:u.pathname,body});
  switch(u.pathname){
   case '/link/token/create':if(state.linkFieldError)return new Response(JSON.stringify({error_type:'INVALID_REQUEST',error_code:'INVALID_FIELD',error_message:typeof state.linkFieldError==='function'?state.linkFieldError(body):state.linkFieldError,display_message:null,request_id:'req-field-1'}),{status:400});
    if(state.linkItemError)return err(state.linkItemError,'ITEM_ERROR');
    if(state.linkError)return err(state.linkError,'RATE_LIMIT_EXCEEDED',429);return ok({link_token:'link-sandbox-synthetic-'+calls.length,expiration:'2026-11-16T16:00:00Z'});
   case '/item/public_token/exchange':state.exchanges++;return body.public_token===PUBLIC?ok({access_token:ACCESS,item_id:ITEM}):err('INVALID_PUBLIC_TOKEN','INVALID_INPUT');
   case '/institutions/get_by_id':return ok({institution:{institution_id:body.institution_id,name:'Synthetic Platypus Bank'}});
   case '/transactions/sync':{
    if(state.syncError)return err(state.syncError);
    if(state.mutateOnce&&body.cursor==='c1'){state.mutateOnce=false;return err('TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION','TRANSACTIONS_ERROR');}
    const i=!body.cursor?0:body.cursor==='c1'?1:2;
    return ok(state.pages[i]||{added:[],modified:[],removed:[],has_more:false,next_cursor:body.cursor});
   }
   case '/liabilities/get':return state.liabilitiesError?err(state.liabilitiesError):ok({accounts:ACCOUNTS,liabilities:{credit:CREDIT,mortgage:null,student:null},item:{item_id:ITEM}});
   case '/item/remove':return state.removeError?err(state.removeError):ok({});
   case '/webhook_verification_key/get':return state.key&&body.key_id===state.key.kid?ok({key:state.key}):err('INVALID_WEBHOOK_VERIFICATION_KEY_ID','INVALID_INPUT');
   default:return err('UNKNOWN','INVALID_REQUEST',404);
  }
 }
 return {calls,state,fetch,count:p=>calls.filter(c=>c.path===p).length};
}

async function setup({vars={},plaidOrigin}={}){
 clearWebhookKeys();
 const db=memoryD1();await db.exec(MIGRATION);
 const mail=memoryMail(),logs=[],plaid=fakePlaid({origin:plaidOrigin}),pending=[];let clock=T0;
 const g=localGateway({vars:{ALLOWED_ORIGINS:ORIGIN,ACCOUNT_EMAIL_FROM:'Cardybara <no-reply@mail.cardybara.test>',...PLAID_VARS,...vars},bindings:{DB:db,EMAIL:mail},log:l=>logs.push(l),now:()=>clock,fetch:plaid.fetch,waitUntil:p=>pending.push(p)});
 const call=(method,path,body,{token,origin=ORIGIN,headers={}}={})=>g.handle(new Request(GW+path,{method,headers:{...(origin?{Origin:origin}:{}),...(token?{Authorization:'Bearer '+token}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{}),...headers},...(body!==undefined?{body:typeof body==='string'?body:JSON.stringify(body)}:{})}));
 const page=(path,body)=>call('POST',path,body,{origin:GW});
 const settle=async()=>{while(pending.length)await pending.shift();};
 const advance=s=>{clock+=s*1000;};
 return {g,db,mail,logs,plaid,call,page,settle,advance,now:()=>clock};
}
const json=async r=>({status:r.status,body:await r.json()});
async function signIn(t){
 assert.equal((await t.call('POST',ROUTES.signUp,{email:EMAIL,password:PASSWORD})).status,202);
 const code=/\b(\d{6})\b/.exec(t.mail.sent.at(-1).text)[1];
 return (await json(await t.call('POST',ROUTES.verify,{email:EMAIL,code}))).body.token;
}
const META={institution:{institution_id:'ins_109508'},accounts:[{mask:'3333',subtype:'credit card'}],link_session_id:'link-session-synthetic-1'};
async function link(t,token){
 const s=await json(await t.call('POST',ROUTES.plaidLink,{},{token}));
 assert.equal(s.status,200);
 const handle=/#s=(pls_[A-Za-z0-9_-]{43})$/.exec(s.body.url)[1];
 return {start:s.body,handle};
}

test('the migration creates exactly the tables accounts.js knows, Plaid included',async()=>{
 const db=memoryD1();await db.exec(MIGRATION);
 assert.deepEqual([...db.tables.keys()].sort(),[...TABLES,'plaid_items_created'].sort(),'plaid_items_created is kept on account deletion');
});

test('Plaid routes answer 503 plaid_unavailable until the keys and environment are set',async()=>{
 const t=await setup({vars:{PLAID_ENV:'development'}});
 const token=await signIn(t);
 assert.equal(plaidConfigured(t.g.env),false,'only sandbox and production exist');
 const r=await json(await t.call('POST',ROUTES.plaidLink,{},{token}));
 assert.deepEqual(r,{status:503,body:{error:{code:'plaid_unavailable'}}});
 assert.equal((await t.call('GET',ROUTES.plaidLink,undefined,{origin:null})).status,503);
 assert.equal(t.plaid.calls.length,0);
});

test('link: session -> page token -> exchange -> first sync and liabilities; the access token is stored only encrypted',async()=>{
 const t=await setup();const token=await signIn(t);
 const {start,handle}=await link(t,token);
 assert.equal(start.url.split('#')[0],GW+'/v2/plaid/link');assert.equal(start.mode,'new');
 const create=t.plaid.calls.find(c=>c.path==='/link/token/create').body;
 assert.deepEqual(create.products,['transactions']);
 assert.deepEqual(create.additional_consented_products,['liabilities']);
 assert.deepEqual(create.country_codes,['US']);
 assert.deepEqual(create.account_filters,{credit:{account_subtypes:['credit card']}});
 assert.equal(create.webhook,GW+'/v2/plaid/webhook','https gateway: the webhook URL is set at Link time');
 assert.match(create.user.client_user_id,/^u_/);assert.equal(create.redirect_uri,undefined,'no redirect URI until one is configured');
 // The page is public (no Origin) and carries its own CSP.
 const p=await t.call('GET',ROUTES.plaidLink,undefined,{origin:null});
 assert.equal(p.status,200);
 const csp=p.headers.get('Content-Security-Policy');
 assert.match(csp,/script-src 'nonce-[^']+' https:\/\/cdn\.plaid\.com/);assert.match(csp,/frame-ancestors 'none'/);
 assert.match(await p.text(),/https:\/\/cdn\.plaid\.com\/link\/v2\/stable\/link-initialize\.js/);
 // The page's own calls must come from its own origin.
 assert.equal((await t.call('POST',ROUTES.plaidLinkToken,{handle},{origin:'https://evil.example'})).status,403);
 const lt=await json(await t.page(ROUTES.plaidLinkToken,{handle}));
 assert.equal(lt.status,200);assert.match(lt.body.linkToken,/^link-sandbox-/);
 assert.equal((await json(await t.page(ROUTES.plaidLinkToken,{handle}))).body.linkToken,lt.body.linkToken,'the same link_token after an OAuth redirect');
 const c=await json(await t.page(ROUTES.plaidLinkComplete,{handle,publicToken:PUBLIC,metadata:META}));
 assert.deepEqual(c,{status:200,body:{status:'linked',itemId:ITEM,sync:{transactions:'ok',liabilities:'ok'}}});
 assert.equal((await t.page(ROUTES.plaidLinkToken,{handle})).status,410,'the handle is single use');
 // Stored: the encrypted token only, never the token itself; it decrypts to the exchanged one.
 const row=t.db.tables.get('plaid_items')[0];
 assert.match(row.access_token_enc,/^v1\./);
 assert.ok(!JSON.stringify([...t.db.tables.values()]).includes(ACCESS),'no plaintext access token anywhere in D1');
 assert.equal(await openToken(t.g.env,ITEM,row.access_token_enc),ACCESS);
 await assert.rejects(openToken(t.g.env,'item_other',row.access_token_enc),'bound to its Item id');
 assert.equal(row.institution_name,'Synthetic Platypus Bank');assert.equal(row.cursor,'c2');assert.equal(row.historical_complete,1);
 // Order: exchange, institution, then sync (every page) before liabilities; never in parallel.
 assert.deepEqual(t.plaid.calls.map(c=>c.path).slice(-5),['/item/public_token/exchange','/institutions/get_by_id','/transactions/sync','/transactions/sync','/liabilities/get']);
 assert.equal(t.plaid.calls.filter(c=>c.path==='/transactions/sync')[0].body.count,500);
 // The extension's view: the credit card with its billing-cycle fields; no checking account; no token.
 const cards=await json(await t.call('GET',ROUTES.plaidCards,undefined,{token}));
 assert.equal(cards.status,200);
 assert.equal(cards.body.cards.length,1);
 const card=cards.body.cards[0];
 assert.deepEqual({mask:card.mask,balance:card.balance,limit:card.limit,statementBalance:card.statementBalance,minimumPayment:card.minimumPayment,dueDate:card.dueDate,statementDate:card.statementDate},
  {mask:'3333',balance:410.5,limit:2000,statementBalance:390.25,minimumPayment:35,dueDate:'2026-11-26',statementDate:'2026-11-01'});
 assert.deepEqual(card.aprs.map(a=>[a.type,a.percentage]),[['purchase_apr',24.99],['cash_apr',29.99]]);
 assert.equal(cards.body.items[0].status,'ok');
 const tx=await json(await t.call('GET',ROUTES.plaidTransactions,undefined,{token}));
 assert.deepEqual(tx.body.transactions.map(x=>[x.id,x.date,x.amount]),[['t3','2026-11-12',7.25],['t2','2026-11-11',40],['t1','2026-11-10',12.5]]);
 assert.equal(tx.body.transactions[0].category.primary,'GENERAL_MERCHANDISE');
 // Nothing answered or logged carries a token or secret.
 const everything=JSON.stringify([cards.body,tx.body,c.body,t.logs]);
 for(const secret of [ACCESS,PUBLIC,'synthetic-plaid-secret',lt.body.linkToken,handle])assert.ok(!everything.includes(secret),'leaked '+secret.slice(0,8));
 const exch=t.logs.map(l=>JSON.parse(l)).find(l=>l.route==='plaid_link_complete');
 assert.equal(exch.linkSessionId,'link-session-synthetic-1');assert.ok(exch.plaid.some(p=>p.requestId),'request_ids are logged');
});

test('a second Link of the same login at the same institution is refused before the exchange',async()=>{
 const t=await setup();const token=await signIn(t);
 let {handle}=await link(t,token);
 await t.page(ROUTES.plaidLinkComplete,{handle,publicToken:PUBLIC,metadata:META});
 ({handle}=await link(t,token));
 const r=await json(await t.page(ROUTES.plaidLinkComplete,{handle,publicToken:PUBLIC,metadata:META}));
 assert.deepEqual(r.body,{status:'duplicate',itemId:ITEM});
 assert.equal(t.plaid.state.exchanges,1,'no second exchange');
});

test('update mode: access token and no products in the link token, no exchange, the Item marked repaired',async()=>{
 const t=await setup();const token=await signIn(t);
 let {handle}=await link(t,token);
 await t.page(ROUTES.plaidLinkComplete,{handle,publicToken:PUBLIC,metadata:META});
 t.plaid.state.liabilitiesError='ITEM_LOGIN_REQUIRED';t.advance(REFRESH_COOLDOWN_SECONDS+1);
 await t.call('POST',ROUTES.plaidRefresh,{},{token});
 assert.equal(t.db.tables.get('plaid_items')[0].status,'login_required');
 t.plaid.state.liabilitiesError=null;
 const s=await json(await t.call('POST',ROUTES.plaidLink,{itemId:ITEM},{token}));
 assert.equal(s.body.mode,'update');
 const create=t.plaid.calls.filter(c=>c.path==='/link/token/create').at(-1).body;
 assert.equal(create.access_token,ACCESS);assert.equal(create.products,undefined);assert.equal(create.additional_consented_products,undefined);
 handle=/#s=(pls_[A-Za-z0-9_-]{43})$/.exec(s.body.url)[1];
 const r=await json(await t.page(ROUTES.plaidLinkComplete,{handle,metadata:META}));
 assert.equal(r.body.status,'repaired');
 assert.equal(t.plaid.state.exchanges,1,'update mode never exchanges');
 assert.equal(t.db.tables.get('plaid_items')[0].status,'ok');
 // Another user cannot repair, refresh or remove this Item.
 const other=await (async()=>{await t.call('POST',ROUTES.signUp,{email:'other.user@example.test',password:PASSWORD});const code=/\b(\d{6})\b/.exec(t.mail.sent.at(-1).text)[1];return (await json(await t.call('POST',ROUTES.verify,{email:'other.user@example.test',code}))).body.token;})();
 assert.equal((await t.call('POST',ROUTES.plaidLink,{itemId:ITEM},{token:other})).status,404);
 assert.equal((await t.call('DELETE',ROUTES.plaidItem,{itemId:ITEM},{token:other})).status,404);
 assert.deepEqual((await json(await t.call('GET',ROUTES.plaidCards,undefined,{token:other}))).body,{items:[],cards:[]});
});

test('sync: a mutation during pagination restarts from the starting cursor; removals delete; cursor saved only at the end',async()=>{
 const t=await setup();const token=await signIn(t);
 t.plaid.state.mutateOnce=true;
 const {handle}=await link(t,token);
 await t.page(ROUTES.plaidLinkComplete,{handle,publicToken:PUBLIC,metadata:META});
 const syncs=t.plaid.calls.filter(c=>c.path==='/transactions/sync').map(c=>c.body.cursor??'');
 assert.deepEqual(syncs,['','c1','','c1'],'restarted from the empty starting cursor');
 assert.equal(t.db.tables.get('plaid_transactions').length,3);
 // Pending -> posted arrives as a removal plus an addition with a new id.
 t.plaid.state.pages[2]={added:[txn('t4','2026-11-12',7.25,{pending_transaction_id:'t3'})],modified:[txn('t1','2026-11-10',13)],removed:[{transaction_id:'t3',account_id:'acc_card_1'}],has_more:false,next_cursor:'c3'};
 t.advance(REFRESH_COOLDOWN_SECONDS+1);
 const r=await json(await t.call('POST',ROUTES.plaidRefresh,{},{token}));
 assert.equal(r.status,200);assert.deepEqual(r.body.results[ITEM],{transactions:'ok',liabilities:'ok'});
 const tx=(await json(await t.call('GET',ROUTES.plaidTransactions,undefined,{token}))).body.transactions;
 assert.deepEqual(tx.map(x=>[x.id,x.amount,x.pendingTransactionId]).sort(),[['t1',13,null],['t2',40,null],['t4',7.25,'t3']]);
 assert.equal(t.db.tables.get('plaid_items')[0].cursor,'c3');
 // A failing sync leaves the cursor alone.
 t.plaid.state.syncError='INTERNAL_SERVER_ERROR';t.advance(REFRESH_COOLDOWN_SECONDS+1);
 await t.call('POST',ROUTES.plaidRefresh,{},{token});
 assert.equal(t.db.tables.get('plaid_items')[0].cursor,'c3');
 // The refresh cooldown: a second press within a minute calls nothing.
 const before=t.plaid.calls.length;
 const again=await json(await t.call('POST',ROUTES.plaidRefresh,{},{token}));
 assert.deepEqual(again.body.results[ITEM],{skipped:'cooldown'});assert.equal(t.plaid.calls.length,before);
});

async function signer(t){
 const {publicKey,privateKey}=await generateKeyPair('ES256',{extractable:true});
 const jwk=await exportJWK(publicKey);
 t.plaid.state.key={...jwk,alg:'ES256',kid:'kid-synthetic-1',use:'sig',created_at:Math.floor(T0/1000)-100,expired_at:null};
 return async(body,{iat=Math.floor(t.now()/1000),alg='ES256',key=privateKey,hashOf=body}={})=>{
  const digest=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(hashOf))).toString('hex');
  return new SignJWT({request_body_sha256:digest}).setProtectedHeader({alg,kid:'kid-synthetic-1',typ:'JWT'}).setIssuedAt(iat).sign(key);
 };
}
const hook=(t,body,jwt)=>t.call('POST',ROUTES.plaidWebhook,body,{origin:null,headers:jwt?{'Plaid-Verification':jwt}:{}});

test('webhooks: only a valid, fresh ES256 signature over the exact body is acted on',async()=>{
 const t=await setup();const token=await signIn(t);
 const {handle}=await link(t,token);
 await t.page(ROUTES.plaidLinkComplete,{handle,publicToken:PUBLIC,metadata:META});
 const sign=await signer(t);
 const body=JSON.stringify({webhook_type:'TRANSACTIONS',webhook_code:'SYNC_UPDATES_AVAILABLE',item_id:ITEM,initial_update_complete:true,historical_update_complete:true,environment:'sandbox'});
 const syncs=()=>t.plaid.count('/transactions/sync');
 const n0=syncs();
 assert.equal((await hook(t,body)).status,401,'no signature');
 assert.equal((await hook(t,body,await sign(body,{hashOf:body+' '}))).status,401,'body hash mismatch');
 assert.equal((await hook(t,body,await sign(body,{iat:Math.floor(t.now()/1000)-6*60}))).status,401,'older than 5 minutes');
 const other=await generateKeyPair('ES256');
 assert.equal((await hook(t,body,await sign(body,{key:other.privateKey}))).status,401,'wrong key');
 const hs=await new SignJWT({request_body_sha256:'x'}).setProtectedHeader({alg:'HS256',kid:'kid-synthetic-1'}).setIssuedAt().sign(new TextEncoder().encode('k'.repeat(32)));
 assert.equal((await hook(t,body,hs)).status,401,'alg must be ES256');
 assert.equal(syncs(),n0,'nothing ran on a bad webhook');
 const r=await hook(t,body,await sign(body));
 assert.equal(r.status,200);await t.settle();
 assert.equal(syncs(),n0+1,'SYNC_UPDATES_AVAILABLE runs /transactions/sync');
 assert.equal(t.plaid.count('/webhook_verification_key/get'),1,'the key is cached by kid');
 // Liabilities and Item webhooks.
 const lb=JSON.stringify({webhook_type:'LIABILITIES',webhook_code:'DEFAULT_UPDATE',item_id:ITEM,account_ids_with_new_liabilities:[],account_ids_with_updated_liabilities:{acc_card_1:['minimum_payment_amount']}});
 const l0=t.plaid.count('/liabilities/get');
 assert.equal((await hook(t,lb,await sign(lb))).status,200);await t.settle();
 assert.equal(t.plaid.count('/liabilities/get'),l0+1);
 const status=async(code,extra={})=>{const b=JSON.stringify({webhook_type:'ITEM',webhook_code:code,item_id:ITEM,...extra});assert.equal((await hook(t,b,await sign(b))).status,200);await t.settle();return t.db.tables.get('plaid_items')[0]?.status;};
 assert.equal(await status('ERROR',{error:{error_code:'ITEM_LOGIN_REQUIRED'}}),'login_required');
 assert.equal(await status('LOGIN_REPAIRED'),'ok');
 assert.equal(await status('PENDING_DISCONNECT'),'pending_disconnect');
 assert.equal(await status('USER_PERMISSION_REVOKED'),'revoked');
 // An unknown Item is acknowledged and ignored.
 const u=JSON.stringify({webhook_type:'TRANSACTIONS',webhook_code:'SYNC_UPDATES_AVAILABLE',item_id:'item_unknown'});
 assert.equal((await hook(t,u,await sign(u))).status,200);
 // The log line has the webhook type and request ids, no body content.
 const lines=t.logs.map(l=>JSON.parse(l)).filter(l=>l.route==='plaid_webhook');
 assert.ok(lines.some(l=>l.webhook==='TRANSACTIONS:SYNC_UPDATES_AVAILABLE'&&l.status===200));
 assert.ok(!JSON.stringify(lines).includes('acc_card_1'));
});

test('disconnect and account deletion call /item/remove and leave 0 Plaid rows',async()=>{
 const t=await setup();const token=await signIn(t);
 let {handle}=await link(t,token);
 await t.page(ROUTES.plaidLinkComplete,{handle,publicToken:PUBLIC,metadata:META});
 assert.deepEqual((await json(await t.call('DELETE',ROUTES.plaidItem,{itemId:ITEM},{token}))).body,{status:'removed'});
 assert.equal(t.plaid.calls.filter(c=>c.path==='/item/remove').at(-1).body.access_token,ACCESS);
 for(const name of ['plaid_items','plaid_transactions','plaid_link_sessions'])assert.equal(t.db.tables.get(name).length,0,name);
 // Link again, then delete the account: /item/remove first, then every row.
 ({handle}=await link(t,token));
 await t.page(ROUTES.plaidLinkComplete,{handle,publicToken:PUBLIC,metadata:META});
 await link(t,token);// an unused link session too
 const removes=t.plaid.count('/item/remove');
 const exp=await json(await t.call('GET',ROUTES.export,undefined,{token}));
 assert.equal(exp.body.plaid.items.length,1);assert.equal(exp.body.plaid.transactions.length,3);
 assert.ok(!JSON.stringify(exp.body).includes(ACCESS),'export names the token, never shows it');
 assert.equal((await t.call('DELETE',ROUTES.account,{password:PASSWORD},{token})).status,200);
 assert.equal(t.plaid.count('/item/remove'),removes+1);
 for(const name of TABLES)assert.equal(t.db.tables.get(name).length,0,name+' is empty');
});

test('ITEM_NOT_FOUND forgets the Item; a link session expires',async()=>{
 const t=await setup();const token=await signIn(t);
 let {handle}=await link(t,token);
 await t.page(ROUTES.plaidLinkComplete,{handle,publicToken:PUBLIC,metadata:META});
 t.plaid.state.syncError='ITEM_NOT_FOUND';t.advance(REFRESH_COOLDOWN_SECONDS+1);
 await t.call('POST',ROUTES.plaidRefresh,{},{token});
 assert.equal(t.db.tables.get('plaid_items').length,0);assert.equal(t.db.tables.get('plaid_transactions').length,0);
 ({handle}=await link(t,token));
 t.advance(61*60);
 assert.deepEqual(await json(await t.page(ROUTES.plaidLinkToken,{handle})),{status:410,body:{error:{code:'link_expired'}}});
});

test('production: every Item created uses a slot for good; at the plan cap a new link is refused before Plaid is called',async()=>{
 const t=await setup({vars:{PLAID_ENV:'production'},plaidOrigin:'https://production.plaid.com'});
 const token=await signIn(t),created=()=>t.db.tables.get('plaid_items_created').length;
 const settings=alerts=>t.g.env.INVITES.put('settings',JSON.stringify({alerts}));
 const start=async body=>json(await t.call('POST',ROUTES.plaidLink,body,{token}));
 let {handle}=await link(t,token);
 assert.equal((await json(await t.page(ROUTES.plaidLinkComplete,{handle,publicToken:PUBLIC,metadata:META}))).body.status,'linked');
 assert.equal(created(),1);
 // The created row holds a random id and the time only: nothing that names the Item, user or bank.
 assert.deepEqual(Object.keys(t.db.tables.get('plaid_items_created')[0]).sort(),['created_at','id']);
 assert.ok(!JSON.stringify(t.db.tables.get('plaid_items_created')).includes(ITEM));
 // The same public_token exchanged again (no institution, so no duplicate check) returns the same Item: no new slot.
 ({handle}=await link(t,token));
 assert.equal((await json(await t.page(ROUTES.plaidLinkComplete,{handle,publicToken:PUBLIC,metadata:{}}))).body.status,'linked');
 assert.equal(created(),1);
 // At the cap: a new link is refused with plaid_limit and Plaid is not called; repairing a login (update mode) still works.
 await settings({plaidItemLimit:1});
 const calls=t.plaid.count('/link/token/create');
 assert.deepEqual(await start({}),{status:429,body:{error:{code:'plaid_limit'}}});
 assert.equal(t.plaid.count('/link/token/create'),calls);
 assert.equal((await start({itemId:ITEM})).status,200);
 // Removing the Item frees nothing: held drops to 0, created stays 1, and the Items before the table count too.
 assert.equal((await t.call('DELETE',ROUTES.plaidItem,{itemId:ITEM},{token})).status,200);
 assert.equal(t.db.tables.get('plaid_items').length,0);assert.equal(created(),1);
 await settings({plaidItemLimit:3,plaidItemsBefore:2});
 assert.equal((await start({})).status,429);
 await settings({plaidItemLimit:4,plaidItemsBefore:2});
 assert.equal((await start({})).status,200);
 // An invalid setting falls back to the default cap (20).
 await settings({plaidItemLimit:'1',plaidItemsBefore:-5});
 assert.equal((await start({})).status,200);
});

test('sandbox has no Item cap: the gateway never refuses a link on its own count there',async()=>{
 const t=await setup();const token=await signIn(t);
 const {handle}=await link(t,token);
 await t.page(ROUTES.plaidLinkComplete,{handle,publicToken:PUBLIC,metadata:META});
 assert.equal(t.db.tables.get('plaid_items_created').length,1);
 await t.g.env.INVITES.put('settings',JSON.stringify({alerts:{plaidItemLimit:1}}));
 assert.equal((await t.call('POST',ROUTES.plaidLink,{},{token})).status,200);
});

test('PWA: a listed web origin links and is sent back only there; other pages are refused; a used-up plan answers plaid_limit',async()=>{
 const WEB='https://app.cardybara.test';
 const t=await setup({vars:{ALLOWED_ORIGINS:ORIGIN+','+WEB}});
 const token=await signIn(t);
 // The bearer request from the PWA origin is admitted (CORS echoes exactly that origin), and the URL names it to go back to.
 const r=await t.call('POST',ROUTES.plaidLink,{},{token,origin:WEB});
 assert.equal(r.status,200);assert.equal(r.headers.get('Access-Control-Allow-Origin'),WEB);
 const {url}=await r.json();
 assert.match(url,/^https:\/\/gateway\.test\/v2\/plaid\/link#s=pls_[A-Za-z0-9_-]{43}&r=https%3A%2F%2Fapp\.cardybara\.test$/);
 // From the extension there is nothing to go back to.
 assert.doesNotMatch((await json(await t.call('POST',ROUTES.plaidLink,{},{token}))).body.url,/&r=/);
 // Any other web page is refused before the session is looked at, preflight included.
 for(const evil of ['https://evil.example','http://app.cardybara.test','https://app.cardybara.test.evil.example']){
  assert.equal((await t.call('POST',ROUTES.plaidLink,{},{token,origin:evil})).status,403);
  assert.equal((await t.call('OPTIONS',ROUTES.plaidLink,undefined,{origin:evil})).status,403);
 }
 assert.equal((await t.call('OPTIONS',ROUTES.plaidLink,undefined,{origin:WEB})).status,204);
 // The page embeds only the listed web origins as places to go back to (never an extension origin, never the fragment's).
 const html=await (await t.call('GET',ROUTES.plaidLink,undefined,{origin:null})).text();
 assert.match(html,/RETURN_ORIGINS=\["https:\/\/app\.cardybara\.test"\]/);
 // A new link goes back to the new card (#677); a repair and the back link keep the settings page older wallets know.
 assert.ok(html.includes("const backUrl=back?back+'/#settings':null;"));
 assert.ok(html.includes("const addedUrl=back?back+'/#plaid-added':null;"));
 assert.match(html,/status==='linked'\)\{[^}]*goBack\(addedUrl\);\}/);
 assert.match(html,/status==='repaired'\)\{[^}]*goBack\(backUrl\);\}/);
 // The Trial plan's connection cap: one call (no retry), 429 plaid_limit, no link session.
 t.plaid.state.linkError='TRIAL_CONNECTION_LIMIT';
 const before=t.plaid.count('/link/token/create');
 const capped=await json(await t.call('POST',ROUTES.plaidLink,{},{token,origin:WEB}));
 assert.equal(capped.status,429);assert.equal(capped.body.error.code,'plaid_limit');
 assert.equal(t.plaid.count('/link/token/create'),before+1);
 // A malformed request (INVALID_FIELD): 502 plaid_error, and the log line says which field and keeps the request_id.
 t.plaid.state.linkError=null;t.plaid.state.linkFieldError='redirect_uri must be configured in the developer dashboard';
 const bad=await json(await t.call('POST',ROUTES.plaidLink,{},{token,origin:WEB}));
 assert.deepEqual(bad,{status:502,body:{error:{code:'plaid_error',plaidCode:'INVALID_FIELD'}}});
 const line=t.logs.map(l=>JSON.parse(l)).filter(l=>l.route==='plaid_link_start').at(-1);
 assert.deepEqual(line.plaid,[{call:'/link/token/create',requestId:'req-field-1',error:'INVALID_FIELD',message:'redirect_uri must be configured in the developer dashboard'}]);
 assert.equal(line.error,'plaid_error');
 // Only a malformed-request error keeps its message. An ITEM_ERROR (and the plan cap, RATE_LIMIT_EXCEEDED) keeps only the code.
 const plaidLog=()=>t.logs.map(l=>JSON.parse(l)).filter(l=>l.route==='plaid_link_start').at(-1).plaid;
 t.plaid.state.linkFieldError=null;t.plaid.state.errorMessage='ITEM-MARKER-do-not-log';
 t.plaid.state.linkItemError='ITEM_LOGIN_REQUIRED';
 await t.call('POST',ROUTES.plaidLink,{},{token,origin:WEB});
 assert.deepEqual(plaidLog().map(e=>Object.keys(e).sort()),[['call','error','requestId']],'item error: exactly call, requestId, error');
 t.plaid.state.linkItemError=null;t.plaid.state.linkError='TRIAL_CONNECTION_LIMIT';
 await t.call('POST',ROUTES.plaidLink,{},{token,origin:WEB});
 assert.deepEqual(plaidLog().map(e=>Object.keys(e).sort()),[['call','error','requestId']],'plan cap: no message');
 assert.ok(t.logs.every(l=>!l.includes('ITEM-MARKER')),'the marker is nowhere in the logs');
 // A long message is cut to 200 characters.
 t.plaid.state.linkError=null;t.plaid.state.linkFieldError='x '.repeat(300);
 await t.call('POST',ROUTES.plaidLink,{},{token,origin:WEB});
 assert.equal(plaidLog()[0].message.length,200);
 // A message that quotes a token or the caller's user id is logged with both redacted.
 const ACCESS_TOKEN='access-production-123e4567-e89b-12d3-a456-426614174000';
 t.plaid.state.linkFieldError=body=>`bad value ${ACCESS_TOKEN} for user ${body.user.client_user_id} and ${'Z'.repeat(30)}`;
 await t.call('POST',ROUTES.plaidLink,{},{token,origin:WEB});
 const uid=t.plaid.calls.filter(c=>c.path==='/link/token/create').at(-1).body.user.client_user_id;
 const m=plaidLog()[0].message;
 assert.equal(m,'bad value [redacted] for user [redacted] and [redacted]');
 assert.ok(t.logs.every(l=>!l.includes(ACCESS_TOKEN)&&!l.includes(uid)),'neither the token nor the user id reaches the logs');
});

test('local runs may list an exact http://127.0.0.1 or localhost origin; production never admits http',async()=>{
 const {originAllowed}=await import('../gateway/src/gateway.js');
 const L='http://127.0.0.1:8776';
 assert.equal(originAllowed(L,[L],{local:true}),true);
 assert.equal(originAllowed('http://localhost:8776',['http://localhost:8776'],{local:true}),true);
 assert.equal(originAllowed(L,[L]),false);
 assert.equal(originAllowed('http://127.0.0.1:9999',[L],{local:true}),false);
 assert.equal(originAllowed('http://evil.example',['http://evil.example'],{local:true}),false);
});

test('the logged Plaid message redacts the request\'s own user id even when it is short and not token-shaped',async()=>{
 const {explanation}=await import('../gateway/src/plaid.js');
 assert.equal(explanation('INVALID_INPUT','client_user_id u_abc is invalid','u_abc'),'client_user_id [redacted] is invalid');
 assert.equal(explanation('ITEM_ERROR','anything','u_abc'),null);
});

test('the scrub keeps long snake_case field names but still redacts opaque runs, and plaidCall passes the short user id through',async()=>{
 const {explanation,plaidCall,PlaidError}=await import('../gateway/src/plaid.js');
 assert.equal(explanation('INVALID_INPUT','unknown field additional_consented_products and personal_finance_category_version'),'unknown field additional_consented_products and personal_finance_category_version');
 assert.equal(explanation('INVALID_INPUT','bad '+'Z'.repeat(30)+' and Ab3_'+'k9'.repeat(12)),'bad [redacted] and [redacted]');
 // A short, non-token-shaped user id is redacted only if plaidCall hands it to PlaidError.
 const fetch=async()=>new Response(JSON.stringify({error_type:'INVALID_INPUT',error_code:'INVALID_FIELD',error_message:'client_user_id u_abc is invalid',request_id:'r'}),{status:400});
 const ctx={env:{PLAID_CLIENT_ID:'c',PLAID_SECRET:'s',PLAID_ENV:'sandbox'},fetch,audit:{},sleep:async()=>{}};
 const e=await plaidCall(ctx,'/link/token/create',{user:{client_user_id:'u_abc'}}).catch(x=>x);
 assert.ok(e instanceof PlaidError);assert.equal(e.explanation,'client_user_id [redacted] is invalid');
});

// Plaid metrics (stl00/Cardybara#615): one point per Plaid request, a fixed name, status, duration and an allow-listed error; no ids or tokens.
test('metrics: each Plaid route writes one point with its fixed name and no id or token',async()=>{
 const points=[];
 const t=await setup({vars:{AGENT_METRICS:{writeDataPoint:p=>points.push(structuredClone(p))}}});
 const token=await signIn(t);
 const last=()=>points[points.length-1];
 const expect=(name,status,error='')=>{
  assert.deepEqual(last().indexes,['plaid']);
  assert.deepEqual(last().blobs,['plaid',name,error]);
  assert.equal(last().doubles.length,2);assert.equal(last().doubles[0],status);
  assert.ok(Number.isInteger(last().doubles[1])&&last().doubles[1]>=0);
 };
 const start=await json(await t.call('POST',ROUTES.plaidLink,{},{token}));expect('link_start',200);
 const handle=/#s=(pls_[A-Za-z0-9_-]{43})$/.exec(start.body.url)[1];
 assert.equal((await t.call('GET',ROUTES.plaidLink,undefined,{origin:null})).status,200);expect('link_page',200);
 const lt=await json(await t.page(ROUTES.plaidLinkToken,{handle}));expect('link_token',200);
 assert.equal((await t.page(ROUTES.plaidLinkComplete,{handle,publicToken:PUBLIC,metadata:META})).status,200);expect('link_complete',200);
 assert.equal((await t.call('GET',ROUTES.plaidCards,undefined,{token})).status,200);expect('cards',200);
 assert.equal((await t.call('GET',ROUTES.plaidTransactions,undefined,{token})).status,200);expect('transactions',200);
 t.advance(REFRESH_COOLDOWN_SECONDS+1);
 assert.equal((await t.call('POST',ROUTES.plaidRefresh,{},{token})).status,200);expect('refresh',200);
 assert.equal((await t.call('POST',ROUTES.plaidLinkExit,{handle:'pls_'+'A'.repeat(43)},{origin:GW})).status,last().doubles[0]);expect('link_exit',last().doubles[0],last().blobs[2]);
 assert.equal((await t.call('POST',ROUTES.plaidWebhook,{webhook_type:'ITEM'},{origin:null})).status,401);expect('webhook',401,'webhook_invalid');
 assert.equal((await t.call('DELETE',ROUTES.plaidItem,{itemId:'item_unknown_0009'},{token})).status,404);expect('item_remove',404,'item_not_found');
 assert.equal((await t.page(ROUTES.plaidLinkToken,{handle})).status,410);expect('link_token',410,'link_expired');
 const names=new Set(points.filter(p=>p.blobs[0]==='plaid').map(p=>p.blobs[1]));
 assert.equal(names.size,10,'every Plaid route was metered once under its own name');
 const all=JSON.stringify(points);
 for(const secret of [ACCESS,PUBLIC,ITEM,'item_unknown_0009','acc_card_1','3333','Platypus',lt.body.linkToken,handle,token,EMAIL,'Synthetic Merchant'])assert.ok(!all.includes(secret),'leaked '+secret.slice(0,8));
 // A wrong method on a Plaid path and an unknown path write no Plaid point.
 const before=points.filter(p=>p.blobs[0]==='plaid').length;
 await t.call('PUT',ROUTES.plaidCards,{},{token});
 assert.equal(points.filter(p=>p.blobs[0]==='plaid').length,before);
});

test('metrics: an unknown Plaid error code is written as other; a throwing binding costs nothing',async()=>{
 const {metricsPoint}=await import('../gateway/src/metrics.js');
 const ctx=error=>({request:{method:'POST'},record:{route:'plaid_refresh',status:502,error},env:{}});
 assert.deepEqual(metricsPoint(ctx('plaid_error'),12).blobs,['plaid','refresh','plaid_error']);
 assert.deepEqual(metricsPoint(ctx('ITEM_LOGIN_REQUIRED item_secret_1'),12).blobs,['plaid','refresh','other']);
 assert.deepEqual(metricsPoint(ctx(undefined),12).blobs,['plaid','refresh','']);
 const t=await setup({vars:{AGENT_METRICS:{writeDataPoint(){throw Error('boom');}}}});
 const token=await signIn(t);
 assert.equal((await t.call('GET',ROUTES.plaidCards,undefined,{token})).status,200);
});

// The Worker inlines the logo, so a redrawn public/cardybara.svg must reach the Link page too.
test('the Link page shows the current logo',async()=>{
 const drawing=svg=>svg.trim().replace(/^<svg[^>]*>/,'').replace(/<title>[^<]*<\/title>/,'').replace(/<\/svg>$/,'');
 const {linkPage}=await import('../gateway/src/plaidPage.js');
 const mark=/<svg class="mark"[^>]*>[\s\S]*?<\/svg>/.exec(await linkPage().text())[0];
 assert.equal(drawing(mark),drawing(readFileSync(new URL('../public/cardybara.svg',import.meta.url),'utf8')));
});

// #862: the Link page run in a stub browser. `search` is the page URL's query, `stored` the localStorage value (or null).
async function runLinkPage({search='',hash='',stored=null,language='en-US',complete='linked',origins=[]}={}){
 const vm=await import('node:vm');
 const {linkPage}=await import('../gateway/src/plaidPage.js');
 const html=await linkPage({returnOrigins:origins}).text();
 const script=[...html.matchAll(/<script nonce="[^"]+">([\s\S]*?)<\/script>/g)].at(-1)[1];
 const els={};
 const el=id=>els[id]||(els[id]={id,textContent:'',className:'',hidden:true,disabled:false,href:'',addEventListener(){}});
 const store=new Map(stored?[['cardybara-plaid-link-v1',stored]]:[]);
 const fetches=[],created=[],went=[];
 const ctx={
  document:{getElementById:el,documentElement:{}},navigator:{language},
  location:{search,hash,pathname:'/v2/plaid/link',href:GW+'/v2/plaid/link'+search+hash,replace:u=>went.push(u)},
  history:{replaceState(){}},
  localStorage:{getItem:k=>store.has(k)?store.get(k):null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)},
  fetch:async(path,init)=>{fetches.push({path,body:JSON.parse(init.body)});return {ok:true,status:200,json:async()=>path.endsWith('/complete')?{status:complete}:{linkToken:'link-sandbox-synthetic-0001',mode:'new'}};},
  Plaid:{create:opts=>{created.push(opts);return {open(){},destroy(){}};}},
  URLSearchParams,JSON,Date,setTimeout,decodeURIComponent,
 };
 vm.runInNewContext(script,ctx);
 await new Promise(r=>setTimeout(r,0));
 return {lang:ctx.document.documentElement.lang,text:id=>el(id).textContent,status:el('status'),back:el('back'),fetches,created,stored:()=>store.get('cardybara-plaid-link-v1'),went,settle:()=>new Promise(r=>setTimeout(r,1400))};
}
const HANDLE='pls_'+'A'.repeat(43);

test('Link page: an OAuth return with no stored handle says another browser window got it, not that the link expired (#862)',async()=>{
 const en=await runLinkPage({search:'?oauth_state_id=synthetic-state-1'});
 assert.match(en.status.textContent,/different browser window/);
 assert.match(en.status.textContent,/Home Screen/);
 assert.doesNotMatch(en.status.textContent,/expired/);
 assert.equal(en.status.className,'error');
 assert.equal(en.fetches.length,0,'no handle, so nothing is asked of the gateway');
 const cn=await runLinkPage({search:'?oauth_state_id=x',language:'zh-CN'});
 assert.match(cn.status.textContent,/另一个浏览器窗口/);assert.match(cn.status.textContent,/主屏幕/);
 const tw=await runLinkPage({search:'?oauth_state_id=x',language:'zh-TW'});
 assert.match(tw.status.textContent,/另一個瀏覽器視窗/);assert.match(tw.status.textContent,/主畫面/);
 assert.notEqual(tw.status.textContent,cn.status.textContent);
 // A plain load with no handle anywhere still gets the expired message.
 const plain=await runLinkPage();
 assert.match(plain.status.textContent,/expired/);
});

test('Link page: an OAuth return with a stored handle resumes Link with the same handle and receivedRedirectUri',async()=>{
 const r=await runLinkPage({search:'?oauth_state_id=synthetic-state-2',stored:JSON.stringify({handle:HANDLE,back:null,at:Date.now()})});
 assert.deepEqual(r.fetches,[{path:'/v2/plaid/link/token',body:{handle:HANDLE}}]);
 assert.equal(r.created.length,1);
 assert.equal(r.created[0].token,'link-sandbox-synthetic-0001');
 assert.equal(r.created[0].receivedRedirectUri,GW+'/v2/plaid/link?oauth_state_id=synthetic-state-2');
 assert.doesNotMatch(r.status.textContent,/different browser window|expired/);
});

test('Link page speaks the wallet\'s language, not the browser\'s, also after the bank (#1466)',async()=>{
 const IDS=['title','lead','s1','s2','s3','p1','p2','only','foot','open'];
 const seen={};
 for(const l of ['zh-CN','zh-TW','en-US']){
  const r=await runLinkPage({hash:'#s='+HANDLE+'&l='+l+'&app=1',language:l==='en-US'?'zh-CN':'en-US'});
  assert.equal(r.lang,l);seen[l]=IDS.map(r.text);assert.ok(seen[l].every(Boolean),l+' has every text');
  const back=await runLinkPage({search:'?oauth_state_id=s',stored:r.stored(),language:l==='en-US'?'zh-CN':'en-US'});
  assert.equal(back.lang,l,'kept through the bank');assert.deepEqual(IDS.map(back.text),seen[l]);
 }
 assert.notDeepEqual(seen['zh-CN'],seen['zh-TW']);assert.ok(seen['en-US'].every(x=>!/[\u4e00-\u9fff]/.test(x)));
 // None sent (an older wallet) or an unknown one: the browser's. A new flow does not take the last one's.
 assert.equal((await runLinkPage({hash:'#s='+HANDLE,language:'zh-HK'})).lang,'zh-TW');
 assert.equal((await runLinkPage({hash:'#s='+HANDLE+'&l=xx',language:'fr-FR'})).lang,'en-US');
 assert.equal((await runLinkPage({hash:'#s='+HANDLE,language:'en-US',stored:JSON.stringify({handle:HANDLE,lang:'zh-CN',at:Date.now()})})).lang,'en-US');
});

test('Link page opened in Safari by the Home Screen app (#1466): the OAuth return finishes there, says to go back to the icon, never redirects',async()=>{
 const ORIGIN='https://wallet.example';
 const first=await runLinkPage({hash:'#s='+HANDLE+'&r='+encodeURIComponent(ORIGIN)+'&app=1',origins:[ORIGIN]});
 const kept=JSON.parse(first.stored());
 assert.equal(kept.app,true);assert.equal(kept.back,null,'an origin sent along is not followed in app mode');
 assert.equal(first.back.hidden,true);
 for(const [language,want] of [['en-US',/Home Screen/],['zh-CN',/回到主屏幕/],['zh-TW',/回到主畫面/]])for(const complete of ['linked','repaired','duplicate']){
  const r=await runLinkPage({search:'?oauth_state_id=s',stored:JSON.stringify({...kept,lang:language}),complete,origins:[ORIGIN]});
  await r.created[0].onSuccess('public-sandbox-x',{});
  assert.match(r.status.textContent,want,language+' '+complete);assert.equal(r.status.className,'ok');
  if(complete==='linked'&&language==='en-US'){await r.settle();assert.deepEqual(r.went,[]);}
 }
 // Without the mark the PWA's own window goes back as before.
 const web=await runLinkPage({hash:'#s='+HANDLE+'&r='+encodeURIComponent(ORIGIN),origins:[ORIGIN]});
 await web.created[0].onSuccess('public-sandbox-x',{});await web.settle();
 assert.deepEqual(web.went,[ORIGIN+'/#plaid-added']);
});

test('metrics: an OAuth return to the Link page is link_oauth_return with no query value; a plain load stays link_page (#862)',async()=>{
 const {ROUTE_NAMES}=await import('../gateway/src/metrics.js');
 assert.ok(ROUTE_NAMES.plaid.includes('link_oauth_return'),'the weekly report accepts the new name');
 assert.ok(ROUTE_NAMES.plaid.includes('link_page'));
 const points=[];
 const t=await setup({vars:{AGENT_METRICS:{writeDataPoint:p=>points.push(structuredClone(p))}}});
 const STATE='synthetic-oauth-state-0042';
 assert.equal((await t.call('GET',ROUTES.plaidLink+'?oauth_state_id='+STATE,undefined,{origin:null})).status,200);
 assert.deepEqual(points.at(-1).blobs,['plaid','link_oauth_return','']);
 assert.equal((await t.call('GET',ROUTES.plaidLink,undefined,{origin:null})).status,200);
 assert.deepEqual(points.at(-1).blobs,['plaid','link_page','']);
 assert.equal((await t.call('GET',ROUTES.plaidLink+'?other=1',undefined,{origin:null})).status,200);
 assert.deepEqual(points.at(-1).blobs,['plaid','link_page','']);
 const all=JSON.stringify(points);
 assert.ok(!all.includes(STATE)&&!all.includes('oauth_state_id'),'no query name or value in any point');
});
