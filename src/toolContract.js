// The tools as an outside agent gets them (stl00/Cardybara#1396): the same definitions and the same code as the built-in
// assistant, with only the allow-listed fields of each result (toolOutputs.js) and the evidence behind them. #1398 serves
// this over MCP; nothing here is reachable from a network yet.
import {runWalletTool} from './walletAgent.js';
import {toolRegistry,toolByName} from './toolRegistry.js';
import {PUBLIC} from './toolOutputs.js';
import {ruleSources,knowledgeSourceByUrl} from './knowledge.js';

/** The tools a grant with these scopes may call, in the shape MCP lists them. */
export const toolsForScopes=(scopes,registry=toolRegistry)=>registry.filter(t=>scopes.includes(t.scope)).map(t=>({name:t.name,description:t.description,inputSchema:t.parameters,annotations:{readOnlyHint:t.access==='read'}}));

const plain=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
/** Only what the shape lists. A nested value under a plain-value field is dropped, never passed on. */
export function project(value,shape){
 if(shape===undefined)return undefined;
 if(shape===PUBLIC)return value;
 if(Array.isArray(value))return value.map(v=>project(v,shape)).filter(v=>v!==undefined);
 if(!plain(value))return value===null||shape===true?value:undefined;
 if(shape===true)return undefined;
 const out={};
 for(const [k,v] of Object.entries(value)){
  const next=project(v,Object.hasOwn(shape,k)?shape[k]:shape['*']);
  if(next!==undefined)out[k]=next;
 }
 return out;
}

const MAX_SOURCES=40;
// Every rule id a result names without its sources: a catalogue row, the housing terms.
const ruleIdsIn=d=>[...['catalogue','possiblyRelated'].flatMap(k=>(d[k]?.cards||[]).flatMap(c=>(c.items||[]).map(i=>'rule.'+i.id))),...(d.housing?.cards||[]).map(c=>c.housingRule),d.rule].filter(id=>typeof id==='string');
function sourcesOf(data){
 const found=new Map(),add=s=>{
  if(typeof s?.url!=='string'||!s.url)return;
  const known=knowledgeSourceByUrl(s.url),old=found.get(s.url);
  // A link with no recorded check date says so with null.
  found.set(s.url,{title:s.title||s.name||old?.title||known?.title||null,url:s.url,checkedAt:s.checkedAt||old?.checkedAt||known?.checkedAt||null});
 };
 const walk=v=>{if(Array.isArray(v))v.forEach(walk);else if(plain(v)){add(v);Object.values(v).forEach(walk);}};
 walk(data);
 if(plain(data))ruleSources(ruleIdsIn(data)).forEach(add);
 return [...found.values()];
}
const UNKNOWN=new Set(['unknown','unconfirmed','not_found','no-record','not-recorded','terms-do-not-say','not-published','rate-not-published','ratio-unknown','card-not-listed','not-stated','none-stated','not-checked','never-read','start-unknown','not-assessed']);
// The fields with no known value, by place in the result. What the caller left out of its own question is not one.
function unknownsIn(data){
 const counts=new Map();
 const walk=(v,path)=>{
  if(Array.isArray(v))return v.forEach(x=>walk(x,path+'[]'));
  if(plain(v))return Object.entries(v).forEach(([k,x])=>{if(k!=='scope'&&k!=='purchase')walk(x,path?path+'.'+k:k);});
  if(v===null||UNKNOWN.has(v))counts.set(path,(counts.get(path)||0)+1);
 };
 walk(data,'');
 return [...counts].map(([field,count])=>({field,count}));
}
/** One tool's raw result as an outside agent receives it. */
export function outsideResult(name,result){
 const tool=toolByName(name),data=project(result,tool.output),sources=sourcesOf(data);
 return {tool:name,data,evidence:{
  about:tool.notice,sources:sources.slice(0,MAX_SOURCES),...(sources.length>MAX_SOURCES?{omittedSources:sources.length-MAX_SOURCES}:{}),
  unknown:unknownsIn(data),unknownMeans:'Each field listed in unknown has no recorded or stated value. It is not zero and not a no.'}};
}
/**
 * Runs one read tool for an outside agent on a wallet context (walletToolContext). Throws `invalid_tool` or
 * `invalid_arguments` as the assistant's own calls do, and `insufficient_scope` when the grant does not cover the tool.
 * A tool that proposes (#1395) is not run here.
 */
export function runToolForAgent({name,args={}},context,{scopes}){
 const tool=toolByName(name);
 if(!tool||tool.access!=='read')throw Error('invalid_tool');
 if(!scopes.includes(tool.scope))throw Error('insufficient_scope');
 // The typed points balances never reach a tool run for someone else, so no text in a result can repeat one.
 const {balances,judge,...wallet}=context;
 return outsideResult(name,runWalletTool({id:'agent',type:'function',function:{name,arguments:JSON.stringify(args)}},{...wallet,evidence:true}));
}
