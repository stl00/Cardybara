import {capturePage} from './agent-snapshot.js';
import {readLink} from './agent-core.js';
import {PROVIDERS,connectable,guidedPage} from './providers.js';
// The page-preview agent. Its model step (a session API key sent from here to DeepSeek or Gemini) was retired with the
// own model key (owner decision 2026-12-13, #1115, #1130): agent-config and agent-run are refused, nothing here sends a
// request to a model provider, and a session key an older build stored is removed on start.
const KEY='cardybara-agent-v1',CONFIG='cardybara-agent-session';
export function createAgent({apply,changed}){
 let chain=Promise.resolve();
 const serial=fn=>{const p=chain.then(fn);chain=p.catch(()=>{});return p;};
 const load=async()=>(await chrome.storage.local.get(KEY))[KEY]||{status:'idle',revision:0,items:[],approved:[],steps:0};
 const save=async s=>{s.revision++;await chrome.storage.local.set({[KEY]:s});return s;};
 const view=async()=>({...await load(),configured:false});
 async function capture(bank,cards,tabId,previous=null){
  if(!PROVIDERS[bank]||!connectable(bank)||!Array.isArray(cards)||!cards.length||cards.some(c=>!c.id||c.bank!==bank||!/^\d{4,5}$/.test(c.tail)||c.currency!==PROVIDERS[bank].currency))throw Error('invalid_scope');
  const tab=await chrome.tabs.get(tabId);if(!guidedPage(bank,tab.url))throw Error('wrong_bank_page');
  const result=await chrome.scripting.executeScript({target:{tabId},func:capturePage,args:[bank,cards,[],PROVIDERS[bank].page||null]});
  if(result.length!==1||!result[0].documentId)throw Error('document_changed');const raw=result[0].result;
  if(raw?.error)throw Error(raw.error);if(!raw?.blocks?.length)throw Error('no_financial_text');
  const now=await chrome.tabs.get(tabId);if(now.url!==tab.url)throw Error('document_changed');
  const u=new URL(tab.url);const links=[];
  for(const l of raw.links){const href=readLink(l.label,l.href,tab.url);if(href&&guidedPage(bank,href)&&!links.some(x=>x.href===href))links.push({id:'L'+(links.length+1),label:l.label,href});if(links.length>=12)break;}
  const snapshot={bank,region:PROVIDERS[bank].region,page:u.origin+u.pathname,aliases:raw.aliases,blocks:raw.blocks,links,capturedAt:raw.capturedAt};
  await save({status:'preview',revision:previous?.revision||0,id:crypto.randomUUID(),bank,cards,tabId,documentId:result[0].documentId,snapshot,items:[],rejected:[],steps:previous?.steps||0,visited:[...(previous?.visited||[]),snapshot.page],nextLinkId:null});return view();
 }
 async function documentCurrent(s){const tab=await chrome.tabs.get(s.tabId);if(!guidedPage(s.bank,tab.url))throw Error('document_changed');const r=await chrome.scripting.executeScript({target:{tabId:s.tabId,documentIds:[s.documentId]},func:()=>true});if(r.length!==1||r[0].documentId!==s.documentId)throw Error('document_changed');}
 return {
 recover:()=>serial(async()=>{await chrome.storage.session.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});await chrome.storage.session.remove(CONFIG);const s=await load();if(s.status==='running'){s.status='interrupted';return save(s);}}),
 invalidate:bank=>serial(async()=>{const s=await load();if(s.bank!==bank)return;await chrome.storage.local.remove(KEY);}),
 handle:async m=>{
  if(m.type==='agent-state')return view();
  if(m.type==='agent-tabs'){const tabs=await chrome.tabs.query({});return {tabs:tabs.filter(tab=>guidedPage(m.bank,tab.url)).map(tab=>({id:tab.id,label:new URL(tab.url).origin+new URL(tab.url).pathname}))};}
  if(m.type==='agent-clear')return serial(async()=>{const s=await load();await chrome.storage.local.remove(KEY);return view();});
  if(m.type==='agent-preview')return serial(async()=>{const s=await load();if(s.status==='running')throw Error('agent_busy');return capture(m.bank,m.cards,m.tabId);});
  if(m.type==='agent-cancel')return serial(async()=>{const s=await load();s.id=crypto.randomUUID();s.status='cancelled';s.items=[];await save(s);return view();});
  if(m.type==='agent-apply')return serial(async()=>{const s=await load();if(s.status!=='review'||s.id!==m.id||!Array.isArray(m.indices)||new Set(m.indices).size!==m.indices.length||m.indices.some(i=>!Number.isInteger(i)||!s.items[i]))throw Error('review_required');await documentCurrent(s);await apply(s.items.filter((_,i)=>m.indices.includes(i)));s.status='saved';await save(s);await changed();return view();});
  if(m.type==='agent-next')return serial(async()=>{const s=await load();if(s.id!==m.id||!['review','saved'].includes(s.status)||s.steps>=5)throw Error('step_limit');const link=s.snapshot.links.find(l=>l.id===s.nextLinkId);if(!link||s.visited.includes(link.href.split('#')[0]))throw Error('no_next_page');await documentCurrent(s);await chrome.tabs.update(s.tabId,{url:link.href,active:true});s.status='navigating';s.nextHref=link.href;await save(s);return view();});
  if(m.type==='agent-continue')return serial(async()=>{const s=await load();if(s.status!=='navigating'||s.id!==m.id)throw Error('invalid_phase');const tab=await chrome.tabs.get(s.tabId);if(tab.status!=='complete')throw Error('page_loading');return capture(s.bank,s.cards,s.tabId,s);});
  throw Error('invalid_agent_action');
 }
 };
}
