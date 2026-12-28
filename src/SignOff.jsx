import React, {useEffect, useRef} from 'react';
import {HOLD_MS, revealFor} from './signoffPull.js';

// The flag is drawn rather than an emoji: there is no Texas flag emoji (the US-TX subdivision tag sequence is not
// recommended for general interchange and renders as a black flag on most systems). Proportions follow the
// statute: 2:3 flag, blue hoist one third of the length, star point-to-point three quarters of the hoist width.
function TexasFlag(){
 return <svg className="signoff-flag" viewBox="0 0 30 20" width="27" height="18" aria-hidden="true" focusable="false">
  <rect width="30" height="10" fill="#fff"/>
  <rect y="10" width="30" height="10" fill="#bf0a30"/>
  <rect width="10" height="20" fill="#002868"/>
  <polygon fill="#fff" points="5,6.25 5.842,8.841 8.567,8.841 6.363,10.443 7.204,13.034 5,11.433 2.796,13.034 3.637,10.443 1.433,8.841 4.158,8.841"/>
  <rect x=".25" y=".25" width="29.5" height="19.5" fill="none" stroke="rgba(0,0,0,.12)" strokeWidth=".5"/>
 </svg>;
}

// The brand sign-off, hidden past the end of every page. A page that scrolls inside its own box (the assistant's
// conversation) passes that box as `scroller`; every other page scrolls the document. It is English in every language on purpose: it is a signature,
// not interface copy. The handwriting face comes from the system (no web font, so no extra request). It stays in the
// accessibility tree while closed, so a screen reader still finds it.
export default function SignOff({scroller}){
 const wrap=useRef(null);
 useEffect(()=>{
  const el=wrap.current,inner=el.firstChild,root=document.documentElement;
  let raw=0,shown=0,touchY=null,touchX=0,engagedAt=null,slack=0,idle=0,hold=0,lastWheel=-Infinity,armed=false;
  const box=()=>scroller?.current||null;
  const atEnd=()=>{const b=box();return b?b.scrollTop+b.clientHeight>=b.scrollHeight-shown-2:innerHeight+scrollY>=root.scrollHeight-shown-2;};
  const show=px=>{
   shown=px;el.style.transition='none';inner.style.transition='none';
   el.style.height=`${px}px`;inner.style.opacity=String(Math.min(1,px/inner.offsetHeight));
   const b=box();(b||window).scrollTo({top:(b||root).scrollHeight,behavior:'instant'}); // the app scrolls smoothly; this must track the finger
  };
  const close=()=>{
   el.style.transition='height .45s cubic-bezier(.2,.9,.3,1)';inner.style.transition='opacity .3s';
   el.style.height='0px';inner.style.opacity='0';shown=0;raw=0;
  };
  const release=()=>{
   clearTimeout(hold);
   if(shown>=inner.offsetHeight*.9)hold=setTimeout(close,HOLD_MS);else close();
  };
  const pull=delta=>{clearTimeout(hold);raw=Math.max(0,raw+delta);show(revealFor(raw,inner.offsetHeight));};
  // Only a pull on the page itself counts: never while typing (the keyboard is up), inside an overlay, while the page is
  // scroll-locked, on something dragged by itself (the companion), or over an area that scrolls up and down on its own.
  // A row that scrolls sideways does count: only an up-and-down pull gets this far.
  const elsewhere=t=>{
   if(document.body.style.overflow==='hidden'||!(t instanceof Element))return true;
   if(document.activeElement?.matches('input:not([type=radio],[type=checkbox]),textarea,[contenteditable="true"]'))return true;
   if(t.closest('.ant-modal-wrap,.ant-drawer,.ant-select-dropdown,.ant-dropdown,.ant-popover,.capy-companion'))return true;
   for(let n=t;n&&n!==document.body&&n!==root&&n!==box();n=n.parentElement){
    const st=getComputedStyle(n);
    if(/auto|scroll/.test(st.overflowY)&&n.scrollHeight>n.clientHeight+1)return true;
   }
   return false;
  };
  // On a row that scrolls sideways, wait until the finger clearly moves up, so a swipe that starts a little tilted still
  // scrolls the row. Anywhere else the first move decides, because iOS only lets the first move stop its own bounce.
  const onRow=t=>{for(let n=t;n&&n!==document.body;n=n.parentElement)if(n.scrollWidth>n.clientWidth+1&&/auto|scroll/.test(getComputedStyle(n).overflowX))return true;return false;};
  // A pull has to start at the end: a scroll that arrives there and goes on is still an ordinary scroll.
  const onTouchStart=e=>{
   engagedAt=null;touchX=e.touches[0].clientX;
   touchY=!atEnd()||elsewhere(e.target)?null:e.touches[0].clientY;slack=touchY!=null&&onRow(e.target)?10:0;
  };
  const onTouchMove=e=>{
   if(touchY==null)return;const y=e.touches[0].clientY,dx=Math.abs(e.touches[0].clientX-touchX);
   if(engagedAt==null){
    if(dx>8&&dx>Math.abs(y-touchY)){touchY=null;return;} // a sideways swipe stays one until the finger lifts
    if(touchY-y>slack&&touchY-y>dx&&atEnd())engagedAt=y;else return;
   }
   if(y>engagedAt&&!shown){engagedAt=null;touchY=y;return;} // reversed before opening: give the page back
   if(e.cancelable)e.preventDefault(); // our own resistance replaces the browser's bounce here
   raw=0;pull(engagedAt-y);
  };
  const onTouchEnd=()=>{if(engagedAt!=null)release();touchY=engagedAt=null;};
  const onWheel=e=>{
   const dy=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?innerHeight:1);
   // The same for the wheel: what is left of a trackpad flick comes without a pause and never arms it.
   if(e.timeStamp-lastWheel>200)armed=atEnd();
   lastWheel=e.timeStamp;
   if(!shown&&!raw&&(!armed||dy<=Math.abs(e.deltaX)||!atEnd()||elsewhere(e.target)))return;
   if(dy<0){clearTimeout(idle);clearTimeout(hold);close();return;} // scrolling back up closes it at once
   pull(dy);clearTimeout(idle);idle=setTimeout(release,160);
  };
  addEventListener('touchstart',onTouchStart,{passive:true});
  addEventListener('touchmove',onTouchMove,{passive:false});
  addEventListener('touchend',onTouchEnd);addEventListener('touchcancel',onTouchEnd);
  addEventListener('wheel',onWheel,{passive:true});
  return ()=>{
   clearTimeout(idle);clearTimeout(hold);
   removeEventListener('touchstart',onTouchStart);removeEventListener('touchmove',onTouchMove);
   removeEventListener('touchend',onTouchEnd);removeEventListener('touchcancel',onTouchEnd);removeEventListener('wheel',onWheel);
  };
 },[]);
 return <div className="signoff-reveal" ref={wrap}><p className="settings-signoff"><TexasFlag/><span>Made with love in Texas by a very sleepy capybara</span></p></div>;
}
