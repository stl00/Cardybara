// Isolated-world DOM reader. Never reads form values, network responses or cookies.
(()=>{
 const labels={statementClosing:/^(?:月結單結欠|月结单结欠|賬單結欠|账单结欠|statement balance|statement closing balance)$/i,creditLimit:/^(?:approved credit limit|total credit line|credit limit|信用限額|信用額度|信用额度)$/i,balance:/^(current balance|outstanding balance|total balance|balance outstanding|總結欠|总欠款|总计结欠|總計結欠|目前結欠|現時結欠|目前結餘|結欠|結餘|現時結餘|当前余额|目前结欠|现时结欠|目前结余|结欠|结余|solde actuel)$/i,available:/^(total credit available|available credit|available credit limit|available credit amount|可用信貸額|可用信貸額度|可用信用額|可用信用額度|可用信用限額|可用信用限额|可用額度|可用额度|可用信贷额|可用信贷额度|crédit disponible)$/i,statement:/^(billed balance|statement balance|remaining statement balance|last statement balance|statement closing balance|賬單結欠|帳單結欠|月結單結欠|月結單結餘|結單結欠|结单结欠|月结单结欠|solde du relevé)$/i,minimum:/^(total min payment due|total minimum payment due|minimum payment due|minimum payment|minimum amount due|minimum due|最低還款|最低还款|最低還款額|最低還款金額|最低付款額|最低付款金額|最低还款额|最低还款金额|paiement minimum)$/i};
 const currencyToken=/^(?:HK\$|CA\$|US\$|\$|£|HKD|CAD|USD|GBP|CNY|RMB|CN¥)$/i;
 // A rewards label by its shape, used only to report a programme this version does not collect.
 // structural: the unit words are generic vocabulary, and a verb-led phrase is an action, not a balance.
 function rewardLabel(line){const t=String(line||'').trim();return t.length>=2&&t.length<=60&&!/\d/.test(t)&&/\b(?:points?|miles?|rewards?|cash ?back)\b|\S(?:Miles|Points)\b|積分|积分|獎賞|奖赏|里數|里数|哩|萬里|万里|回贈|回赠/.test(t.replace(/\b(points?|miles?|rewards?|cash ?back)\b/gi,m=>m.toLowerCase()))&&!/^(?:points?|miles?|rewards?|cash ?back)$/i.test(t)&&!/^(?:redeem|use|earn|view|see|explore|learn|go to|transfer|shop|book|pay|manage|how|about)\b/i.test(t)&&!/\b(?:earned|earning|bonus|expir\w*|redeemed|multiplier|activity|pending|per|lifetime|this (?:month|year)|offers?)\b/i.test(t)&&!/^(?:兌換|兑换|查看|了解)|已賺取|已赚取|即將到期|即将到期/.test(t);}
 // Another programme must have a name of its own. "Available Points" or 積分結餘 names none, and could be the required one.
 function namesAProgramme(label){return /[\p{L}]{2}/u.test(label.replace(/\b(?:available|total|current|your|my|the|account|balance|points?|miles?|rewards?|cash ?back|program(?:me)?)\b/gi,'').replace(/可用|總|总|現有|现有|我的|賬戶|账户|結餘|结余|餘額|余额|積分|积分|獎賞|奖赏|里數|里数|回贈|回赠|計劃|计划/g,'').trim());}
 function otherRewardLabels(lines,isRequired){const seen=new Set();for(let i=0;i<lines.length-1;i++)if(rewardLabel(lines[i])&&namesAProgramme(lines[i])&&/^\d[\d,]*$/.test(lines[i+1])&&!isRequired(lines[i]))seen.add(lines[i]);return [...seen];}
 // A Chase co-brand programme is named by its label's shape, "<name> points|miles", never from a list of programmes.
 // structural: exactly one distinct candidate names it; none or several leave it unnamed. Ultimate Rewards has its own row.
 function chasePartnerLabel(labels){const found=new Map();for(const raw of labels||[]){const t=String(raw||'').replace(/\s+/g,' ').trim(),same=t.replace(/[®™]/g,'').replace(/\s+/g,' ').trim().toLowerCase();if(/\b(?:points|miles)$/i.test(t)&&rewardLabel(t)&&namesAProgramme(t)&&!/\bultimate\s*rewards?\b/i.test(t)&&!/^(?:buy|get|gift|share|combine|donate|convert|move|add)\b/i.test(t)&&!found.has(same))found.set(same,t);}return found.size===1?[...found.values()][0]:null;}
 const esc=t=>String(t).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
 function labelText(value){return value.normalize('NFKC').replace(/[\u200b-\u200d\ufeff]/g,'').replace(/[:：]\s*$/,'').replace(/\s*[（(](?:HKD|USD|CAD|港元|港幣|港币)[）)]\s*$/i,'').trim();}
 function resolveLocale(lang,locales){
  const normalized=(lang||'').replaceAll('_','-').toLowerCase();
  return locales.find(l=>l.toLowerCase()===normalized)||locales.find(l=>l.split('-')[0].toLowerCase()===normalized.split('-')[0])||null;
 }
 function followingMoney(lines,index,currency,locale){
  let first=lines[index];
  // Amex renders its accessible tooltip label as a visible text line between
  // a financial field label and value. Skip exactly that known helper row.
  if(/^More info on [a-z_]+$/i.test(first||'')){index++;first=lines[index];}
  if(!first)return null;
  // Adjacent currency and number spans often become separate visible lines.
  if(currencyToken.test(first)&&lines[index+1]){const integer=lines[index+1];const cents=lines[index+2]||'';if(/^[\d, ]+$/.test(integer)&&/^\.\d{2}(?:\s*(?:CR|DR))?$/i.test(cents))return money(first+' '+integer+cents,currency,locale);return money(first+' '+integer,currency,locale);}
  if(currencyToken.test(lines[index+1]||''))return money(first+' '+lines[index+1],currency,locale);
  if(/\d$/.test(first)&&/^\.\d{2}(?:\s*(?:CR|DR))?$/i.test(lines[index+1]||''))return money(first+lines[index+1],currency,locale);
  return money(first,currency,locale);
 }
 function money(text,currency,locale){
  let s=text.normalize('NFKC').trim().replace(/[\u00a0\u202f\u200b-\u200d\ufeff]/g,' '),explicit=s.match(/HK\$|CA\$|US\$|£|HKD|CAD|USD|GBP|CNY|RMB|CN¥/i)?.[0]?.toUpperCase();
  const currencies={'HK$':'HKD','CA$':'CAD','US$':'USD','£':'GBP','HKD':'HKD','CAD':'CAD','USD':'USD','GBP':'GBP','CNY':'CNY','RMB':'CNY','CN¥':'CNY'};
  if(explicit&&currencies[explicit]!==currency)return null;
  // A bare dollar sign is not pounds: a card in GBP never takes an amount printed with one, and a pound sign never fits another currency.
  if(currency==='GBP'&&/\$/.test(s))return null;
  const credit=/\bCR$/i.test(s);s=s.replace(/(?:HK|CA|US)?\$|£|HKD|CAD|USD|GBP|CNY|RMB|CN¥|\bCR\b|\bDR\b/gi,'').trim();const negative=credit||/^[-−(]/.test(s);s=s.replace(/^[-−(]\s*/,'').replace(/\)\s*$/,'').replace(/(?<=\d)\s+(?=\.\d{2}$)/,'');
  if(locale==='fr-CA'){if(!/^(?:\d{1,3}(?: \d{3})+|\d+),\d{2}$/.test(s))return null;s=s.replaceAll(' ','').replace(',','.');}
  else{if(!/^(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2}$/.test(s))return null;s=s.replaceAll(',','');}
  const n=Number(s);return Number.isFinite(n)&&n<=1e9?(negative?-n:n):null;
 }
 function parseAccount(text,bank,card,locale,capturedAt,maxLength=16000,labelOverride=null){
  if(text.length>maxLength)return null;
  const lines=text.replace(/[\u00a0\u202f]/g,' ').split('\n').map(x=>x.trim()).filter(Boolean),fields={};
  if(!new RegExp(`(?:^|[^0-9])${card.tail}(?:[^0-9]|$)`).test(text))return null;
  // A second currency in the same card container requires a dedicated subaccount adapter.
  if(card.currency==='HKD'&&/CNY|RMB|CN¥|人民幣|人民币/i.test(text))return null;
  for(const [key,baseLabel]of Object.entries(labels)){
   if(key==='statementClosing'&&bank!=='Amex HK')continue;
   const hsbcLabels={balance:/^(?:balance|account balance|current balance|outstanding balance|total balance|目前結欠|現時結欠|目前結餘|現時結餘|結欠|結餘|当前余额|目前结欠|现时结欠|目前结余|结欠|结余|戶口結餘|户口结余)$/i,statement:/^(?:current amount due|最新應繳結欠|最新应缴结欠)$/i,minimum:/^(?:total minimum payment amount|最低付款總額|最低付款总额|minimum payment due|minimum payment|minimum amount due|minimum due|最低還款|最低还款|最低還款額|最低還款金額|最低付款額|最低付款金額|最低还款额|最低还款金额)$/i};
   // Citi US amount labels are recipe data (#1331): a key the page data does not name reads nothing.
   if(labelOverride&&!labelOverride[key])continue;
   const label=labelOverride?labelOverride[key]:bank==='HSBC HK'?(hsbcLabels[key]||baseLabel):bank==='Amex HK'&&key==='statement'?/^(?:未繳付月結單結欠|未缴付月结单结欠|remaining statement balance)$/i:baseLabel;
   const values=[];
   for(let i=0;i<lines.length;i++){
    // CA distinguishes the unpaid statement from the current total using this
    // accessible helper. The same "Outstanding Balance" label elsewhere is
    // insufficient evidence to change its meaning.
    const remainingStatement=bank==='Amex CA'&&/^outstanding balance$/i.test(labelText(lines[i]))&&/^More info on remaining_statement_balance_tooltip$/i.test(lines[i+1]||'');
    if(remainingStatement){if(key==='statement'){const v=followingMoney(lines,i+1,card.currency,locale);if(v!==null)values.push(v);}continue;}
    const inline=lines[i].match(/^(.*?)(?:\s*[:：]\s*|\s+)((?:[-−(]|HK\$|CA\$|US\$|\$|£|HKD|CAD|USD|GBP|\d).*)$/i);
    if(inline&&label.test(labelText(inline[1]))){const v=money(inline[2],card.currency,locale);if(v!==null)values.push(v);}
    if(label.test(labelText(lines[i]))&&lines[i+1]){const next=i+1+(key==='statementClosing'&&/^\d{1,2}月\s*\d{1,2}[o日]?\s*[-–]\s*\d{1,2}月\s*\d{1,2}[o日]?$/.test(lines[i+1])?1:0);const v=followingMoney(lines,next,card.currency,locale);if(v!==null)values.push(v);}
   }
   const unique=[...new Set(values)];if(unique.length===1)fields[key]=bank==='HSBC HK'&&key==='balance'?-unique[0]:unique[0];
  }
  // Inferred from page structure: with no remaining statement balance printed, Amex HK's statement balance stands in. A printed remaining balance that can't be read stays unknown, and a credit is not an amount owed.
  if(bank==='Amex HK'&&fields.statement===undefined&&fields.statementClosing>=0&&!lines.some(l=>/^(?:未繳付月結單結欠|未缴付月结单结欠|remaining statement balance)$/i.test(labelText(l))))fields.statement=fields.statementClosing;
  return Object.keys(fields).length?{id:card.id,fields,capturedAt,locale}:null;
 }

 // Pure HK MVP extraction: only selected-card text, explicit dates, no current-year guessing.
 function amexHkMvp(text,card,page='overview'){
  if(card.currency!=='HKD'||!/^\d{4,5}$/.test(card.tail)||text.length>100000)return [];
  const tails=[...text.matchAll(/(?:[•*]{2,}\s*|-\s*)(\d{4,5})(?!\d)/g)].map(m=>m[1]);
  if(!tails.includes(card.tail)||tails.some(t=>t!==card.tail))return [];
  const lines=text.split('\n').map(x=>x.trim()).filter(Boolean),items=[];
  const add=(kind,key,value,evidence,date='')=>items.push({kind,cardId:'C1',key,title:key,value,currency:kind==='reward'?'points':'HKD',date,status:'unknown',evidence});
  if(page==='overview'){
   const parsed=parseAccount(text,'Amex HK',card,'zh-HK',new Date().toISOString(),100000);
   for(const [key,value]of Object.entries(parsed?.fields||{})){
    const remaining=/^(?:未繳付月結單結欠|未缴付月结单结欠|remaining statement balance)$/i,label=key==='statement'&&lines.some(l=>remaining.test(labelText(l)))?remaining:key==='statement'?labels.statementClosing:labels[key];
    const at=lines.findIndex(l=>label?.test(labelText(l)));if(at>=0){const evidence=lines.slice(at,at+5).join('\n');if(evidence.length<1000)add('card',key,value,evidence);}
   }
  }
  // These are observations, never substitute amounts or complete calendar dates.
  const noPayment=lines.filter(l=>/^(?:暫時毋須付款|暂时毋须付款|No payment (?:is )?(?:required|due))(?:[。.!！])?$/i.test(l));
  if(page==='overview'&&new Set(noPayment).size===1){add('billing','paymentStatus',null,noPayment[0]);items.at(-1).title=noPayment[0];}
  const dates=[],partialDates=[];
  for(let i=0;i<lines.length;i++)if(/^(?:還款到期日|还款到期日|繳款到期日|缴款到期日|付款到期日|請於此日期或之前付款|请于此日期或之前付款|Payment due date)[:：]?$/i.test(lines[i])){
   const printed=lines[i+1]||'',partial=printed.match(/^(\d{1,2})月\s*(\d{1,2})日$/);
   if(partial){const month=Number(partial[1]),day=Number(partial[2]);if(month>=1&&month<=12&&day>=1&&day<=[31,29,31,30,31,30,31,31,30,31,30,31][month-1])partialDates.push({text:printed,evidence:lines.slice(i,i+2).join('\n')});}
   const zh=printed.match(/^(20\d{2})年(\d{1,2})月(\d{1,2})日$/),iso=printed.match(/^(20\d{2})-(\d{2})-(\d{2})$/),en=printed.match(/^(\d{1,2}) ([A-Za-z]+) (20\d{2})$/);let date;
   if(zh||iso){const m=zh||iso;date=m[1]+'-'+m[2].padStart(2,'0')+'-'+m[3].padStart(2,'0');}
   if(en){const month=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'].indexOf(en[2].slice(0,3).toLowerCase())+1;if(month)date=en[3]+'-'+String(month).padStart(2,'0')+'-'+en[1].padStart(2,'0');}
   if(date&&Number.isFinite(Date.parse(date))&&new Date(date).toISOString().slice(0,10)===date)dates.push({date,evidence:lines.slice(i,i+2).join('\n')});
  }
  if(new Set(dates.map(d=>d.date)).size===1)add('billing','due',null,dates[0].evidence,dates[0].date);
  if(!dates.length&&new Set(partialDates.map(d=>d.text.replace(/\s/g,''))).size===1){add('billing','duePartial',null,partialDates[0].evidence);items.at(-1).title=partialDates[0].text;}
  // An overview with a positive minimum or a printed due conflicts with no-payment wording.
  if(items.some(i=>(i.key==='minimum'&&i.value>0)||['due','duePartial'].includes(i.key)))for(let i=items.length-1;i>=0;i--)if(items[i].key==='paymentStatus')items.splice(i,1);
  if(['overview','rewards'].includes(page))for(let i=0;i<lines.length-1;i++)if(/^(?:Membership Rewards[®™]?(?: Points)?|美國運通積分計劃|美国运通积分计划)$/i.test(lines[i])&&/^\d[\d,]*$/.test(lines[i+1])){
   const n=Number(lines[i+1].replaceAll(',',''));if(Number.isSafeInteger(n)&&n<=1e9){add('reward',lines[i],n,lines.slice(i,i+2).join('\n'));}
  }
  // Conflicting duplicate observations are not financial evidence.
  return items.filter(i=>!items.some(x=>x.kind===i.kind&&x.key===i.key&&x.value!==i.value)).filter((i,n,a)=>a.findIndex(x=>x.kind===i.kind&&x.key===i.key)===n);
 }
 function authState(bank,pathname,title){
  // An ended session lands on the public home page of the language in use.
  if(bank==='HSBC HK'&&/^\/[a-z]{2}-[a-z]{2}\/?$/.test(pathname))return 'needs_login';
  if(bank!=='HSBC HK'||!/^\/security(?:\/|$)/.test(pathname))return null;
  if(title==='Security code | Log on | HSBC')return 'needs_confirmation';
  if(/^(?:Username|Password) \| Log on \| HSBC$/.test(title))return 'needs_login';
  return null;
 }
 function hsbcTransactionRows(rows,card,alias='C1'){
  const items=[],rejected=[],counts=new Map(),months=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
  for(const [index,row]of rows.entries()){
   const m=String(row.date||'').trim().match(/^(\d{1,2})\s+([A-Za-z]+)\s+(20\d{2})$/),month=m?months.indexOf(m[2].slice(0,3).toLowerCase())+1:0;
   const date=m&&month?m[3]+'-'+String(month).padStart(2,'0')+'-'+m[1].padStart(2,'0'):null;
   if(row.tail!==card.tail||!date||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date){rejected.push({index,reason:'scope_or_date'});continue;}
   const incoming=String(row.amountIn||'').trim(),outgoing=String(row.amountOut||'').trim(),title=String(row.description||'').trim();
   if(!title||title.length>500||!!incoming===!!outgoing){rejected.push({index,reason:'direction'});continue;}
   const printed=incoming||outgoing,value=money(printed,card.currency,'en-HK');if(value===null||value<0){rejected.push({index,reason:'amount'});continue;}
   const signed=incoming?-value:value,identity=date+'|'+title+'|'+signed,occurrence=(counts.get(identity)||0)+1;counts.set(identity,occurrence);
   const evidence='['+alias+']\nTransaction date\n'+row.date+'\nCard ending in '+row.tail+'\nDescription\n'+title+'\n'+(incoming?'Amount in':'Amount out')+'\n'+printed;
   // Local occurrence keys preserve identical visible rows; these are not bank IDs.
   items.push({kind:'transaction',cardId:alias,key:'observed-row|'+identity+'|'+occurrence,title,value:signed,currency:card.currency,date,status:'unknown',evidence});
  }
  return {items,rejected};
 }
 function amexHkTransactionRows(rows,card,period,alias='C1'){
  const items=[],rejected=[],counts=new Map(),p=String(period||'').match(/^(20\d{2})年(\d{1,2})月(\d{1,2})日\s*至\s*(20\d{2})年(\d{1,2})月(\d{1,2})日$/);
  for(const [index,row]of rows.entries()){
   const d=String(row.date||'').match(/^(?:(20\d{2})年)?(\d{1,2})月(\d{1,2})日$/),years=new Set();
   if(d?.[1])years.add(Number(d[1]));else if(d&&p){if(Number(d[2])===Number(p[2]))years.add(Number(p[1]));if(Number(d[2])===Number(p[5]))years.add(Number(p[4]));}
   const date=d&&years.size===1?[...years][0]+'-'+d[2].padStart(2,'0')+'-'+d[3].padStart(2,'0'):null;
   if(!date||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date){rejected.push({index,reason:'date_unresolved'});continue;}
   const title=String(row.description||'').trim(),value=money(String(row.amount||''),card.currency,'zh-HK');
   if(!title||title.length>500||value===null){rejected.push({index,reason:'amount_or_title'});continue;}
   const status=/^入賬交易$/.test(row.status)?'posted':/^待決交易$/.test(row.status)?'pending':'unknown',identity=date+'|'+title+'|'+value,occurrence=(counts.get(identity)||0)+1;counts.set(identity,occurrence);
   const evidence='['+alias+']\n'+(p?'Statement Period:\n'+period+'\n':'')+'Transaction:\n日期\n'+row.date+'\n狀態\n'+row.status+'\n描述\n'+title+'\n金額\n'+row.amount;
   items.push({kind:'transaction',cardId:alias,key:'observed-row|'+identity+'|'+occurrence,title,value,currency:card.currency,date,status,evidence});
  }
  return {items,rejected};
 }
 function chaseDate(value){
  const s=String(value||'').trim(),names=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];let y,m,d;
  const a=s.match(/^(\d{1,2})\/(\d{1,2})\/(20\d{2})$/),b=s.match(/^([A-Za-z]+)\s+(\d{1,2}),?\s+(20\d{2})$/);
  if(a){[,m,d,y]=a;}else if(b){y=b[3];m=names.indexOf(b[1].slice(0,3).toLowerCase())+1;d=b[2];}else return null;
  const date=String(y)+'-'+String(m).padStart(2,'0')+'-'+String(d).padStart(2,'0');return Number(m)>0&&Number.isFinite(Date.parse(date))&&new Date(date).toISOString().slice(0,10)===date?date:null;
 }
 function chaseTransactions(rows,card,alias='C1'){
  const items=[],rejected=[],counts=new Map();for(const [index,row]of rows.entries()){
   const date=chaseDate(row.date),title=String(row.description||'').split('\n').map(s=>s.trim()).filter(Boolean)[0]||'',value=money(String(row.amount||''),card.currency,'en-US');
   if(!date||!title||title.length>500||value===null){rejected.push({index,reason:'date_amount_or_description'});continue;}
   const identity=date+'|'+title+'|'+value,occurrence=(counts.get(identity)||0)+1;counts.set(identity,occurrence);
   const status=/^pending$/i.test(row.status||'')?'pending':/^posted$/i.test(row.status||'')?'posted':'unknown';
   items.push({kind:'transaction',cardId:alias,key:'observed-row|'+identity+'|'+occurrence,title,value,currency:card.currency,date,status,evidence:'['+alias+']\nDate\n'+row.date+'\nDescription\n'+title+'\nAmount\n'+row.amount+(row.status?'\nStatus\n'+row.status:'')});
  }return {items,rejected};
 }
 // Ids, field names and texts are the Chase recipe's page data (#1175); without it nothing is read.
 function chaseDetail(snapshot,card,alias='C1',page=null){
  const {accountIds,fieldIds,fieldLabels,detailIds,detailText}=page?.labels||{};
  if(!accountIds||!fieldIds||!fieldLabels||!detailIds||!detailText)return {items:[],rejected:['page_data']};
  const row=part=>part+accountIds.fieldSuffix;
  if(!new RegExp('\\(\\.\\.\\.'+card.tail+'\\)').test(snapshot.title||''))return {items:[],rejected:['card_scope']};
  const raw={...Object.fromEntries((snapshot.dataItems||[]).map(i=>[i.key,i.text])),...snapshot.fields},items=[],rejected=[],otherProgrammes=[];
  const add=(kind,key,title,value,currency,date,status,evidence)=>items.push({kind,cardId:alias,key,title,value,currency,date,status,evidence:'['+alias+']\n'+snapshot.title+'\n'+evidence});
  for(const key of ['balance','statement','statementClosing','minimum','available']){
   // The card page shows the current balance outside a data row.
   const label=fieldLabels[key],text=raw[key==='balance'?fieldIds[key]:row(fieldIds[key])];if(typeof text!=='string')continue;const values=[...new Set(text.split('\n').map(s=>money(s,card.currency,'en-US')).filter(n=>n!==null))];if(values.length===1)add('card',key,label,values[0],card.currency,'','unknown',label+'\n'+text);
  }
  const due=raw[row(detailIds.due)];if(due){const dates=due.split('\n').map(chaseDate).filter(Boolean);if(new Set(dates).size===1)add('billing','due',detailText.due,null,card.currency,dates[0],'unknown',due);}
  const notices=(snapshot.paymentNotices||[]).map(t=>String(t).trim().replace(/^Success:\s*/i,'')).filter(t=>[detailText.noPayment,detailText.noPaymentCurly,detailText.noPaymentLong].some(n=>n.toLowerCase()===t.replace(/\.$/,'').toLowerCase()));
  // Needs this card's own balance on screen: a banner alone may belong to the previous card.
  if(new Set(notices).size===1&&items.some(i=>i.key==='balance')&&!String(due||'').trim()&&!items.some(i=>i.key==='minimum'&&i.value>0))items.push({kind:'billing',cardId:alias,key:'paymentStatus',title:notices[0],value:null,currency:card.currency,date:'',status:'unknown',evidence:'['+alias+']\n'+notices[0]});
  const autopay=raw[row(detailIds.autopay)],a=autopay?.match(new RegExp('^'+esc(detailText.autopay)+'\\s*\\n\\s*(On|Off)(?:\\s|$)','i'));if(a)add('billing','autopay',detailText.autopay,null,card.currency,'',a[1].toLowerCase(),autopay);
  const ultimate=row(detailIds.ultimate),partner=row(detailIds.partner),ultimateName=new RegExp('^'+esc(detailText.ultimate)+'[®™]? points$','i');
  for(const [id,programme]of [[ultimate,null],[partner,snapshot.rewardLabel]]){
   const text=raw[id];if(!text)continue;const lines=text.split('\n').map(s=>s.trim()).filter(Boolean),name=programme||(ultimateName.test(lines[0])?lines[0]:null),numbers=lines.filter(s=>/^\d[\d,]*$/.test(s));
   if(name&&numbers.length===1)add('reward',name,name,Number(numbers[0].replaceAll(',','')),'points','','unknown',name+'\n'+text);
   // A rewards row this version cannot name is still evidence of another programme.
   else if(id===partner&&numbers.length)otherProgrammes.push('unnamed');
   // The required row in a form this version does not understand is reported, never guessed.
   else if(id===ultimate&&numbers.length)rejected.push('reward_label');
  }
  const dateHeader=new RegExp('^'+esc(detailText.dateHeader)+'\\b'),amountHeader=new RegExp('^'+esc(detailText.amountHeader)+'\\b');
  for(const table of snapshot.tables||[]){if(!table.headers?.some(h=>dateHeader.test(h))||!table.headers?.some(h=>amountHeader.test(h)))continue;const tx=chaseTransactions(table.rows.map(c=>({date:c[0],description:c[1],amount:c[3],status:''})),card,alias);items.push(...tx.items);rejected.push(...tx.rejected);}
  return {items,rejected,otherProgrammes};
 }
 function chaseOffer(row,card,alias='C1',view='',page=null){
  const words=page?.labels?.offerText;if(!words)return null;
  const label=String(row.label||''),position=label.match(/^(\d+) of (\d+)\s+(.+)$/);if(!position)return null;
  const addedTail='\\b'+esc(words.successAdded)+'\\s*$',addTail='\\b'+esc(words.addOffer)+'(?:\\s+New)?\\s*$';
  const added=view==='added'||new RegExp(addedTail,'i').test(label),available=new RegExp(addTail,'i').test(label);if(!added&&!available)return null;
  const body=position[3].replace(new RegExp('\\s+'+addedTail.slice(2),'i'),'').replace(new RegExp('\\s+'+addTail.slice(2),'i'),'');
  const rate=body.match(/\s+(?:Up to\s+)?(?:\$[\d,.]+|[\d.]+%)\s+(?:cash back|back)\b/i);if(!rate)return null;const title=body.slice(0,rate.index).replace(/\s+(?:Use online only|Exclusive)$/i,'').trim();if(!title||title.length>500)return null;
  // Two anchors for the merchant (#1123): the name before the rate in the row's label, and, when the row shows text, that text. A reordered label (rate first) or a label that names another merchant than the row shows is skipped, so coverage reports it.
  if(/\bup to$/i.test(title)||/\d\s*%|\$\s*\d/.test(title))return null;
  const squash=t=>String(t||'').replace(/\s+/g,' ').trim().toLowerCase();if(squash(row.shown)&&!squash(row.shown).includes(squash(title)))return null;
  // Evidence: the merchant, the value line and the status words only. The row's own counter and expiry note stay out of it, so the value line is unambiguous.
  return {kind:'offer',cardId:alias,key:row.offerId?'dom-offer|'+row.offerId:'',title,value:null,currency:card.currency,date:'',status:added?'added':'available',evidence:'['+alias+']\n'+title+'\n'+rate[0].trim()+'\n'+(added?words.successAdded:words.addOffer)};
 }
 function chaseBenefitText(text,card,alias='C1',page=null){
  const words=page?.labels?.offerText;if(!words)return null;
  const lines=String(text||'').split('\n').map(s=>s.trim()).filter(Boolean),title=lines[0]?.replace(new RegExp('\\s*(?:'+esc(words.seeBenefit)+'|'+esc(words.learnMore)+').*$','i'),'').trim();if(!title||title.length>350||!/[\*\^]$/.test(title))return null;
  const statuses={[words.activated]:'activated',[words.activationRequired]:'requires_activation',[words.redeemed]:'redeemed',[words.locked]:'locked'},states=[...new Set(lines.filter(s=>Object.hasOwn(statuses,s)).map(s=>statuses[s]))];if(states.length>1)return null;
  return {kind:'benefit',cardId:alias,key:'entitlement',title,value:null,currency:card.currency,date:'',status:states[0]||'unknown',evidence:'['+alias+']\n'+text};
 }
 function chaseBenefitGauge(title,ratio,validThrough,card,alias='C1',context='',page=null){
  const words=page?.labels?.offerText;if(!words)return [];
  const m=String(ratio||'').match(/^\$([\d,]+(?:\.\d{2})?)\s*\/\s*\$([\d,]+(?:\.\d{2})?)$/);if(!m||card.currency!=='USD')return [];
  const value=Number(m[1].replaceAll(',','')),limit=Number(m[2].replaceAll(',',''));if(!Number.isFinite(value)||!Number.isFinite(limit)||Math.max(value,limit)>1e9)return [];
  const date=chaseDate(String(validThrough||'').replace(new RegExp('^'+esc(words.goodThrough)+'\\s+','i'),''))||'',spend=title===words.spendUnlock,evidence='['+alias+']\n'+title+'\n'+ratio+(context?'\n'+context:'')+(validThrough?'\n'+validThrough:'');
  return [[spend?'spend_progress':'credit_progress',value],[spend?'spend_limit':'credit_limit',limit]].map(([key,value])=>({kind:'benefit',cardId:alias,key,title,value,currency:card.currency,date,status:'unknown',evidence}));
 }
 async function chaseSnapshot(cards,contextIds=[],page=null){
  const {paths,selectors,labels:words}=page||{},sel=selectors?.overview,{accountIds,fieldIds,fieldLabels,detailText,offerText}=words||{};
  if(!sel||!paths?.overviewRoute||!paths.summaryRoute||!paths.offersRoute||!paths.walletRoute||!paths.benefitsRoute||!accountIds||!fieldIds||!fieldLabels||!words.detailIds||!detailText||!offerText)return {error:'load_error'};
  const on=list=>list.some(part=>location.hash.includes(part));
  const pageHref=location.href,route=location.hash,now=new Date().toISOString(),roots=[document];for(let n=0;n<roots.length&&n<300;n++)for(const el of roots[n].querySelectorAll('*'))if(el.shadowRoot)roots.push(el.shadowRoot);
  const q=s=>roots.flatMap(r=>[...r.querySelectorAll(s)]),text=e=>(e?.innerText||e?.textContent||'').trim(),visible=e=>!!e&&e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden',safe=s=>String(s).replace(/(?:\d[ -]?){8,19}/g,v=>/^20\d{2}-\d{2}-\d{2}$/.test(v.trim())?v:'[number]').replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi,'[email]');
  if(q('input[type="password"]').some(visible))return {error:'needs_login'};
  const overview=paths.overviewRoute.some(r=>route===r||route.startsWith(r+'/')||route.startsWith(r+'?')),heads=q(sel.heading).map(text).filter(Boolean),buttons=q('button,[role="button"]');let selected=null;
  if(!overview){const evidence=on(paths.summaryRoute)?heads.join('\n'):heads.join('\n')+'\n'+buttons.filter(visible).map(e=>e.getAttribute('aria-label')||text(e)).filter(t=>/\.{3}\s*\d{4}\)?$/.test(t)).join('\n');const found=cards.filter(c=>new RegExp('\\.\\.\\.\\s*'+c.tail+'(?![0-9])').test(evidence));if(found.length!==1)return {error:'card_not_identified'};selected=found[0];if(contextIds.length===1&&selected.id!==contextIds[0])return {error:'document_changed'};}
  const matches=selected?[selected]:cards,aliases=matches.map((c,i)=>({id:'C'+(i+1),cardId:c.id,currency:c.currency})),observations=[],blocks=[],empty=[],coverage=[],notCollected=[];let rejected=0,hints=[];
  const add=i=>{const item={...i,evidence:safe(i.evidence)};observations.push(item);blocks.push({id:'B'+(blocks.length+1),text:item.evidence});};
  if(overview){
   // The overview transaction picker may be a checking account. Never expose its
   // rows to the credit-card model just because a transfer mentions a card tail.
   const suffix=Object.fromEntries(['balance','available','statement','statementClosing','minimum'].map(key=>[key,[fieldIds[key],fieldLabels[key]]]));
   for(const c of matches){const bs=[...document.querySelectorAll(sel.accountButton)].filter(b=>new RegExp('\\(\\.\\.\\.'+c.tail+'\\)').test(text(b)));if(bs.length!==1)continue;const internal=bs[0].id.startsWith(accountIds.buttonPrefix)?bs[0].id.slice(accountIds.buttonPrefix.length):'';if(!/^\d+$/.test(internal))continue;const alias=aliases.find(a=>a.cardId===c.id).id;
    for(const [key,[part,label]]of Object.entries(suffix)){const node=document.getElementById(internal+'-'+part+accountIds.fieldSuffix);if(!node)continue;const raw=text(node),values=[...new Set(raw.split('\n').map(s=>money(s,c.currency,'en-US')).filter(n=>n!==null))];if(values.length===1)add({kind:'card',cardId:alias,key,title:label,value:values[0],currency:c.currency,date:'',status:'unknown',evidence:'['+alias+']\n'+text(bs[0])+'\n'+label+'\n'+raw});}
   }
  }else if(on(paths.summaryRoute)){
   hints=billHints(roots.map((r,i)=>i?[...r.children].filter(visible).map(e=>e.innerText||'').join('\n'):document.body?.innerText||'').join('\n'));
   const dataItems=[...document.querySelectorAll('[id$="'+accountIds.fieldSuffix+'"]')].map(n=>({key:n.id,text:text(n)})),fields={[fieldIds.balance]:text(document.getElementById(fieldIds.balance))},labels=q('button,[role="button"],[aria-label]').map(e=>e.getAttribute('aria-label')||text(e)),label=chasePartnerLabel(labels);
   const tables=[...document.querySelectorAll('main table')].map(t=>({headers:[...t.querySelectorAll('thead th')].map(text),rows:[...t.querySelectorAll('tbody tr')].map(tr=>[...tr.querySelectorAll('th,td')].map(text))}));
   const result=chaseDetail({title:heads.find(t=>new RegExp('\\.\\.\\.'+selected.tail).test(t)),dataItems,fields,rewardLabel:label,paymentNotices:q(sel.paymentNotice).filter(e=>visible(e)&&!self.CardyChaseStaleNotices?.has(e)).map(text),tables},selected,'C1',page);result.items.forEach(add);rejected+=result.rejected.length;for(const programme of result.otherProgrammes||[])notCollected.push({cardId:'C1',programme});
   const noActivity=q('p,[role="paragraph"]').some(e=>visible(e)&&text(e)===detailText.noActivity);if(noActivity)empty.push({kind:'transaction',cardId:selected.id});
  }else if(on(paths.offersRoute)){
   const initial=window.scrollY,seen=new Map();let expected=0,stable=0,last=-1;
   for(let pass=0;pass<40;pass++){
    const rows=q('button[aria-label],[role="button"][aria-label]').map(e=>({offerId:e.id.match(/(?:FIGG:\d+|CDLX:\d+:\d+-c)/)?.[0]||'',label:e.getAttribute('aria-label')||'',shown:e.innerText||''})).filter(r=>/^\d+ of \d+ /.test(r.label));expected=Math.max(0,...rows.map(r=>Number(r.label.match(/^\d+ of (\d+)/)[1])));
    for(const r of rows){const m=r.label.match(/^(\d+) of (\d+)/);if(Number(m[2])!==expected)continue;seen.set(Number(m[1]),r);}
    if(expected>0&&seen.size===expected)break;stable=seen.size===last?stable+1:0;if(stable>=3)break;last=seen.size;window.scrollBy({top:Math.max(300,window.innerHeight*.8),behavior:'instant'});await new Promise(r=>setTimeout(r,200));
   }
   window.scrollTo({top:initial,behavior:'instant'});
   const addedSelected=new RegExp('^'+esc(offerText.addedView)+'(?:\\s+\\d+ of \\d+)?\\s+selected$','i'),addedView=on(paths.walletRoute)&&q('button,[role=\"button\"]').some(e=>addedSelected.test(e.getAttribute('aria-label')||text(e)));for(const row of seen.values()){const item=chaseOffer(row,selected,'C1',addedView?'added':'',page);if(item)add(item);else {rejected++;blocks.push({id:'B'+(blocks.length+1),text:'[C1]\n'+safe(row.label)});}}
   if(expected>0)coverage.push({kind:'offer',cardId:selected.id,view:'all',expected,confirmedEmpty:false});
  }else if(on(paths.benefitsRoute)){
   const seen=new Set();for(const link of q('a,[role="link"]').filter(visible)){const raw=text(link),item=chaseBenefitText(raw,selected,'C1',page);if(item&&!seen.has(item.title)){seen.add(item.title);add(item);}}
   const values=q('span,div').map(text).filter(t=>t.length<800),ratios=[...new Set(values.filter(t=>/^\$[\d,.]+\s*\/\s*\$[\d,.]+$/.test(t)))];
   const qualifying=values.filter(t=>t.includes(offerText.spendUnlock)&&ratios.some(r=>t.includes(r))).sort((a,b)=>a.length-b.length)[0];
   if(qualifying){const ratio=ratios.find(r=>qualifying.includes(r)),due=qualifying.match(/\b([A-Za-z]+ \d{1,2}, 20\d{2})\b/)?.[1];chaseBenefitGauge(offerText.spendUnlock,ratio,due,selected,'C1',qualifying,page).forEach(add);}
   else if(ratios.length===1){const title=heads.find(t=>!new RegExp('^'+esc(offerText.benefitsHeading)+'\\s*\\(').test(t)),validThrough=values.find(t=>new RegExp('^'+esc(offerText.goodThrough)+' \\d{1,2}\\/\\d{1,2}\\/20\\d{2}$').test(t));if(title)chaseBenefitGauge(title,ratios[0],validThrough,selected,'C1','',page).forEach(add);}
  }
  const current=q('h1,[role="heading"][aria-level="1"],button,[role="button"]').map(e=>e.getAttribute('aria-label')||text(e)).join('\n');if(selected&&!new RegExp('\\.\\.\\.\\s*'+selected.tail+'(?![0-9])').test(current))return {error:'document_changed'};
  return {pageHref,capturedAt:now,aliases,observations,blocks,links:[],empty,coverage,notCollected,hints,rulesComplete:rejected===0,ruleRejected:rejected};
 }
 const shown=el=>el&&el.getClientRects().length>0&&el.ownerDocument.defaultView.getComputedStyle(el).visibility!=='hidden';
 function identify(text,cards){const matches=cards.filter(c=>new RegExp(`(?:^|[^0-9])${c.tail}(?:[^0-9]|$)`).test(text));return matches.length===1?matches[0].id:null;}
 function parseAmexOverview(text,selectedHeading,cards,locale,capturedAt){
  // The active card is identified by a visible heading, never by position or a
  // random number in the page. Separate balance widgets can live beyond nine
  // ancestors of that heading on the HK dashboard.
  const id=identify(selectedHeading,cards);
  if(!id||identify(text,cards)!==id||text.length>100000)return null;
  return parseAccount(text,cards.find(c=>c.id===id).bank||'Amex HK',cards.find(c=>c.id===id),locale,capturedAt,100000);
 }
 // closingLabel: the recipe's label for a statement figure that is the closing balance (#1142, fieldLabels).
 function chaseBindings(bindings,cards,capturedAt,closingLabel=''){
  const patches=[],closing=t=>!!closingLabel&&t.toLowerCase().startsWith(closingLabel.toLowerCase())&&(t.length===closingLabel.length||!/[A-Za-z0-9_]/.test(t[closingLabel.length]));
  for(const card of cards){
   if(cards.filter(c=>c.tail===card.tail).length!==1)continue;
   const matches=bindings.filter(b=>new RegExp(`\\(\\.\\.\\.${card.tail}\\)`).test(b.name));if(matches.length!==1)continue;
   const fields={};
   for(const [key,text]of Object.entries(matches[0].fields)){
    if(!Object.hasOwn(labels,key)||typeof text!=='string')continue;
    const values=[...new Set(text.split('\n').map(line=>money(line,card.currency,'en-US')).filter(v=>v!==null))];if(values.length===1)fields[key==='statement'&&closing(text.trim())?'statementClosing':key]=values[0];
   }
   if(Object.keys(fields).length)patches.push({id:card.id,fields,locale:'en-US',capturedAt});
  }
  return {status:patches.length?'updated':'no_data',patches};
 }
 function readChase(doc,cards,page){
  // Confirmed against the live Chase overview DOM. IDs stay transient in this tab. The selectors, id parts and the
  // closing-balance label come from the recipe's page data (#1142); without them this path reads nothing.
  const button=page?.selectors?.overview?.accountButton,ids=page?.labels?.accountIds,suffix=page?.labels?.fieldIds;
  if(typeof button!=='string'||typeof ids?.buttonPrefix!=='string'||typeof ids.fieldSuffix!=='string'||!suffix)return {status:'no_data',patches:[]};
  const bindings=[...doc.querySelectorAll(button)].filter(shown).map(button=>{
   const internal=button.id.startsWith(ids.buttonPrefix)?button.id.slice(ids.buttonPrefix.length):'',fields={};if(!/^\d+$/.test(internal))return {name:'',fields};
   for(const [key,part]of Object.entries(suffix)){if(!Object.hasOwn(labels,key))continue;const n=doc.getElementById(`${internal}-${part}${ids.fieldSuffix}`);if(shown(n))fields[key]=n.innerText;}
   return {name:button.innerText,fields};
  });
  return chaseBindings(bindings,cards,new Date().toISOString(),page.labels.fieldLabels?.statementClosing||'');
 }
 function readHsbcDetails(doc,cards,locale){
  // The page repeats some ids on a hidden copy, so only the shown one counts.
  const byId=id=>[...doc.querySelectorAll(`[id="${id}"]`)].find(shown)||null;
  const title=byId('account-summary-name');if(!title)return null;
  const root=title.closest('.account-summary-title-detail');if(!root)return {status:'no_data',patches:[]};
  // Exclude the account-switch menu: it contains balances for other cards and
  // deposit accounts, including other currencies.
  const metadata=[...root.children].filter(e=>e.classList.contains('account-detail-row')).map(e=>e.innerText||'').join('\n');
  const number=byId('account-number-value')?.innerText||metadata,id=identify(number.match(/(?<!\d)\d{4}[- ]\d{4}[- ]\d{4}[- ](\d{4})(?!\d)/)?.[1]||number,cards);if(!id)return {status:'no_data',patches:[]};
  const card=cards.find(c=>c.id===id),ledger=byId('ledger-account-amount');
  let text=[title.innerText,metadata,ledger?.innerText||''].join('\n');
  for(const [label,key]of [['Current amount due','credit-card-amount-due-value'],['Total minimum payment amount','credit-card-total-minimum-payment-amount-value']]){const e=byId(key);if(e)text+='\n'+label+'\n'+e.innerText;}
  const overlay=byId('account-details-overlay');if(overlay)text+='\n'+overlay.innerText;
  const patch=parseAccount(text,'HSBC HK',card,locale,new Date().toISOString());
  return {status:patch?'updated':'no_data',patches:patch?[patch]:[]};
 }
 function read(bank,cards,locales,page=null){
  const amexHeadings=bank.startsWith('Amex ')?page?.selectors?.accounts?.headings:null;
  let locale=document.documentElement.lang;
  if([...document.querySelectorAll('input[type=password]')].some(shown))return {status:'needs_login',patches:[]};
  if(bank.startsWith('Amex ')&&!locales.some(l=>l.toLowerCase()===(locale||'').replaceAll('_','-').split('-').filter(p=>p.length!==4).join('-').toLowerCase()))return {status:'ambiguous',patches:[]};
  const rawLanguage=locale;locale=resolveLocale(locale,locales);
  self.CardyReader.lastDiagnostic={adapterBuild:'reader-2026-10-26-7',language:rawLanguage||'(empty)',locale:locale||'(unsupported)',cards:cards.length};
  // An Amex card is scoped by the recipe's heading selector (#1175); without it nothing is read.
  if(!locale||bank.startsWith('Amex ')&&!amexHeadings)return {status:'no_data',patches:[]};
  if(bank==='Chase'&&locale==='en-US'){const structured=readChase(document,cards,page);if(structured.patches.length)return structured;}
  // BOA's amount labels are the recipe's page data (#1311); without them nothing is read.
  const boaLabels=bank==='BOA'?recipeLabels(page)?.amounts:null;if(bank==='BOA'&&!boaLabels)return {status:'no_data',patches:[]};
  const docs=[document];
  for(let i=0;i<docs.length&&i<8;i++)for(const f of docs[i].querySelectorAll('iframe')){try{if(shown(f)&&f.contentDocument?.body&&!docs.includes(f.contentDocument)&&docs.length<8)docs.push(f.contentDocument);}catch{}}
  const patches=new Map(),conflicts=new Set();let status='no_data';
  const uniqueCards=cards.filter(c=>cards.filter(x=>x.tail===c.tail).length===1);
  for(const doc of docs){
   if(!doc.body)continue;const body=doc.body.innerText.slice(0,1000000);
   const auth=authState(bank,doc.location?.pathname||'',doc.title||'');if(auth){status=auth;continue;}
   if([...doc.querySelectorAll('input[type=password]')].some(shown)){status='needs_login';continue;}
   if(/verification code|one.time (?:code|passcode)|check your (?:phone|mobile)|approve.*(?:app|mobile)|認證碼|驗證碼|流動保安編碼|验证码/i.test(body)){status='needs_confirmation';continue;}
   if(/unable to load|temporarily unavailable|暫時未能|暫時無法/i.test(body))status='load_error';
   if(bank==='HSBC HK'){const scoped=readHsbcDetails(doc,uniqueCards,locale);if(scoped){status=scoped.status;for(const p of scoped.patches)patches.set(p.id,p);continue;}}
   if(bank.startsWith('Amex ')){const selected=[...doc.querySelectorAll(amexHeadings)].filter(shown).map(el=>el.innerText||'').join('\n');const p=parseAmexOverview(body,selected,uniqueCards.map(c=>({...c,bank})),locale,new Date().toISOString());Object.assign(self.CardyReader.lastDiagnostic,{uniqueCards:uniqueCards.length,bodyLength:body.length,selectedCardMatched:!!identify(selected,uniqueCards),bodyCardMatched:!!identify(body,uniqueCards),fieldCount:p?Object.keys(p.fields).length:0,mixedCurrency:/CNY|RMB|CN¥|人民幣|人民币/i.test(body),fieldShapes:Object.fromEntries(Object.entries(labels).map(([k,re])=>{const ls=body.split('\n').map(x=>x.trim()).filter(Boolean);const i=ls.findIndex(x=>re.test(labelText(x)));return [k,i<0?'label_not_found':ls.slice(i,i+5).join(' | ').replace(/\d/g,'#').slice(0,160)];}))});if(p)patches.set(p.id,p);}
   const walker=doc.createTreeWalker(doc.body,NodeFilter.SHOW_TEXT);let count=0;
   while(walker.nextNode()&&count++<20000){
    const node=walker.currentNode;
    for(const card of uniqueCards){
     const match=(t,tail)=>new RegExp(`(?:^|[^0-9])${tail}(?:[^0-9]|$)`).test(t);
     if(!match(node.textContent,card.tail))continue;
     for(let el=node.parentElement,depth=0;el&&depth<9;el=el.parentElement,depth++){
      if(!shown(el))continue;const t=el.innerText||'';if(t.length>16000||identify(t,cards)!==card.id)break;
      const p=parseAccount(t,bank,card,locale,new Date().toISOString(),16000,boaLabels);if(!p)continue;
      const previous=patches.get(p.id);
      if(previous&&Object.entries(p.fields).some(([k,v])=>Object.hasOwn(previous.fields,k)&&previous.fields[k]!==v))conflicts.add(p.id);
      else patches.set(p.id,{...p,fields:{...previous?.fields,...p.fields}});
     }
    }
   }
  }
  const result=[...patches.values()].filter(p=>!conflicts.has(p.id));return {status:result.length?'updated':conflicts.size?'ambiguous':status,patches:result};
 }
 async function observe(bank,cards,locales,page=null){
  let current=read(bank,cards,locales,page);if(current.patches.length||['needs_login','needs_confirmation','load_error'].includes(current.status))return current;
  // DOM readiness is event driven; this bounded observation does not hold the worker alive.
  return new Promise(resolve=>{let timer,debounce;const finish=()=>{observer.disconnect();clearTimeout(timer);clearTimeout(debounce);resolve(read(bank,cards,locales,page));};const observer=new MutationObserver(()=>{clearTimeout(debounce);debounce=setTimeout(()=>{current=read(bank,cards,locales,page);if(current.patches.length||current.status!=='no_data')finish();},150);});observer.observe(document.documentElement,{childList:true,subtree:true,characterData:true});timer=setTimeout(finish,10000);});
 }
 // Billing for issuers with no dedicated adapter yet. Reads one card's scoped text by label; product names play no part.
 // Our own number must appear in a masked form. Hyphens count only after a non-digit, so a phone number or date never does.
 const ISSUER_MASK=/(?:[•●*xX]{2,}[\s-]*|[•●*xX]\s*|\.{3}\s*|…\s*|\bending(?:\s+(?:in|with))?[:\s]+|\bends\s+in[:\s]+|尾[號号数數][:：\s]*|[末后後]四位[:：\s]*|(?<!\d)[-–]\s*)(\d{4,5})(?!\d)(?!\.\d)/gi;
 const issuerTails=text=>[...String(text).matchAll(ISSUER_MASK)].map(m=>m[1]);
 // Anything else that looks like a card's last digits counts as another card, whatever its form: a wrong card is worse than a missing field.
 // Amounts, phone numbers, ranges and dates are not numbers on their own, and a bare year is not a tail unless it is masked.
 const TAIL_LIKE=/(?<![\d$])(?<!\d[.,\/\-–])\d{4,5}(?!\d|[,.\/\-–]\d)/g;
 const YEAR=/^(?:19|20)\d\d$/;
 // A year-shaped tail still counts when masked. Only a bare year, or a statement or period end date, is ignored.
 const maskedOther=(text,tail)=>[...String(text).matchAll(ISSUER_MASK)].some(m=>m[1]!==tail&&!(YEAR.test(m[1])&&/^ending/i.test(m[0])&&/\b(?:statement|period|cycle)\b[^\n]*$/i.test(String(text).slice(0,m.index))));
 // The card's own name on its own heading line is not another card, though it may hold digits ("Card 2500 - 1234").
 // structural: only the exact name read for this card, and only beside this card's masked number.
 const withoutOwnName=(text,tail,name)=>{const own=String(name||'').trim();if(own.length<3||!/\d/.test(own))return String(text);const whole=new RegExp('(?<![\\p{L}\\p{N}])'+own.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?![\\p{L}\\p{N}])','u');return String(text).split('\n').map(l=>whole.test(l)&&issuerTails(l).includes(tail)?l.replace(whole,''):l).join('\n');};
 const holdsOther=(text,tail,otherTails=[])=>maskedOther(text,tail)||[...String(text).matchAll(TAIL_LIKE)].some(m=>m[0]!==tail&&!YEAR.test(m[0]))||otherTails.some(t=>t!==tail&&new RegExp('(?:^|[^0-9])'+t+'(?:[^0-9]|$)').test(text));
 const MONTHS=['jan(?:uary)?','feb(?:ruary)?','mar(?:ch)?','apr(?:il)?','may','jun(?:e)?','jul(?:y)?','aug(?:ust)?','sep(?:tember)?','oct(?:ober)?','nov(?:ember)?','dec(?:ember)?'];
 const monthOf=name=>MONTHS.findIndex(m=>new RegExp('^'+m+'$','i').test(name))+1;
 // Only forms the validator can ground in evidence. Numeric order is per bank, from its real pages: SC HK prints day first.
 // Amex UK is read on en-GB pages only (the locale check in read() and discovery), the one locale where a numeric date is day first (#1382); any other locale stays unknown.
 function issuerDate(text,bank){
  const t=String(text).trim();let y,m,d,x;
  if(x=t.match(/^(20\d{2})年\s*(\d{1,2})月\s*(\d{1,2})日$/)||t.match(/^(20\d{2})-(\d{2})-(\d{2})$/))[y,m,d]=x.slice(1).map(Number);
  else if(x=t.match(/^([A-Za-z]+) (\d{1,2}),? (20\d{2})$/)){m=monthOf(x[1]);d=Number(x[2]);y=Number(x[3]);}
  else if(x=t.match(/^(\d{1,2}) ([A-Za-z]+) (20\d{2})$/)){d=Number(x[1]);m=monthOf(x[2]);y=Number(x[3]);}
  else if(x=t.match(/^(\d{1,2})\/(\d{1,2})\/(20\d{2})$/)){y=Number(x[3]);if(['BOA','Amex US','Citi US'].includes(bank)){m=Number(x[1]);d=Number(x[2]);}else if(bank==='SC HK'||bank==='Amex UK'){d=Number(x[1]);m=Number(x[2]);}else return null;}
  else return null;
  if(!m||m>12||!d)return null;const iso=y+'-'+String(m).padStart(2,'0')+'-'+String(d).padStart(2,'0');
  return Number.isFinite(Date.parse(iso))&&new Date(iso).toISOString().slice(0,10)===iso?iso:null;
 }
 // One labelled due date. Conflicting dates give nothing; a yearless date stays display-only.
 function issuerDue(lines,bank,card,alias='C1',page=null){
  const items=[],add=(key,title,date,evidence)=>items.push({kind:'billing',cardId:alias,key,title,value:null,currency:card.currency,date,status:'unknown',evidence});
  const full=/^(?:payment due date|due date|next payment due|還款到期日|还款到期日|繳款到期日|缴款到期日|付款到期日|到期還款日|到期还款日|最後還款日期|最后还款日期)$/i,boaWords=bank==='BOA'?page?.labels?.dueLabels||{}:null,boaDue=boaWords?Object.values(boaWords).filter(v=>typeof v==='string').map(v=>labelText(v).toLowerCase()):null,isDue=t=>boaDue?boaDue.includes(t.toLowerCase()):full.test(t),yearless=/^(?:payment due date|還款到期日|还款到期日|繳款到期日|缴款到期日|付款到期日)$/i,dates=[],partial=[];
  for(let i=0;i<lines.length;i++){
   const inline=lines[i].split(/\s*[:：]\s*/),own=isDue(labelText(lines[i])),value=own?lines[i+1]:inline.length===2&&isDue(labelText(inline[0]))?inline[1]:null;if(!value)continue;
   const evidence=own?lines.slice(i,i+2).join('\n'):lines[i],iso=issuerDate(value,bank);
   if(iso)dates.push({iso,evidence});else if(own&&yearless.test(labelText(lines[i]))&&/^\d{1,2}月\s*\d{1,2}日$/.test(value))partial.push({value,evidence});
  }
  // Amex US prints the date on the line after this label, usually without a year. Its label is Amex US recipe data
  // (#1175) and BOA's is BOA's (#1311); the other banks keep the same text here until their own selectors and labels move (#1142).
  const dueOn=['Amex US','Amex UK','BOA'].includes(bank)?String(page?.labels?.billing?.dueOn||'').toLowerCase():'your payment is due on';
  for(let i=0;i<lines.length-1;i++){if(!dueOn||lines[i].toLowerCase()!==dueOn)continue;const iso=issuerDate(lines[i+1],bank),both=lines.slice(i,i+2).join('\n');if(iso)dates.push({iso,evidence:both});else if(/^[A-Za-z]{3,9} \d{1,2}$/.test(lines[i+1])&&monthOf(lines[i+1].split(' ')[0])&&bank!=='Amex UK')partial.push({value:lines[i+1],evidence:both});else if(bank==='Amex UK'&&/^\d{1,2} [A-Za-z]{3,9}$/.test(lines[i+1])&&monthOf(lines[i+1].split(' ')[1]))partial.push({value:lines[i+1],evidence:both});}
  // Citi prints "Payment due on Nov 19, 2030" on one line.
 const citiDue=bank==='Citi US'?page?.labels?.billing?.dueOn:null;
 if(typeof citiDue==='string')for(const line of lines){const on=line.match(new RegExp('^'+esc(citiDue)+' (.+)$','i'));if(!on)continue;const iso=issuerDate(on[1],bank);if(iso)dates.push({iso,evidence:line});}
 // A minimum printed with its date on one line, e.g. "$35.00 due Nov 19". The year is never assumed.
  const minimum=bank==='BOA'?recipeLabels(page)?.amounts.minimum:labels.minimum;
  for(let i=0;i<lines.length;i++){const combined=(lines[i+1]||'').match(/^\S*\d\S* due ([A-Za-z]{3,9} \d{1,2}(?:, 20\d{2})?)$/i);if(!combined||!minimum?.test(labelText(lines[i])))continue;const date=issuerDate(combined[1],bank),both=lines.slice(i,i+2).join('\n');if(date)dates.push({iso:date,evidence:both});else if(monthOf(combined[1].split(' ')[0]))partial.push({value:combined[1],evidence:both});}
  if(new Set(dates.map(d=>d.iso)).size===1)add('due','Payment due date',dates[0].iso,dates[0].evidence);
  else if(!dates.length&&new Set(partial.map(d=>d.value.replace(/\s/g,''))).size===1)add('duePartial',partial[0].value,'',partial[0].evidence);
  return items;
 }
 // Banks whose amount labels and no-payment wording are recipe page data (#1331 Citi US, #1311 BOA); without it, nothing.
 const RECIPE_LABELS=['Citi US','BOA'];
 // Those label sets, matched whole and case-insensitively after the usual label clean-up. Null unless both are present.
 function recipeLabels(page){
  const a=page?.labels?.amounts,n=page?.labels?.noPayment;
  if(!a||!n||typeof a!=='object'||typeof n!=='object')return null;
  const amounts={};
  // A key that starts with a field's name is another wording of it (statementShort: the bare "Statement Balance"), not a field of its own.
  for(const key of ['balance','available','creditLimit','statement','minimum']){
   const texts=Object.keys(a).filter(k=>k===key||k.startsWith(key)&&/^[A-Z]/.test(k.slice(key.length))).map(k=>a[k]).filter(v=>typeof v==='string'&&v.trim()).map(v=>esc(labelText(v)));
   if(texts.length)amounts[key]=new RegExp('^(?:'+texts.join('|')+')$','i');
  }
  const words=Object.values(n).filter(v=>typeof v==='string'&&v.trim()).map(v=>esc(v.trim()));
  return {amounts,noPayment:words.length?new RegExp('^(?:'+words.join('|')+')(?:[。.!！])?$','i'):/(?!)/};
 }
 function issuerBilling(text,bank,card,otherTails=[],alias='C1',page=null){
  if(text.length>100000||!issuerTails(text).includes(card.tail)||holdsOther(withoutOwnName(text,card.tail,card.name),card.tail,otherTails))return [];
  const raw=text.replace(/[\u00a0\u202f]/g,' ').split('\n').map(x=>x.trim()).filter(Boolean);
  // A known help control can sit between a "Label:" and its value. Any other word there leaves the value unpaired.
  const isValue=l=>/^(?:[-−]?\s*(?:HK\$|US\$|\$|£|HKD|USD|GBP)\s*[-−]?[\d,]+\.\d{2})/.test(l||'');
  const lines=raw.filter((l,i)=>!(/^(?:layer|info|help)$/i.test(l)&&/:$/.test(raw[i-1]||'')&&isValue(raw[i+1])));
  // Money parsing sees the amount alone; a due date on that line is read separately.
  const moneyText=lines.map(l=>isValue(l)?l.replace(/\s+due\s+.*$/i,''):l).join('\n'),items=[];
  const fromRecipe=RECIPE_LABELS.includes(bank),words=fromRecipe?recipeLabels(page):null,lab=words?words.amounts:labels;
  const parsed=fromRecipe&&!words?null:parseAccount(moneyText,bank,card,bank==='Amex UK'?'en-GB':'en-US',new Date().toISOString(),100000,words?words.amounts:null);
  for(const [key,value]of Object.entries(parsed?.fields||{})){
   // Evidence is the labelled line that actually carries this value, not the first label of that name.
   const digits=new RegExp('(?<![\\d.])'+Math.abs(value).toFixed(2).replace('.','\\.')+'(?!\\d)'),carries=at=>digits.test(lines.slice(at,at+4).join(' ').replaceAll(',',''));
   const at=lines.findIndex((l,i)=>(lab[key]?.test(labelText(l))||lab[key]?.test(labelText(l.split(/\s*[:：]\s*/)[0]))||lab[key]?.test(labelText(l.replace(/\s+(?:[-−(]|HK\$|US\$|\$|£|HKD|USD|GBP|\d).*$/,''))))&&carries(i));
   if(at>=0)items.push({kind:'card',cardId:alias,key,title:labelText(lines[at]).slice(0,80),value,currency:card.currency,date:'',status:'unknown',evidence:lines.slice(at,at+4).join('\n')});
  }
  // A Citi US "Last Statement Balance" printed as a credit is the statement closing balance (#982), as Chase keeps it.
  // Decided by sign alone; a zero or positive amount stays `statement`, and no amount is invented.
  if(bank==='Citi US')for(const i of items)if(i.key==='statement'&&i.value<0)i.key='statementClosing';
  items.push(...issuerDue(lines,bank,card,alias,page));
  // Citi prints the statement closing date as "Statement closing Nov 25, 2030" (#788). It is a date, not the
  // statementClosing amount; a second, different date gives nothing.
  const citiClosing=bank==='Citi US'?page?.labels?.billing?.closing:null;
  if(typeof citiClosing==='string'){const closing=lines.map(l=>({l,m:l.match(new RegExp('^'+esc(citiClosing)+' (.+)$','i'))})).filter(x=>x.m).map(x=>({iso:issuerDate(x.m[1],bank),evidence:x.l})).filter(x=>x.iso);if(new Set(closing.map(x=>x.iso)).size===1)items.push({kind:'billing',cardId:alias,key:'statementDate',title:'Statement closing date',value:null,currency:card.currency,date:closing[0].iso,status:'unknown',evidence:closing[0].evidence});}
  const notices=lines.filter(l=>fromRecipe?!!words&&words.noPayment.test(l):/^(?:暫時毋須付款|暂时毋须付款|No payment (?:is )?(?:required|due)|Payment not required at this time|You (?:don['’]t|do not) have a payment due right now)(?:[。.!！])?$/i.test(l));
  if(new Set(notices).size===1&&!items.some(i=>(i.key==='minimum'&&i.value>0)||['due','duePartial'].includes(i.key)))items.push({kind:'billing',cardId:alias,key:'paymentStatus',title:notices[0],value:null,currency:card.currency,date:'',status:'unknown',evidence:notices[0]});
  return items;
 }
 // The largest visible container holding this card's number and no other card's.
 function issuerScope(tail,otherTails=[],doc=document,name=''){
  const walker=doc.createTreeWalker(doc.body,NodeFilter.SHOW_TEXT),own=new RegExp('(?:^|[^0-9])'+tail+'(?:[^0-9]|$)');let best='',count=0;
  while(walker.nextNode()&&count++<20000){
   if(!own.test(walker.currentNode.textContent))continue;
   for(let el=walker.currentNode.parentElement;el;el=el.parentElement){
    if(!shown(el))continue;const t=el.innerText||'';if(t.length>16000||holdsOther(withoutOwnName(t,tail,name),tail,otherTails))break;
    if(issuerTails(t).includes(tail)&&t.length>best.length)best=t;
   }
  }
  return best;
 }
 // SC HK account details: a table of "Label: | value" rows. The page prints the full card number, so only its last four digits are ever kept.
 function scDetails(cards,doc=document){
  const cell=label=>{for(const r of doc.querySelectorAll('tr')){const c=[...r.cells],i=c.findIndex(x=>(x.innerText||'').trim()===label);if(i>=0&&c[i+1])return (c[i+1].innerText||'').trim();}return '';};
  const digits=(cell('Card Number:').match(/\d(?:[\d\s.\u2013-]*\d){7,}/)?.[0]||'').replace(/\D/g,''),tail=digits.length>=12?digits.slice(-4):null;if(!tail)return null;
  const card=cards.find(c=>c.tail===tail);if(!card)return {tail};
  const lines=['Card ending in '+tail];
  for(const label of ['Current Balance:','Approved Credit Limit:','Available Credit Limit:','Billed Balance:','Minimum Payment Due:','Payment Due Date:']){const value=cell(label);if(value)lines.push(label,value);}
  return {tail,card,text:lines.join('\n')};
 }
 // Which bill fields a card page mentions, as codes only (#1617): they tell a label this version does not know from a page
 // that says nothing. Never a value and never page text. Loose on purpose, so nothing is ever read by them.
 const BILL_HINTS={balance:/\bbalance\b|結欠|结欠|結餘|结余/i,statement:/\bstatement (?:closing )?balance\b|\bbilled balance\b|(?:月結單|月结单|賬單|账单|帳單|結單|结单)(?:結欠|结欠|結餘|结余)/i,minimum:/\bmin(?:imum|\.)? (?:amount|payment|due)\b|最低(?:還|还|付)款/i,due:/\bpayment due\b|\bdue (?:date|on|by)\b|到期日|日期或之前付款/i,
  no_payment:/\b(?:no|nothing|(?:don['’]t|do not) have (?:a|any))(?: \w+){0,2} (?:payments?|due|owed)\b|\bpayments? (?:is |are )?not (?:\w+ )?(?:due|required|needed)\b|\b(?:don['’]t|do not) owe\b|(?:毋須|毋须|無需|无需|無須|无须|不用|暫無|暂无|沒有|没有)[^\n]{0,8}(?:付款|還款|还款|繳款|缴款)/i};
 function billHints(text){const lines=String(text||'').slice(0,100000).split('\n').map(l=>l.trim()).filter(l=>l&&l.length<=120);return Object.keys(BILL_HINTS).filter(k=>lines.some(l=>BILL_HINTS[k].test(l)));}
 self.CardyReader={billHints,chasePartnerLabel,scDetails,issuerDue,issuerBilling,issuerScope,rewardLabel,otherRewardLabels,amexHkMvp,chaseSnapshot,chaseBenefitText,chaseBenefitGauge,chaseDate,chaseTransactions,chaseDetail,chaseOffer,amexHkTransactionRows,hsbcTransactionRows,authState,money,parseAccount,identify,chaseBindings,read,observe,resolveLocale,parseAmexOverview};
})();
