// Use counted per person, and the alerts on it (stl00/Cardybara#1584, #1585): accounts and network addresses have their own
// lines, a session that is not valid never charges an account, ids live no longer than their day or month, and no id reaches
// a log line, a metrics point, the model or an incident. In-memory bindings, a scripted provider, synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {localGateway,memoryD1,memoryMail,memoryStorage} from '../gateway/src/local.mjs';
import {ROUTES,UsageLedger,callLedger,accountClientId,LIMIT_CODES,SUMMARY_DAYS,TOP_CLIENTS} from '../gateway/src/gateway.js';
import {evaluate,runAlerts,SIGNALS,LONG_WINDOW_COMMENT_MS} from '../gateway/src/alerts.js';
import {clientUseLine} from '../gateway/src/weekly.js';
import {providerResponse} from './helpers/agent-target.mjs';
import {newSession} from '../gateway/src/accounts.js';

const ORIGIN='https://app.cardybara.test',IP='203.0.113.9',OTHER_IP='198.51.100.7';
const T0=Date.parse('2026-12-10T12:00:00Z'),DAY=86400e3;
const MIGRATION=['0001_accounts','0002_passkeys','0003_plaid','0004_plaid_created'].map(f=>readFileSync(new URL(`../gateway/migrations/${f}.sql`,import.meta.url),'utf8')).join('\n');
// One dollar per 1,000 tokens of input, so a call that reports 1,000 input tokens costs US$1.
const PRICES={PRICE_INPUT_USD_PER_MTOK:'1000',PRICE_OUTPUT_USD_PER_MTOK:'0',DAILY_TOKENS_PER_CLIENT:'100000000',MONTHLY_BUDGET_USD:'1000',DAILY_BUDGET_USD:'1000'};

