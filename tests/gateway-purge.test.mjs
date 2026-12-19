// Scheduled purge of expired account rows (stl00/Cardybara#778): expired sessions, email codes, passkey challenges and
// spent sign-in / code-send counters are deleted by the hourly Cron Trigger; live rows, and every other table, are left
// alone; the run logs counts only. D1 is the in-memory stand-in of gateway/src/local.mjs with the real migrations, and
// the SQL is also run on real SQLite (node:sqlite) where available. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {localGateway,memoryD1,memoryMail} from '../gateway/src/local.mjs';
import {ROUTES} from '../gateway/src/gateway.js';
import {TABLES,SESSION_TTL_SECONDS,LOCK_SECONDS,SIGNIN_MAX_FAILURES} from '../gateway/src/accounts.js';
import {purgeExpired,PURGE_SQL,PURGED_TABLES,LIMIT_WINDOW_SECONDS} from '../gateway/src/purge.js';
import worker from '../gateway/src/worker.js';
import {PURGE_DOUBLES,purgePoint} from '../gateway/src/metrics.js';

const MIGRATION=['0001_accounts','0002_passkeys','0003_plaid','0004_plaid_created'].map(f=>readFileSync(new URL(`../gateway/migrations/${f}.sql`,import.meta.url),'utf8')).join('\n');
const T0=Date.parse('2026-12-01T12:00:00Z'),NOW=Math.floor(T0/1000);
const USER='u_synthetic_0001',EMAIL='synthetic.user@example.test',TOKEN_HASH='th_synthetic_';
const insert=(db,table,row)=>db.prepare(`INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(()=>'?').join(', ')})`).bind(...Object.values(row)).run();

// Expired (`dead`) and live rows in each purged table; `keep` names the live ones.
const PURGE_ROWS={
 sessions:[
  {token_hash:TOKEN_HASH+'dead',user_id:USER,created_at:NOW-SESSION_TTL_SECONDS-60,expires_at:NOW-60},
  {token_hash:TOKEN_HASH+'edge',user_id:USER,created_at:NOW-SESSION_TTL_SECONDS,expires_at:NOW},
  {token_hash:TOKEN_HASH+'live',user_id:USER,created_at:NOW-60,expires_at:NOW+SESSION_TTL_SECONDS},
 ],
 email_codes:[
  {email:'dead.code@example.test',purpose:'verify',user_id:USER,code_hash:'h1',expires_at:NOW-1,attempts:0},
  {email:EMAIL,purpose:'reset',user_id:USER,code_hash:'h2',expires_at:NOW+300,attempts:1},
 ],
 passkey_challenges:[
  {id:'c_dead',purpose:'login',user_id:'',challenge:'x',expires_at:NOW-5},
  {id:'c_live',purpose:'register',user_id:USER,challenge:'y',expires_at:NOW+120},
 ],
 auth_limits:[
  // Spent: window long over, no lock.
  {key:'signin:dead',count:3,window_start:NOW-LIMIT_WINDOW_SECONDS-10,locked_until:0},
  // Spent: a lock that ended, set when its window started.
  {key:'signin:lockover',count:0,window_start:NOW-LIMIT_WINDOW_SECONDS,locked_until:NOW-LIMIT_WINDOW_SECONDS+LOCK_SECONDS},
  // Live: a lock still in force.
  {key:'signin:locked',count:0,window_start:NOW-60,locked_until:NOW-60+LOCK_SECONDS},
  // Live: an open sign-in failure window.
  {key:'signin:open',count:2,window_start:NOW-120,locked_until:0},
  // Live: a code-send window still inside its hour.
  {key:'code:open',count:4,window_start:NOW-LIMIT_WINDOW_SECONDS+1,locked_until:0},
  // Live: an old window but a lock still running (must not be touched).
  {key:'signin:oldwindow_locked',count:0,window_start:NOW-LIMIT_WINDOW_SECONDS-100,locked_until:NOW+10},
 ],
};
const KEPT={sessions:[TOKEN_HASH+'live'],email_codes:[EMAIL],passkey_challenges:['c_live'],auth_limits:['signin:locked','signin:open','code:open','signin:oldwindow_locked']};
const keyOf={sessions:r=>r.token_hash,email_codes:r=>r.email,passkey_challenges:r=>r.id,auth_limits:r=>r.key};
// Rows in every other table, some with an expires_at in the past, which the purge must still leave alone.
const OTHER_ROWS={
 users:[{id:USER,email:EMAIL,verified:0,password_hash:'ph',password_salt:'ps',password_iterations:1,created_at:NOW-400*86400}],
 wallets:[{user_id:USER,revision:1,document:'{}',format_version:1,size:2,updated_at:NOW-400*86400}],
 passkeys:[{id:'pk_1',user_id:USER,name:'synthetic',public_key:'pk',alg:-7,sign_count:0,created_at:NOW-400*86400}],
 plaid_items:[{item_id:'item_1',user_id:USER,access_token_enc:'enc',account_keys:'[]',cursor:'',status:'ok',created_at:NOW-400*86400}],
 plaid_transactions:[{transaction_id:'tx_1',user_id:USER,item_id:'item_1',account_id:'acc_1',date:'2025-01-01',data:'{}'}],
 plaid_link_sessions:[{id:'ls_1',user_id:USER,link_token:'link-sandbox-synthetic',expires_at:NOW-86400}],
};

