// Shared by the dev build and the beta problem report (problem-structure.js). Injected into a bank tab to describe its structure so an unseen page can be fixed, without
// real values. Fails closed: any word outside this generic vocabulary is replaced, so names, products
// and tails cannot pass through. Input values are never read. Must stay self-contained for injection.
export function redactStructureText(text,identifier=false){
 const words=new Set('a about account accounts activity amount amounts and annual approved apr autopay automatic available back balance balances benefits billed by card cards charges closing credit current cycle date days debit details do does don\'t due earned end ending for from have in interest last limit made make manage minimum miles month new next no not now of offers on off outstanding overview paid past pay payment payments pending period points previous program recent redeem remaining rewards right scheduled sign statement statements summary the this to total transactions unpaid view you your hk ca us cn hkd usd cad cny rmb cr dr status is required at time set up enrolled'.split(' '));
 // Month names (#789): not identifying once digits are masked, and needed to tell a date line from a name.
 for(const m of 'january february march april may june july august september october november december'.split(' ')){words.add(m);words.add(m.slice(0,3));}
 words.add('sept');
 const phrases=['現時結欠','现时结欠','目前結欠','目前结欠','月結單結欠','月结单结欠','賬單結欠','账单结欠','總結欠','总结欠','最低還款額','最低还款额','最低還款','最低还款','最低付款額','可用信貸額','可用信贷额','可用額度','可用额度','信用額度','信用额度','還款到期日','还款到期日','繳款到期日','缴款到期日','到期日','積分','积分','獎賞','奖赏','里數','里数','回贈','回赠','暫時毋須付款','暂时毋须付款','自動轉賬','自动转账','信用卡','賬戶','账户','交易','結單','结单','尾號','尾号'];
 // Ids, paths and hashes: only words from the vocabulary or generic page structure stay.
 if(identifier){const page=new Set('accounts name link button data item id list row label value container section title header group main nav menu web auth dashboard home tab panel content'.split(' '));return String(text||'').slice(0,160).split(/([^\p{L}\p{N}]+)/u).map(part=>{if(!/[\p{L}\p{N}]/u.test(part))return part;const pieces=part.split(/(?<=[a-z])(?=[A-Z])/);return pieces.every(w=>/^[A-Za-z]+$/.test(w)&&(words.has(w.toLowerCase())||page.has(w.toLowerCase())))?part:'#';}).join('');}
 const out=String(text).replace(/\s+/g,' ').trim().slice(0,120);
 if(!out)return '';
 return out.split(' ').map(token=>{
  if(/\p{N}/u.test(token))return token.replace(/\p{N}/gu,'#').replace(/\p{L}+/gu,m=>/^(?:hk|ca|us|cn|hkd|usd|cad|cny|rmb|cr|dr)$/i.test(m)?m:'[x]');
  const bare=token.replace(/^[^\p{L}]+|[^\p{L}'’]+$/gu,'');
  if(!bare)return token;
  if(words.has(bare.toLowerCase().replace('’',"'")))return token;
  if(/[㐀-鿿]/.test(bare)){let rest=bare,kept='';for(const p of phrases)if(rest.includes(p)){kept=rest.split(p).map(x=>x?'[字]':'').join(p);rest='';break;}return rest?'[字]':kept;}
  return '[word]';
 }).join(' ');
}
export function structureReport(redact){
 const visible=e=>e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
 const maskId=v=>redact(v,true).slice(0,80);
 const roots=[document];for(let i=0;i<roots.length&&i<250;i++)for(const e of roots[i].querySelectorAll('*'))if(e.shadowRoot)roots.push(e.shadowRoot);
 const rows=[];
 for(const [depthRoot,root]of roots.entries())for(const e of root.querySelectorAll('*')){
  if(rows.length>=1500)break;if(['SCRIPT','STYLE','NOSCRIPT','TEMPLATE','SVG','PATH'].includes(e.tagName.toUpperCase())||!visible(e))continue;
  if(['INPUT','TEXTAREA','SELECT'].includes(e.tagName)){rows.push({tag:e.tagName.toLowerCase(),type:e.type||'',id:maskId(e.id)});continue;}
  const own=[...e.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent).join(' ').trim(),aria=e.getAttribute('aria-label')||'',role=e.getAttribute('role')||'';
  if(!own&&!aria&&!e.id&&!role)continue;
  rows.push({tag:e.tagName.toLowerCase(),...(/^[a-z]{2,15}$/.test(role)?{role}:{}),...(e.id?{id:maskId(e.id)}:{}),...(aria?{aria:redact(aria)}:{}),...(own?{text:redact(own)}:{}),...(depthRoot?{shadow:true}:{})});
 }
 return {schema:1,host:location.hostname,path:redact(location.pathname,true),hashShape:redact(location.hash.replace(/\?.*$/,''),true).slice(0,80),lang:document.documentElement.lang||'',title:redact(document.title),rows};
}
// The report as one injectable function: no eval, so a strict page CSP does not block it.
export const injectableStructureReport={toString:()=>'()=>('+structureReport+')('+redactStructureText+')'};