async function setup({vars={},input=1000}={}){
 const db=memoryD1();await db.exec(MIGRATION);
 const logs=[],points=[],upstream=[];const w={now:T0,input};
 const g=localGateway({vars:{ALLOWED_ORIGINS:ORIGIN,ACCOUNT_EMAIL_FROM:'Cardybara <no-reply@mail.cardybara.test>',...PRICES,...vars},
  bindings:{DB:db,EMAIL:memoryMail(),AGENT_METRICS:{writeDataPoint:p=>points.push(p)}},log:l=>logs.push(l),now:()=>w.now,
  fetch:async(url,init)=>{
   upstream.push({url,init});const message=await w.onUpstream?.()||{role:'assistant',content:'ok'};
   return providerResponse({message,usage:{prompt_tokens:w.input,completion_tokens:1}},{stream:JSON.parse(init.body).stream});
  }});
 const ask=async({token=null,ip=IP}={})=>{
  const r=await g.handle(new Request('https://gateway.test'+ROUTES.chat,{method:'POST',headers:{Origin:ORIGIN,'CF-Connecting-IP':ip,'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify({messages:[{role:'user',content:'synthetic question'}],max_tokens:10})}));
  return {status:r.status,error:(await r.json()).error||null};
 };
 const signIn=async id=>(await newSession(g.env,id,Math.floor(w.now/1000))).token;
 const store=()=>g.env.USAGE.instances.get('global').storage.data;
 const keys=prefix=>[...store().keys()].filter(k=>k.startsWith(prefix));
 return {...g,w,db,logs,points,upstream,ask,signIn,store,keys};
}

test('two accounts on one address have separate counters, and one account on two addresses has one',async()=>{
 const t=await setup({vars:{DAILY_REQUESTS_PER_CLIENT:'2'}}),a=await t.signIn('user-a'),b=await t.signIn('user-b');
 assert.equal((await t.ask({token:a})).status,200);assert.equal((await t.ask({token:a,ip:OTHER_IP})).status,200);
 const over=await t.ask({token:a,ip:'192.0.2.44'});
 assert.equal(over.status,429,'a third address does not help');assert.deepEqual(over.error,{code:'daily_requests',limit:'client_requests'});
 assert.equal((await t.ask({token:b})).status,200,'another account on the same address');
 assert.equal((await t.ask()).status,200,'and so does the address itself, signed out');
 assert.equal(t.keys('d:2026-12-10:a').length,2);assert.equal(t.keys('d:2026-12-10:c').length,1);
});

test('a client at its daily spend line is refused with a code older builds know, while another is answered',async()=>{
 const t=await setup({vars:{DAILY_USD_PER_CLIENT:'2'}}),a=await t.signIn('user-a');
 assert.equal((await t.ask({token:a})).status,200);assert.equal((await t.ask({token:a})).status,200);
 const over=await t.ask({token:a});assert.equal(over.status,429);assert.deepEqual(over.error,{code:'daily_tokens',limit:'client_day'});
 assert.equal((await t.ask()).status,200,'signed out, by address');
 // The address has the same daily line.
 assert.equal((await t.ask()).status,200);assert.equal((await t.ask()).error.limit,'client_day');
 assert.equal((await t.ask({ip:OTHER_IP})).status,200);
 t.w.now+=DAY;assert.equal((await t.ask({token:a})).status,200,'the next UTC day starts again');
 for(const code of Object.values(LIMIT_CODES))assert.ok(['daily_requests','daily_tokens','monthly_budget'].includes(code),code);
});

test('the monthly line of an account holds across days and ends with the month; an address has none',async()=>{
 const t=await setup({vars:{DAILY_USD_PER_CLIENT:'2',MONTHLY_USD_PER_ACCOUNT:'3'}}),a=await t.signIn('user-a');
 for(const _ of [1,2]){assert.equal((await t.ask({token:a})).status,200);assert.equal((await t.ask()).status,200);}
 t.w.now+=DAY;assert.equal((await t.ask({token:a})).status,200);
 const over=await t.ask({token:a});assert.equal(over.status,429);assert.deepEqual(over.error,{code:'monthly_budget',limit:'account_month'});
 for(const _ of [1,2])assert.equal((await t.ask()).status,200,'no monthly line for an address');
 t.w.now=Date.parse('2027-01-01T00:30:00Z');
 const fresh=await t.signIn('user-a');assert.equal((await t.ask({token:fresh})).status,200,'a new month');
 assert.deepEqual(t.keys('a:').map(k=>k.slice(0,10)),['a:2027-01:'],'last month\'s account counters are gone');
});

test('a forged, malformed or expired session counts by address, charges no account and never fails the chat',async()=>{
 const t=await setup(),a=await t.signIn('user-a');
 assert.equal((await t.ask({token:'cbs_'+'A'.repeat(43)})).status,200);assert.equal((await t.ask({token:'cdy_old-invite-code'})).status,200);
 t.w.now+=31*DAY;assert.equal((await t.ask({token:a})).status,200);
 assert.equal(t.keys('a:').length,0);assert.ok(t.keys('d:').every(k=>k.split(':')[2].startsWith('c')));
 assert.deepEqual(t.logs.map(l=>JSON.parse(l).counted),['network','network','network']);
 // An unreadable accounts database neither.
 const live=await t.signIn('user-a');t.env.DB={prepare(){throw Error('d1 down');}};
 assert.equal((await t.ask({token:live})).status,200);assert.equal(JSON.parse(t.logs.at(-1)).counted,'network');
});

test('no account id, session or counter id in the logs, the metrics or the model request',async()=>{
 const t=await setup({vars:{DAILY_REQUESTS_PER_CLIENT:'1'}}),a=await t.signIn('user-secret-1');
 await t.ask({token:a});await t.ask({token:a});
 const id=await accountClientId(t.env,'user-secret-1','2026-12');assert.ok(t.store().has('d:2026-12-10:'+id));
 const seen=JSON.stringify([t.logs,t.points,t.upstream]);
 for(const v of ['user-secret-1',a,id])assert.ok(!seen.includes(v));
 assert.ok(!JSON.stringify([...t.store()]).includes('user-secret-1'),'the ledger holds only the salted id');
 assert.equal(JSON.parse(t.logs[0]).counted,'account');assert.equal(JSON.parse(t.logs[1]).limit,'client_requests');
 assert.notEqual(id,await accountClientId(t.env,'user-secret-1','2027-01'),'another id next month');
});

test('both lines are KV settings that apply without a deploy',async()=>{
 const t=await setup();await t.env.INVITES.put('settings',JSON.stringify({dailyUsdPerClient:1,monthlyUsdPerAccount:50}));
 assert.equal((await t.ask()).status,200);assert.equal((await t.ask()).error.limit,'client_day');
 await t.env.INVITES.put('settings',JSON.stringify({dailyUsdPerClient:50,monthlyUsdPerAccount:1}));
 const a=await t.signIn('user-a');assert.equal((await t.ask({token:a})).status,200);assert.equal((await t.ask({token:a})).error.limit,'account_month');
 const bad=await setup({vars:{DAILY_USD_PER_CLIENT:'lots'}});assert.equal((await bad.ask()).status,503,'a malformed line fails closed');
});

test('deleting the account deletes its counters; a call that settles later does not bring them back',async()=>{
 const t=await setup();
 const send=(method,path,body,token)=>t.handle(new Request('https://gateway.test'+path,{method,headers:{Origin:ORIGIN,'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})}));
 const email='synthetic.user@example.test',password='synthetic-pass-0001';
 await send('POST',ROUTES.signUp,{email,password});
 const code=/\b(\d{6})\b/.exec(t.env.EMAIL.sent.at(-1).text)[1],{token}=await (await send('POST',ROUTES.verify,{email,code})).json();
 await t.ask({token});await t.ask();
 const user=t.db.tables.get('users')[0].id,id=await accountClientId(t.env,user,'2026-12');
 const open=await callLedger(t.env,'reserve',{code:id,account:true,day:'2026-12-10',month:'2026-12',tokens:1,micros:5,maxRequests:9,maxTokens:1e9,maxMicros:1e12});
 assert.match((await (await send('GET',ROUTES.export,null,token)).json()).assistantUse,/this month/);
 assert.equal((await send('DELETE',ROUTES.account,{password},token)).status,200);
 await callLedger(t.env,'settle',{id:open.id,tokens:1,micros:5});
 assert.ok(!JSON.stringify([...t.store()]).includes(id));assert.equal(t.keys('d:').length,1,'the address keeps its own day');
});

const reserve={tokens:10,maxRequests:100,maxTokens:1e6,maxMicros:1e12,maxDayMicros:1e12};
test('a past day keeps a summary without ids, and a call that settles after midnight still corrects its month and spend',async()=>{
 const storage=memoryStorage();let at=Date.parse('2026-12-30T10:00:00Z');const l=new UsageLedger({storage,now:()=>at});
 const day='2026-12-30',month='2026-12';
 await l.reserve({...reserve,code:'cAAA',day,month,micros:300});
 const late=await l.reserve({...reserve,code:'aBBB',account:true,day,month,micros:900});
 for(const _ of [1,2])assert.equal((await l.reserve({...reserve,code:'cAAA',day,month,micros:300,maxClientDayMicros:400})).limit,'client_day');
 at=Date.parse('2026-12-31T00:01:00Z');await l.alarm();
 assert.deepEqual(storage.data.get('s:'+day),{micros:1200,clients:2,top:[900,300],stopped:{client_day:1}},'one person stopped, not two retries');
 assert.ok(!/cAAA/.test(JSON.stringify([...storage.data])));assert.equal([...storage.data.keys()].filter(k=>k.startsWith('d:')).length,0);
 await l.settle({id:late.id,tokens:1,micros:100});
 assert.equal(storage.data.get('a:2026-12:aBBB').micros,100,'the account\'s month is corrected');assert.equal(storage.data.get('m:2026-12').micros,400);
 // The month ends: the account's id goes everywhere, an open reservation included.
 await l.reserve({...reserve,code:'aBBB',account:true,day:'2026-12-31',month,micros:50});
 at=Date.parse('2027-01-01T00:01:00Z');await l.alarm();
 assert.ok(!/aBBB/.test(JSON.stringify([...storage.data])));assert.equal(storage.data.get('s:'+day).micros,400);assert.deepEqual(storage.data.get('s:'+day).top,[900,300]);
 const week=await l.days({today:'2027-01-01',from:'2026-12-28',to:'2027-01-04'});assert.equal(week.days.length,2);
 at+=(SUMMARY_DAYS+2)*DAY;await l.alarm();assert.equal([...storage.data.keys()].filter(k=>k.startsWith('s:')).length,0,'summaries go too');
});

const LINES={dayBudgetMicros:5e6,clientDayMicros:2e6,accountMonthMicros:10e6};
const use=(day={},accounts=[])=>({date:'2026-12-10',day:{micros:0,clients:0,top:[],stopped:{},...day},accounts,lines:LINES});
const states=usage=>Object.fromEntries(evaluate({usage}).filter(r=>['budget_day','heavy_use','stopped','stopped_total'].includes(r.signal)).map(r=>[r.signal,r.state]));
test('budget_day, heavy_use, stopped and stopped_total: breach, healthy and unknown',()=>{
 const ok={budget_day:'ok',heavy_use:'ok',stopped:'ok',stopped_total:'ok'};
 assert.deepEqual(states(use()),ok);
 assert.deepEqual(states(use({micros:3.99e6,top:[0.99e6]},[4.99e6])),ok);
 assert.deepEqual(states(use({micros:4e6})),{...ok,budget_day:'breach'});
 assert.deepEqual(states(use({top:[1e6]})),{...ok,heavy_use:'breach'});
 assert.deepEqual(states(use({},[5e6])),{...ok,heavy_use:'breach'});
 for(const l of ['client_requests','client_tokens','client_day','account_month'])assert.deepEqual(states(use({stopped:{[l]:1}})),{...ok,stopped:'breach'},l);
 for(const l of ['daily_budget','monthly_budget'])assert.deepEqual(states(use({stopped:{[l]:2}})),{...ok,stopped_total:'breach'},l);
 assert.deepEqual(states(null),{budget_day:'unknown',heavy_use:'unknown',stopped:'unknown',stopped_total:'unknown'});
 for(const s of Object.keys(ok))assert.ok(SIGNALS.includes(s));
 const heavy=evaluate({usage:use({top:[1.5e6,1e6,1]},[6e6])}).find(r=>r.signal==='heavy_use').figures;
 assert.equal(heavy.clientsOverDailyThreshold,2);assert.equal(heavy.accountsOverMonthlyThreshold,1);assert.equal(heavy.highestPercentOfDailyLine,75);
 assert.equal(TOP_CLIENTS,20);
});

// A minimal GitHub; there is no analytics token, so only the ledger's signals can be judged.
function github(){
 const issues=[],w={issues};
 w.fetch=async(url,init={})=>{
  const num=Number(/\/issues\/(\d+)/.exec(url)?.[1]),stamp=new Date(w.now()).toISOString();
  if(!num&&!init.method)return Response.json(issues.filter(i=>i.state==='open'));
  if(!num){const i={number:issues.length+1,state:'open',comments:[],updated_at:stamp,...JSON.parse(init.body)};issues.push(i);return Response.json(i);}
  const i=issues.find(x=>x.number===num),b=JSON.parse(init.body);i.updated_at=stamp;
  if(url.endsWith('/comments'))i.comments.push(b.body);else Object.assign(i,b);
  return Response.json(i);
 };
 return w;
}
test('a runaway client is stopped alone and opens one incident per signal, not one per hour, with no id in it',async()=>{
 const t=await setup({vars:{GITHUB_TOKEN:'synthetic-github-token',DAILY_USD_PER_CLIENT:'2'}}),gh=github();gh.now=()=>t.w.now;
 const a=await t.signIn('user-runaway');let refused=0;
 for(let i=0;i<30;i++)if((await t.ask({token:a})).status===429)refused++;
 assert.equal(refused,28);t.w.input=1;assert.equal((await t.ask()).status,200,'someone else is still answered');
 // `blind` is left out: this world has no metrics source, which opens its own incident after some hours.
 const check=async()=>{const r=await runAlerts(t.env,{fetch:gh.fetch,now:()=>t.w.now,log:()=>{}});return {done:r.done.filter(d=>!d.startsWith('blind:'))};};
 t.w.now=T0+3600e3;assert.deepEqual((await check()).done,['heavy_use:opened','stopped:opened']);
 for(let h=2;h<=11;h++){t.w.now=T0+h*3600e3;assert.deepEqual((await check()).done,[],'hour '+h);}
 // Just after midnight the check still judges the day that ended; an hour later the new day is healthy for `stopped`.
 t.w.now=Date.parse('2026-12-11T00:07:00Z');assert.deepEqual((await check()).done,[]);
 t.w.now=Date.parse('2026-12-11T01:07:00Z');assert.deepEqual((await check()).done,['heavy_use:closed','stopped:closed']);
 const text=JSON.stringify(gh.issues),id=await accountClientId(t.env,'user-runaway','2026-12');
 for(const v of ['user-runaway',id,a,IP])assert.ok(!text.includes(v));
 assert.match(gh.issues.find(i=>/stopped$/.test(i.title)).body,/client_day: 1\b/);assert.equal(gh.issues.filter(i=>!/blind$/.test(i.title)).length,2);
 assert.ok(LONG_WINDOW_COMMENT_MS>=23*3600e3);
});
test('people stopped in the last hour before midnight are still reported, and the total running out is its own incident',async()=>{
 const t=await setup({vars:{GITHUB_TOKEN:'synthetic-github-token',DAILY_BUDGET_USD:'2',DAILY_USD_PER_CLIENT:'100'}}),gh=github();gh.now=()=>t.w.now;
 t.w.now=Date.parse('2026-12-10T23:30:00Z');
 assert.equal((await t.ask()).status,200);assert.equal((await t.ask()).status,200);
 assert.deepEqual((await t.ask({ip:OTHER_IP})).error,{code:'monthly_budget',limit:'daily_budget'});
 t.w.now=Date.parse('2026-12-11T00:07:00Z');
 const r=await runAlerts(t.env,{fetch:gh.fetch,now:()=>t.w.now,log:()=>{}});
 assert.deepEqual(r.done,['budget_day:opened','stopped_total:opened']);assert.match(gh.issues[1].body,/ordinary users are affected[\s\S]*day: 2026-12-10/);
});

test('the weekly line: spend, the highest day of one person and people stopped, as numbers only',()=>{
 const day=(micros,top,stopped={})=>({micros,clients:top.length,top,stopped});
 assert.equal(clientUseLine([day(1.5e6,[1e6,5e5],{client_day:1}),day(2e6,[1.25e6],{client_day:1,daily_budget:3})]),
  'Use per person: $3.50 in all over 2 of 7 days recorded, highest by one person in a day $1.25; people stopped, summed per day: client_requests 0, client_tokens 0, client_day 2, account_month 0, daily_budget 3, monthly_budget 0');
 assert.equal(clientUseLine([]),'Use per person: no day recorded');assert.equal(clientUseLine(null),'Use per person: n/a');
});

// --- The assistant's own route (/v1/chat), whose turn makes several model calls.
const LOW_PRICES={PRICE_INPUT_USD_PER_MTOK:'0.6',PRICE_OUTPUT_USD_PER_MTOK:'2.4'};
async function turn(t,token,onUpstream){
 const {buildWalletSummary}=await import('../src/walletSummary.js'),{sseEvents}=await import('../src/cloudProtocol.js');
 const day=new Date(t.w.now).toISOString().slice(0,10);
 t.w.onUpstream=onUpstream;
 const r=await t.handle(new Request('https://gateway.test'+ROUTES.agent,{method:'POST',headers:{Origin:ORIGIN,'CF-Connecting-IP':IP,'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({question:'synthetic question',history:[],memory:{},summary:buildWalletSummary({cards:[],day,language:'en-US'})})}));
 assert.equal(r.status,200);const events=[];for await(const e of sseEvents(r.body))events.push(e);return events;
}
const toolCall={role:'assistant',content:'',tool_calls:[{id:'c1',type:'function',function:{name:'list_cards',arguments:'{}'}}]};
test('/v1/chat counts every model call of a turn by account, and its stream says which line stopped it',async()=>{
 const t=await setup({vars:{DAILY_REQUESTS_PER_CLIENT:'2',...LOW_PRICES}}),a=await t.signIn('user-a');let n=0;
 await turn(t,a,()=>n++?null:toolCall);
 assert.equal([...t.store()].find(([k])=>k.startsWith('d:2026-12-10:a'))[1].requests,2);assert.equal(t.keys('d:2026-12-10:c').length,0);
 const error=(await turn(t,a)).find(e=>e.type==='error');
 assert.deepEqual([error.code,error.limit],['daily_requests','client_requests']);
 await new Promise(r=>setTimeout(r,20));assert.equal(JSON.parse(t.logs.at(-1)).limit,'client_requests');
});
test('an account deleted during a turn stays forgotten; a refused deletion keeps the counters',async()=>{
 const t=await setup({vars:LOW_PRICES});
 const send=(method,path,body,token)=>t.handle(new Request('https://gateway.test'+path,{method,headers:{Origin:ORIGIN,'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body)}));
 const email='synthetic.user@example.test',password='synthetic-pass-0001';await send('POST',ROUTES.signUp,{email,password});
 const {token}=await (await send('POST',ROUTES.verify,{email,code:/\b(\d{6})\b/.exec(t.env.EMAIL.sent.at(-1).text)[1]})).json();
 const id=await accountClientId(t.env,t.db.tables.get('users')[0].id,'2026-12');
 await t.ask({token});
 assert.notEqual((await send('DELETE',ROUTES.account,{password:'synthetic-wrong-01'},token)).status,200);
 assert.ok(t.store().has('a:2026-12:'+id),'refused, so nothing is forgotten');
 let n=0;
 await turn(t,token,async()=>{if(n++)return null;assert.equal((await send('DELETE',ROUTES.account,{password},token)).status,200);return toolCall;});
 assert.ok(n>1,'the turn went on after the deletion');assert.ok(!JSON.stringify([...t.store()]).includes(id));
});

test('a call that chose its day before midnight and arrives after the prune counts in the new day',async()=>{
 const storage=memoryStorage(),l=new UsageLedger({storage,now:()=>T0});
 await l.reserve({...reserve,code:'cAAA',day:'2026-12-31',month:'2026-12',micros:900});
 await l.reserve({...reserve,code:'cAAA',day:'2026-12-31',month:'2026-12',micros:900,maxClientDayMicros:1000});
 await l.reserve({...reserve,code:'cBBB',day:'2027-01-01',month:'2027-01',micros:5});
 const kept=structuredClone(storage.data.get('s:2026-12-31'));assert.deepEqual(kept.stopped,{client_day:1});
 assert.equal((await l.reserve({...reserve,code:'cCCC',day:'2026-12-31',month:'2026-12',micros:7})).ok,true);
 await l.usage({today:'2027-01-01',date:'2026-12-31'});await l.reserve({...reserve,code:'cBBB',day:'2027-01-02',month:'2027-01',micros:5});
 assert.deepEqual(storage.data.get('s:2026-12-31'),kept);assert.equal(storage.data.get('m:2027-01').micros,17);
 assert.ok(!/cCCC/.test(JSON.stringify([...storage.data])));
});
test('a late call never writes last month\'s account id, or yesterday\'s push id, after the prune',async()=>{
 const storage=memoryStorage(),l=new UsageLedger({storage,now:()=>T0});
 await l.usage({today:'2027-01-01',date:'2026-12-31'});
 const late=await l.reserve({...reserve,code:'aDEC',account:true,day:'2026-12-31',month:'2026-12',micros:7});
 assert.equal(late.ok,true);assert.ok(!/aDEC/.test(JSON.stringify([...storage.data])));
 await l.settle({id:late.id,tokens:1,micros:3});assert.equal(storage.data.get('m:2027-01').micros,3);
 await l.push({code:'cPUSH',day:'2026-12-31',action:'put',device:'device-1',now:1,exp:9e12,maxWrites:5,maxDevices:5});
 assert.deepEqual([...storage.data.keys()].filter(k=>k.startsWith('p:')),['p:2027-01-01:cPUSH']);
});
test('counters and an open reservation of the version before this one keep working',async()=>{
 const storage=memoryStorage(),l=new UsageLedger({storage,now:()=>T0}),day='2026-12-10',month='2026-12';
 await storage.put({pruned:day,['d:'+day+':cOLD']:{requests:3,tokens:30},['m:'+month]:{micros:500},['g:'+day]:{micros:500},'r:old':{dk:'d:'+day+':cOLD',mk:'m:'+month,gk:'g:'+day,tokens:10,micros:400,day}});
 await l.settle({id:'old',tokens:4,micros:100});
 assert.deepEqual(storage.data.get('d:'+day+':cOLD'),{requests:3,tokens:24,micros:0});assert.equal(storage.data.get('m:'+month).micros,200);
 assert.equal((await l.reserve({...reserve,code:'cOLD',day,month,micros:50})).ok,true);assert.equal(storage.data.get('d:'+day+':cOLD').micros,50);
});
test('a spent month with nobody refused yet today reads unknown, so the open incident is not closed each midnight',()=>{
 const all=(usage,spend)=>Object.fromEntries(evaluate({usage,spend}).map(r=>[r.signal,r.state]));
 const spend={micros:49.9e6,budgetMicros:50e6};
 assert.equal(all(use(),spend).stopped_total,'unknown');assert.equal(all(use({stopped:{monthly_budget:1}}),spend).stopped_total,'breach');
 assert.equal(all(use(),{...spend,micros:40e6}).stopped_total,'ok');assert.equal(all(use({},[9.9e6]),spend).stopped,'unknown');
});
test('use per client that stays unreadable makes the check blind, though the month\'s total is readable',async()=>{
 const t=await setup({vars:{GITHUB_TOKEN:'synthetic-github-token'}}),gh=github();gh.now=()=>t.w.now;
 const real=t.env.USAGE;t.env.USAGE={idFromName:n=>real.idFromName(n),get:id=>{const stub=real.get(id);return {fetch:(url,init)=>String(url?.url||url).endsWith('/usage')?Promise.reject(Error('down')):stub.fetch(url,init)};}};
 const logs=[];let r;for(let h=0;h<=6;h++){t.w.now=T0+h*3600e3;r=await runAlerts(t.env,{fetch:gh.fetch,now:()=>t.w.now,log:l=>logs.push(l)});}
 assert.equal(r.results.find(x=>x.signal==='budget').state,'ok');assert.equal(r.results.find(x=>x.signal==='stopped').state,'unknown');
 assert.match(gh.issues.find(i=>/blind$/.test(i.title)).body,/usage_unreadable/);assert.ok(logs.some(l=>l.includes('usage_unreadable')));
});
