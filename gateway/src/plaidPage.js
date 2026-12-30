// The Plaid Link page the Worker serves at GET /v2/plaid/link (plaid.js, PLAID_PLAN.md). A Manifest V3 extension may
// not load remote script, so Link runs here, on the gateway's own origin, in a normal browser tab the extension opens.
// It is also the OAuth redirect_uri: Plaid sends the user back to this exact URL with ?oauth_state_id=..., and the page
// resumes Link with the same link_token and receivedRedirectUri.
//
// The page knows the user only by the one-time link-session handle in its URL fragment (#s=pls_...), which it moves
// into localStorage at once and strips from the address bar; the handle names the user and the link_token on the
// server, never anything else. Tokens are never logged or shown. CSP: scripts only from this page (nonce) and
// cdn.plaid.com, frames only cdn.plaid.com, network only this origin and Plaid.
//
// The hosted wallet (PWA) opens this page in its own window (a home-screen PWA has no tabs), so the page sends it back:
// `&r=<origin>` in the fragment names the wallet's origin, and the page follows it only when it is exactly one of the
// gateway's listed web origins (ALLOWED_ORIGINS, embedded below by the server), never any other URL. The extension
// passes no `r` and its tab is simply closed. A new link goes back to `#plaid-added`, where the wallet lands on the new
// card (#677); a wallet built before that hash shows its Overview. A repair or the back link goes to `#settings`.
//
// The iPhone Home Screen app opens this page in Safari with `&app=1` and no `r` (#1466): a bank's app returns to Safari, and
// Safari cannot open the Home Screen app, so the page then says to go back to the icon instead of redirecting.
const LINK_SCRIPT='https://cdn.plaid.com/link/v2/stable/link-initialize.js';

const nonce=()=>{const b=crypto.getRandomValues(new Uint8Array(16));let s='';for(const x of b)s+=String.fromCharCode(x);return btoa(s);};

