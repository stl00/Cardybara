// Viewing controls observed in Chase's own UI; never invokes Pay/Add/Activate.
// `page` is PROVIDERS.Chase.page, the recipe's page data (#1142): hosts, the dashboard path and overview route, the
// account button and heading selectors, and the names of the controls it clicks. These functions are serialized into
// the bank tab, so they cannot import it or share a helper; without it they do nothing.
export async function chaseCards(action,tail,cards=[],page=null){
 if(!Array.isArray(page?.hosts)||!Array.isArray(page.paths?.dashboard)||!Array.isArray(page.paths?.overviewRoute)||!Array.isArray(page.paths?.summaryRoute)||!page.selectors?.overview)return [];
 const onDashboard=()=>page.hosts.includes(location.hostname)&&page.paths.dashboard.includes(location.pathname),sel=page.selectors.overview;
 if(!onDashboard())return [];
 if(action==='close')return [];
 const overview=()=>page.paths.overviewRoute.some(r=>location.hash===r||location.hash.startsWith(r+'/')||location.hash.startsWith(r+'?')),registered=new Set(cards.filter(c=>c.bank==='Chase').map(c=>c.tail));
 const rows=()=>[...document.querySelectorAll(sel.accountButton)].map(e=>({e,tail:(e.innerText||e.textContent||'').match(/\(\.\.\.(\d{4})\)/)?.[1]})).filter(r=>registered.has(r.tail));
 if(action==='list')return overview()?[...new Set(rows().map(r=>r.tail))]:[];
 if(action!=='select'||!registered.has(tail))return [];
 const buttonDeadline=Date.now()+12000;let found=[];
 while(Date.now()<buttonDeadline){if(overview())found=rows().filter(r=>r.tail===tail&&r.e.getClientRects().length);if(found.length===1)break;await new Promise(r=>setTimeout(r,100));}
 if(found.length!==1)return {error:'chase_account_button_timeout'};
 // A status banner already on screen belongs to whatever was shown before this card.
 const before=[document];for(let i=0;i<before.length&&i<250;i++)for(const e of before[i].querySelectorAll('*'))if(e.shadowRoot)before.push(e.shadowRoot);
 globalThis.CardyChaseStaleNotices=new WeakSet(before.flatMap(r=>[...r.querySelectorAll(sel.paymentNotice)]));
 found[0].e.click();
 // Rendering a detail gets its own bounded budget after the bank handles its SPA click.
 const detailDeadline=Date.now()+25000;
 // A hash update does not mean the old card's financial body has been replaced.
 while(Date.now()<detailDeadline){
  if(!onDashboard())return {error:'chase_navigation_changed'};
  const roots=[document];for(let i=0;i<roots.length&&i<250;i++)for(const e of roots[i].querySelectorAll('*'))if(e.shadowRoot)roots.push(e.shadowRoot);
  const titles=roots.flatMap(r=>[...r.querySelectorAll(sel.heading)]).filter(e=>e.getClientRects().length).map(e=>(e.innerText||e.textContent||'').trim());
  if(page.paths.summaryRoute.some(r=>location.hash.includes(r))&&titles.some(t=>new RegExp('\\.\\.\\.'+tail+'(?![0-9])').test(t)))return [tail];
  await new Promise(r=>setTimeout(r,100));
 }
 return {error:'chase_detail_timeout'};
}
export async function chaseOpenSection(section,tail,page=null){
 if(!Array.isArray(page?.hosts)||!Array.isArray(page.paths?.dashboard)||!Array.isArray(page.paths?.summaryRoute)||!page.selectors?.overview||!page.labels?.clickTargets)return false;
 if(!page.hosts.includes(location.hostname)||!page.paths.dashboard.includes(location.pathname)||!/^\d{4}$/.test(tail||''))return false;
 const targets=page.labels.clickTargets,heading=page.selectors.overview.heading;
 const roots=()=>{const a=[document];for(let i=0;i<a.length&&i<250;i++)for(const e of a[i].querySelectorAll('*'))if(e.shadowRoot)a.push(e.shadowRoot);return a;},q=s=>roots().flatMap(r=>[...r.querySelectorAll(s)]),text=e=>(e.getAttribute('aria-label')||e.innerText||e.textContent||'').trim(),visible=e=>e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
 // The label followed by nothing or a non-word character, as /^Chase Offers\b/ matched before it became data.
 const startsWith=(t,label)=>t.startsWith(label)&&(t.length===label.length||!/[A-Za-z0-9_]/.test(t[label.length]));
 const until=async fn=>{const end=Date.now()+4000;while(Date.now()<end){const result=fn();if(result)return result;await new Promise(r=>setTimeout(r,100));}return null;};
 if(section==='offers'){
  if(!page.paths.summaryRoute.some(r=>location.hash.includes(r)))return false;
  const title=q(heading).map(text).join('\n');if(!new RegExp('\\.\\.\\.'+tail).test(title))return false;
  // Only the section link is ever clicked, never anything inside an offer row (#1123).
  const links=q('a,[role="link"]').filter(e=>visible(e)&&!e.closest?.('[aria-label]:is(button,[role="button"])')&&startsWith(text(e),targets.offersLink));if(!links.length)return false;links[0].click();return true;
 }
 if(section==='benefits'){
  const menu=q('button,[role="button"]').find(e=>visible(e)&&text(e)===targets.benefitsMenu);if(!menu)return false;
  if(menu.getAttribute('aria-expanded')!=='true')menu.click();const link=await until(()=>q('a,[role="link"]').find(e=>visible(e)&&text(e)===targets.benefitsLink));if(!link)return false;link.click();
  const choice=await until(()=>{const links=q('a,[role="link"]').filter(e=>visible(e)&&new RegExp('\\(\\.\\.\\.'+tail+'\\)$').test(text(e)));return links.length===1?links[0]:null;});if(!choice)return false;choice.click();return true;
 }
 return false;
}
