// Exact, read-only account selector observed on the Amex dashboard.
// Never accepts model-generated selectors or clicks financial action controls.
// The selectors and labels are the recipe's page data (PROVIDERS[bank].page, #1175); without it nothing is read or
// clicked. The pages these functions act on stay in code.
export async function amexCards(action,tail,cards=[],page=null){
 const sel=page?.selectors?.accounts,words=page?.labels?.accountLabels;if(!sel||!words)return [];
 if(location.hostname!=='global.americanexpress.com'||!/^\/(?:dashboard|overview|rewards(?:\/summary)?|offers(?:\/(?:eligible|enrolled|redeemed))?)\/?$/.test(location.pathname))return [];
 const visible=e=>e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
 // The US overview lists each account as a tile instead of a menu. A deposit account's tile says Available Balance.
 if(/^\/overview\/?$/.test(location.pathname)&&(document.documentElement.lang||'').toLowerCase()==='en-us'){
  const deposit=e=>(e.innerText||'').split('\n').some(l=>l.toLowerCase()===words.depositTile.toLowerCase());
  const tilesNow=()=>[...document.querySelectorAll(sel.tileName)].filter(visible).map(e=>e.closest(sel.tileRoot)).filter(e=>e&&!deposit(e));
  const end=Date.now()+4000;let tiles=tilesNow();while(!tiles.length&&action!=='close'&&Date.now()<end){await new Promise(r=>setTimeout(r,150));tiles=tilesNow();}
  if(tiles.length||action==='close'){
   const tailOf=e=>(e.innerText||'').match(/[•*]{2,}\s*(\d{4,5})(?!\d)/)?.[1];
   if(action==='list')return tiles.map(tailOf).filter(Boolean);
   if(action==='select'){const target=tiles.filter(e=>tailOf(e)===tail);if(target.length===1){target[0].click();return [tail];}}
   return [];
  }
 }
 const toggle=[...document.querySelectorAll(sel.toggle)].find(visible);if(!toggle)return [];
 let existing=[...document.querySelectorAll(sel.rows)].filter(visible);
 if(action!=='close'&&!existing.length)toggle.click();
 const until=Date.now()+3000;let rows=[];
 while(Date.now()<until){rows=[...document.querySelectorAll(sel.rows)].filter(visible);if(rows.length||action==='close')break;await new Promise(r=>setTimeout(r,150));}
 const tails=rows.map(e=>(e.innerText||'').match(/[•*]{2,}\s*(\d{4,5})(?!\d)/)?.[1]).filter(Boolean);
 const close=()=>{if(toggle.getAttribute('role')==='combobox'&&toggle.getAttribute('aria-expanded')==='true'){toggle.click();return;}const e=[...document.querySelectorAll('button')].find(e=>visible(e)&&[words.close,words.closeHant,words.closeHans].some(w=>w.toLowerCase()===(e.getAttribute('aria-label')||e.innerText).trim().toLowerCase()));e?.click();};
 if(action==='close'){if(rows.length)close();return [];}
 if(action==='list'){close();return tails;}
 if(action==='discover'){
  const cards=rows.flatMap(e=>{const text=(e.innerText||'').trim();if(text.length>700||/(?:\d[ -]?){9,}/.test(text))return [];const tail=text.match(/[•*]{2,}\s*(\d{4,5})(?!\d)/)?.[1];const name=text.split('\n').map(s=>s.trim()).find(Boolean)||'';return tail?[{tail,name:name.slice(0,100)}]:[];});close();return cards;
 }
 if(action==='select'&&/^\d{4,5}$/.test(tail||'')){
  const matches=rows.filter(e=>new RegExp('[•*]{2,}\\s*'+tail+'(?!\\d)').test(e.innerText||''));
  if(matches.length===1){matches[0].click();return [tail];}
 }
 close();return [];
}
export function amexSavedOffers(page=null){
 const tabs=page?.labels?.offerTabs;if(!tabs)return false;
 if(location.hostname!=='global.americanexpress.com'||!/^\/offers(?:\/|$)/.test(location.pathname))return false;
 const text=e=>(e.innerText||e.getAttribute('aria-label')||(e.id?document.querySelector('label[for="'+CSS.escape(e.id)+'"]')?.innerText:'')||'').trim();
 const tab=[...document.querySelectorAll('[role=radio],input[type=radio],[role=tab]')].find(e=>{const shown=text(e).replace(/\s*\(\d+\)$/,'').toLowerCase();return [tabs.saved,tabs.added,tabs.registered].some(t=>t.toLowerCase()===shown);});
 // Only the view switch is ever clicked, never anything inside an offer row (#1122).
 if(!tab||tab.closest('[aria-label="'+(page.labels.offerLabels?.info||'offer info')+'"]')||tab.getAttribute('aria-checked')==='true'||tab.getAttribute('aria-selected')==='true'||tab.checked||!tab.getClientRects().length)return false;
 tab.click();return true;
}
// Opens the observed HK account-view menu solely to discover its viewing URLs.
export function amexReadMenu(){
 if(location.hostname!=='global.americanexpress.com'||!/^\/(?:dashboard|overview|rewards|offers|activity|card-benefits)(?:\/|$)/.test(location.pathname))return [];
 const visible=e=>e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
 const toggle=[...document.querySelectorAll('button')].find(e=>visible(e)&&e.innerText.trim()==='賬戶概況');if(!toggle)return [];
 const opened=toggle.getAttribute('aria-expanded')!=='true';if(opened)toggle.click();
 const links=[...document.querySelectorAll('main a[href]')].filter(visible).flatMap(a=>{const label=a.innerText.trim();try{const u=new URL(a.href,location.href);return u.origin===location.origin&&((label==='禮品換領'&&u.pathname==='/rewards')||(label==='賬項'&&u.pathname==='/activity'))?[{label,href:u.href}]:[];}catch{return [];}});
 if(opened)toggle.click();return links;
}
// HK read subpages may retain a previous account_key. Switch cards from the bank's own home URL.
export function amexAccountHome(){
 if(location.hostname!=='global.americanexpress.com')return null;
 const link=[...document.querySelectorAll('a[href]')].find(a=>a.getClientRects().length&&a.innerText.trim()==='首頁');
 try{const u=new URL(link?.href);return u.origin===location.origin&&/^\/(?:dashboard|overview)\/?$/.test(u.pathname)?u.href:null;}catch{return null;}
}
// Use the bank's own SPA link when it is visibly present instead of forcing a full reload.
export function amexClickReadLink(href){
 if(location.hostname!=='global.americanexpress.com')return false;
 const canonical=value=>{try{const u=new URL(value,location.href);for(const k of ['inav','linknav'])u.searchParams.delete(k);return u.href;}catch{return null;}};
 const target=new URL(href);if(target.origin!==location.origin||!/^\/(?:dashboard|overview|rewards(?:\/summary)?|activity(?:\/(?:recent|transactions|statement|statements))?)\/?$/.test(target.pathname)||target.hash)return false;
 const links=[...document.querySelectorAll('main a[href]')].filter(a=>a.getClientRects().length&&getComputedStyle(a).visibility!=='hidden'&&canonical(a.href)===canonical(href));
 if(!links.length)return false;links[0].click();return true;
}