// Plain script, no build step: it must run as written in any current browser. Copy is in the wallet's three languages.
const SCRIPT=`(()=>{
const KEY='cardybara-plaid-link-v1',MAX_AGE=60*60*1000,RETURN_ORIGINS=__RETURN_ORIGINS__;
// The wallet's own language comes along as &l= (#1466) and is kept for the OAuth return; without one, the browser's decides.
const LANGS=['zh-CN','zh-TW','en-US'];
let kept=null;try{kept=JSON.parse(localStorage.getItem(KEY)||'null');}catch{}
const lm=/[#&]l=([A-Za-z-]+)/.exec(location.hash),nav=navigator.language||'';
const lang=[lm&&lm[1],!/[#&]s=/.test(location.hash)&&kept&&kept.lang].find(l=>LANGS.includes(l))||(/^zh-(tw|hk|mo)|^zh-hant/i.test(nav)?'zh-TW':/^zh/i.test(nav)?'zh-CN':'en-US');
// \`lost\` is an OAuth return that finds no handle (#862): on iOS a bank can send the user back into Safari, whose storage is
// not the Home Screen app's, so nothing expired; it says where to finish instead. \`home\` is a flow finished in Safari for the
// Home Screen app (#1466): the way back is the icon. Plaid's own window has no Chinese and
// plaid.js always asks for \`en\`, so the footer says so.
const T={
'zh-CN':{
 title:'添加信用卡',lead:'通过 Plaid 连接你的美国信用卡，余额、账单、还款日和 APR 会自动同步到卡疲扒拉。',
 s1:'选择发卡银行',s2:'在银行页面登录并授权',s3:'勾选要添加的信用卡',
 p1:'只读：能看余额、账单和交易，不能动钱',p2:'银行密码只交给银行和 Plaid，卡疲扒拉看不到',
 only:'只显示信用卡账户',foot:'银行连接由 Plaid 提供，它的窗口只有英文',open:'添加信用卡',loading:'正在准备…',done:'已连接。可以关闭这个标签页，回到卡疲扒拉点「同步」。',
 repaired:'已重新连接。可以关闭这个标签页。',duplicate:'这张卡所在的登录已经连接过了，没有再次添加。可以关闭这个标签页。',
 expired:'这个连接链接已失效。请回到卡疲扒拉重新点「添加信用卡」。',cancelled:'已取消。需要时可以再试一次。',
 failed:'连接没有完成。',retry:'重试',unavailable:'连接服务暂时不可用，请稍后再试。',
 limit:'Plaid 连接名额已用完，暂时不能添加新的银行连接。已连接的卡照常同步。',back:'返回卡疲扒拉',backDone:'已连接，正在返回卡疲扒拉…',
 lost:'银行把你送回了另一个浏览器窗口，所以这次没有连接任何卡。请从主屏幕打开卡疲扒拉（或回到你开始添加的那个标签页），再点一次「添加信用卡」。',
 home:{linked:'连接成功！回到主屏幕，点开卡疲扒拉，新卡会自动出现。',repaired:'已重新连接。回到主屏幕，点开卡疲扒拉。',duplicate:'这张卡所在的登录已经连接过了，没有再次添加。回到主屏幕，点开卡疲扒拉。'}
},
'zh-TW':{
 title:'新增信用卡',lead:'透過 Plaid 連接你的美國信用卡，餘額、帳單、還款日和 APR 會自動同步到卡疲扒拉。',
 s1:'選擇發卡銀行',s2:'在銀行頁面登入並授權',s3:'勾選要新增的信用卡',
 p1:'唯讀：能看餘額、帳單和交易，不能動錢',p2:'銀行密碼只交給銀行和 Plaid，卡疲扒拉看不到',
 only:'只顯示信用卡帳戶',foot:'銀行連接由 Plaid 提供，它的視窗只有英文',open:'新增信用卡',loading:'正在準備…',done:'已連接。可以關閉這個分頁，回到卡疲扒拉點「同步」。',
 repaired:'已重新連接。可以關閉這個分頁。',duplicate:'這張卡所在的登入已經連接過了，沒有再次新增。可以關閉這個分頁。',
 expired:'這個連接連結已失效。請回到卡疲扒拉重新點「新增信用卡」。',cancelled:'已取消。需要時可以再試一次。',
 failed:'連接沒有完成。',retry:'重試',unavailable:'連接服務暫時無法使用，請稍後再試。',
 limit:'Plaid 連接名額已用完，暫時不能新增銀行連接。已連接的卡照常同步。',back:'返回卡疲扒拉',backDone:'已連接，正在返回卡疲扒拉…',
 lost:'銀行把你送回了另一個瀏覽器視窗，所以這次沒有連接任何卡。請從主畫面打開卡疲扒拉（或回到你開始新增的那個分頁），再點一次「新增信用卡」。',
 home:{linked:'連接成功！回到主畫面，點開卡疲扒拉，新卡會自動出現。',repaired:'已重新連接。回到主畫面，點開卡疲扒拉。',duplicate:'這張卡所在的登入已經連接過了，沒有再次新增。回到主畫面，點開卡疲扒拉。'}
},
'en-US':{
 title:'Add a credit card',lead:'Connect your US credit card through Plaid, and its balance, statements, due date and APR sync to Cardybara on their own.',
 s1:'Pick your card issuer',s2:'Sign in on your bank\u2019s page',s3:'Tick the cards to add',
 p1:'Read-only: sees balances, statements and transactions, cannot move money',p2:'Your bank password goes only to your bank and Plaid',
 only:'Only credit card accounts are shown',foot:'Bank connection by Plaid',open:'Add a credit card',loading:'Getting ready…',done:'Connected. You can close this tab and press Sync in Cardybara.',
 repaired:'Reconnected. You can close this tab.',duplicate:'This login is already connected, so nothing was added. You can close this tab.',
 expired:'This link has expired. Go back to Cardybara and press Add a credit card again.',cancelled:'Cancelled. You can try again any time.',
 failed:'The connection did not finish.',retry:'Try again',unavailable:'The connection service is unavailable. Please try again later.',
 limit:'All Plaid connection slots are in use, so no new bank can be added right now. Cards already connected keep syncing.',back:'Back to Cardybara',backDone:'Connected. Going back to Cardybara…',
 lost:'Your bank sent you back to a different browser window, so nothing was connected. Open Cardybara from your Home Screen (or the tab where you started) and press Add a credit card again.',
 home:{linked:'Connected! Go to your Home Screen and open Cardybara. The new card shows up by itself.',repaired:'Reconnected. Go to your Home Screen and open Cardybara.',duplicate:'This login is already connected, so nothing was added. Go to your Home Screen and open Cardybara.'}
}}[lang],HOME=T.home;
const $=id=>document.getElementById(id);
document.documentElement.lang=lang;
for(const k of ['title','lead','s1','s2','s3','p1','p2','only','foot'])$(k).textContent=T[k];
const button=$('open'),status=$('status'),backLink=$('back');
const say=(text,kind)=>{status.textContent=text;status.className=kind||'';};
// The handle: from the fragment on first load (then only in localStorage), from localStorage on the OAuth return.
// The wallet's origin to go back to travels the same way, and only an exact listed origin is kept.
let handle=null,back=null,app=false;
const m=/[#&]s=(pls_[A-Za-z0-9_-]{43})/.exec(location.hash);
const listed=o=>typeof o==='string'&&RETURN_ORIGINS.includes(o)?o:null;
const rm=/[#&]r=([^&]*)/.exec(location.hash);
let asked=null;try{asked=rm?decodeURIComponent(rm[1]):null;}catch{}
try{
 if(m){handle=m[1];app=/[#&]app=1(?:&|$)/.test(location.hash);back=app?null:listed(asked);localStorage.setItem(KEY,JSON.stringify({handle,back,app,lang,at:Date.now()}));}
 else{const v=kept;if(v&&Date.now()-v.at<MAX_AGE){handle=v.handle;app=v.app===true;back=app?null:listed(v.back);}}
}catch{if(m){handle=m[1];back=app?null:listed(asked);}}
// Where the wallet shows its Plaid panel (the web wallet's settings page).
const backUrl=back?back+'/#settings':null;
// After a new link the wallet shows the new card itself.
const addedUrl=back?back+'/#plaid-added':null;
if(backUrl){backLink.href=backUrl;backLink.textContent=T.back;backLink.hidden=false;}
const goBack=url=>{if(url){backLink.href=url;setTimeout(()=>location.replace(url),1200);}};
if(m)history.replaceState(null,'',location.pathname+location.search);
const forget=()=>{try{localStorage.removeItem(KEY);}catch{}};
const isLimit=code=>['TRIAL_CONNECTION_LIMIT','CREDITS_EXHAUSTED','ADDITION_LIMIT','plaid_limit'].includes(code);
const oauthReturn=new URLSearchParams(location.search).has('oauth_state_id');
const post=async(path,body)=>{
 const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store',credentials:'omit'});
 let data=null;try{data=await r.json();}catch{}
 return {ok:r.ok,status:r.status,data};
};
let handler=null,mode='new';
async function start(){
 button.disabled=true;say(T.loading,'busy');
 if(!handle){say(oauthReturn?T.lost:T.expired,'error');return;}
 let r;
 try{r=await post('/v2/plaid/link/token',{handle});}catch{say(T.unavailable,'error');return;}
 if(!r.ok){if(r.data?.error?.code==='link_expired'){forget();say(T.expired,'error');}else if(isLimit(r.data?.error?.code))say(T.limit,'error');else say(T.unavailable,'error');return;}
 mode=r.data.mode;
 if(handler){try{handler.destroy();}catch{}}
 handler=Plaid.create({
  token:r.data.linkToken,
  ...(oauthReturn?{receivedRedirectUri:location.href}:{}),
  onLoad:()=>{if(oauthReturn)handler.open();else{button.disabled=false;say('');}},
  onSuccess:async(publicToken,meta)=>{
   button.disabled=true;say(T.loading,'busy');
   const metadata={institution:meta?.institution?{institution_id:meta.institution.institution_id}:null,
    accounts:(meta?.accounts||[]).map(a=>({mask:a.mask,subtype:a.subtype})),link_session_id:meta?.link_session_id||null};
   let c;
   try{c=await post('/v2/plaid/link/complete',mode==='update'?{handle,metadata}:{handle,publicToken,metadata});}catch{say(T.unavailable,'error');return;}
   forget();
   // Done: the button has nothing left to do, so only the message (and the way back) stays.
   if(c.ok&&['linked','repaired','duplicate'].includes(c.data?.status))button.hidden=true;
   if(app&&c.ok&&Object.hasOwn(HOME,c.data?.status))say(HOME[c.data.status],'ok');
   else if(c.ok&&c.data?.status==='linked'){say(backUrl?T.backDone:T.done,'ok');goBack(addedUrl);}
   else if(c.ok&&c.data?.status==='repaired'){say(backUrl?T.backDone:T.repaired,'ok');goBack(backUrl);}
   else if(c.ok&&c.data?.status==='duplicate')say(T.duplicate,'ok');
   else if(c.data?.error?.code==='link_expired')say(T.expired,'error');
   else if(isLimit(c.data?.error?.code))say(T.limit,'error');
   else say(T.failed,'error');
   if(oauthReturn)history.replaceState(null,'',location.pathname);
  },
  onExit:async(err,meta)=>{
   // User abandonment (no error) needs nothing; an error is shown with Plaid's display message when it has one.
   try{await post('/v2/plaid/link/exit',{handle,error:err?{error_type:err.error_type||null,error_code:err.error_code||null}:null,linkSessionId:meta?.link_session_id||null,status:meta?.status||null});}catch{}
   if(err&&isLimit(err.error_code))say(T.limit,'error');
   else if(err){say((err.display_message||T.failed),'error');button.textContent=T.retry;}
   else say(T.cancelled,'info');
   button.disabled=false;
  }
 });
}
button.textContent=T.open;
button.addEventListener('click',()=>{if(handler)handler.open();});
start();
})();`;

