import {canonicalProgramme} from './bank-adapters.js';
// The model returns data and suggested link IDs only. It never returns executable code.
export const AGENT_VERSION=1;
export const KINDS=['card','reward','offer','transaction','benefit','billing'];
export const canonicalEvidence=text=>String(text).normalize('NFKC').replace(/[\u200b-\u200d\ufeff]/g,'').replace(/\s*([,.])\s*/g,'$1').replace(/\s+/g,' ').trim();
const clean=v=>typeof v==='string'&&v.length<=1200&&!/[<>]/.test(v);
export function redact(text){return String(text).replace(/https?:\/\/\S+/gi,'[link]').replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi,'[email]').replace(/(?:\d[ -]?){8,19}/g,value=>{const date=value.trim();return /^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(Date.parse(date))&&new Date(date).toISOString().slice(0,10)===date?value:'[number]';}).replace(/\b(?:Welcome|Hello|Hi|Dear)\s+[^\n,]{2,60}/gi,'[greeting]').replace(/(?:歡迎|欢迎|您好)[^\n，,]{0,60}/g,'[greeting]');}
function safeReadQuery(u){
 const keys=[...u.searchParams.keys()];if(new Set(keys).size!==keys.length||!/^\/(?:offers(?:\/(?:enrolled|eligible|redeemed))?|rewards(?:\/summary)?|activity(?:\/(?:recent|transactions|statement|statements))?)$/.test(u.pathname))return false;
 return keys.every(k=>k==='account_key'?/^[A-Za-z0-9]{16,80}$/.test(u.searchParams.get(k)||''):k==='end'&&u.pathname==='/activity/statement'?/^20\d{2}-\d{2}-\d{2}$/.test(u.searchParams.get(k)||'')&&Number.isFinite(Date.parse(u.searchParams.get(k)))&&new Date(u.searchParams.get(k)).toISOString().slice(0,10)===u.searchParams.get(k):k==='opaqueAccountId'&&/^(?:\/activity\/recent|\/offers(?:\/(?:eligible|enrolled|redeemed))?)$/.test(u.pathname)?/^[A-Za-z0-9]{15,80}$/.test(u.searchParams.get(k)||''):k==='cycleIndex'&&u.pathname.startsWith('/activity')&&/^(?:[0-9]|1[0-9]|2[0-4])$/.test(u.searchParams.get(k)||''));
}
export function readLink(label,href,current){
 const rewardLanding=/^(?:禮品換領|礼品换领)$/.test(label);
 if(!rewardLanding&&!/points|rewards|offers|benefits|transactions|activity|statement|積分|积分|獎賞|奖赏|優惠|优惠|福利|禮遇|礼遇|交易|賬項|账项|月結|月结/i.test(label)||/redeem|enroll|activate|add offer|payment|transfer|pay now|兌換|兑换|登記|登记|啟用|添加|付款|轉賬|转账/i.test(label))return null;
 try{const u=new URL(href,current),c=new URL(current);if(rewardLanding&&u.pathname!=='/rewards')return null;for(const key of ['inav','linknav']){if(u.searchParams.has(key)){if(u.searchParams.getAll(key).length!==1||!/^[A-Za-z0-9_-]{1,120}$/.test(u.searchParams.get(key)))return null;u.searchParams.delete(key);}}if(u.protocol!=='https:'||u.origin!==c.origin||u.username||u.password||(u.search&&!safeReadQuery(u))||(/logout|signout|redeem|enroll|activate|payment|transfer|delete|submit|purchase|checkout/i.test(u.pathname+u.hash)&&!(/^\/offers\/(?:enrolled|eligible|redeemed)$/.test(u.pathname)&&!u.hash)))return null;return u.href;}catch{return null;}
}
// A statement header supplies a year only for its explicitly named boundary months.
export function statementDate(date,evidence){
 const parts=evidence.split('Transaction:\n');if(parts.length!==2)return false;
 const months=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
 const chinese=parts[0].match(/(20\d{2})年(\d{1,2})月(\d{1,2})日\s*至\s*(20\d{2})年(\d{1,2})月(\d{1,2})日/);
 if(chinese){const [year,month,day]=date.split('-').map(Number),candidates=new Set();if(Number(chinese[2])===month)candidates.add(Number(chinese[1]));if(Number(chinese[5])===month)candidates.add(Number(chinese[4]));return candidates.size===1&&candidates.has(year)&&new RegExp('(?:^|[^0-9])0?'+month+'月0?'+day+'日').test(parts[1]);}
 const period=parts[0].match(/\b\d{1,2}\s+([A-Za-z]+)(?:\s+(20\d{2}))?\s*[-–]\s*\d{1,2}\s+([A-Za-z]+)\s+(20\d{2})\b/);if(!period)return false;
 const start=months.indexOf(period[1].slice(0,3).toLowerCase())+1,end=months.indexOf(period[3].slice(0,3).toLowerCase())+1;if(!start||!end)return false;
 const [year,month,day]=date.split('-').map(Number),endYear=Number(period[4]),startYear=period[2]?Number(period[2]):endYear-(start>end?1:0);if(start===end&&startYear!==endYear)return false;
 if(!((month===start&&year===startYear)||(month===end&&year===endYear)))return false;
 return new RegExp(`\\b0?${day}\\s+${months[month-1]}(?:[a-z]+)?\\b`,'i').test(parts[1]);
}
// Accept only dates whose full calendar components are printed in the evidence.
export function evidenceDate(date,evidence,dateOrder){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)return false;
 if(evidence.includes('Transaction:\n'))return evidenceDate(date,evidence.split('Transaction:\n').at(-1),dateOrder)||statementDate(date,evidence);
 if(evidence.includes(date))return true;
 const [y,m,d]=date.split('-').map(Number),text=canonicalEvidence(evidence);
 if(new RegExp(`\\b${y}[/.]0?${m}[/.]0?${d}\\b`).test(text))return true;
 if(dateOrder==='mdy'&&new RegExp(`\\b0?${m}/0?${d}/${y}\\b`).test(text))return true;
 if(dateOrder==='dmy'&&new RegExp(`\\b0?${d}/0?${m}/${y}\\b`).test(text))return true;
 if(new RegExp(`${y}\\s*年\\s*0?${m}\\s*月\\s*0?${d}\\s*日`).test(text))return true;
 const months=['Jan(?:uary)?','Feb(?:ruary)?','Mar(?:ch)?','Apr(?:il)?','May','Jun(?:e)?','Jul(?:y)?','Aug(?:ust)?','Sep(?:tember)?','Oct(?:ober)?','Nov(?:ember)?','Dec(?:ember)?'];
 return new RegExp(`(?:\\b${months[m-1]}\\s+0?${d},?\\s*${y}\\b|\\b0?${d}\\s+${months[m-1]}\\s+${y}\\b|\\b0?${d}\\s+0?${m}月\\s+${y}\\b)`,'i').test(text);
}
// The only wording a no-payment notice or a yearless due date may have: one of a few fixed phrases, or a month and day
// ("Nov 19", "11月19日"). Used with the page evidence below, and alone where that evidence was already checked: the
// connector bridge (#1117) sends these two records to the PWA with this title and without the evidence.
const NO_PAYMENT_TITLE=/^(?:暫時毋須付款|暂时毋须付款|No payment (?:is )?(?:required|due)|Payment not required at this time|You (?:don['’]t|do not) have a payment due right now)(?:[。.!！])?$/i;
const MONTH_DAYS=[31,29,31,30,31,30,31,31,30,31,30,31];
export function billingTitle(key,title){
 if(typeof title!=='string'||title.length>60)return false;
 if(key==='paymentStatus')return NO_PAYMENT_TITLE.test(title);
 if(key!=='duePartial')return false;
 const en=title.match(/^(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?) (\d{1,2})$/i);
 if(en){const day=Number(en[2]);return day>=1&&day<=MONTH_DAYS[['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'].indexOf(en[1].slice(0,3).toLowerCase())];}
 // Day first, as Amex UK prints it ("5 January"): both orders are real month-and-day titles, each checked on its own calendar.
 const uk=title.match(/^(\d{1,2}) (jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)$/i);
 if(uk){const day=Number(uk[1]);return day>=1&&day<=MONTH_DAYS[['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'].indexOf(uk[2].slice(0,3).toLowerCase())];}
 const zh=title.match(/^(\d{1,2})月\s*(\d{1,2})日$/);if(!zh)return false;
 const month=Number(zh[1]),day=Number(zh[2]);
 return month>=1&&month<=12&&day>=1&&day<=MONTH_DAYS[month-1];
}
// Incomplete dates are display-only observations. They never enter date arithmetic.
export function billingObservation(item){
 if(item.kind!=='billing'||item.value!==null||item.date||item.status!=='unknown')return false;
 if(!billingTitle(item.key,item.title))return false;
 const evidence=item.evidence.replace(/^\[C\d+\]\n/,'');
 if(item.key==='paymentStatus')return /^(?:暫時毋須付款|暂时毋须付款|No payment (?:is )?(?:required|due)|Payment not required at this time|You (?:don['’]t|do not) have a payment due right now)(?:[。.!！])?$/i.test(item.title)&&canonicalEvidence(evidence)===canonicalEvidence(item.title);
 if(item.key!=='duePartial')return false;
 // An English month and day printed with the minimum, as in "$35.00 due Nov 19".
 const en=item.title.match(/^(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?) (\d{1,2})$/i);
 if(en){const month=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'].indexOf(en[1].slice(0,3).toLowerCase()),day=Number(en[2]),valid=day>=1&&day<=[31,29,31,30,31,30,31,31,30,31,30,31][month],printed=evidence.split('\n').map(l=>l.trim());if(/^your payment is due on$/i.test(printed[0]))return valid&&printed.length===2&&printed[1].toLowerCase()===item.title.toLowerCase();return valid&&new RegExp('\\bdue '+item.title+'$','i').test(canonicalEvidence(evidence))&&/^(?:total )?min(?:imum)? payment due:?$/i.test(evidence.split('\n')[0].trim());}
 const dmy=item.title.match(/^(\d{1,2}) ([A-Za-z]{3,9})$/);
 if(dmy){const month=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'].indexOf(dmy[2].slice(0,3).toLowerCase()),day=Number(dmy[1]),printed=evidence.split('\n').map(l=>l.trim());return month>=0&&day>=1&&day<=[31,29,31,30,31,30,31,31,30,31,30,31][month]&&/^your payment is due on$/i.test(printed[0])&&printed.length===2&&printed[1].toLowerCase()===item.title.toLowerCase();}
 const m=item.title.match(/^(\d{1,2})月\s*(\d{1,2})日$/);if(!m)return false;
 const month=Number(m[1]),day=Number(m[2]);
 return month>=1&&month<=12&&day>=1&&day<=[31,29,31,30,31,30,31,31,30,31,30,31][month-1]&&/^(?:還款到期日|还款到期日|繳款到期日|缴款到期日|付款到期日|請於此日期或之前付款|请于此日期或之前付款|Payment due date)[:：]?$/i.test(evidence.split('\n')[0])&&canonicalEvidence(evidence.split('\n').slice(1).join('\n'))===canonicalEvidence(item.title);
}
export function validateModel(raw,snapshot){
 if(!raw||Object.keys(raw).some(k=>!['items','nextLinkId'].includes(k))||!Array.isArray(raw.items)||raw.items.length>80||JSON.stringify(raw).length>150000)throw Error('invalid_model_output');
 const items=[],rejected=[];
 for(const item of raw.items){
  const alias=snapshot.aliases.find(c=>c.id===item?.cardId);
  const reject=reason=>rejected.push(reason);
  if(!item||!KINDS.includes(item.kind)||!alias||Object.keys(item).some(k=>!['kind','cardId','key','title','value','currency','date','status','evidence'].includes(k))){reject('schema');continue;}
  if(!['key','title','evidence','date','currency','status'].every(k=>clean(item[k]))||item.evidence.length<4||!snapshot.blocks.some(b=>canonicalEvidence(b.text).includes(canonicalEvidence(item.evidence)))){reject('evidence');continue;}
  if(!['posted','pending','added','available','unknown','on','off','activated','requires_activation','redeemed','locked'].includes(item.status)||!['USD','HKD','CAD','GBP','CNY','points'].includes(item.currency)){reject('unit');continue;}
  if(['activated','requires_activation','redeemed','locked'].includes(item.status)&&(item.kind!=='benefit'||item.key!=='entitlement')){reject('unit');continue;}
  if(item.kind!=='billing'&&['on','off'].includes(item.status)){reject('unit');continue;}
  const evidence=item.evidence.replace(/\s*,\s*/g,'').replaceAll(',','').replace(/\s+(?=\.\d)/g,'');
  if(item.value!==null&&(!Number.isFinite(item.value)||Math.abs(item.value)>1e9||![...evidence.matchAll(/[-−]?(?:\d+(?:\.\d+)?)/g)].some(m=>Math.abs(Number(m[0].replace('−','-')))===Math.abs(item.value)))){reject('number');continue;}
  if(item.date&&!evidenceDate(item.date,item.evidence,snapshot.bank==='Amex UK'?'dmy':snapshot.bank.startsWith('Amex ')||snapshot.region==='US'?'mdy':snapshot.bank==='SC HK'?'dmy':undefined)){reject('date');continue;}
  if(snapshot.aliases.length>1&&!item.evidence.includes('['+item.cardId+']')){reject('card_scope');continue;}
  if(item.kind==='card'&&snapshot.bank.startsWith('Amex ')&&!/^https:\/\/global\.americanexpress\.com\/(?:dashboard|overview)(?:[/?#]|$)/.test(snapshot.page)){reject('card_page');continue;}
  if(item.kind==='card'&&(!['balance','available','statement','statementClosing','minimum','creditLimit'].includes(item.key)||item.value===null||item.currency!==alias.currency||(!['balance','statementClosing'].includes(item.key)&&item.value<0))){reject('card');continue;}
  if(item.kind==='billing'){
   if(item.value!==null||item.currency!==alias.currency||!['due','autopay','paymentStatus','duePartial','statementDate'].includes(item.key)){reject('billing');continue;}
   if(['paymentStatus','duePartial'].includes(item.key)&&!billingObservation(item)){reject('billing');continue;}
   if(item.key==='paymentStatus'&&raw.items.some(x=>x?.cardId===item.cardId&&((x.kind==='card'&&x.key==='minimum'&&x.value>0)||(x.kind==='billing'&&['due','duePartial'].includes(x.key))))){reject('billing_conflict');continue;}
   if(item.key==='due'&&(!item.date||item.status!=='unknown')){reject('billing');continue;}
   // A Citi statement closing date: a full date on its own labelled line (#788).
   if(item.key==='statementDate'&&(snapshot.bank!=='Citi US'||!item.date||item.status!=='unknown'||!/^statement closing \S/i.test(canonicalEvidence(item.evidence.replace(/^\[C\d+\]\n/,''))))){reject('billing');continue;}
   if(item.key==='autopay'){
    const text=canonicalEvidence(item.evidence),on=/\b(?:AutoPay|Automatic payments)\s*[:：-]?\s*(?:On|Enabled)\b/i.test(text)||/You(?:'|’)ve scheduled your automatic payment/i.test(text),off=/\b(?:AutoPay|Automatic payments)\s*[:：-]?\s*(?:Off|Disabled)\b/i.test(text);
    if(item.date||!['on','off'].includes(item.status)||on===off||(item.status==='on'?!on:!off)){reject('billing');continue;}
   }
  }
  if(item.kind==='transaction'&&(item.currency!==alias.currency||!item.title||!item.evidence.includes(item.title)||item.value===null||!item.date||!['posted','pending','unknown'].includes(item.status))){reject('transaction');continue;}
  if(item.kind==='reward'&&(item.value===null||item.value<0||!item.key||!item.evidence.toLowerCase().includes(item.key.toLowerCase()))){reject('pool');continue;}
  if(item.kind==='offer'&&(!item.title||!['added','available'].includes(item.status)||!item.evidence.includes(item.title))){reject('offer');continue;}
  if(item.kind==='offer'){const e=item.evidence,added=/Success Added|Added to Card|Registered to Card|已儲存至卡中|已储存至卡中|(?:^|\n)Added(?: \d+ of \d+)?(?: selected)?(?:\n|$)/i.test(e),available=/\bAvailable\b|\bAdd (?:Offer|to (?:your )?Card)\b|可用|(?<!已)儲存至卡中|(?<!已)储存至卡中/i.test(e);if(item.status==='added'?!added:!available){reject('offer_status');continue;}}
  if(item.kind==='benefit'){
   if(!item.title||!item.evidence.includes(item.title)||item.currency!==alias.currency){reject('benefit');continue;}
   if(item.key==='entitlement'){const labels={activated:/\bActivated\b/,requires_activation:/Activation required|需要登記|需要登记/,redeemed:/\bRedeemed\b/,locked:/\bLocked\b/};if(item.value!==null||!['unknown',...Object.keys(labels)].includes(item.status)||(item.status!=='unknown'&&(!labels[item.status].test(item.evidence)||Object.values(labels).filter(re=>re.test(item.evidence)).length!==1))){reject('benefit');continue;}}
   else if(item.value===null||item.value<0){reject('benefit');continue;}
   if(item.key==='spend_progress'){const text=canonicalEvidence(item.evidence),amounts=[...text.matchAll(/(?:HK\$\s*([\d,]+(?:\.\d{2})?)\s*(?:已簽賬|已签账)|(?:已簽賬|已签账)\s*HK\$\s*([\d,]+(?:\.\d{2})?))/g)].map(m=>Number((m[1]||m[2]).replaceAll(',','')));const ratio=/Spend & unlock more benefits/.test(text)&&text.match(/\$([\d,]+(?:\.\d{2})?)\s*\/\s*\$([\d,]+(?:\.\d{2})?)/);if(ratio)amounts.push(Number(ratio[1].replaceAll(',','')));if(!amounts.length||!amounts.every(v=>v===item.value)){reject('benefit_progress');continue;}}
   if(['credit_progress','credit_limit','spend_limit'].includes(item.key)){const ratio=item.evidence.match(/\$([\d,]+(?:\.\d{2})?)\s*\/\s*\$([\d,]+(?:\.\d{2})?)/),which=item.key==='credit_progress'?1:2;if(!ratio||Number(ratio[which].replaceAll(',',''))!==item.value||(item.key==='spend_limit'&&!item.evidence.includes('Spend & unlock more benefits'))){reject('benefit_progress');continue;}}
  }
  items.push({...item,cardId:alias.cardId,bank:snapshot.bank,region:snapshot.region,capturedAt:snapshot.capturedAt,page:snapshot.page,method:'ai',evidence:item.evidence});
 }
 return {items,rejected,nextLinkId:snapshot.links.some(l=>l.id===raw.nextLinkId)?raw.nextLinkId:null};
}
export function recordKey(i){
 if(i.kind==='benefit')return [i.kind,i.bank,i.cardId,i.key,i.title,i.date,i.currency].join('|');
 if(i.kind==='reward')return [i.kind,i.bank,i.region,i.cardId,canonicalProgramme(i.key),i.currency].join('|');
 if(i.kind==='transaction')return [i.kind,i.bank,i.cardId,i.currency,i.key||`${i.date}|${i.title}|${i.value}|${i.currency}|${i.status}`].join('|');
 return [i.kind,i.bank,i.cardId,i.key||i.title,['card','billing'].includes(i.kind)?i.currency:'',i.kind==='benefit'?i.date:''].join('|');
}
export function mergeRecords(old,items){const map=new Map(old.map(i=>[recordKey(i),i]));for(const i of items){const key=recordKey(i),prev=map.get(key);if(!prev||Date.parse(prev.capturedAt)<Date.parse(i.capturedAt)||(Date.parse(prev.capturedAt)===Date.parse(i.capturedAt)&&!(prev.method==='rules'&&i.method==='ai')))map.set(key,i);}return [...map.values()];}