async function seeded(){
 const db=memoryD1();await db.exec(MIGRATION);
 for(const [table,rows] of Object.entries({...PURGE_ROWS,...OTHER_ROWS}))for(const row of rows)await insert(db,table,row);
 return db;
}
const snapshot=(db,names)=>Object.fromEntries(names.map(n=>[n,JSON.stringify(db.tables.get(n))]));

test('the purge deletes every expired row in the four account tables and keeps every live one',async()=>{
 const db=await seeded(),logs=[];
 const counts=await purgeExpired({DB:db},{now:()=>T0,log:l=>logs.push(l)});
 assert.deepEqual(counts,{sessions:2,email_codes:1,passkey_challenges:1,auth_limits:2});
 for(const table of PURGED_TABLES)assert.deepEqual(db.tables.get(table).map(keyOf[table]).sort(),[...KEPT[table]].sort(),table);
 // A second run finds nothing more.
 assert.deepEqual(await purgeExpired({DB:db},{now:()=>T0,log:()=>{}}),{sessions:0,email_codes:0,passkey_challenges:0,auth_limits:0});
});

test('the purge never touches users, wallets, passkeys, Plaid tables or push data',async()=>{
 const db=await seeded(),others=TABLES.filter(t=>!PURGED_TABLES.includes(t));
 assert.deepEqual(others.sort(),Object.keys(OTHER_ROWS).sort(),'every other account table is seeded');
 const before=snapshot(db,others);
 const kv=new Map([['push:'+'D'.repeat(22),'{}']]),INVITES={data:kv,get:async k=>kv.get(k)??null,put:async(k,v)=>{kv.set(k,v);},delete:async k=>{kv.delete(k);},list:async()=>({keys:[...kv.keys()].map(name=>({name})),list_complete:true})};
 await purgeExpired({DB:db,INVITES},{now:()=>T0,log:()=>{}});
 assert.deepEqual(snapshot(db,others),before);
 assert.equal(kv.size,1);
 // The statements name only the four purged tables.
 for(const sql of Object.values(PURGE_SQL)){
  const named=[...sql.matchAll(/FROM ([a-z_]+)/g)].map(m=>m[1]);
  assert.ok(named.every(t=>PURGED_TABLES.includes(t)),sql);
 }
});

test('each run deletes at most the per-table bound; the rest go on the next run',async()=>{
 const db=memoryD1();await db.exec(MIGRATION);
 for(let i=0;i<7;i++)await insert(db,'sessions',{token_hash:TOKEN_HASH+i,user_id:USER,created_at:0,expires_at:NOW-i-1});
 await insert(db,'sessions',{token_hash:TOKEN_HASH+'live',user_id:USER,created_at:0,expires_at:NOW+1});
 assert.equal((await purgeExpired({DB:db},{now:()=>T0,log:()=>{},perTable:3})).sessions,3);
 assert.equal(db.tables.get('sessions').length,5);
 assert.equal((await purgeExpired({DB:db},{now:()=>T0,log:()=>{},perTable:3})).sessions,3);
 assert.equal((await purgeExpired({DB:db},{now:()=>T0,log:()=>{},perTable:3})).sessions,1);
 assert.deepEqual(db.tables.get('sessions').map(r=>r.token_hash),[TOKEN_HASH+'live']);
});

