import {PROVIDERS} from './providers.js';

// Only masked account identities cross the page boundary. Never read input values.
// This function is serialized into the bank tab and must remain self-contained.
// `page` is PROVIDERS[bank].page, the recipe's page data (#1142); Chase's, Amex's and Citi's account selectors come from it.
export function discoverVisibleCards(bank,locales,page=null){
 const visible=e=>!!e?.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
 if([...document.querySelectorAll('input[type=password]')].some(visible))return {status:'needs_login',cards:[]};
 const lang=(document.documentElement.lang||'').replaceAll('_','-').split('-').filter(p=>p.length!==4).join('-').toLowerCase();
 // Shared Amex hosts require an exact regional locale before creating identities.
 if(bank.startsWith('Amex ')&&!locales.some(l=>l.toLowerCase()===lang))return {status:'ambiguous',cards:[]};
 // structural: generic account vocabulary, not product names. A card word settles only the weak words: a name may
 // contain "Banking" or "From", but no card word turns a debit card or a phone number into a credit card.
 const ACCOUNT_LINE=/(?:[•●*xX]{2,}\s*|\.{3}\s*|ending\s+(?:in\s+)?|尾號\s*|尾号\s*)\d{4,5}(?!\d)/i,A_CARD=/\bcard\b|\bvisa\b|\bmastercard\b|\bamerican express\b|信用卡/i;
 const NEVER_A_CARD=/\b(?:debit|mortgage|loan|line of credit|home equity|credit union)\b|按揭|貸款|贷款|扣賬|扣账/i,NOT_AN_ACCOUNT=/\b(?:sent|code|phone|mobile|email|e-mail|statement|payment|transfer|autopay|learn|more|date|period|number)\b|驗證碼|验证码|電話|电话|電郵|电邮|月結單|月结单|付款|轉賬|转账/i;
 const LIKELY_NOT_A_CARD=/\b(?:checking|savings?|deposit|brokerage|investment|ira|cd|money market|current account|integrated account|banking|we|you|your|from)\b|支票|儲蓄|储蓄|存款|定期|投資|投资|往來|往来|基金|綜合|综合/i;
 const skipped=new Set();
 const chase=bank==='Chase'?page?.selectors?.overview:null;
 if(bank==='Chase'&&(typeof chase?.cardGroup!=='string'||typeof chase.accountButton!=='string'))return {status:'no_data',cards:[]};
 const amex=bank.startsWith('Amex ')?page?.selectors?.accounts:null,deposit=amex?page.labels?.accountLabels?.depositTile:null;
 if(bank.startsWith('Amex ')&&(!amex||!deposit))return {status:'no_data',cards:[]};
 // Citi's details link selector, path and "Name-tail" separator are the recipe's page data (#1192); without them nothing is read.
 const citi=bank==='Citi US'?{link:page?.selectors?.accounts?.detailsLink,path:page?.paths?.accountDetails?.[0],sep:page?.labels?.cardLine?.tailSeparator}:null;
 if(citi&&!(typeof citi.link==='string'&&typeof citi.path==='string'&&typeof citi.sep==='string'))return {status:'no_data',cards:[]};
 // BOA's card group, its headings, the details link and the "Name - tail" separator are the recipe's page data (#1311).
 const boa=bank==='BOA'?{group:page?.selectors?.accounts?.group,heading:page?.selectors?.accounts?.groupHeading,titles:page?.labels?.cardGroup,path:page?.paths?.detailsLink?.[0],param:page?.labels?.detailsTarget?.param,value:page?.labels?.detailsTarget?.value,sep:page?.labels?.cardLine?.tailSeparator}:null;
 if(boa&&!(boa.titles&&['group','heading','path','param','value','sep'].every(k=>typeof boa[k]==='string')))return {status:'no_data',cards:[]};
 const esc=t=>String(t).replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),citiTail=citi?new RegExp(esc(citi.sep)+'\\s*(\\d{4,5})$'):null,citiSuffix=citi?new RegExp('\\s*'+esc(citi.sep)+'\\s*\\d{4,5}$'):null;
 const chaseGroup=!!chase&&!!document.querySelector?.(chase.cardGroup);
 const selectors=chase?(chaseGroup?chase.cardGroup+' '+chase.accountButton:chase.accountButton):amex?[amex.headings,amex.tileName,amex.rows].join(','):bank==='HSBC HK'?'#account-summary-name,.account-detail-row,[role="option"],h1,h2,h3':'h1,h2,h3,[role="row"],article,[data-account-type="credit-card"]';
 // SC HK's details page prints the full card number. Only its last four digits leave this function.
 if(bank==='SC HK'&&typeof location!=='undefined'&&/\/card_details\.htm$/.test(location.pathname)){const cell=label=>{for(const r of document.querySelectorAll('tr')){const c=[...r.cells],i=c.findIndex(x=>(x.innerText||'').trim()===label);if(i>=0&&c[i+1])return (c[i+1].innerText||'').trim();}return '';};const digits=(cell('Card Number:').match(/\d(?:[\d\s.\u2013-]*\d){7,}/)?.[0]||'').replace(/\D/g,''),name=cell('Card Type:').replace(/^Credit Card Account\s+/i,'').replace(/\d/g,'').trim().slice(0,100);return digits.length>=12?{status:'found',cards:[{tail:digits.slice(-4),name}]}:{status:'no_data',cards:[]};}
 // Citi lists each card's account details link as "Name-tail". Other accounts link elsewhere.
 // Citi cuts long product names to about ten characters and "...". If the link, or something inside it, carries the
 // full name (title, aria-label, image alt) that starts with the same words, use it. Otherwise the cut text stays.
 const fullCitiName=(a,shown)=>{
  if(!/(?:\.{3}|\u2026)$/.test(shown))return shown;
  const norm=v=>String(v||'').replace(/[®™℠]/g,'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,''),prefix=norm(shown.replace(/(?:\.{3}|\u2026)$/,''));
  if(!prefix)return shown;
  const sources=[a,...(a.querySelectorAll?[...a.querySelectorAll('[title],[aria-label],img[alt]')]:[])].flatMap(e=>[e.getAttribute?.('title'),e.getAttribute?.('aria-label'),e.tagName==='IMG'?e.getAttribute?.('alt'):'']);
  const full=sources.map(v=>String(v||'').replace(citiSuffix,'').replace(/\s+/g,' ').trim()).find(v=>v&&!/(?:\.{3}|\u2026)$/.test(v)&&v.length<=100&&!/\d{4}/.test(v)&&norm(v).startsWith(prefix)&&norm(v).length>prefix.length);
  return full||shown;
 };
 const citiLinks=citi?[...document.querySelectorAll(citi.link)].filter(a=>new RegExp(esc(citi.path)+'(?:\\?|$)').test(a.href||'')):[];
 if(citiLinks.length){const cards=citiLinks.flatMap(a=>{const text=(a.innerText||a.textContent||'').trim(),tail=text.match(citiTail)?.[1];return tail&&text.length<=120&&!NEVER_A_CARD.test(text)&&!/(?:\d[ -]?){9,}/.test(text)?[{tail,name:fullCitiName(a,text.replace(citiSuffix,'')).slice(0,100)}]:[];});return {status:cards.length?'found':'no_data',cards};}
 // BOA lists cards as links under the group headed "Credit cards", separate from deposit accounts.
 const boaGroup=boa?[...document.querySelectorAll(boa.group)].find(g=>Object.values(boa.titles).some(t=>t.toLowerCase()===(g.querySelector?.(boa.heading)?.innerText||'').trim().toLowerCase())):null;
 if(boaGroup){const boaTail=new RegExp('\\s'+esc(boa.sep)+'\\s(\\d{4,5})$'),boaLink=new RegExp(esc(boa.path)+'\\?(?:.*&)?'+esc(boa.param)+'='+esc(boa.value)+'(?:&|$)'),cards=[...boaGroup.querySelectorAll('a')].filter(a=>visible(a)&&boaLink.test(a.href||'')).flatMap(a=>{const text=(a.innerText||'').trim(),tail=text.match(boaTail)?.[1];return tail&&text.length<=120&&!/(?:\d[ -]?){9,}/.test(text)?[{tail,name:text.replace(boaTail,'').slice(0,100)}]:[];});return {status:cards.length?'found':'no_data',cards};}
 // HSBC lists every account as a row and prints a card's full number, so the number's shape separates cards from deposit accounts. Only its last four digits leave this function.
 if(bank==='HSBC HK'){
  const FULL=/(?<!\d)\d{4}[- ]\d{4}[- ]\d{4}[- ](\d{4})(?!\d)/,rows=[...document.querySelectorAll('[id^="account-container-"],button[id^="dropdown-item-"]')].filter(visible);let left=0;
  const listed=rows.flatMap(row=>{const text=(row.innerText||'').trim(),tail=text.match(FULL)?.[1];if(!tail)return [];const name=text.split('\n').map(s=>s.trim()).find(s=>s&&!FULL.test(s)&&!/(?:\d[ -]?){9,}/.test(s)&&!/^(?:HKD|CNY|USD|HK\$|US\$|\$)?\s*[-−]?[\d,]+(?:\.\d+)?\s*(?:HKD|CNY|USD)?$/.test(s)&&!/\d{1,4}[\/年-]\d{1,2}[\/月-]\d{1,4}/.test(s))||'',currency=text.match(/\b(HKD|CNY|USD)\b/)?.[1];if(NEVER_A_CARD.test(name)||!['HKD','CNY'].includes(currency)){left++;return [];}return [{tail,name:name.slice(0,100),currency}];});
  if(listed.length)return {status:'found',cards:listed,...(left?{skipped:left}:{})};
  // A selected card shows no list; report that card only.
  const title=[...document.querySelectorAll('[id="account-summary-name"]')].find(visible),number=[...document.querySelectorAll('[id="account-number-value"]')].find(visible),tail=(number?.innerText||'').match(FULL)?.[1];
  if(title&&tail&&!NEVER_A_CARD.test(title.innerText||''))return {status:'found',cards:[{tail,name:(title.innerText||'').replace(/\d/g,'').trim().slice(0,100),currency:/人民幣|人民币|\bRMB\b|\bCNY\b/i.test(title.innerText||'')?'CNY':'HKD'}]};
 }
 const roots=[document];for(let i=0;i<roots.length&&i<100;i++)for(const e of roots[i].querySelectorAll('*'))if(e.shadowRoot)roots.push(e.shadowRoot);
 const cards=[];
 for(const el of roots.flatMap(r=>[...r.querySelectorAll(selectors)]).filter(visible)){
  const text=(el.innerText||'').trim();if(!text||text.length>700)continue;
  // Reject full account/card numbers before producing any text outside the tab.
  if(/(?:\d[ -]?){9,}/.test(text))continue;
  const matches=[...text.matchAll(/(?:[•●*xX]{2,}\s*|\.{3}\s*|ending\s+(?:in\s+)?|尾號\s*|尾号\s*)(\d{4,5})(?!\d)/gi)];
  if(matches.length!==1)continue;
  // Product names are data. Outside a bank's card group, the account's name line and masked line decide; other words in the row do not.
  if(!chaseGroup&&!bank.startsWith('Amex ')){
   const rows=text.split('\n').map(s=>s.trim()).filter(Boolean),own=rows.find(s=>ACCOUNT_LINE.test(s))||'',identity=[rows[0],own].join('\n');
   if(!own||own.length>90||NEVER_A_CARD.test(identity)||NOT_AN_ACCOUNT.test(own)||(LIKELY_NOT_A_CARD.test(identity)&&!A_CARD.test(identity))){skipped.add(text);continue;}
  }
  // Amex lists deposit accounts beside its cards, in a tile that says Available Balance or under a deposit name.
  if(bank.startsWith('Amex ')&&((el.closest?.(amex.tileRoot)?.innerText||'').split('\n').some(l=>l.toLowerCase()===deposit.toLowerCase())||/\b(?:savings?|checking|deposit|money market)\b/i.test(text.split('\n')[0])&&!A_CARD.test(text.split('\n')[0]))){skipped.add(matches[0][1]);continue;}
  const name=text.split('\n').map(s=>s.trim()).find(s=>s&&!/(?:\d[ -]?){9,}/.test(s))||'';
  cards.push({tail:matches[0][1],name:(bank.startsWith('Amex ')?name.replace(/\s*[•●*]{2,}\s*\d{4,5}$/,'')||name:name).slice(0,100)});
 }
 return {status:cards.length?'found':'no_data',cards,...(skipped.size?{skipped:skipped.size}:{})};
}

