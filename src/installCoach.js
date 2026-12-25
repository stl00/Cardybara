// #1464: which picture the install coach shows, and where its arrow points, for the phone browser in use. Pure functions
// over the user agent, so tests need no browser. The arrow points at the browser's own button, which a page cannot see;
// the place is each browser's default layout, and every step also carries the button's picture in case the user moved it.
import {browserPlatform,isStandalone} from './webFirstLaunch.js';

export const OPEN_INSTALL_EVENT='cardybara-open-install';
export const openInstallCoach=()=>window.dispatchEvent(new Event(OPEN_INSTALL_EVENT));

// Shown once per browser, apart from the text guide's flag: on Android the installed app shares this browser's storage, and
// it still shows the text guide.
export const COACH_KEY='cardybara.installCoachSeen';
export function readCoachSeen(storage=globalThis.localStorage){try{return storage?.getItem(COACH_KEY)==='1';}catch{return false;}}
export function markCoachSeen(storage=globalThis.localStorage){try{storage?.setItem(COACH_KEY,'1');}catch{/* it may show again */}}

// A browser inside another app cannot add to the Home Screen. The ones known to keep ⋯ at the top right get the arrow. The
// rest are told by what they lack: a real iPhone browser names Safari/, an Android WebView says `; wv)`.
const TOP_RIGHT_MENU=/MicroMessenger|\bQQ\/|Weibo/i;
const IN_APP=/FBAN|FBAV|Instagram|\bLine\/|xhsdiscover|XiaoHongShu|GSA\/|; wv\)/i;
const smallScreen=(s=globalThis.screen)=>!!s&&Math.min(s.width,s.height)<600;

/**
 * Null when there is nothing to coach (a desktop browser, or the installed app). `steps` are picture names in order,
 * `arrow` is where the first button is: 'bottom' (centre), 'bottom-left', 'bottom-right', 'top-right', or 'none' where that is not known.
 */
export function installCoach({platform=browserPlatform(),standalone=isStandalone(),userAgent=globalThis.navigator?.userAgent||'',small=smallScreen()}={}){
 if(standalone||(platform!=='ios'&&platform!=='android'))return null;
 if(TOP_RIGHT_MENU.test(userAgent))return {kind:'in-app',steps:['more','browser'],arrow:'top-right'};
 if(IN_APP.test(userAgent)||(platform==='ios'&&!/Safari\//.test(userAgent)))return {kind:'in-app',steps:['browser'],arrow:'none'};
 if(platform==='android'){
  if(/SamsungBrowser\//.test(userAgent))return {kind:'android',steps:['bars','add'],arrow:'bottom-right'};
  return {kind:'android',steps:['menu','add'],arrow:/Firefox\/|EdgA\/|OPR\//.test(userAgent)?'none':'top-right'};
 }
 if(/FxiOS|EdgiOS|OPT\/|OPiOS/.test(userAgent))return {kind:'ios-other',steps:['share','add'],arrow:'none'};
 // Chrome on iPhone, and any iPad browser, keep Share at the top right. An iPhone asking for desktop pages also calls
 // itself a Mac; its screen gives it away.
 if(/CriOS/.test(userAgent)||!(/iPhone|iPod/.test(userAgent)||(small&&!/iPad/.test(userAgent))))return {kind:'ios-top',steps:['share','add'],arrow:'top-right'};
 // Safari 26 moved Share into the ⋯ button at the bottom right. Its user agent keeps an old iOS number, so read Version/.
 // Safari 27 (seen in the 27.3 simulator) has Tabs there; its page menu is left of the address, and the share sheet shows Add
 // to Home Screen only after its ⌄ button.
 const version=Number(/Version\/(\d+)/.exec(userAgent)?.[1]||0);
 if(version>=27)return {kind:'safari-27',steps:['lines','share','expand','add'],arrow:'bottom-left'};
 return version===26?{kind:'safari-26',steps:['more','share','add'],arrow:'bottom-right'}:{kind:'safari',steps:['share','add'],arrow:'bottom'};
}
