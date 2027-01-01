// The one tool registry and what an outside agent receives from it (stl00/Cardybara#1396). Synthetic wallets only: every
// "secret" below is a made-up marker.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {agentTools,runWalletTool} from '../src/walletAgent.js';
import {toolRegistry,modelTools,READ,PROPOSE} from '../src/toolRegistry.js';
import {outputs,WITHHELD,PUBLIC} from '../src/toolOutputs.js';
import {project,outsideResult,runToolForAgent,toolsForScopes} from '../src/toolContract.js';
import {walletToolContext} from '../src/toolContext.js';
import {WALLET_FORMAT_VERSION} from '../src/walletDocument.js';
import {newWalletCard} from '../src/walletRegistry.js';
import {SCOPES} from '../gateway/src/oauth.js';
import {evalToolCalls,extraArgs,extraToolCalls} from './helpers/eval-tool-calls.mjs';

const DAY='2026-12-25';
const raw=(tool,args,context)=>runWalletTool({id:'c1',type:'function',function:{name:tool,arguments:JSON.stringify(args)}},context);
const plain=v=>!!v&&typeof v==='object'&&!Array.isArray(v);

test('the model gets the tool definitions it had before the move',()=>{
 // sha256 of JSON.stringify(agentTools), last changed on purpose by #1642 (find_benefits takes ruleIds without a query). A deliberate change to a definition updates this line.
 assert.equal(createHash('sha256').update(JSON.stringify(agentTools)).digest('hex'),'a470f81fd89380cc8e69e56bcc03349d446e2b59c89a9b18f75d8f81f68a65ff');
 assert.deepEqual(agentTools,modelTools(toolRegistry));
 assert.deepEqual(Object.keys(agentTools[0].function),['name','description','parameters'],'nothing else of the registry reaches a model request');
});

test('each registry entry says what it returns, whether it reads or proposes, and the scope it needs',()=>{
 assert.deepEqual([READ,PROPOSE],SCOPES,'the scopes are the ones the gateway grants');
 for(const t of toolRegistry){
  assert.equal(t.access,'read',t.name);assert.equal(t.scope,READ,t.name);
  assert.ok(t.output&&t.output===outputs[t.name],t.name);assert.ok(t.notice?.length>20,t.name);
 }
 assert.deepEqual(Object.keys(outputs).sort(),toolRegistry.map(t=>t.name).sort());
 // Room for a tool that proposes (#1395): its own scope, marked as not read-only.
 const propose={name:'propose_changes',access:'propose',scope:PROPOSE,description:'x',parameters:{type:'object',properties:{}}},both=[...toolRegistry,propose];
 assert.deepEqual(toolsForScopes([PROPOSE],both).map(t=>[t.name,t.annotations.readOnlyHint]),[['propose_changes',false]]);
 assert.equal(toolsForScopes([READ],both).length,toolRegistry.length);assert.deepEqual(toolsForScopes([],both),[]);
});

// Fields of a raw result that are neither allowed nor knowingly withheld.
function unclassified(value,shape,path=''){
 if(Array.isArray(value))return value.flatMap(v=>unclassified(v,shape,path+'[]'));
 if(!plain(value)||shape===PUBLIC)return [];
 return Object.entries(value).flatMap(([k,v])=>{
  const at=path?path+'.'+k:k,next=plain(shape)?Object.hasOwn(shape,k)?shape[k]:shape['*']:undefined;
  if(next!==undefined)return next===true&&[v].flat(9).some(plain)?[at+' (nested under a plain field)']:unclassified(v,next,at);
  const parent=path.replace(/\[\]/g,'').split('.').at(-1);
  return Object.hasOwn(WITHHELD,k)||Object.hasOwn(WITHHELD,parent+'.'+k)?[]:[at];
 });
}
// Fields of an outside result that are not on its allow-list. Written apart from project(), which it checks.
function outsideAllowList(value,shape,path=''){
 if(Array.isArray(value))return value.flatMap(v=>outsideAllowList(v,shape,path+'[]'));
 if(shape===PUBLIC)return [];
 if(!plain(value))return value===null||shape===true?[]:[path];
 if(!plain(shape))return [path];
 return Object.entries(value).flatMap(([k,v])=>k in shape||'*' in shape?outsideAllowList(v,shape[k]??shape['*'],path+'.'+k):[path+'.'+k]);
}
const steering=[];
const collect=(v,name='',parent='')=>{
 if(Array.isArray(v))v.forEach(x=>collect(x,name,parent));
 else if(plain(v))Object.entries(v).forEach(([k,x])=>collect(x,k,name));
 else if(typeof v==='string'&&/[a-z] [a-z]+ [a-z]/i.test(v)&&(/^(?:note|notes|instruction|nextStep|limits|present)$|(?:Note|Meaning)$/.test(name)||name==='reason'&&/^(?:award|availability)$/.test(parent)))steering.push(v);
};