// Capybara brown, as the wallet shows it: the values antd makes from src/theme.js. tests/theme-contrast.test.mjs compares
// the surfaces, the main colour and the error background, and checks that all text is readable.
const STYLE=`:root{color-scheme:light dark;--bg:#f8f4ee;--fg:#1e1610;--muted:#73675c;--line:#ebe3d9;--accent:#6b4529;--accent-hover:#785a41;--on-accent:#fff;--tint:#f3e7da;
 --ok:#237804;--ok-bg:#f0faeb;--ok-line:#b7eb8f;--err:#c2261c;--err-bg:#fdecea;--err-line:#f3b8b2;--info-bg:#f5eee6;--card:#fff;--shadow:0 1px 2px rgba(30,22,16,.04),0 8px 24px rgba(30,22,16,.08)}
@media (prefers-color-scheme:dark){:root{--bg:#161310;--fg:#fff8f0;--muted:#b2a79c;--line:#352d27;--card:#211c18;--tint:#392b20;--accent:#bb9472;--accent-hover:#d1b89f;--on-accent:#2a1a0d;
 --ok:#73d13d;--ok-bg:#162312;--ok-line:#274916;--err:#ff7f75;--err-bg:#2c1b1b;--err-line:#5b3431;--info-bg:#2b2520;--shadow:0 8px 24px rgba(0,0,0,.4)}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;min-height:100dvh;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:24px 16px;
 background:radial-gradient(1200px 480px at 50% -10%,var(--tint),transparent 70%),var(--bg);color:var(--fg);
 font:15px/1.55 system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;-webkit-font-smoothing:antialiased}
main{width:100%;max-width:440px;padding:32px 28px 28px;background:var(--card);border:1px solid var(--line);border-radius:18px;box-shadow:var(--shadow)}
.brand{display:flex;align-items:center;gap:10px;margin-bottom:22px;font-weight:600;font-size:15px;letter-spacing:.01em}
.mark{width:36px;height:36px;flex:none}
h1{font-size:24px;line-height:1.25;margin:0 0 8px;letter-spacing:-.01em}
#lead{margin:0 0 22px;color:var(--muted)}
.steps{list-style:none;margin:0 0 20px;padding:0;display:grid;gap:10px;counter-reset:s}
.steps li{display:flex;align-items:center;gap:12px;font-weight:500}
.steps b{flex:none;width:26px;height:26px;border-radius:50%;display:grid;place-items:center;background:var(--tint);color:var(--accent);font-size:13px;font-weight:700}
.trust{list-style:none;margin:0 0 24px;padding:14px 16px;display:grid;gap:8px;background:var(--info-bg);border-radius:12px;font-size:13.5px;color:var(--muted)}
.trust li{display:flex;align-items:flex-start;gap:10px}
.trust svg{flex:none;width:16px;height:16px;margin-top:2px;color:var(--ok)}
button{display:flex;width:100%;height:48px;align-items:center;justify-content:center;font:inherit;font-weight:600;font-size:16px;border:0;border-radius:12px;
 background:var(--accent);color:var(--on-accent);cursor:pointer;transition:background .15s,transform .05s}
button:hover:not(:disabled){background:var(--accent-hover)}button:active:not(:disabled){transform:translateY(1px)}
button:focus-visible{outline:3px solid color-mix(in srgb,var(--accent) 40%,transparent);outline-offset:2px}
button:disabled{opacity:.55;cursor:default}button[hidden]{display:none}
#status{margin-top:16px;padding:12px 14px;border-radius:12px;border:1px solid var(--line);background:var(--info-bg);font-size:14px;display:flex;gap:10px;align-items:flex-start}
#status:empty{display:none}
#status.ok{color:var(--ok);background:var(--ok-bg);border-color:var(--ok-line)}
#status.error{color:var(--err);background:var(--err-bg);border-color:var(--err-line)}
#status.busy{color:var(--muted);border-color:transparent;background:transparent;justify-content:center;padding:4px}
#status.busy::before{content:"";flex:none;width:16px;height:16px;margin-top:2px;border-radius:50%;border:2px solid var(--line);border-top-color:var(--accent);animation:spin .8s linear infinite}
#status.ok::before{content:"\\2713";font-weight:700}#status.error::before{content:"!";font-weight:700;width:1em;text-align:center}
#back{display:block;margin-top:16px;text-align:center;color:var(--accent);text-decoration:none;font-weight:500}#back:hover{text-decoration:underline}#back[hidden]{display:none}
footer{margin-top:18px;font-size:12.5px;color:var(--muted);text-align:center}
@keyframes spin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){#status.busy::before{animation-duration:2.4s}button{transition:none}}
@media (max-width:480px){body{justify-content:flex-start;padding:16px 12px}main{padding:24px 20px 22px;border-radius:16px}h1{font-size:22px}}`;

