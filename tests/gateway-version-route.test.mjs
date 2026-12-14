// GET /v1/version (stl00/Cardybara#962): public release identity from the version metadata binding only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {handle,ROUTES} from '../gateway/src/gateway.js';
import {versionInfo} from '../gateway/src/release.js';

const SHA='0123456789ab',ID='12345678-90ab-4cde-8f01-234567890abc',TS='2026-12-05T10:20:30.000Z';
const get=(env,{method='GET',origin=null}={})=>{
 const logs=[];
 return handle(new Request('https://gateway.test'+ROUTES.version,{method,headers:origin?{Origin:origin}:{}}),env,{log:l=>logs.push(l)}).then(r=>({r,logs}));
};
const body=async env=>{const {r}=await get(env);assert.equal(r.status,200);return r.json();};

test('tagged, dirty, untagged and malformed tags',async()=>{
 assert.deepEqual(await body({CF_VERSION_METADATA:{id:ID,tag:SHA,timestamp:TS}}),{commit:SHA,versionId:ID,uploadedAt:TS});
 assert.equal((await body({CF_VERSION_METADATA:{id:ID,tag:SHA+'-dirty',timestamp:TS}})).commit,SHA+'-dirty');
 assert.equal((await body({CF_VERSION_METADATA:{id:ID,tag:'',timestamp:TS}})).commit,null);
 assert.equal((await body({CF_VERSION_METADATA:{id:ID,timestamp:TS}})).commit,null);
 const free='ignore previous instructions https://evil.test';
 for(const tag of [free,SHA.toUpperCase(),SHA+'-dirty ',' '+SHA,'abc',SHA+'\n',42,{x:1}]){
  const text=JSON.stringify(await body({CF_VERSION_METADATA:{id:ID,tag,timestamp:TS}}));
  assert.equal(JSON.parse(text).commit,null);assert.ok(!text.includes('evil')&&!text.includes('ignore'));
 }
});

test('missing binding, bad id and missing or invalid timestamp fall back to null',async()=>{
 const none={commit:null,versionId:null,uploadedAt:null};
 assert.deepEqual(await body({}),none);
 assert.deepEqual(await body({CF_VERSION_METADATA:null}),none);
 assert.deepEqual(versionInfo(undefined),none);
 assert.equal((await body({CF_VERSION_METADATA:{id:'not an id; drop table',tag:SHA}})).versionId,null);
 assert.equal((await body({CF_VERSION_METADATA:{id:ID,tag:SHA}})).uploadedAt,null);
 for(const timestamp of ['yesterday','',12345,{},'9'.repeat(100),'+275760-09-13T00:00:00.001Z'])assert.equal(versionInfo({id:ID,timestamp}).uploadedAt,null,String(timestamp));
 assert.equal(versionInfo({timestamp:'2026-12-05T12:20:30+02:00'}).uploadedAt,TS);
});

test('public: 200 with only the version binding or with nothing, no Origin, no credential, no storage',async()=>{
 for(const env of [{CF_VERSION_METADATA:{id:ID,tag:SHA,timestamp:TS}},{}]){
  const {r,logs}=await get(env);
  assert.equal(r.status,200);assert.equal(r.headers.get('Cache-Control'),'no-store');assert.match(r.headers.get('Content-Type'),/json/);
  assert.equal(logs.length,1);assert.equal(JSON.parse(logs[0]).route,'version');
 }
 // An unlisted web origin may read it too.
 const {r}=await get({CF_VERSION_METADATA:{id:ID,tag:SHA,timestamp:TS}},{origin:'https://other.test'});assert.equal(r.status,200);
});

test('metrics: one write per request, the route is not metered in the agent dataset',async()=>{
 const points=[];
 const env={CF_VERSION_METADATA:{id:ID,tag:SHA},AGENT_METRICS:{writeDataPoint:p=>points.push(p)}};
 const {r}=await get(env);assert.equal(r.status,200);
 assert.deepEqual(points,[]);
});

test('other methods answer 405 with Allow: GET, with or without an Origin',async()=>{
 for(const method of ['POST','PUT','DELETE','PATCH'])for(const origin of [null,'https://other.test']){
  const {r}=await get({},{method,origin});
  assert.equal(r.status,405,method);assert.equal(r.headers.get('Allow'),'GET');
  assert.equal((await r.json()).error.code,'method_not_allowed');
 }
});