// The same digit rule as src/sameCard.js `sameDigits` (the connector package has no src/, so the rule is restated and a
// test holds the two together): equal digits, or four digits against the last four of five.
export const sameDigits=(a,b)=>typeof a==='string'&&typeof b==='string'&&!!a&&!!b
 &&(a===b||(a.length!==b.length&&Math.min(a.length,b.length)===4&&Math.max(a.length,b.length)===5&&a.slice(-4)===b.slice(-4)));
export function normalizeDiscoveredCards(bank,rows){
 // One card may be listed several times on a page (heading, tile, switcher): the bound counts distinct cards.
 const p=PROVIDERS[bank];if(!p||!Array.isArray(rows)||rows.length>400)throw Error('invalid_discovery');
 const result=new Map();
 for(const row of rows){
  if(!row||Object.keys(row).some(k=>!['tail','name','currency'].includes(k))||(row.currency!==undefined&&!(p.cardCurrencies||[p.currency]).includes(row.currency))||typeof row.tail!=='string'||!/^\d{4,5}$/.test(row.tail)||typeof row.name!=='string'||row.name.length>100||/[<>\u0000-\u001f]/.test(row.name)||/(?:\d[ -]?){9,}/.test(row.name))continue;
  const id=`discovered-${bank.toLowerCase().replaceAll(' ','-')}-${row.tail}`;
  // A repeat without a name keeps the name read from an earlier row.
  if(!row.name&&result.has(row.tail))continue;
  result.set(row.tail,{id,bank,region:p.region,currency:row.currency||p.currency,tail:row.tail,name:row.name||`${p.issuer} •••• ${row.tail}`,identitySource:'bank-page'});
 }
 if(result.size>40)throw Error('invalid_discovery');
 return [...result.values()];
}
