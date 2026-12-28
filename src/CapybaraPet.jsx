import React,{useEffect,useRef,useState} from 'react';
import {Button,Popover,Space,Typography} from 'antd';
import {useI18n} from './i18n';
import PetDrawing from './PetDrawing';
import {PET_FOOD,PET_KEY,PET_KINDS,feedPet,petLabel,petWords,readPet,writePet} from './pets.js';
import './capybara-pet.css';
// Phones (#501): the pet keeps at least GAP px above the bottom tab bar (`.mobile-tabbar`, 56 px plus the home-indicator
// inset), and stays away from the assistant page, where the assistant itself is the capybara.
const GAP=10,TABBAR=56,PHONE='(max-width: 767px)';
let probe=null;
const safeBottom=()=>{if(!probe){probe=document.createElement('div');probe.style.cssText='position:fixed;bottom:0;height:0;visibility:hidden;pointer-events:none;padding-bottom:env(safe-area-inset-bottom)';document.body.appendChild(probe);}return parseFloat(getComputedStyle(probe).paddingBottom)||0;};
// The lowest y the pet may reach: the tab bar's top when it is on screen; on a phone before it mounts, where it will be.
function floorY(){
 const bar=document.querySelector('.mobile-tabbar');
 if(bar&&getComputedStyle(bar).display!=='none')return bar.getBoundingClientRect().top;
 return window.matchMedia?.(PHONE).matches?window.innerHeight-TABBAR-safeBottom():window.innerHeight;
}
// A first load of `#agent` also opens the assistant (main.jsx), so it counts as the assistant page here too.
const onAdvisor=()=>typeof location!=='undefined'&&['#advisor','#agent'].includes(location.hash);
function load(){try{return readPet(localStorage.getItem(PET_KEY))}catch{return readPet(null)}}
export default function CapybaraPet(){
 const {language}=useI18n();const [saved]=useState(load),[kind,setKind]=useState(saved.kind),[hidden,setHidden]=useState(saved.hidden),[fed,setFed]=useState(saved.fed),[pos,setPos]=useState(saved.pos),[mood,setMood]=useState('idle'),[line,setLine]=useState(''),[open,setOpen]=useState(false);const timer=useRef(),speech=useRef(),drag=useRef(null),dragged=useRef(false),host=useRef(null);
 const s=petWords(language,kind);
 const [advisor,setAdvisor]=useState(onAdvisor);
 const clamp=p=>{const w=host.current?.offsetWidth||112,h=host.current?.offsetHeight||100;return {x:Math.max(4,Math.min(window.innerWidth-w-4,p.x)),y:Math.max(72,Math.min(floorY()-GAP-h,p.y))};};
 useEffect(()=>{const h=()=>setAdvisor(onAdvisor());window.addEventListener('hashchange',h);return()=>window.removeEventListener('hashchange',h)},[]);
 useEffect(()=>{try{localStorage.setItem(PET_KEY,writePet({hidden,kind,fed,pos}))}catch{}},[hidden,kind,fed,pos]);
 useEffect(()=>{const resize=()=>setPos(p=>p?clamp(p):p);resize();window.addEventListener('resize',resize);return()=>window.removeEventListener('resize',resize)},[advisor,hidden]);
 useEffect(()=>{const id=setInterval(()=>{if(document.hidden||hidden||open||drag.current)return;setMood(m=>m==='sleep'?m:Math.random()<.35?'wander':'idle')},14000);return()=>clearInterval(id)},[hidden,open]);
 useEffect(()=>()=>{clearTimeout(timer.current);clearTimeout(speech.current)},[]);
 const say=text=>{clearTimeout(speech.current);setLine(text);speech.current=setTimeout(()=>setLine(''),4200)};
 const play=(state,text)=>{clearTimeout(timer.current);setMood(state);say(text);if(state!=='sleep')timer.current=setTimeout(()=>setMood('idle'),3200)};
 const swap=next=>{if(next===kind)return;setKind(next);play('happy',petWords(language,next).hello)};
 const touch=()=>{if(dragged.current)return;setOpen(!open);play('happy',s.happy)};
 const begin=e=>{if(e.button!==0)return;const r=host.current.getBoundingClientRect();dragged.current=false;drag.current={x:e.clientX,y:e.clientY,left:r.left,top:r.top};e.currentTarget.setPointerCapture(e.pointerId)};
 const move=e=>{const d=drag.current;if(!d)return;if(Math.hypot(e.clientX-d.x,e.clientY-d.y)>5){dragged.current=true;setOpen(false);setPos(clamp({x:d.left+e.clientX-d.x,y:d.top+e.clientY-d.y}))}};
 const end=()=>{drag.current=null};
 const key=e=>{const delta={ArrowLeft:[-16,0],ArrowRight:[16,0],ArrowUp:[0,-16],ArrowDown:[0,16]}[e.key];if(!delta)return;e.preventDefault();const r=host.current.getBoundingClientRect();setPos(clamp({x:r.left+delta[0],y:r.top+delta[1]}))};
 if(advisor)return null;
 if(hidden)return <button className="capy-restore" aria-label={s.restore} title={s.restore} onClick={()=>{setHidden(false);say(s.hello)}}><PetDrawing kind={kind} size={28}/></button>;
 return <div ref={host} className={'capy-companion capy-'+mood} style={pos?{left:pos.x,top:pos.y,right:'auto',bottom:'auto'}:undefined}>
 {line&&!open&&<div className="capy-speech" role="status">{line}</div>}
 <Popover open={open} trigger={[]} placement="top" title={<Space><PetDrawing kind={kind} size={26}/>{s.name}</Space>} content={<div className="capy-menu"><Typography.Paragraph type="secondary" style={{fontSize:12,marginBottom:12}}>{line||s.hello}</Typography.Paragraph><Space orientation="vertical" size={6} style={{width:'100%'}}><Button block onClick={()=>play('happy',s.happy)}>{s.pet}</Button><Button block onClick={()=>{setFed(f=>feedPet(f,kind));play('eating',s.yum)}}>{PET_FOOD[kind]} {s.feed}</Button><Button block onClick={()=>{if(mood==='sleep')play('idle',s.hello);else play('sleep',s.nap)}}>{mood==='sleep'?s.wake:s.sleep}</Button><div className="capy-kinds" role="group" aria-label={s.swap}><Typography.Text type="secondary" className="capy-kinds-title">{s.swap}</Typography.Text>{PET_KINDS.map(k=><Button key={k} className="capy-kind" type={k===kind?'primary':'default'} ghost={k===kind} aria-pressed={k===kind} onClick={()=>swap(k)}><PetDrawing kind={k} size={40}/><span>{petLabel(language,k)}</span></Button>)}</div><Button type="text" block onClick={()=>setOpen(false)}>{s.close}</Button><Button type="text" block onClick={()=>{setOpen(false);setHidden(true)}}>{s.hide}</Button></Space><Typography.Paragraph type="secondary" style={{fontSize:11,margin:'12px 0 0'}}>{s.fed.replace('{0}',fed[kind])}<br/>{s.hint}</Typography.Paragraph></div>}>
 <button className="capy-pet-button" aria-label={s.pet} title={s.hint} onClick={touch} onPointerDown={begin} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onKeyDown={key}><PetDrawing kind={kind} mood={mood}/></button>
 </Popover></div>;
}