// The logo's drawing, the same as public/cardybara.svg: the Worker serves no files, so it is inlined. A test compares the two.
const MARK=`<rect x="3" y="17" width="61" height="44" rx="12" fill="#1677FF"/><path d="M3 31h61" stroke="#4096FF" stroke-width="7"/><rect x="8" y="42" width="9" height="11" rx="2.5" fill="#B7D7FF"/><path d="M11 42v11m-3-6h9" stroke="#6BA6F2" stroke-width="1"/><g transform="translate(3.5 5.2) scale(0.72)"><g stroke="#493B31" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M39 26c-6 0-8-8-3-9 4-1 6 2 7 5M74 30c9 1 12-10 5-12-5-1-9 2-11 7" fill="#94694A"/><path d="M33 38c2-12 11-19 24-19 16 0 26 9 27 23 1 5 1 8 0 13-2 13-12 19-31 19S21 68 21 56c0-8 6-12 12-18Z" fill="#D3AE7F"/><path d="M29 60c0-10 7.4-15.5 18-15.5S65 50 65 60c0 8.800-7.400 11.500-18 11.500S29 68.800 29 60Z" fill="#8A6044"/><path d="M46 54.500v8m-6-10 6 2 6-2" stroke-width="2.8"/><path d="M38 38h4.500m20 0h5"/><g transform="translate(57 19) scale(.86)"><path d="M-9-7c0-6 4-9 9-9s9 3 9 9-4 8-9 8-9-2-9-8Z" fill="#F0A24A"/><path d="M0-16c1-5 6-6 10-4-1 4-5 6-10 4Z" fill="#8DA36B"/></g></g></g>`;