test('every field any tool returns is either on its allow-list or named as withheld, and only listed fields go out',()=>{
 const missing=new Set();
 for(const c of [...evalToolCalls,...extraToolCalls]){
  const context={...c.wallet,language:'en-US'},result=raw(c.tool,c.args,{...context,evidence:true});
  for(const f of unclassified(result,outputs[c.tool]))missing.add(`${c.tool}: ${f}`);
  steering.length=0;collect(result);
  const out=runToolForAgent({name:c.tool,args:c.args},context,{scopes:[READ]}),text=JSON.stringify(out.data);
  assert.deepEqual(outsideAllowList(out.data,outputs[c.tool]),[],c.id);
  for(const s of steering)assert.ok(!text.includes(JSON.stringify(s)),`${c.id} sends a note written for our own model: ${s.slice(0,80)}`);
 }
 assert.deepEqual([...missing].sort(),[]);
});

test('negative control: a field no one listed is found, and never sent',()=>{
 const result={...raw('closed_cards',{},{cards:[],events:[],day:DAY}),cards:[{name:'Synthetic',tail:'7777'}],balance:12};
 assert.deepEqual(unclassified(result,outputs.closed_cards),['cards[].tail','balance']);
 assert.deepEqual(outsideAllowList({count:1,cards:[{name:'Synthetic',tail:'7777'}]},outputs.closed_cards),['.cards[].tail']);
 assert.ok(!JSON.stringify(outsideResult('closed_cards',result)).includes('7777'));
 assert.equal(project({a:{b:1}},{a:true}).a,undefined,'an object under a plain-value field is dropped');
});

