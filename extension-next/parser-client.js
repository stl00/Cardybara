import {MVP_KINDS,mvpLink,mvpSummary,requiredReward} from './mvp.js';
import {validateModel,readLink,mergeRecords} from './agent-core.js';
import {PROVIDERS,guidedPage} from './providers.js';
import {amexCards,amexSavedOffers,amexReadMenu,amexAccountHome,boaCards,boaOverviewUrl,citiCards} from './card-navigation.js';
import {hsbcCards,hsbcMoreDetails} from './hsbc-navigation.js';
import {collectCoverage,offerCoverage} from './coverage.js';
import {chaseCards,chaseOpenSection} from './chase-navigation.js';
import {capturePage} from './agent-snapshot.js';
import {STRUCTURE_KEY,CARD_PAGE_BANKS,keepCardPage} from './problem-report.js';
// The reading scope of this device ({scope:'mvp'|'full'}). Bank parsing is rule-based only and fails closed: the model
// fallback that sent page text to a provider was retired (owner decision 2026-12-13, #1115, #1130).
export const PARSER_SETTINGS='cardybara-parser-settings';
// A page that re-renders while it is read is read again at most MAX_REREADS times, and MAX_RUN_REREADS times in one run
// (#1617). After that the card is recorded and the run goes on.
export const MAX_REREADS=2,MAX_RUN_REREADS=8;
// Chrome's own words for a document that went away while a script ran in it.
const documentReplaced=e=>e?.message==='document_changed'||/^(?:No (?:document|frame) with id\b|Frame with ID \d+ was removed|The frame was removed)/i.test(e?.message||'');
// The page a re-read must still be on. Amex's overview and dashboard count as one: opening a card moves between them, and
// both name the card shown. Any other page may be one the user went to, so its content is never taken for the first one's.
const pageKey=(bank,href)=>{const u=new URL(href),path=u.pathname.replace(/\/$/,'');return u.origin+(bank.startsWith('Amex ')&&/^\/(?:overview|dashboard)$/.test(path)?'/dashboard':path)+(bank==='Chase'?u.hash.split('?')[0]:'');};
export const SECTION_KEYS=['card','reward','benefit','offer','transaction'];
export function sectionSummary(items,reason='not_found',empty=[],cards=[],coverage=[]){
 return Object.fromEntries(SECTION_KEYS.map(kind=>{
  const count=items.filter(i=>i.kind===kind||(kind==='card'&&i.kind==='billing')).length;
  if(kind==='reward'&&count){const readCards=new Set(items.filter(i=>i.kind==='reward').map(i=>i.cardId));return [kind,{status:cards.length&&cards.every(c=>readCards.has(c.id))?'updated':'partial',count,readCards:readCards.size,expectedCards:cards.length}];}
  if(kind==='offer'){
   const scope=offerCoverage(items,coverage,cards);
   if(scope.complete)return [kind,{status:count?'updated':'checked_empty',count,expected:scope.expected}];
   if(count)return [kind,{status:'incomplete',count,expected:scope.expected}];
  }
  return [kind,{status:count?(['reward','benefit'].includes(kind)?'partial':'updated'):(cards.length&&cards.every(c=>empty.some(e=>e.kind===kind&&e.cardId===c.id))?'checked_empty':reason),count}];
 }));
}
// Bounded agent: the bank task owns navigation, cancellation and rule stages.
export async function enrichBank(ctx,io){
 const settings=(await chrome.storage.local.get(PARSER_SETTINGS))[PARSER_SETTINGS];
 const mvp=settings?.scope!=='full';
 let items=[],pages=0,rejected=0,error=null,stage='capture';const rejectReasons={};const seen=new Set(),queue=new Map();let chaseReadingDetails=ctx.bank==='Chase',chaseAllTails=[];let startingUrl=null;let currentIds=[],switchTails=[],overviewUrl=null,perCardPages=0,savedOffersRead=false,moreDetailsRead=false,chaseOffersRead=false,chaseBenefitsRead=false;const empty=[];let coverage=[];
 const notCollected={},noteOther=(cardId,programme)=>{if(cardId)(notCollected[cardId]??=new Set()).add(programme);};
 // In MVP scope only required programmes are collected; others are reported, not dropped.
 const inScope=(i,cardIdOf)=>{if(!MVP_KINDS.has(i.kind)&&!(i.kind==='offer'&&(ctx.bank==='Amex US'||ctx.bank==='Chase')))return false;if(i.kind==='reward'&&!requiredReward(ctx.bank,i.key)){noteOther(cardIdOf(i.cardId),i.key);return false;}return true;};
 const rawSummary=reason=>mvp?{...mvpSummary(items,ctx.cards,ctx.initialPatches||[],notCollected,{opened,hints,cardErrors}),...(ctx.bank==='Amex US'||ctx.bank==='Chase'?{offer:sectionSummary(items,reason,empty,ctx.cards,coverage).offer}:{})}:sectionSummary(items,reason,empty,ctx.cards,coverage);
 // The cards that failed (#1617): an error stands only while its card lacks what the failed page was for. A card whose bill
 // was read in full did not fail because a later page did; its offers and points have their own sections.
 const failures=out=>{const lacks=(section,id)=>!mvp||!out[section]?.coverage?.find(c=>c.cardId===id)?.complete,keep=(list,section)=>list.map(e=>({cardIds:e.cardIds.filter(id=>lacks(section,id)),error:e.error})).filter(e=>e.cardIds.length);
  const bill=keep(cardErrors,'card');return [...bill,...keep(pointErrors,'reward').filter(e=>!bill.some(b=>b.error===e.error&&e.cardIds.every(id=>b.cardIds.includes(id))))];};
 const summary=reason=>{const out=rawSummary(reason),failed=failures(out);if(failed.length)for(const v of Object.values(out))if(v.status==='updated'){v.status='partial';v.failedCards=failed.reduce((n,e)=>n+e.cardIds.length,0);}return out;};
 const check=async()=>{if(!await io.current())throw Error('cancelled');};
 const navigator=ctx.bank==='Citi US'?citiCards:ctx.bank==='BOA'?boaCards:ctx.bank==='HSBC HK'?hsbcCards:ctx.bank==='Chase'?chaseCards:amexCards,canSwitch=ctx.bank==='Citi US'||ctx.bank==='BOA'||ctx.bank==='Chase'||ctx.bank==='HSBC HK'||ctx.bank.startsWith('Amex ');
 // Failures on a card's bill pages, and on its points page. A changing offers page shows in the offer section's own count.
 const cardErrors=[],pointErrors=[],opened=new Set(),hints=new Map();let rereads=0;
 const pageKind=href=>{const path=new URL(href).pathname;return /^\/offers(?:\/|$)/.test(path)||(ctx.bank==='Chase'&&!chaseReadingDetails)?'offer':/^\/(?:rewards|card-benefits)(?:\/|$)/.test(path)?'reward':'card';};
 const failCard=(cardIds,code,kind='card')=>{const list=kind==='reward'?pointErrors:cardErrors;if(kind!=='offer'&&!list.some(e=>e.error===code&&cardIds.every(id=>e.cardIds.includes(id))))list.push({cardIds:[...cardIds],error:code});};
 // A bill page read after all settles an earlier change of it.
 const settleCard=id=>{for(let i=cardErrors.length-1;i>=0;i--)if(cardErrors[i].error==='document_changed'&&cardErrors[i].cardIds.includes(id))cardErrors.splice(i,1);};
 const pause=io.pause||(ms=>new Promise(resolve=>setTimeout(resolve,ms)));
 // Redacted structure of each card page this reading opens, for a problem report (#890). Same injected redaction and
 // 5 s bound as the first page in background.js; it never blocks or fails the read. cardOrdinal is the card's run position.
 let cardOrdinal=0,structureFresh=true;
 const keepStructure=async documentId=>{let timer;try{
  const job=(async()=>chrome.scripting.executeScript({target:{tabId:ctx.tabId,documentIds:[documentId]},files:['problem-structure.js']}))();job.catch(()=>{});
  const shape=await Promise.race([job,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('operation_timeout')),5000);})]);
  const report=shape?.[0]?.result;if(!report||!Array.isArray(report.rows))return;
  const old=(await chrome.storage.local.get(STRUCTURE_KEY))?.[STRUCTURE_KEY]||{};
  await chrome.storage.local.set({[STRUCTURE_KEY]:{...old,[ctx.bank]:keepCardPage(old[ctx.bank],{position:cardOrdinal,capturedAt:new Date().toISOString(),report},structureFresh)}});structureFresh=false;
 }catch{}finally{clearTimeout(timer);}};
 // A viewing control in the page. When the page is replaced under it there is no result, and the reading goes on.
 const inPage=async(func,args=[])=>{try{return await chrome.scripting.executeScript({target:{tabId:ctx.tabId},func,args});}catch(e){if(!documentReplaced(e))throw e;return [{result:null}];}};
 // Before the reading moves on from a page that was replaced: what is in the tab now? A sign-in page, a refusal or anything
 // else the reader names as an error ends the run there, with its own code, and no other card is opened. Nothing is kept.
 // A page that gives no answer at all (a browser error page) says nothing about the bank, so the reading goes on.
 const SIGN_IN=['needs_login','needs_confirmation'];
 const lookBeforeMoving=async({tries=1,stopOn=null}={})=>{for(let i=0;i<tries;i++){
  if(i)await pause(1000);await check();let page;try{page=await captureOnce();}catch(e){if(['cancelled','navigation_changed'].includes(e.message))throw e;if(e.shown||!documentReplaced(e))return;continue;}
  const code=page.raw?.error;if(code&&(!stopOn||stopOn.includes(code)))throw Object.assign(Error('bank_stop'),{code});return;
 }};
 // The look takes a while and the tab can move during it, so its address is read afterwards.
 const lookThenUrl=async opts=>{await lookBeforeMoving(opts);await check();const {url}=await chrome.tabs.get(ctx.tabId);if(!guidedPage(ctx.bank,url))throw Error('navigation_changed');return url;};
 // Lists or selects cards. A page replaced meanwhile is opened again at the overview, within the same bounds as a re-read.
 const navigate=async args=>{for(let attempt=0;;attempt++){
  try{return await chrome.scripting.executeScript({target:{tabId:ctx.tabId},func:navigator,args:[...args,ctx.cards,PROVIDERS[ctx.bank].page||null]});}catch(e){if(!documentReplaced(e))throw e;if(attempt>=MAX_REREADS||rereads>=MAX_RUN_REREADS)throw Error('document_changed');}
  rereads++;await check();await pause(1000*(attempt+1));await check();const now=await chrome.tabs.get(ctx.tabId);if(!guidedPage(ctx.bank,now.url))throw Error('navigation_changed');await lookBeforeMoving({tries:2});await io.navigate(overviewUrl);
 }};
 // One card that cannot be opened is recorded and skipped; the remaining tails are still read (#299).
 const advanceCard=async tabUrl=>{if(!switchTails.length||!overviewUrl)return false;await check();
  while(switchTails.length){
   // Amex switches cards in place from a card page, with no page load.
   if(tabUrl!==overviewUrl&&!(ctx.bank.startsWith('Amex ')&&/^\/dashboard\/?$/.test(new URL(tabUrl).pathname)))await io.navigate(overviewUrl);
   const tail=switchTails.shift();cardOrdinal++;let selected;try{selected=await navigate(['select',tail]);}catch(e){if(e.message!=='document_changed')throw e;selected=[{result:{error:'document_changed'}}];}let selection=selected[0]?.result;
   if(typeof selection?.arriving==='string'&&guidedPage(ctx.bank,selection.arriving)){await io.arrive(selection.arriving);selection=[tail];}else if(typeof selection?.href==='string'&&guidedPage(ctx.bank,selection.href)){await io.navigate(selection.href);selection=[tail];}
   if(!Array.isArray(selection)||!selection.includes(tail)){const code=selection?.error==='document_changed'?'document_changed':ctx.bank==='Chase'&&['chase_account_button_timeout','chase_detail_timeout','chase_navigation_changed'].includes(selection?.error)?selection.error:'card_not_identified';failCard(ctx.cards.filter(c=>c.tail===tail).map(c=>c.id),code,ctx.bank==='Chase'&&!chaseReadingDetails?'offer':'card');tabUrl=await lookThenUrl(code==='document_changed'?{tries:2}:{tries:2,stopOn:SIGN_IN});continue;}
   currentIds=ctx.cards.filter(c=>c.tail===tail).map(c=>c.id);queue.clear();seen.clear();perCardPages=0;savedOffersRead=false;moreDetailsRead=false;chaseOffersRead=false;chaseBenefitsRead=false;return true;
  }
  return false;};
 // The next card, and for Chase the second pass (offers) once every card's details are read.
 const nextCard=async tabUrl=>{if(ctx.bank==='Chase'&&chaseReadingDetails&&!switchTails.length&&overviewUrl){chaseReadingDetails=false;switchTails=[...chaseAllTails];}return advanceCard(tabUrl);};
 // BOA's overview address is the recipe's page data (#1311).
 const boaHome=ctx.bank==='BOA'?boaOverviewUrl(PROVIDERS.BOA.page):null,onBoaOverview=href=>{const u=new URL(href);return !!boaHome&&u.pathname.replace(/\/$/,'')===new URL(boaHome).pathname.replace(/\/$/,'');};
 // The cards the bank's own overview lists, once per run.
 const listCards=async tabUrl=>{const url=new URL(tabUrl);
  if(!canSwitch||overviewUrl||!(ctx.bank==='Citi US'?/^\/US\/ag\/dashboard\/summary\/?$/.test(url.pathname):ctx.bank==='BOA'?onBoaOverview(url.href):ctx.bank==='HSBC HK'?/^(?:\/[a-z]{2}-[a-z]{2})?\/online\/dashboard\/?$/.test(url.pathname):ctx.bank==='Chase'?/^#\/dashboard\/overview(?:[/?]|$)/.test(url.hash):/^\/(?:dashboard|overview)\/?$/.test(url.pathname)))return;
  overviewUrl=tabUrl;const found=await navigate(['list',null]);
  // BOA's overview has no billing fields, so even a single card must open its detail page.
  switchTails=(found[0]?.result||[]).filter(t=>ctx.cards.some(c=>c.tail===t&&(['BOA','Citi US'].includes(ctx.bank)||ctx.bank==='Amex US'&&/^\/overview\/?$/.test(url.pathname)||!currentIds.includes(c.id))));if(ctx.bank==='Chase')chaseAllTails=[...switchTails];};
 // One reading of the page in the tab. Throws document_changed when that page was replaced meanwhile; nothing from it is kept.
 const captureOnce=async()=>{
  const tab=await chrome.tabs.get(ctx.tabId);startingUrl??=tab.url;if(!guidedPage(ctx.bank,tab.url))throw Error('navigation_changed');
  stage='capture';await chrome.scripting.executeScript({target:{tabId:ctx.tabId},files:['reader.js']});const read=await chrome.scripting.executeScript({target:{tabId:ctx.tabId},func:capturePage,args:[ctx.bank,ctx.cards,currentIds,PROVIDERS[ctx.bank].page||null]});
  if(read.length!==1||!read[0].documentId)throw Error('document_changed');const raw=read[0].result;
  // `shown`: the reader itself saw the page, so it is no sign-in page; only the card or its content had changed.
  if(raw?.error==='document_changed')throw Object.assign(Error('document_changed'),{shown:true});if(raw?.error)return {tab,raw};
  tab.url=raw.pageHref||tab.url;if(!guidedPage(ctx.bank,tab.url))throw Error('navigation_changed');
  await check();const capturedTab=await chrome.tabs.get(ctx.tabId),capturedDocument=await chrome.scripting.executeScript({target:{tabId:ctx.tabId,documentIds:[read[0].documentId]},func:()=>true});if(capturedTab.url!==tab.url||capturedDocument[0]?.documentId!==read[0].documentId)throw Error('document_changed');
  return {tab,raw,documentId:read[0].documentId};
 };
 // Only a page that changed is read again, in place: no reload and no click. A sign-in page, a refusal or any other error
 // is returned or thrown at once, and every attempt first checks that the run is still wanted and the tab is on the bank.
 let captureFrom=null;
 const captureSettled=async()=>{captureFrom=(await chrome.tabs.get(ctx.tabId)).url;const first=pageKey(ctx.bank,captureFrom);for(let attempt=0;;attempt++){
  try{const page=await captureOnce();if(attempt&&!page.raw?.error&&pageKey(ctx.bank,page.tab.url)!==first)throw Error('document_changed');return page;}catch(e){if(!documentReplaced(e))throw e;if(attempt>=MAX_REREADS||rereads>=MAX_RUN_REREADS)throw Object.assign(Error('document_changed'),{shown:e.shown});}
  rereads++;await check();await pause(1000*(attempt+1));await check();
 }};
 if(canSwitch)await chrome.scripting.executeScript({target:{tabId:ctx.tabId},func:navigator,args:['close',null,ctx.cards,PROVIDERS[ctx.bank].page||null]}).catch(()=>{});
 if(ctx.bank==='HSBC HK'){const first=ctx.cards.find(c=>c.bank==='HSBC HK');if(first)await chrome.scripting.executeScript({target:{tabId:ctx.tabId},func:hsbcCards,args:['select',first.tail,ctx.cards]}).catch(()=>{});}
 try{
  if(ctx.bank==='Citi US'){const initial=await chrome.tabs.get(ctx.tabId);if(!/^\/US\/ag\/dashboard\/summary\/?$/.test(new URL(initial.url).pathname)){await check();await io.navigate('https://online.citi.com/US/ag/dashboard/summary');}}
  if(ctx.bank==='BOA'){const initial=await chrome.tabs.get(ctx.tabId);if(boaHome&&!onBoaOverview(initial.url)){await check();await io.navigate(boaHome);}}
  if(ctx.bank==='Chase'){const initial=await chrome.tabs.get(ctx.tabId);if(!/^#\/dashboard\/overview(?:[/?]|$)/.test(new URL(initial.url).hash)){await check();await io.navigate(PROVIDERS.Chase.url);}}
  if(ctx.bank==='Amex HK'){const entry=await chrome.tabs.get(ctx.tabId);if(!/^\/(?:dashboard|overview)\/?$/.test(new URL(entry.url).pathname)){const home=await chrome.scripting.executeScript({target:{tabId:ctx.tabId},func:amexAccountHome});const href=home[0]?.result;if(typeof href==='string'&&guidedPage(ctx.bank,href)){await check();await io.navigate(href);}}}
  for(let n=0;n<40;n++){
   await check();await io.progress(n?'reading_next_page':'reading_all_data',summary('reading'));
   let captured;try{captured=await captureSettled();}catch(e){
    if(e.message!=='document_changed')throw e;
    // This page never held still. It is recorded for its card, and the remaining cards are still read (#1617).
    const now=await lookThenUrl({tries:e.shown?0:1});
    const known=currentIds.length===1;if(known)failCard(currentIds,'document_changed',pageKind(captureFrom));await listCards(now);
    if(n<39&&await nextCard(now))continue;
    if(!known)error='document_changed';break;
   }
   const {tab,raw,documentId}=captured;
   if(raw?.error){error=raw.error;break;}
   if(CARD_PAGE_BANKS.includes(ctx.bank)&&cardOrdinal&&currentIds.length===1)await keepStructure(documentId);
   coverage=collectCoverage(coverage,raw.coverage,ctx.cards);
   if(raw.aliases?.length===1){currentIds=raw.aliases.map(a=>a.cardId);opened.add(currentIds[0]);if(pageKind(tab.url)==='card'||ctx.bank==='Chase'&&/\/summary\//.test(tab.url))settleCard(currentIds[0]);const known=hints.get(currentIds[0])||new Set();for(const h of raw.hints||[])known.add(h);hints.set(currentIds[0],known);}
   for(const e of raw.empty||[])if(ctx.cards.some(c=>c.id===e.cardId)&&['offer','transaction'].includes(e.kind)&&!empty.some(x=>x.kind===e.kind&&x.cardId===e.cardId))empty.push(e);
   const url=new URL(tab.url),links=[];
   await listCards(tab.url);
   if(ctx.bank==='Amex HK'){const menu=await inPage(amexReadMenu);raw.links=[...(raw.links||[]),...(Array.isArray(menu[0]?.result)?menu[0].result:[])];}
   // BOA, SC HK and Citi billing is on the detail page already read; their rewards and statements links add nothing in scope.
   for(const link of ['BOA','SC HK','Citi US'].includes(ctx.bank)?[]:raw.links||[]){if(mvp&&!mvpLink(link)&&!(ctx.bank==='Amex US'&&/\/offers(?:\?|$)/.test(link.href)))continue;const href=readLink(link.label,link.href,tab.url);if(href&&(mvp||!/\/activity\/statements$/.test(new URL(href).pathname))&&guidedPage(ctx.bank,href)&&!links.some(l=>l.href===href))links.push({id:'L'+(links.length+1),label:link.label,href});if(links.length===12)break;}
   const snapshot={scope:mvp?'mvp':'full',bank:ctx.bank,region:PROVIDERS[ctx.bank].region,page:url.origin+url.pathname,aliases:raw.aliases,blocks:raw.blocks,links,capturedAt:raw.capturedAt};
   if(!snapshot.blocks?.length){error='no_financial_text';break;}
   seen.add(tab.url);await io.progress('understanding_page',summary('reading'));await check();
      if(mvp){const cardIdOf=alias=>(raw.aliases||[]).find(a=>a.id===alias)?.cardId;for(const n of raw.notCollected||[])noteOther(cardIdOf(n.cardId),n.programme);raw.observations=(raw.observations||[]).filter(i=>inScope(i,cardIdOf));}
   if(raw.observations?.length){for(let start=0;start<raw.observations.length;start+=80){const grounded=validateModel({items:raw.observations.slice(start,start+80),nextLinkId:null},snapshot);items=mergeRecords(items,grounded.items.map(i=>({...i,method:'rules'})));rejected+=grounded.rejected.length;for(const reason of grounded.rejected)rejectReasons[reason]=(rejectReasons[reason]||0)+1;await io.checkpoint(items,summary('reading'));}}

   pages++;perCardPages++;
   for(const l of links)if(!seen.has(l.href))queue.set(l.href,l);
   const priority=l=>/offer|優惠|优惠/i.test(l.label)?0:/transaction|activity|交易/i.test(l.label)?1:/rewards|points|積分|积分|獎賞|奖赏/i.test(l.label)?2:/benefit|福利/i.test(l.label)?3:4;
   let next=[...queue.values()].filter(l=>!seen.has(l.href)).sort((a,b)=>priority(a)-priority(b))[0];
   // Save this document's validated observations before any subsequent navigation.
   if((!mvp||ctx.bank==='Amex US')&&ctx.bank.startsWith('Amex ')&&url.pathname.startsWith('/offers')&&!savedOffersRead){savedOffersRead=true;const saved=await inPage(amexSavedOffers,[PROVIDERS[ctx.bank].page||null]);if(saved[0]?.result)continue;}
   if(ctx.bank==='HSBC HK'&&currentIds.length===1&&!moreDetailsRead){moreDetailsRead=true;const panel=await inPage(hsbcMoreDetails);if(panel[0]?.result)continue;}
   if(ctx.bank==='Chase'&&!chaseReadingDetails&&currentIds.length===1){const tail=ctx.cards.find(c=>c.id===currentIds[0])?.tail;if(!chaseOffersRead){chaseOffersRead=true;const action=await inPage(chaseOpenSection,['offers',tail,PROVIDERS.Chase.page||null]);if(action[0]?.result)continue;}if(!mvp&&!chaseBenefitsRead){chaseBenefitsRead=true;const action=await inPage(chaseOpenSection,['benefits',tail,PROVIDERS.Chase.page||null]);if(action[0]?.result)continue;}}
   if(perCardPages>=6)next=null;
   if(!next){if(n===39||!await nextCard(tab.url))break;continue;}
   if(n===39)break;
   await check();queue.delete(next.href);stage='navigate';try{await io.navigate(next.href);}catch(e){if(e.message!=='navigation_timeout')throw e;if(pageKind(next.href)!=='offer')error='navigation_timeout';if(await advanceCard(await lookThenUrl({stopOn:SIGN_IN})))continue;break;}await check();
  }
 }catch(e){error=e.message==='bank_stop'?e.code:['cancelled','navigation_changed','document_changed','navigation_timeout'].includes(e.message)?e.message:(e.name==='TimeoutError'?'parser_timeout':stage==='capture'?'page_read_failed':'parser_unavailable');}
 const failed=failures(rawSummary('not_found'));if(!error&&failed.length)error=failed[0].error;
 // The user is left on a sign-in page, not taken off it.
 if(startingUrl&&pages&&!SIGN_IN.includes(error)&&await io.current()){try{const current=await chrome.tabs.get(ctx.tabId);if(current.url!==startingUrl&&guidedPage(ctx.bank,current.url))await io.navigate(startingUrl);}catch{}}
 return {scope:mvp?'mvp':'full',items,sections:summary(error||'not_found'),pages,rejected,rejectReasons,error,cardErrors:failed};
}
