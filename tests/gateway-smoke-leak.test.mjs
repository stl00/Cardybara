// The wallet-value check of the gateway smokes ignores the server-issued turn.exp and turn.sig, and nothing else (#1045).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {smoke} from '../scripts/gateway-dev-smoke.mjs';
import {leakedValue} from '../scripts/wallet-leak.mjs';

const TAIL='7319';
const EXP=1797319000000,SIG=TAIL.padEnd(64,'a'); // both spell the synthetic tail by chance
const body=extra=>JSON.stringify({question:'q',rounds:[{message:{},results:{}}],turn:{exp:EXP,sig:SIG},...extra});

// A stand-in for the Worker: one wallet tool request, then the answer. `turn` is what it issues.
async function runSmoke(turn,message={}){
 const answer='Mock provider reply: you hold Sapphire Reserve and American Express Gold Card.';
 const call={id:'mock-wallet',type:'function',function:{name:'query_credits',arguments:'{"use":"dining"}'}};
 const events=(...list)=>new Response(list.map(e=>'data: '+JSON.stringify(e)+'\n\n').join(''));
 const real=globalThis.fetch;
 globalThis.fetch=async(url,init)=>{
  if(String(url).endsWith('/v1/invite'))return Response.json({status:'active'});
  const sent=JSON.parse(init.body);
  if('balance' in sent)return Response.json({},{status:400});
  if(sent.rounds?.[0].message.tool_calls[0].id==='forged')return Response.json({error:{code:'turn_invalid'}},{status:400});
  if(sent.rounds)return events({type:'delta',text:answer},{type:'done',answer,memory:{},history:[]});
  return events({type:'tool_request',rounds:[{role:'assistant',content:null,tool_calls:[call],...message}],calls:[call],trip:null,turn});
 };
 try{return await smoke({base:'http://worker.test',log:()=>{}});}finally{globalThis.fetch=real;}
}

test('the dev smoke passes when only turn.exp and turn.sig spell the card tail',async()=>{
 assert.equal(await runSmoke({exp:EXP,sig:SIG}),true);
});

test('the dev smoke still fails when the tail travels elsewhere in a continuation',async()=>{
 await assert.rejects(runSmoke({exp:EXP,sig:SIG},{content:'card '+TAIL}),/a wallet value reached the Worker: 7319/);
 await assert.rejects(runSmoke({exp:EXP,sig:SIG,note:TAIL}),/a wallet value reached the Worker: 7319/);
});

test('a match only in the server-issued fields is not a leak',()=>{
 assert.equal(leakedValue([body()],[TAIL]),undefined);
});

test('a value anywhere else is a leak',()=>{
 for(const raw of [
  body({question:'card '+TAIL}),
  body({rounds:[{message:{},results:{a:{tail:TAIL}}}]}),
  body({rounds:[{message:{},results:{a:{[TAIL]:1}}}]}),
  body({rounds:[{message:{},results:{a:{turn:{exp:EXP}}}}]}),
  body({turn:{exp:EXP,sig:SIG,tail:TAIL}}),
  body({turn:{exp:Number(TAIL),sig:SIG}}),   // not the shape the gateway issues
  body({turn:{exp:EXP,sig:'tail '+TAIL}}),
  body({turn:TAIL}),
  `{"turn":{"sig":"${TAIL}","sig":"${'a'.repeat(64)}"}}`, // a repeated key that parsing would drop
  'not json '+TAIL,
 ])assert.equal(leakedValue([body(),raw],[TAIL]),TAIL,raw);
});

test('the hosted extension E2E searches gateway requests the same way',()=>{
 const e2e=readFileSync(new URL('../scripts/e2e-extension.mjs',import.meta.url),'utf8');
 assert.match(e2e,/leakedValue\(\[r\.raw\],READ_VALUES\),tail=leakedValue\(\[r\.raw\],READ_TAILS\)/);
});