test('the scheduled run logs counts only: no email, user id, key or token',async()=>{
 const db=await seeded(),lines=[],realLog=console.log,realNow=Date.now;
 console.log=l=>lines.push(String(l));Date.now=()=>T0;
 try{
  const waits=[];await worker.scheduled({cron:'7 * * * *'},{DB:db},{waitUntil:p=>waits.push(p)});await Promise.all(waits);
 }finally{console.log=realLog;Date.now=realNow;}
 const purge=lines.filter(l=>l.includes('"purge"'));
 assert.equal(purge.length,1);
 assert.deepEqual(JSON.parse(purge[0]),{purge:{sessions:2,email_codes:1,passkey_challenges:1,auth_limits:2}});
 const secrets=[EMAIL,'dead.code@example.test',USER,TOKEN_HASH,'signin:','code:','c_dead','c_live','h1','h2'];
 for(const l of lines)for(const s of secrets)assert.ok(!l.includes(s),`log line carries ${s}`);
});

test('the purge runs on the hourly Cron Trigger, not the 15-minute push one, and without DB does nothing',async()=>{
 const db=await seeded(),realLog=console.log,realNow=Date.now;
 console.log=()=>{};Date.now=()=>T0;
 try{
  const w1=[];await worker.scheduled({cron:'*/15 * * * *'},{DB:db},{waitUntil:p=>w1.push(p)});await Promise.all(w1);
  assert.equal(db.tables.get('sessions').length,3,'the push trigger does not purge');
  const w2=[];await worker.scheduled({cron:'7 * * * *'},{DB:db},{waitUntil:p=>w2.push(p)});await Promise.all(w2);
  assert.equal(db.tables.get('sessions').length,1);
 }finally{console.log=realLog;Date.now=realNow;}
 assert.deepEqual(await purgeExpired({},{log:()=>assert.fail('no log without DB')}),{skipped:true});
 // A failing statement is counted as failed, the others still run, and nothing throws.
 const broken={prepare:sql=>({bind:()=>({run:async()=>{if(sql.includes('FROM sessions'))throw Error('boom');return {meta:{changes:0}};}})})};
 assert.deepEqual(await purgeExpired({DB:broken},{now:()=>T0,log:()=>{}}),{sessions:'failed',email_codes:0,passkey_challenges:0,auth_limits:0});
});

test('a session left behind by an abandoned device is gone after expiry and the next hourly run',async()=>{
 const db=memoryD1();await db.exec(MIGRATION);
 const mail=memoryMail();let clock=T0;
 const g=localGateway({vars:{ALLOWED_ORIGINS:'https://app.cardybara.test',ACCOUNT_EMAIL_FROM:'Cardybara <no-reply@mail.cardybara.test>'},bindings:{DB:db,EMAIL:mail},log:()=>{},now:()=>clock});
 const call=(path,body)=>g.handle(new Request('https://gateway.test'+path,{method:'POST',headers:{Origin:'https://app.cardybara.test','Content-Type':'application/json'},body:JSON.stringify(body)}));
 assert.equal((await call(ROUTES.signUp,{email:EMAIL,password:'synthetic-pass-0001'})).status,202);
 const code=/\b(\d{6})\b/.exec(mail.sent.at(-1).text)[1];
 assert.equal((await call(ROUTES.verify,{email:EMAIL,code})).status,200);
 // Failed sign-ins up to a lock: the counter row exists under a key, never the email.
 for(let i=0;i<SIGNIN_MAX_FAILURES;i++)await call(ROUTES.session,{email:EMAIL,password:'wrong-pass-00000'});
 assert.equal(db.tables.get('sessions').length,1);
 assert.equal(db.tables.get('auth_limits').length>=1,true);
 // A run while the lock and the session are in force deletes neither.
 await purgeExpired(g.env,{now:()=>clock,log:()=>{}});
 assert.equal(db.tables.get('sessions').length,1);
 assert.ok(db.tables.get('auth_limits').some(r=>r.locked_until>Math.floor(clock/1000)));
 clock+=(SESSION_TTL_SECONDS+1)*1000;
 await purgeExpired(g.env,{now:()=>clock,log:()=>{}});
 assert.equal(db.tables.get('sessions').length,0);
 assert.equal(db.tables.get('auth_limits').length,0);
 assert.equal(db.tables.get('users').length,1,'the account itself stays');
});

