// #1464: which picture the install coach shows, and where its arrow points, for the phone browser in use. Pure functions
// over the user agent, so tests need no browser. The arrow points at the browser's own button, which a page cannot see;
// the place is each browser's default layout, and every step also carries the button's picture in case the user moved it.
import {browserPlatform,isStandalone} from './webFirstLaunch.js';

export const OPEN_INSTALL_EVENT='cardybara-open-install';
export const openInstallCoach=()=>window.dispatchEvent(new Event(OPEN_INSTALL_EVENT));

// Browsers inside other apps (WeChat, QQ, Weibo, Facebook, Instagram, Line, 小红书): none of them can add to the Home Screen.
const IN_APP=/MicroMessenger|\bQQ\/|Weibo|FBAN|FBAV|Instagram|\bLine\/|xhsdiscover|XiaoHongShu/i;
const OTHER_IOS=/CriOS|FxiOS|EdgiOS|OPT\/|OPiOS/;

/**
 * Null when there is nothing to coach (a desktop browser, or the installed app). `steps` are picture names in order,
 * `arrow` is where the first button is: 'bottom' (centre), 'bottom-right', 'top-right'.
 */
export function installCoach({platform=browserPlatform(),standalone=isStandalone(),userAgent=globalThis.navigator?.userAgent||''}={}){
 if(standalone||(platform!=='ios'&&platform!=='android'))return null;
 if(IN_APP.test(userAgent))return {kind:'in-app',steps:['more','browser'],arrow:'top-right'};
 if(platform==='android')return {kind:'android',steps:['menu','add'],arrow:'top-right'};
 // An iPad (it may call itself a Mac) and the other iPhone browsers keep Share at the top right.
 if(!/iPhone|iPod/.test(userAgent)||OTHER_IOS.test(userAgent))return {kind:'ios-top',steps:['share','add'],arrow:'top-right'};
 // Safari 26 moved Share into the ⋯ button at the bottom right. Its user agent keeps an old iOS number, so read Version/.
 const safari=Number(/Version\/(\d+)/.exec(userAgent)?.[1]||0);
 return safari>=26?{kind:'safari-26',steps:['more','share','add'],arrow:'bottom-right'}:{kind:'safari',steps:['share','add'],arrow:'bottom'};
}