// BOA's accounts overview, from the recipe's page data (#1311). The host stays in code, and so does the refusal of a money
// or settings path, so no recipe can open one. Null without page data.
export function boaOverviewUrl(page){
 const path=page?.paths?.overviewRoute?.[0];
 return typeof path==='string'&&path.startsWith('/')&&!/pay|transfer|bill|zelle|wire|enroll|setting|profile|log.?o(?:ut|ff)|sign.?o(?:ut|ff)/i.test(path)?'https://secure.bankofamerica.com'+path.replace(/\/$/,'')+'/':null;
}
// BOA accounts overview: card links sit in the group headed "Credit cards". Only the account details target is ever returned.
// The route, group, headings, "Name - tail" separator and details link are the recipe's page data (#1311); without them nothing is read.
export async function boaCards(action,tail,cards=[],page=null){
 const overview=page?.paths?.overviewRoute?.[0],details=page?.paths?.detailsLink?.[0],group=page?.selectors?.accounts?.group,heading=page?.selectors?.accounts?.groupHeading,titles=page?.labels?.cardGroup,sep=page?.labels?.cardLine?.tailSeparator,link=page?.labels?.detailsTarget;
 if(!titles||![overview,details,group,heading,sep,link?.param,link?.value].every(v=>typeof v==='string'))return [];
 if(/pay|transfer|bill|zelle|wire|enroll|setting|profile|log.?o(?:ut|ff)|sign.?o(?:ut|ff)/i.test(details+' '+link.value))return [];
 const trim=p=>p.replace(/\/$/,''),esc=t=>String(t).replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),tailOf=new RegExp('\\s'+esc(sep)+'\\s(\\d{4,5})$'),names=Object.values(titles).map(t=>String(t).toLowerCase());
 if(location.hostname!=='secure.bankofamerica.com'||trim(location.pathname)!==trim(overview))return [];
 if(action==='close')return [];
 const rowsNow=()=>{const box=[...document.querySelectorAll(group)].find(g=>names.includes((g.querySelector(heading)?.innerText||'').trim().toLowerCase()));return box?[...box.querySelectorAll('a[href]')].filter(a=>{const u=new URL(a.href,location.href);return u.origin===location.origin&&u.pathname===details&&u.searchParams.get(link.param)===link.value;}).map(a=>({a,tail:(a.innerText||'').trim().match(tailOf)?.[1]})).filter(r=>r.tail):[];};
 // The overview renders after the document loads.
 const end=Date.now()+12000;let rows=rowsNow();while(!rows.length&&Date.now()<end){await new Promise(r=>setTimeout(r,200));rows=rowsNow();}
 if(action==='list')return [...new Set(rows.map(r=>r.tail))];
 if(action==='select'){const found=rows.filter(r=>r.tail===tail);return found.length===1?{href:found[0].a.href,tail}:[];}
 return [];
}

