// Bank-page guide, in the extension isolated world. No input values, cookies,
// credentials, page scripts or network responses are accessed.
function cardyGuidePageReady(config,doc=document){
 const visible=e=>e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden';
 if([...doc.querySelectorAll('input[type=password]')].some(visible))return false;
 // SC HK prints no masked tail on its signed-in pages, whether or not cards are registered. A code prompt is not signed in yet.
 if(config.bank==='SC HK')return /\/nfs\/ibank\//.test(location.pathname)&&!([...doc.querySelectorAll('input[type=text],input[type=tel],input[type=number]')].some(visible)&&/one.?time|security code|verification code|sms|驗證碼|验证码|保安編碼/i.test(doc.body?.innerText||''));
 if(config.tails.length)return config.tails.some(t=>new RegExp('(?:^|[^0-9])'+t+'(?:[^0-9]|$)').test(doc.body?.innerText||''));
 // Chase's, Amex's, Citi's and BOA's selectors are the recipe's page data (#1175, #1192, #1311, config.page); without it the page is not ready.
 const chase=config.bank==='Chase'?config.page?.selectors?.overview:null,amex=config.bank.startsWith('Amex ')?config.page?.selectors?.accounts:null;
 const selector=config.bank==='Chase'?chase&&chase.cardGroup+' '+chase.accountButton:config.bank.startsWith('Amex ')?amex?.signedIn:'h1,h2,h3,[role="option"],.account-detail-row,[id^="tile-"][id$="-name"]';
 if(!selector)return false;
 // HSBC prints full numbers in its account rows, and the selected card has its own number field.
 if(config.bank==='HSBC HK'&&[...doc.querySelectorAll('[id^="account-container-"],#account-number-value')].some(e=>visible(e)&&/(?<!\d)\d{4}[- ]\d{4}[- ]\d{4}[- ]\d{4}(?!\d)/.test(e.innerText||'')))return true;
 if(config.bank==='Citi US'){const link=config.page?.selectors?.accounts?.detailsLink,sep=config.page?.labels?.cardLine?.tailSeparator;if(typeof link!=='string'||typeof sep!=='string')return false;const tailed=new RegExp(sep.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\s*\\d{4,5}$');if([...doc.querySelectorAll(link)].some(e=>tailed.test((e.innerText||e.textContent||'').trim())))return true;}
 if(config.bank==='BOA'){const group=config.page?.selectors?.accounts?.group,sep=config.page?.labels?.cardLine?.tailSeparator;if(typeof group!=='string'||typeof sep!=='string')return false;const tailed=new RegExp('\\s'+sep.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\s\\d{4,5}$');if([...doc.querySelectorAll(group)].flatMap(g=>[...g.querySelectorAll('a')]).some(e=>visible(e)&&tailed.test((e.innerText||'').trim())))return true;}
 return [...doc.querySelectorAll(selector)].some(e=>visible(e)&&/(?:[•●*xX]{2,}\s*|\.{3}\s*|\bending\s+(?:in\s+)?|尾號\s*|尾号\s*)(\d{4,5})(?!\d)/i.test(e.innerText||''));
}
// What the bar says (#1596). Every engine status lands in one of four states, so the user always knows whose turn it is:
// signin (theirs), reading (ours), done, problem. No engine word is shown. Pure, so every status can be tested.
// var, not const: the file is injected again on every update, and a second const of the same name would throw.
var CARDY_GUIDE_WORDS={
 'zh-CN':{signin:'请在这里登录 {0}',signinHint:'登录后我会自动开始读，密码只交给银行',confirm:'去手机上确认一下',confirmHint:'{0} 在等你确认，确认后我接着读',reading:'Cardybara 正在读 {0}',readingHint:'只看不改，请先别动这个页面',readingCards:'共 {1} 张卡 · 只看不改，请先别动这个页面',done:'读完啦',doneCards:'读完啦，{1} 张卡已更新',doneHint:'可以关掉这个页面了',partial:'读完了，有几项没读到',partialHint:'没读到的保留原来的数据',
  notfound:'这个页面上没找到卡片',notfoundHint:'打开能看到所有卡的首页，再读一次',slow:'这次没读成',slowHint:'原来的数据没有改动，再试一次就好',moved:'页面换了，我先停下来',stopped:'已经停下来了',stoppedHint:'原来的数据没有改动',expired:'等太久，我先休息了',lost:'我和插件断开了',restartHint:'从插件或钱包里重新点一次就好',notyet:'还没看到你的卡片，登录后打开卡片首页',busy:'我还在读另一家，等一下再点',
  read:'我登录好了',retry:'再读一次',wallet:'回到钱包',stop:'停止',fold:'收起',unfold:'展开',close:'关闭',label:'Cardybara 读取引导'},
 'zh-TW':{signin:'請在這裡登入 {0}',signinHint:'登入後我會自動開始讀，密碼只交給銀行',confirm:'去手機上確認一下',confirmHint:'{0} 在等你確認，確認後我接著讀',reading:'Cardybara 正在讀 {0}',readingHint:'只看不改，請先別動這個頁面',readingCards:'共 {1} 張卡 · 只看不改，請先別動這個頁面',done:'讀完啦',doneCards:'讀完啦，{1} 張卡已更新',doneHint:'可以關掉這個頁面了',partial:'讀完了，有幾項沒讀到',partialHint:'沒讀到的保留原來的資料',
  notfound:'這個頁面上沒找到卡片',notfoundHint:'打開能看到所有卡的首頁，再讀一次',slow:'這次沒讀成',slowHint:'原來的資料沒有改動，再試一次就好',moved:'頁面換了，我先停下來',stopped:'已經停下來了',stoppedHint:'原來的資料沒有改動',expired:'等太久，我先休息了',lost:'我和插件斷開了',restartHint:'從插件或錢包裡重新點一次就好',notyet:'還沒看到你的卡片，登入後打開卡片首頁',busy:'我還在讀另一家，等一下再點',
  read:'我登入好了',retry:'再讀一次',wallet:'回到錢包',stop:'停止',fold:'收起',unfold:'展開',close:'關閉',label:'Cardybara 讀取引導'},
 'en-US':{signin:'Sign in to {0} here',signinHint:'I start reading by myself after that. Your password goes only to the bank',confirm:'Confirm on your phone',confirmHint:'{0} is waiting for you. I carry on after that',reading:'Cardybara is reading {0}',readingHint:'Looking only, changing nothing. Please leave this page alone',readingCards:'{1} cards · looking only. Please leave this page alone',done:'All done',doneCards:'All done, {1} cards updated',doneHint:'You can close this page',partial:'Done, but a few items were missing',partialHint:'Those keep their earlier values',
  notfound:'No cards on this page',notfoundHint:'Open the page that lists all your cards, then read again',slow:'That read did not work',slowHint:'Your earlier data is unchanged. Try once more',moved:'The page changed, so I stopped',stopped:'Stopped',stoppedHint:'Your earlier data is unchanged',expired:'That was a long wait, so I am resting',lost:'I lost touch with the extension',restartHint:'Start again from the extension or your wallet',notyet:'I cannot see your cards yet. Sign in and open the card overview',busy:'Still reading another bank. Try again in a moment',
  read:'I\'m signed in',retry:'Read again',wallet:'Back to wallet',stop:'Stop',fold:'Collapse',unfold:'Expand',close:'Close',label:'Cardybara reading guide'}
};
// Chinese when any of the browser's languages is, unless the popup's choice (config.lang) says otherwise.
function cardyGuideLanguage(chosen,languages=[]){
 if(Object.hasOwn(CARDY_GUIDE_WORDS,chosen||''))return chosen;
 const zh=languages.find(l=>/^zh/i.test(l));return zh?/^zh-(?:TW|HK|MO|Hant)/i.test(zh)?'zh-TW':'zh-CN':'en-US';
}
var cardyBankName=bank=>({BOA:'Bank of America','SC HK':'Standard Chartered'})[bank]||String(bank).replace(/ (?:US|HK|CA)$/,'');
function cardyGuideView({status,bank,received=0,cards=0,login=false,ended=null},t){
 const fill=s=>s.replaceAll('{0}',cardyBankName(bank)).replaceAll('{1}',String(status==='updated'?received:cards));
 const view=(state,mood,title,hint,buttons)=>({state,mood,title:fill(t[title]),hint:fill(t[hint]),buttons});
 if(ended)return view('problem','puzzled',ended,'restartHint',['wallet','close']);
 if(status==='updated')return view('done','happy',received>1?'doneCards':'done','doneHint',['wallet','close']);
 if(status==='partial')return view('done','happy','partial','partialHint',['wallet','close']);
 if(status==='cancelled')return view('problem','sit','stopped','stoppedHint',['wallet','close']);
 if(['interrupted','tab_closed','cleared','disconnected'].includes(status))return view('problem','puzzled','stopped','restartHint',['wallet','close']);
 if(status==='needs_confirmation')return view('signin','sit','confirm','confirmHint',['read','stop']);
 // The page asks for a password, whatever the engine is doing: it is the user's turn.
 if(login)return view('signin','sit','signin','signinHint',['stop']);
 if(status==='needs_login')return view('signin','sit','signin','signinHint',['read','stop']);
 if(['no_data','ambiguous'].includes(status))return view('problem','puzzled','notfound','notfoundHint',['retry','stop']);
 if(status==='navigation_changed')return view('problem','puzzled','moved','notfoundHint',['retry','stop']);
 if(['load_error','timeout'].includes(status))return view('problem','puzzled','slow','slowHint',['retry','stop']);
 return view('reading','walk','reading',cards>1?'readingCards':'readingHint',['stop']);
}
// The capybara of the logo (src/PetDrawing.jsx), with moods of its own: it sits while the user signs in, walks along the
// bar in reading glasses while it reads, hops when done and tilts its head when lost.
var CARDY_CAPY=`<svg viewBox="0 0 112 100" aria-hidden="true"><g fill="none" stroke="#493B31" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><g class="body">
<path class="leg b" d="M80 78v12h9" fill="#D3AE7F"/><path class="leg a" d="M58 78v12h9" fill="#D3AE7F"/><path d="M46 62c5-15 25-20 39-13 15 7 20 23 13 35-3 4-8 6-13 6H44Z" fill="#D3AE7F"/>
<g class="head"><g transform="translate(-11 11) scale(.92)"><path class="ear" d="M39 26c-6 0-8-8-3-9 4-1 6 2 7 5M74 30c9 1 12-10 5-12-5-1-9 2-11 7" fill="#94694A"/><path d="M33 38c2-12 11-19 24-19 16 0 26 9 27 23 1 5 1 8 0 13-2 13-12 19-31 19S21 68 21 56c0-8 6-12 12-18Z" fill="#D3AE7F"/><path d="M29 60c0-10 7.400-15.500 18-15.500S65 50 65 60c0 8.800-7.400 11.500-18 11.500S29 68.800 29 60Z" fill="#8A6044"/><path d="M46 54.500v8m-6-10 6 2 6-2" stroke-width="2.8"/>
<g class="eyes open"><path d="M38 38h4.500m20 0h5"/></g><g class="eyes smile"><path d="M36.500 39.500q3.500-5 7 0m17.500 0q3.500-5 7 0"/></g><g class="eyes glasses"><circle cx="39" cy="38" r="8" fill="#fff8f0"/><circle cx="65" cy="38" r="8" fill="#fff8f0"/><path d="M47 38h10"/><g class="pupils"><path d="M39 37v2M65 37v2" stroke-width="4.6"/></g></g>
<g class="orange" transform="translate(57 19) scale(.86)"><path d="M-9-7c0-6 4-9 9-9s9 3 9 9-4 8-9 8-9-2-9-8Z" fill="#F0A24A"/><path d="M0-16c1-5 6-6 10-4-1 4-5 6-10 4Z" fill="#8DA36B"/></g></g></g></g></g>
<path class="heart" d="M98 14c-10-9-15 4 0 12 15-8 10-21 0-12Z" fill="#eb8d8d"/><text class="ask" x="92" y="24" font-family="system-ui,sans-serif" font-size="26" font-weight="700" fill="#6b4529" stroke="#fff8f0" stroke-width="5" paint-order="stroke">?</text></svg>`;
var CARDY_GUIDE_CSS=`:host{all:initial}*{box-sizing:border-box}[hidden]{display:none!important}
.frame{position:fixed;inset:0;border:4px solid #8a5c39;pointer-events:none;border-radius:2px}[data-state=done] .frame,.small .frame{display:none}[data-state=reading] .frame{animation:glow 2.4s ease-in-out infinite}
.dock{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);width:min(560px,calc(100vw - 40px));pointer-events:none;font:14px/1.45 system-ui,"PingFang SC","Microsoft YaHei",sans-serif}.dock.top{bottom:auto;top:96px}
.bar{pointer-events:auto;display:flex;align-items:center;gap:12px;background:#6b4529;color:#fff8f0;border-radius:16px;padding:12px 12px 12px 18px;box-shadow:0 8px 28px rgba(30,22,16,.28)}
.text{flex:1;min-width:0}.title{font-size:16px;font-weight:600}.hint{color:#f3e7da;font-size:13px}nav{display:flex;gap:8px;align-items:center;flex:none}
button{font:inherit;font-weight:500;cursor:pointer;white-space:nowrap;border-radius:10px;padding:7px 12px;border:1px solid #dcc4ab;background:transparent;color:#fff8f0}button:hover{background:#8a5c39}button.primary{background:#fff8f0;color:#4d301b;border-color:#fff8f0}button.primary:hover{background:#f3e7da}button:disabled{opacity:.55;cursor:default}button:focus-visible{outline:2px solid #fff8f0;outline-offset:2px}button.icon{border-color:transparent;padding:7px 9px}
.capy{position:absolute;bottom:calc(100% - 9px);left:14px;width:84px;height:75px}.capy svg{display:block;width:100%;height:100%;overflow:visible}.eyes,.heart,.ask{display:none}.open{display:inline}.body{transform-origin:58px 88px;animation:breathe 4s ease-in-out infinite}.head{transform-origin:46px 74px}.open{transform-origin:52px 38px;animation:blink 4.6s infinite}.orange{transform-box:fill-box}.ear{animation:none}
[data-mood=walk] .capy{animation:stroll 14s linear infinite}[data-mood=walk] svg{animation:turn 14s linear infinite}[data-mood=walk] .body{animation:waddle .56s ease-in-out infinite}[data-mood=walk] .leg.a{animation:step .56s ease-in-out infinite}[data-mood=walk] .leg.b{animation:step .56s ease-in-out -.28s infinite}[data-mood=walk] .open{display:none}[data-mood=walk] .glasses{display:inline}[data-mood=walk] .pupils{animation:look 1.8s ease-in-out infinite}
[data-mood=happy] .body{animation:hop .6s ease-in-out 5}[data-mood=happy] .open{display:none}[data-mood=happy] .smile{display:inline}[data-mood=happy] .heart{display:inline;animation:drift 1.4s ease-in-out infinite}
[data-mood=puzzled] .head{animation:tilt 3s ease-in-out infinite}[data-mood=puzzled] .ask{display:inline;animation:drift 2s ease-in-out infinite}
.small.dock,.small .dock{left:auto;right:16px;transform:none;width:auto}.small .text,.small nav button:not([data-fold]){display:none!important}.small .bar{padding:4px}.small .capy{left:auto;right:0;animation:none}.small svg{animation:none}
@keyframes glow{50%{border-color:#f0a24a}}@keyframes breathe{50%{transform:scaleY(.97)}}@keyframes blink{0%,94%,100%{transform:none}97%{transform:scaleY(.1)}}@keyframes stroll{0%,100%{left:calc(100% - 98px)}48%,52%{left:14px}}@keyframes turn{0%,48%{transform:none}52%,96%{transform:scaleX(-1)}100%{transform:none}}@keyframes waddle{50%{transform:translateY(-2px) rotate(-1.5deg)}}@keyframes step{0%,100%{transform:translateX(-4px)}50%{transform:translate(4px,-2px)}}@keyframes look{0%,100%{transform:translateX(-3px)}50%{transform:translateX(3px)}}@keyframes hop{50%{transform:translateY(-10px) rotate(-3deg)}}@keyframes tilt{0%,100%{transform:rotate(0)}30%,70%{transform:rotate(-9deg)}}@keyframes drift{50%{transform:translateY(-5px);opacity:.6}}
@media(max-width:560px){.bar{flex-direction:column;align-items:stretch;gap:8px}nav{justify-content:flex-end}.small .bar{display:block}}
@media(prefers-reduced-motion:reduce){*{animation:none!important}}`;
(()=>{
 if(self.CardyGuide?.build==='new-user-2')return;
 let config,host,root,timer,observer,t,info={},ended=null,note='',stopped=false,pending=false,autoAttempted=false,stopWanted=false,syncing=false,closed='',placing=0,listening=false;
 const $=s=>root.querySelector(s);
 const visible=e=>e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden';
 const passwords=()=>[...document.querySelectorAll('input[type=password]')].filter(visible);
 // What the user needs to sign in: every field they type in, and the buttons in line with one and at most 320px away.
 const signInParts=()=>{
  const at=e=>e.getBoundingClientRect(),fields=[...document.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=submit]):not([type=button])')].filter(visible).map(at);
  return [...fields,...(fields.length?[...document.querySelectorAll('button,input[type=submit],input[type=button],[role=button]')].filter(visible).map(at).filter(b=>fields.some(f=>b.left<f.right&&b.right>f.left&&b.top-f.bottom<320&&f.top-b.bottom<320)):[])];
 };
 // The bar goes to the end of the page where it covers least of that. The capybara stands on the bar, so it counts too.
 function place(){
  placing=0;if(!host?.isConnected)return;const dock=$('.dock'),box=$('.bar').getBoundingClientRect(),parts=signInParts();
  const covered=top=>parts.filter(r=>r.bottom>top-74&&r.top<top+box.height+8&&r.right>box.left&&r.left<box.right).length;
  dock.classList.toggle('top',covered(96)<covered(innerHeight-20-box.height));
 }
 const replace=()=>{if(host?.isConnected)placing||=requestAnimationFrame(place);};
 const pageReady=()=>cardyGuidePageReady(config);
 async function command(type){return chrome.runtime.sendMessage({type,requestId:crypto.randomUUID(),runId:config.runId,attemptId:config.attemptId});}
 const set=(el,text)=>{if(el.textContent!==text)el.textContent=text;};
 function paint(next){
  if(next)info={...info,...next};if(!root)return;
  const fields=passwords(),view=cardyGuideView({...info,bank:config.bank,login:fields.length>0,ended},t),wrap=$('.wrap');
  wrap.dataset.state=view.state;if(wrap.dataset.mood!==view.mood)wrap.dataset.mood=view.mood;
  set($('[data-phase]'),view.title);set($('[data-progress]'),note||view.hint);
  const read=$('[data-read]'),retry=view.buttons.includes('retry');
  read.hidden=!retry&&!view.buttons.includes('read');set(read,retry?t.retry:t.read);read.disabled=pending;
  $('[data-wallet]').hidden=!view.buttons.includes('wallet');$('[data-stop]').hidden=!view.buttons.includes('stop');$('[data-close]').hidden=!view.buttons.includes('close');$('[data-fold]').hidden=view.buttons.includes('close');
  place();
 }
 function say(text){note=text;paint();}
 async function readPage(manual=false){
  if((stopped&&!manual)||pending||stopWanted)return;
  if(!pageReady()&&!(manual&&!config.tails.length&&!passwords().length)){say(t.notyet);return;}
  pending=true;note='';paint();
  try{const r=await command('guide-read');if(!r?.ok){if(manual)note=t.busy;return;}config.attemptId=r.guide.attemptId;autoAttempted=true;if(!stopWanted)info={...info,...r.guide};}catch{end('lost');}finally{pending=false;paint();if(stopWanted)await command('guide-stop').catch(()=>{});}
 }
 function stopWatching(){stopped=true;clearInterval(timer);observer?.disconnect();}
 function watch(){
  stopped=false;clearInterval(timer);observer?.disconnect();
  // Only watch DOM readiness; never watch key presses or form values.
  observer=new MutationObserver(()=>{replace();if(!pending&&!stopped&&!autoAttempted&&pageReady())void sync();});observer.observe(document.documentElement,{childList:true,subtree:true});
  timer=setInterval(sync,3000);
 }
 function end(why){ended=why;note='';stopWatching();paint();}
 async function sync(){
  if(!host?.isConnected){stopWatching();return;}if(stopped||pending||syncing)return;
  // The limit is on waiting for the user; a read that is under way runs to its own end.
  if(Date.now()>config.expiresAt&&!['queued','opening','navigating','capturing'].includes(info.status)){end('expired');return;}
  syncing=true;const requestAttempt=config.attemptId;
  try{const r=await command('guide-state');if(!r?.ok){if(requestAttempt!==config.attemptId)return;end('stopped');return;}config.attemptId=r.guide.attemptId;if(r.guide.status!==info.status)note='';paint(r.guide);
   if(['cancelled','interrupted','cleared','disconnected','tab_closed','updated','partial'].includes(r.guide.status)){stopWatching();return;}
   if(!autoAttempted&&pageReady()&&['needs_login','needs_confirmation','no_data','timeout','load_error','navigation_changed'].includes(r.guide.status))void readPage();
  }catch{end('lost');}finally{syncing=false;}
 }
 function mount(next){
  if(closed===next.runId+next.attemptId)return;
  if(host?.isConnected){if(config.runId===next.runId&&config.attemptId===next.attemptId){if(stopWanted)return;config={...config,...next};if(next.status!==info.status)note='';if(ended){ended=null;if(!['updated','partial'].includes(next.status))watch();}paint(next);return;}clearInterval(timer);observer?.disconnect();host.remove();pending=false;}
  document.querySelectorAll('#cardybara-bank-guide').forEach(el=>el.remove());
  config=next;t=CARDY_GUIDE_WORDS[cardyGuideLanguage(next.lang,navigator.languages)];info={};ended=null;note='';stopped=false;autoAttempted=false;stopWanted=false;host=document.createElement('div');host.id='cardybara-bank-guide';host.style.cssText='all:initial;position:fixed;inset:0;z-index:2147483647;display:block;pointer-events:none;';root=host.attachShadow({mode:'closed'});
  root.innerHTML=`<style>${CARDY_GUIDE_CSS}</style><div class="wrap"><div class="frame"></div><section class="dock"><div class="capy">${CARDY_CAPY}</div><div class="bar"><div class="text" role="status" aria-live="polite"><div class="title" data-phase></div><div class="hint" data-progress></div></div><nav><button class="primary" data-read></button><button class="primary" data-wallet></button><button data-stop></button><button class="icon" data-fold aria-expanded="true">–</button><button class="icon" data-close>✕</button></nav></div></section></div>`;
  $('.dock').setAttribute('aria-label',t.label);$('[data-wallet]').textContent=t.wallet;$('[data-stop]').textContent=t.stop;$('[data-fold]').setAttribute('aria-label',t.fold);$('[data-close]').setAttribute('aria-label',t.close);
  document.documentElement.append(host);paint(next);
  $('[data-fold]').onclick=e=>{const small=$('.wrap').classList.toggle('small');e.currentTarget.textContent=small?'+':'–';e.currentTarget.setAttribute('aria-expanded',String(!small));e.currentTarget.setAttribute('aria-label',small?t.unfold:t.fold);paint();};
  $('[data-read]').onclick=()=>readPage(true);
  // A run that was replaced, or a reloaded extension, no longer answers: the wallet still opens.
  $('[data-wallet]').onclick=async()=>{const r=await command('guide-wallet').catch(()=>null);if(!r?.ok)open('https://cardybara.dev/#connections','_blank','noopener,noreferrer');};
  $('[data-close]').onclick=()=>{closed=config.runId+config.attemptId;stopWatching();host.remove();};
  $('[data-stop]').onclick=async()=>{stopWanted=true;stopWatching();if(!pending)await command('guide-stop').catch(()=>{});note='';paint({status:'cancelled'});};
  if(!listening){listening=true;addEventListener('scroll',replace,{passive:true,capture:true});addEventListener('resize',replace,{passive:true});}
  watch();void sync();
 }
 self.CardyGuide={mount,build:'new-user-2'};
})();