// Everything the outside must never see carries a marker. Numbers are odd enough not to appear by chance.
const secrets={tail:'70707',bankTail:'8181',balance:91827.36,statement:81726.35,minimum:717.17,limit:616161.61,typedPoints:424242,readPoints:646464,transaction:'SECRET-MERCHANT',amount:5151.51,offer:'SECRET-OFFER',evidence:'SECRET-EVIDENCE',plaid:'SECRET-PLAID',hidden:'Secret Hidden Card',hiddenTail:'60606',cardId:'secret-gold-id',nickname:'Nickname 70707'};
const secretDocument=()=>{
 const money={balance:secrets.balance,statement:secrets.statement,minimum:secrets.minimum,creditLimit:secrets.limit,available:secrets.limit,due:'2026-12-30',updated:'2026-12-20'};
 const row={sourceDate:'2026-12-20',currency:'USD'};
 return {formatVersion:WALLET_FORMAT_VERSION,
  cards:[{id:'secret-csr-id',name:`Sapphire Reserve (...${secrets.bankTail})`,bank:'Chase',region:'US',currency:'USD',tail:secrets.bankTail,identitySource:'bank-page',...money,plaid:{itemId:secrets.plaid,accountId:secrets.plaid,accountName:secrets.plaid}}],
  rewards:[{id:'us-mr',label:'Membership Rewards',amount:secrets.readPoints,date:'2026-12-01'}],connections:[],
  transactions:[{id:'t1',card:'secret-csr-id',description:secrets.transaction,amount:secrets.amount,date:'2026-12-19',...row}],
  offers:[{name:secrets.offer,card:'secret-csr-id',status:'available',...row}],
  benefits:[{name:secrets.evidence,card:'secret-csr-id',used:secrets.amount,...row}],
  walletCards:{cards:[newWalletCard({bank:'Amex US',name:'American Express Gold Card',tail:secrets.tail},secrets.cardId),newWalletCard({bank:'Amex HK',name:secrets.hidden,tail:secrets.hiddenTail},'secret-hidden-id'),newWalletCard({bank:'Amex US',name:'The Platinum Card',tail:'50505'},'secret-closed-id')],removed:[]},
  cardEdits:{schema:1,edits:[{cardId:secrets.cardId,name:secrets.nickname,feeDate:{month:3,day:9,year:2024},bill:{at:'2026-12-20T00:00:00.000Z',statement:secrets.statement,minimum:secrets.minimum}},{cardId:'secret-hidden-id',hidden:true},{cardId:'secret-closed-id',closed:{on:'2026-05-01'}}]},
  cardProducts:{schema:1,choices:[{cardId:secrets.cardId,productId:'amex-us-us-american-express-gold-card'},{cardId:'secret-hidden-id',productId:'amex-hk-hk-american-express-explorer-credit-card'}]},
  plaidLinks:{schema:1,links:[{key:secrets.plaid,cardId:secrets.cardId}]},
  bankReadings:{schema:1,banks:{Chase:{attemptedAt:'2026-12-20T00:00:00.000Z',status:'updated',patches:[{id:'secret-csr-id',capturedAt:'2026-12-20T00:00:00.000Z',fields:{balance:secrets.balance}}]}}},
  manualBalances:{schema:1,rows:[{card:secrets.cardId,programmeId:'programme.amex-membership-rewards-us',amount:secrets.typedPoints,at:'2026-12-20T00:00:00.000Z'}]},
  rewardReadings:{schema:1,rows:[{card:'secret-csr-id',bank:'Chase',label:'Ultimate Rewards',amount:secrets.readPoints,unit:'points',capturedAt:'2026-12-22T00:00:00.000Z',method:'rules'}]}};
};
test('no marked secret reaches an outside agent from any tool',()=>{
 const context=walletToolContext(secretDocument(),{day:DAY,language:'en-US'}),markers=[...new Set(Object.values(secrets).map(String)),'secret-','American Express Explorer Credit Card'];
 assert.equal(context.cards.length,2);assert.equal(context.closed.length,1);
 for(const [name,list] of Object.entries(extraArgs))for(const args of list){
  const text=JSON.stringify(runToolForAgent({name,args},context,{scopes:[READ]}));
  for(const m of markers)assert.ok(!text.includes(m),`${name} ${JSON.stringify(args)} sends ${m}`);
 }
 // The markers are really in the wallet, and one reaches our own assistant's result, so the check above can fail.
 assert.ok(JSON.stringify(context.cards).includes(secrets.tail)&&JSON.stringify(context.cards).includes(String(secrets.balance)));
 assert.ok(JSON.stringify(raw('points_accounts',{},context)).includes(String(secrets.typedPoints)));
 assert.ok(!JSON.stringify(outsideResult('points_accounts',raw('points_accounts',{},context))).includes(String(secrets.typedPoints)),'withheld by the allow-list too, not only by the missing input');
});

