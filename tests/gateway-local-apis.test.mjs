// The alert check and weekly report may be pointed at a loopback stand-in only in local development (#991).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {cloudflareApi,githubApi,runAlerts,HOUR_SQL,ACCOUNTS_SQL} from '../gateway/src/alerts.js';
import {runWeeklyReport} from '../gateway/src/weekly.js';
import {startMockApis} from '../gateway/scripts/mock-alert-apis.mjs';

const REAL=['https://api.cloudflare.com','https://api.github.com'];
const bases=env=>[cloudflareApi(env),githubApi(env)];
const overrides=url=>({LOCAL_CLOUDFLARE_API_URL:url,LOCAL_GITHUB_API_URL:url});
const config=readFileSync(new URL('../gateway/wrangler.jsonc',import.meta.url),'utf8');
// JSONC to JSON: drop // comments that are not inside a string.
const wrangler=JSON.parse(config.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*/g,(_,string)=>string||''));
const secrets={GITHUB_TOKEN:'synthetic-github-token',ANALYTICS_SQL_TOKEN:'synthetic-sql-token',CF_ACCOUNT_ID:'synthetic-account'};

// Every URL the two jobs ask for; each request fails, so nothing is sent anywhere.
async function asked(env){
 const urls=[],deps={fetch:async url=>{urls.push(url);return new Response('{}',{status:500});},log:()=>{}};
 const kv={get:async()=>null,put:async()=>{},delete:async()=>{}};
 await runAlerts({INVITES:kv,...env},deps);
 await runWeeklyReport({INVITES:kv,...env},deps);
 return urls;
}

test('under LOCAL_DEV=1 a loopback URL replaces the API hosts',()=>{
 for(const url of ['http://127.0.0.1:8123','http://localhost:9'])assert.deepEqual(bases({LOCAL_DEV:'1',...overrides(url)}),[url,url]);
 assert.deepEqual(bases({LOCAL_DEV:'1'}),REAL);
});

test('without LOCAL_DEV=1 the override is ignored',async()=>{
 for(const LOCAL_DEV of [undefined,'','0','true',1])assert.deepEqual(bases({LOCAL_DEV,...overrides('http://127.0.0.1:8123')}),REAL);
 const urls=await asked({...secrets,...overrides('http://127.0.0.1:8123')});
 assert.ok(urls.length>1&&urls.every(u=>REAL.some(real=>u.startsWith(real+'/'))),urls.join(' '));
 for(const real of REAL)assert.ok(urls.some(u=>u.startsWith(real+'/')),real);
});

test('only a plain loopback http origin with a port is accepted',()=>{
 for(const url of ['https://127.0.0.1:8123','http://127.0.0.1','http://127.0.0.1:8123/','http://127.0.0.1:8123/x','http://127.0.0.1:8123@example.com','http://127.0.0.1.example.com:80','http://localhost.example.com:80','http://user@localhost:80','http://0.0.0.0:80','http://[::1]:80','http://example.com:80','http://127.0.0.1:8123\n',' http://127.0.0.1:8123',8123,null])
  assert.deepEqual(bases({LOCAL_DEV:'1',...overrides(url)}),REAL,String(url));
});

test('the production env of wrangler.jsonc cannot use an override',async()=>{
 assert.equal(wrangler.vars.LOCAL_DEV,undefined);
 assert.equal(wrangler.env.local.vars.LOCAL_DEV,'1');
 for(const vars of [wrangler.vars,wrangler.env.local.vars])for(const name of Object.keys(overrides('')))assert.equal(vars[name],undefined,name);
 // Even if an override var were set on the production Worker.
 const env={...wrangler.vars,...secrets,...overrides('http://127.0.0.1:8123')};
 assert.deepEqual(bases(env),REAL);
 const urls=await asked(env);
 assert.ok(urls.length>1&&urls.every(u=>REAL.some(real=>u.startsWith(real+'/'))),urls.join(' '));
});

test('under LOCAL_DEV=1 both jobs call the loopback stand-in and no other host',async()=>{
 const urls=await asked({LOCAL_DEV:'1',...secrets,...overrides('http://127.0.0.1:8123')});
 assert.ok(urls.length>1&&urls.every(u=>u.startsWith('http://127.0.0.1:8123/')),urls.join(' '));
});

test('the mock answers one breached and one clean row and records header names, never values',async()=>{
 const mock=await startMockApis();
 try{
  const query=async sql=>(await (await fetch(mock.url+'/client/v4/accounts/synthetic-account/analytics_engine/sql',{method:'POST',headers:{Authorization:'Bearer synthetic-sql-token'},body:sql})).json()).data;
  assert.ok((await query(HOUR_SQL))[0].errors>0);
  assert.equal((await query(ACCOUNTS_SQL))[0].server_errors,0);
  const bad=await fetch(mock.url+'/repos/stl00/Cardybara/issues',{method:'POST',headers:{Authorization:'Bearer synthetic-github-token','Content-Type':'application/json'},body:'{"body":"no title","labels":[]}'});
  assert.equal(bad.status,422);
  assert.ok(mock.requests.every(r=>r.headers.includes('authorization')));
  assert.ok(!JSON.stringify(mock.requests).includes('synthetic-sql-token')&&!JSON.stringify(mock.requests).includes('synthetic-github-token'));
 }finally{await mock.close();}
});
