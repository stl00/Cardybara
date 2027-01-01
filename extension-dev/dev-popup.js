import {POPUP_WORDS,bankRow,fill} from './read-core.js';
import {LANGUAGES,LANGUAGE_NAMES,popupLanguage,bankName,bankMark} from './popup-i18n.js';
const lang=popupLanguage(),t=POPUP_WORDS[lang],$=id=>document.getElementById(id);
document.documentElement.lang=lang;
const ask=m=>chrome.runtime.sendMessage(m).catch(()=>null);
const sameDay=at=>new Date(at).toDateString()===new Date().toDateString();
const time=at=>new Date(at).toLocaleString(lang,sameDay(at)?{hour:'2-digit',minute:'2-digit'}:{month:'numeric',day:'numeric'});
const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e;};
// One click on a bank does it all (#1597): the worker opens or focuses the bank's page, and the guide there takes over.
async function read(bank){
 for(const b of document.querySelectorAll('#banks button'))b.disabled=true;
 const r=await ask({type:'dev-read-now',bank});
 if(r?.ok&&r.outcome==='started'){window.close();return;}
 $('status').textContent=t.failed;shown='';void follow();
}
let shown='';
function render({read:state,running,active,disabled=[]}){
 const now=JSON.stringify([state.banks,running,active,disabled]);if(now===shown)return;shown=now;
 $('active').hidden=!active;if(active)$('active-text').textContent=fill(active.waiting?t.waiting:t.running,bankName(active.bank,lang));
 $('banks').replaceChildren(...Object.keys(state.skips||{}).map(bank=>{
  const r=bankRow(state,bank,t,time,disabled),li=el('li'),b=el('button','bank pick-bank');b.type='button';b.disabled=running||r.off;
  b.append(bankMark(bank),el('span','name',bankName(bank,lang)),el('span','info',r.info));if(!r.off)b.append(el('span','go','›'));
  b.onclick=()=>read(bank);li.append(b);return li;
 }));
}
$('title').textContent=t.title;$('note').textContent=t.note;$('wallet').textContent=t.wallet+' ↗';$('stop').textContent=t.stop;
for(const l of LANGUAGES){const o=el('option',null,LANGUAGE_NAMES[l]);o.value=l;o.selected=l===lang;$('language').append(o);}
$('language').onchange=async e=>{try{localStorage.setItem('cardybara-language',e.target.value);await chrome.storage.local.set({'cardybara-language':e.target.value});}finally{location.reload();}};
$('stop').onclick=async()=>{const r=await ask({type:'dev-read-stop'});if(r?.ok)render(r);};
// Opening the popup and following a run only read what is stored: no tab is touched until a bank is clicked.
const follow=()=>ask({type:'dev-read-poll'}).then(r=>{if(r?.ok)render(r);});
void follow();setInterval(follow,2000);