test('each result carries its evidence: links, check dates, and unknown as unknown',()=>{
 const context=walletToolContext({formatVersion:WALLET_FORMAT_VERSION,walletCards:{cards:[newWalletCard({bank:'Amex US',name:'American Express Gold Card',tail:'10011'},'gold'),newWalletCard({bank:'Chase',name:'Sapphire Reserve',tail:'2222'},'csr'),newWalletCard({bank:'Amex HK',name:'The Platinum Card',tail:'10022'},'hk')],removed:[]}},{day:DAY,language:'en-US'});
 const call=(name,args={})=>runToolForAgent({name,args},context,{scopes:[READ]});
 const sourced={choose_card:{category:'dining',amount:100,currency:'USD'},find_benefits:{query:'benefits'},get_card_rules:{kind:'fee'},convert_points:{},query_credits:{},find_protections:{},plan_flight:{airline:'United',milesNeeded:30000,cashFare:400,cashFareCurrency:'USD'},plan_stay:{programme:'Hyatt',nights:2},plan_trip:{airline:'United',programme:'Hyatt',nights:2},points_accounts:{},bilt_housing_points:{housingPayments:[3000],everydaySpend:700}};
 for(const [name,args] of [...Object.entries(sourced),['query_credits',{yearBasis:'calendar-year'}]]){
  const {evidence,data}=call(name,args);
  assert.ok(evidence.sources.length,name+' has sources');
  for(const s of evidence.sources){assert.match(s.url,/^https:\/\//);assert.match(s.checkedAt||'',/^\d{4}-\d{2}-\d{2}$/,`${name} ${s.url}`);}
  assert.ok(data&&evidence.about&&evidence.unknownMeans);
 }
 assert.deepEqual([...Object.keys(sourced),'list_cards','closed_cards'].sort(),toolRegistry.map(t=>t.name).sort(),'only the two lists of the user\'s own cards have no public source');
 // No mark is unknown, not unused; an unrecorded protection is unknown, not missing.
 const credits=call('query_credits');
 assert.ok(credits.data.groups.unknownStatus.length&&!credits.data.groups.markedUnused.length);
 assert.ok(credits.evidence.unknown.some(u=>u.field==='groups.unknownStatus[].status'&&u.count===credits.data.groups.unknownStatus.length));
 assert.ok(call('find_protections').evidence.unknown.some(u=>u.field==='cards[].status'));
 assert.ok(call('closed_cards').evidence.unknown.some(u=>u.field==='eligibility.status'));
});

test('the numbers are the assistant\'s own: asking for evidence changes no figure',()=>{
 for(const c of evalToolCalls){
  const context={...c.wallet,language:'en-US'},own=project(raw(c.tool,c.args,context),outputs[c.tool]);
  const strip=v=>Array.isArray(v)?v.map(strip):plain(v)?Object.fromEntries(Object.entries(v).filter(([k])=>k!=='sources'&&k!=='checkedAt').map(([k,x])=>[k,strip(x)])):v;
  assert.deepEqual(strip(runToolForAgent({name:c.tool,args:c.args},context,{scopes:[READ]}).data),strip(own),c.id);
 }
});

test('a call outside the grant, an unknown tool and bad arguments are refused',()=>{
 const context={cards:[],events:[],day:DAY};
 assert.throws(()=>runToolForAgent({name:'list_cards'},context,{scopes:[PROPOSE]}),/insufficient_scope/);
 assert.throws(()=>runToolForAgent({name:'no_such_tool'},context,{scopes:SCOPES}),/invalid_tool/);
 assert.throws(()=>runToolForAgent({name:'list_cards',args:{tail:true}},context,{scopes:SCOPES}),/invalid_arguments/);
});

test('the contract and the document context bundle for the Worker and run with no browser API',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'cardybara-contract-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const at=p=>JSON.stringify(fileURLToPath(new URL(p,import.meta.url))),out=join(dir,'contract.mjs');
 // The options of scripts/build-gateway.mjs.
 const {metafile}=await build({stdin:{contents:`export {walletToolContext} from ${at('../src/toolContext.js')};export {runToolForAgent} from ${at('../src/toolContract.js')};`,resolveDir:dir},absWorkingDir:fileURLToPath(new URL('..',import.meta.url)),outfile:out,bundle:true,format:'esm',platform:'neutral',target:'es2022',conditions:['workerd','worker','browser'],metafile:true,logLevel:'silent'});
 assert.deepEqual(Object.keys(metafile.inputs).filter(f=>f!=='<stdin>'&&!/^(gateway\/src|src|extension-next)\//.test(f)),[],'only modules the gateway build accepts');
 const probe=join(dir,'probe.mjs');
 writeFileSync(probe,`for(const k of ['window','document','localStorage','sessionStorage','indexedDB','navigator','location'])Object.defineProperty(globalThis,k,{configurable:true,get(){throw Error('browser api: '+k)}});
const m=await import(${JSON.stringify(pathToFileURL(out).href)});
const c=m.walletToolContext(${JSON.stringify(secretDocument())},{day:${JSON.stringify(DAY)},language:'en-US'});
console.log(JSON.stringify(m.runToolForAgent({name:'list_cards'},c,{scopes:['wallet.read']}).data));`);
 assert.deepEqual(JSON.parse(execFileSync(process.execPath,[probe],{encoding:'utf8',timeout:60000})).map(c=>c.name),['Sapphire Reserve','American Express Gold Card']);
});
