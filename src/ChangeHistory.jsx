import React,{useEffect,useState} from 'react';
import {App,Button,Empty,Typography} from 'antd';
import {t,useI18n} from './i18n';
import {ChangeLine,SourceTag} from './ChangeReview.jsx';
import {canUndo,historyEntries,undoChanges} from './changeReview.js';
import {CHANGE_LOG_EVENT} from './changeLog.js';
const {Paragraph,Text}=Typography;
const pad=n=>String(n).padStart(2,'0');
/** The saved time in the user's own clock. A set written on a device whose clock was ahead can read later than it was. */
export const atText=at=>{const d=new Date(at);return Number.isFinite(d.getTime())?`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`:'';};

/** What each set of changes did and who made it, newest first, each with Undo while something in it can still be undone. */
export default function ChangeHistory({cards,storage=globalThis.localStorage,io:ioProp,language='zh-CN',onChanged}){
 useI18n();const {message}=App.useApp(),[sets,setSets]=useState(()=>historyEntries(storage)),[busy,setBusy]=useState(null);
 useEffect(()=>{const load=()=>setSets(historyEntries(storage));window.addEventListener(CHANGE_LOG_EVENT,load);window.addEventListener('storage',load);return()=>{window.removeEventListener(CHANGE_LOG_EVENT,load);window.removeEventListener('storage',load);};},[storage]);
 const undo=async set=>{
  setBusy(set.id);
  try{
   const io=ioProp||await (async()=>{const [a,b]=await Promise.all([import('./personalStore.js'),import('./costStore.js')]);return {readBenefitEvents:a.readBenefitEvents,appendBenefitEvents:a.appendBenefitEvents,readCostEvents:b.readCostEvents};})();
   const r=await undoChanges(set.id,{storage,io,cards});
   if(r.ok){message.success(r.refused.length?t('撤销了一部分；{0} 项之后又改过，保持原样。',[r.refused.length]):t('已撤销。'));onChanged?.();}
   else message.warning(t(r.code==='not_saved'?'没能撤销，什么都没有改。':'没能撤销：这些值之后又改过。'));
  }catch{message.error(t('没能撤销，什么都没有改。'));}finally{setBusy(null);setSets(historyEntries(storage));}
 };
 if(!sets.length)return <Empty className="change-history-empty" image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('还没有通过助手或智能体写入的修改。')}/>;
 return <div className="change-history">
  {sets.map(set=><section key={set.id} className="change-set" data-source={set.source}>
   <div className="change-set-head"><SourceTag source={set.source} agent={set.agent}/><Text type="secondary" className="change-time">{atText(set.at)}</Text>
    {canUndo(set)?<Button className="change-undo" size="small" loading={busy===set.id} onClick={()=>undo(set)}>{t('撤销')}</Button>:<Text type="secondary">{t('已全部撤销')}</Text>}</div>
   {set.changes.map(c=><ChangeLine key={c.n} change={c} cards={cards} language={language}/>)}
  </section>)}
  <Paragraph type="secondary" className="change-time-note">{t('时间以记录它的设备为准，可能和实际时间有出入。')}</Paragraph>
 </div>;
}