// Citi summary: each card has an account details link named "Name-tail". Other accounts link elsewhere, and only this target is returned.
// The host, routes and "Name-tail" separator are the recipe's page data (#1192); without them nothing is read or clicked.
export async function citiCards(action,tail,cards=[],page=null){
 const host=page?.labels?.dashboardHost?.host,summary=page?.paths?.summaryRoute?.[0],card=page?.paths?.cardRoute?.[0],details=page?.paths?.accountDetails?.[0],sep=page?.labels?.cardLine?.tailSeparator;
 if(![host,summary,card,details,sep].every(v=>typeof v==='string'))return [];
 const esc=t=>String(t).replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),tailOf=new RegExp(esc(sep)+'\\s*(\\d{4,5})$');
 if(location.hostname!==host||!new RegExp('^'+esc(summary)+'/?$').test(location.pathname))return [];
 if(action==='close')return [];
 const rowsNow=()=>[...document.querySelectorAll('a[href]')].filter(a=>{const u=new URL(a.href,location.href);return u.origin===location.origin&&u.pathname===details;}).map(a=>({a,tail:(a.innerText||a.textContent||'').trim().match(tailOf)?.[1]})).filter(r=>r.tail);
 const end=Date.now()+12000;let rows=rowsNow();while(!rows.length&&Date.now()<end){await new Promise(r=>setTimeout(r,200));rows=rowsNow();}
 if(action==='list')return [...new Set(rows.map(r=>r.tail))];
 // This link only works when clicked in the page. The click starts a full navigation, which would cut off this script's reply, so it runs just after.
 if(action==='select'){const hrefs=new Set(rows.filter(r=>r.tail===tail).map(r=>r.a.href));if(hrefs.size!==1)return [];const link=rows.find(r=>r.tail===tail).a;setTimeout(()=>link.click(),150);return {arriving:'https://'+host+card,tail};}
 return [];
}