test('the purge SQL runs on real SQLite with the real migrations',async t=>{
 let DatabaseSync;
 try{({DatabaseSync}=await import('node:sqlite'));}catch{t.skip('node:sqlite not available');return;}
 const sqlite=new DatabaseSync(':memory:');sqlite.exec(MIGRATION);
 const db={prepare:sql=>{const st=sqlite.prepare(sql);return {bind:(...a)=>({run:async()=>({meta:{changes:Number(st.run(...a).changes)}})})};}};
 for(const [table,rows] of Object.entries({...PURGE_ROWS,...OTHER_ROWS}))for(const row of rows)
  sqlite.prepare(`INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(()=>'?').join(', ')})`).run(...Object.values(row));
 assert.deepEqual(await purgeExpired({DB:db},{now:()=>T0,log:()=>{}}),{sessions:2,email_codes:1,passkey_challenges:1,auth_limits:2});
 for(const table of PURGED_TABLES){
  const kept=sqlite.prepare(`SELECT * FROM ${table}`).all().map(keyOf[table]).sort();
  assert.deepEqual(kept,[...KEPT[table]].sort(),table);
 }
 for(const table of Object.keys(OTHER_ROWS))assert.equal(sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n,OTHER_ROWS[table].length,table);
 // The per-table bound holds on SQLite too.
 for(let i=0;i<5;i++)sqlite.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run('b'+i,USER,0,NOW-1);
 assert.equal((await purgeExpired({DB:db},{now:()=>T0,log:()=>{},perTable:2})).sessions,2);
});

// --- Metrics (#844): one `purge` Analytics Engine point per run, counts only.
const dataset=()=>{const points=[];return {points,writeDataPoint:p=>points.push(p)};};
test('a run with every table succeeding writes one purge point with the per-table counts',async()=>{
 assert.deepEqual(PURGE_DOUBLES.slice(0,4),PURGED_TABLES,'one double per purged table, in order');
 const db=await seeded(),AGENT_METRICS=dataset();
 await purgeExpired({DB:db,AGENT_METRICS},{now:()=>T0,log:()=>{}});
 assert.deepEqual(AGENT_METRICS.points,[{indexes:['purge'],blobs:['purge'],doubles:[2,1,1,2,0,0]}]);
 // Counts and the fixed name only: no email, user id, token or row content.
 const text=JSON.stringify(AGENT_METRICS.points);
 for(const s of [EMAIL,'dead.code@example.test',USER,TOKEN_HASH,'signin:','code:','c_dead','c_live'])assert.ok(!text.includes(s),s);
 assert.ok(AGENT_METRICS.points[0].doubles.every(Number.isFinite));
});
test('a run where one statement throws writes a point with failed = 1',async()=>{
 const broken={prepare:sql=>({bind:()=>({run:async()=>{if(sql.includes('FROM email_codes'))throw Error('no such table: synthetic');return {meta:{changes:sql.includes('FROM sessions')?4:0}};}})})};
 const AGENT_METRICS=dataset();
 assert.deepEqual(await purgeExpired({DB:broken,AGENT_METRICS},{now:()=>T0,log:()=>{}}),{sessions:4,email_codes:'failed',passkey_challenges:0,auth_limits:0});
 assert.deepEqual(AGENT_METRICS.points,[{indexes:['purge'],blobs:['purge'],doubles:[4,0,0,0,1,0]}]);
 assert.ok(!JSON.stringify(AGENT_METRICS.points).includes('synthetic'),'the error text is never written');
});
test('a table that hits the per-run cap is counted as capped',async()=>{
 const db=memoryD1();await db.exec(MIGRATION);
 for(let i=0;i<5;i++)await insert(db,'sessions',{token_hash:TOKEN_HASH+i,user_id:USER,created_at:0,expires_at:NOW-i-1});
 const AGENT_METRICS=dataset();
 await purgeExpired({DB:db,AGENT_METRICS},{now:()=>T0,log:()=>{},perTable:3});
 assert.deepEqual(AGENT_METRICS.points[0].doubles,[3,0,0,0,0,1]);
 assert.deepEqual(purgePoint({sessions:500,email_codes:499,passkey_challenges:'failed',auth_limits:500},500).doubles,[500,499,0,500,1,2]);
});
test('no purge point without DB, and a missing or throwing binding never breaks the run',async()=>{
 const AGENT_METRICS=dataset();
 assert.deepEqual(await purgeExpired({AGENT_METRICS},{log:()=>{}}),{skipped:true});
 assert.equal(AGENT_METRICS.points.length,0);
 const db=await seeded();
 assert.deepEqual(await purgeExpired({DB:db},{now:()=>T0,log:()=>{}}),{sessions:2,email_codes:1,passkey_challenges:1,auth_limits:2});
 const throwing={writeDataPoint:()=>{throw Error('dataset down');}};
 assert.deepEqual(await purgeExpired({DB:await seeded(),AGENT_METRICS:throwing},{now:()=>T0,log:()=>{}}),{sessions:2,email_codes:1,passkey_challenges:1,auth_limits:2});
});
