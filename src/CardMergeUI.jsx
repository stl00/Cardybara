import React,{useEffect,useRef,useState} from 'react';
import {Alert,Button,Modal,Radio,Space,Typography} from 'antd';
import {t} from './i18n';
import {preselectedMerges} from './frictionDefaults.js';
import {useBackLayer} from './backLayer.js';
import {undoKey,unannounced} from './cardMergeFlow.js';
const {Paragraph,Text}=Typography;
const label=c=>c.name+(c.tail?` · ${c.tail}`:'');
export const NOTICE_MS=10000;
const pageVisible=()=>typeof document==='undefined'||document.visibilityState!=='hidden';
/**
 * Says once, for all new merges together, that cards were merged (#1637). It floats over the page, closes itself after
 * NOTICE_MS of being seen, and waits while the pointer or the keyboard focus is on it. The undo record is not the
 * notice: it stays, and the card's ⋯ menu offers it.
 */
export function CardMergeNotice({undos,hold=false,onShown,onUndo}){
 const [shown,setShown]=useState([]),[visible,setVisible]=useState(pageVisible),[hover,setHover]=useState(false),[focus,setFocus]=useState(false);
 const left=useRef(NOTICE_MS),budgetFor=useRef(null),taken=useRef(new Set());
 useEffect(()=>{const see=()=>setVisible(pageVisible());document.addEventListener('visibilitychange',see);return()=>document.removeEventListener('visibilitychange',see);},[]);
 // `hold`: the wallet is asking a merge question, which the notice must not cover; it speaks afterwards.
 useEffect(()=>{
  const fresh=unannounced(undos).filter(u=>!taken.current.has(undoKey(u)));
  if(!visible||hold||!fresh.length)return;
  for(const u of fresh)taken.current.add(undoKey(u));
  const told=onShown(fresh);
  if(told.length)setShown(old=>[...old,...told]);
 },[undos,visible,hold]);
 // A merge undone from the menu, or whose undo window ended, leaves the notice.
 const live=shown.filter(s=>undos.some(u=>undoKey(u)===undoKey(s))),count=live.length;
 const close=()=>{setShown([]);setHover(false);setFocus(false);};
 useEffect(()=>{
  if(!count||!visible||hold||hover||focus)return;
  // A merge that joins the notice gives all of it the full time again.
  if(budgetFor.current!==shown){budgetFor.current=shown;left.current=NOTICE_MS;}
  const from=Date.now(),timer=setTimeout(close,left.current);
  return()=>{clearTimeout(timer);left.current=Math.max(0,left.current-(Date.now()-from));};
 },[shown,count>0,visible,hold,hover,focus]);
 if(!count||hold)return null;
 const one=count===1?live[0]:null;
 // A touch leaves no pointer behind, so only a mouse pauses by hovering.
 return <div className="card-merge-notice"
  onPointerEnter={e=>{if(e.pointerType==='mouse')setHover(true);}} onPointerLeave={()=>setHover(false)}
  onFocus={e=>{if(e.target.matches(':focus-visible'))setFocus(true);}} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setFocus(false);}}>
  <Alert type="info" showIcon closable={{onClose:close,'aria-label':t('关闭')}}
   title={one?t('{0} 已和银行读到的同一张卡合并，你填写的内容都保留了。',[one.manual.name]):t('{0} 张卡已和银行读到的合并',[count])}
   description={one?undefined:t('要撤销，打开那张卡，在右上角 ⋯ 里选“撤销合并”。')}
   action={one&&<Button size="small" onClick={()=>{close();onUndo(one);}}>{t('撤销合并')}</Button>}/>
 </div>;
}
/** One prompt for every case the wallet cannot settle alone: pick the manual card that is the bank card, or none. */
export function CardMergeQuestions({questions,onAnswer,onLater}){
 const [picked,setPicked]=useState(()=>preselectedMerges(questions));
 useBackLayer(questions.length>0,onLater);
 if(!questions.length)return null;
 const answers=()=>questions.map(q=>({bankId:q.bank.id,candidates:q.manual.map(c=>c.id),manualId:picked[q.bank.id]&&picked[q.bank.id]!=='none'?picked[q.bank.id]:null,decided:!!picked[q.bank.id]})).filter(a=>a.decided);
 return <Modal open title={t('这是同一张卡吗？')} className="card-merge-modal" onCancel={onLater}
  footer={<Space><Button className="card-merge-later" onClick={onLater}>{t('稍后再说')}</Button><Button className="card-merge-ok" type="primary" disabled={!answers().length} onClick={()=>onAnswer(answers())}>{t('确定')}</Button></Space>}>
  <Paragraph type="secondary">{t('银行读到了下面的卡。钱包里有手动添加的卡可能就是同一张；选“合并”后，你填写的内容、费用和福利记录都会保留在一张卡上。')}</Paragraph>
  {questions.map(q=><div key={q.bank.id} className="card-merge-question" style={{marginBottom:16}}>
   <Text strong>{label(q.bank)}</Text>
   <Radio.Group style={{display:'block',marginTop:8}} value={picked[q.bank.id]} onChange={e=>setPicked(p=>({...p,[q.bank.id]:e.target.value}))}>
    <Space direction="vertical">
     {q.manual.map(c=><Radio key={c.id} value={c.id}>{t('与 {0} 合并',[label(c)])}</Radio>)}
     <Radio value="none">{t('都不是同一张卡')}</Radio>
    </Space>
   </Radio.Group>
  </div>)}
 </Modal>;
}