/** The Link page as a Response with its own strict CSP. `returnOrigins`: the web origins it may send the user back to. */
export function linkPage({returnOrigins=[]}={}){
 const n=nonce();
 // JSON in a script: escape '<' so no listed value can close the element.
 const script=SCRIPT.replace('__RETURN_ORIGINS__',JSON.stringify(returnOrigins.filter(o=>typeof o==='string')).replace(/</g,'\\u003c'));
 const html=`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer"><title>Cardybara · Plaid</title><style nonce="${n}">${STYLE}</style></head>
<body><main><header class="brand"><svg class="mark" viewBox="0 0 68 68" fill="none" aria-hidden="true">${MARK}</svg><span>Cardybara</span></header>
<h1 id="title"></h1><p id="lead"></p>
<ol class="steps"><li><b>1</b><span id="s1"></span></li><li><b>2</b><span id="s2"></span></li><li><b>3</b><span id="s3"></span></li></ol>
<ul class="trust"><li><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg><span id="p1"></span></li><li><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg><span id="p2"></span></li><li><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/></svg><span id="only"></span></li></ul>
<button id="open" type="button" disabled></button><div id="status" role="status" aria-live="polite"></div><a id="back" hidden></a></main>
<footer id="foot"></footer>
<script nonce="${n}" src="${LINK_SCRIPT}"></script><script nonce="${n}">${script}</script></body></html>`;
 const csp=[`default-src 'none'`,`script-src 'nonce-${n}' https://cdn.plaid.com`,`style-src 'nonce-${n}'`,`style-src-attr 'unsafe-inline'`,`frame-src https://cdn.plaid.com`,
  `connect-src 'self' https://*.plaid.com`,`img-src 'self' data: https://*.plaid.com`,`base-uri 'none'`,`form-action 'none'`,`frame-ancestors 'none'`].join('; ');
 return new Response(html,{status:200,headers:{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':csp,'Cache-Control':'no-store',
  'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY'}});
}
