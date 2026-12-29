import React,{useEffect,useMemo,useRef,useState} from 'react';
import {Alert,App,Button,Checkbox,Input,Modal,Select,Space,Tag,Typography} from 'antd';
import {t,useI18n} from './i18n';
import {useBackLayer} from './backLayer.js';
import CardArt from './CardArt.jsx';
import {KIND_LABELS,REASONS,SOURCE_LABELS,canSelect,cardLabel,chosenRows,confirmChanges,creditTitle,initialSelection,loggedSet,nothingToApply,plainAgentText,previewSet,toggleRow,undoChanges,valueText} from './changeReview.js';
const {Text,Paragraph}=Typography;

/** A source as a tag: "You", "Cardybara assistant", or the agent's name. The name is the agent's own words, shown as plain text. */
export function SourceTag({source,agent}){
 useI18n();
 const name=source==='agent'?plainAgentText(agent):t(SOURCE_LABELS[source]||'你');
 return <Tag className={`change-source change-source-${source}`} color={source==='user'?undefined:'blue'}>{source==='agent'?t('{0}（智能体）',[name]):name}</Tag>;
}
/** Beside a value in Edit card: who wrote it, when an assistant or an agent did (#1394). Plain text, never a link. */
export function WrittenBy({from}){
 useI18n();if(!from)return null;
 const who=from.source==='agent'?plainAgentText(from.agent):t(SOURCE_LABELS[from.source]);
 return <Tag className="written-by" style={{marginInlineStart:6}}>{t('{0} 写入 · {1}',[who,String(from.at).slice(0,10)])}</Tag>;
}
const words=()=>({none:t('未设置'),closed:t('已销卡，日期不记得'),used:t('已用')});
const cardText=card=>card?`${card.name}${card.tail?` · ${card.tail}`:''}`:'';
/** One saved change as a line: card, field, and the value after it (before it, when there was one). */
export function ChangeLine({change,cards,language='zh-CN'}){
 useI18n();
 const card=cardLabel(cards,change.card,change),w=words();
 const field=change.kind==='credit_used'?creditTitle(change.rule,language):t(KIND_LABELS[change.kind]);
 const to=valueText(change.kind,change.to,w),from=change.kind==='credit_used'||change.from==null?null:valueText(change.kind,change.from,w);
 return <div className={`change-line${change.undone?' change-line-undone':''}`}>
  <Text strong>{card?cardText(card):t('已移除的卡')}</Text>
  <Text type="secondary"> · {change.kind==='add_card'?field:field}</Text>
  <div>{from?<><Text type="secondary" delete>{from}</Text> → </>:null}<Text>{change.kind==='add_card'?t('已添加'):to}</Text></div>
 </div>;
}

function Art({row,card,set}){
 if(card)return <div className="change-art"><CardArt card={card}/></div>;
 if(row.kind==='add_card'&&row.next)return <div className="change-art"><CardArt card={{bank:row.next.bank,name:row.next.name,tail:row.next.tail,id:`proposed-${row.index}`}}/></div>;
 return <div className="change-art" aria-hidden="true"/>;
}
/** One row of the sheet. `pick` and `onPick` carry the user's answer to a question the row asks. */
export function ChangeRow({row,change,cards,checked,onCheck,pick,onPick,language='zh-CN',blocked=false}){
 useI18n();
 const card=row.cardId?cards.find(c=>c.id===row.cardId):null,w=words(),open=canSelect(row);
 const field=row.kind==='credit_used'?(row.title||change.credit?.title||change.credit?.ruleId):t(KIND_LABELS[row.kind]);
 const target=change.card?.name||change.card?.tail||change.productId||'';
 const title=card?cardText(card):row.kind==='add_card'?cardText(row.next||{name:change.name||change.productId,tail:change.tail}):target;
 const candidates=(row.candidates||[]).map(c=>({value:c.cardId,label:cardText(cards.find(x=>x.id===c.cardId)||{name:c.cardId})+(c.closed?` (${t('已销卡')})`:'')}));
 const credits=(row.credits||[]).map(c=>({value:c.ruleId,label:c.title}));
 return <div className={`change-row change-row-${row.status}`} data-status={row.status} data-kind={row.kind}>
  <Checkbox className="change-check" checked={!!checked} disabled={!open||blocked} onChange={e=>onCheck(e.target.checked)} aria-label={`${title} ${field||''}`}/>
  <Art row={row} card={card} set={change}/>
  <div className="change-body">
   <div><Text strong>{title}</Text>{row.kind==='add_card'&&row.alsoHeld&&<Tag style={{marginInlineStart:6}}>{t('已有同款')}</Tag>}</div>
   <Text type="secondary">{row.kind==='add_card'?t('添加卡片'):field}</Text>
   {row.status==='new'&&<div className="change-value"><Text>{valueText(row.kind,row.next,{...w,name:row.next?.name})||t('已用')}</Text></div>}
   {row.status==='conflict'&&<div className="change-value change-conflict"><Text type="secondary" delete>{row.kind==='credit_used'?valueText('credit_used',null,w)||t('已用'):valueText(row.kind,row.now,w)}</Text>{' → '}<Text strong>{valueText(row.kind,row.next,w)||t('已用')}</Text>{row.kind==='credit_used'&&<div><Text type="secondary">{t('现在的记录：{0}',[row.now?.status||''])}</Text></div>}</div>}
   {row.status==='conflict'&&<Text type="secondary" className="change-hint">{t('钱包里已有不同的值，选中才会替换。')}</Text>}
   {row.status==='same'&&<Text type="secondary">{t(row.code==='repeated'?REASONS.repeated:'钱包里已经是这个值。')}</Text>}
   {row.status==='ambiguous'&&<div className="change-ask">
    <Text type="secondary">{t(REASONS[row.code])}</Text>
    <Select className="change-pick" size="middle" style={{width:'100%'}} placeholder={t('选一个')} value={pick?.cardId||pick?.ruleId} options={row.credits?credits:candidates} onChange={v=>onPick(row.credits?{ruleId:v}:{cardId:v})}/>
   </div>}
   {row.status==='needs_tail'&&<div className="change-ask"><Text type="secondary">{t(REASONS.needs_tail)}</Text><Input className="change-tail" inputMode="numeric" maxLength={5} autoComplete="off" aria-label={t('卡片尾号（4 或 5 位）')} value={pick?.tail||''} onChange={e=>onPick({tail:e.target.value.replace(/\D/g,'')})}/></div>}
   {['invalid','not_found'].includes(row.status)&&<Text type="danger" className="change-why">{t(REASONS[row.code]||'这个值不能保存。')}</Text>}
   {row.needs!==undefined&&<Text type="secondary" className="change-hint">{t('要和另一项一起保存。')}</Text>}
  </div>
 </div>;
}

/** The review part of the sheet, without the frame: who proposed it, the rows, and a notice when nothing in it can be saved. */
export function ReviewBody({rows,set,cards,selected,picks={},note='',language='zh-CN',onCheck=()=>{},onPick=()=>{}}){
 useI18n();const source=set.source||{type:'user'},none=nothingToApply(rows);
 return <>
  <Paragraph className="change-from"><SourceTag source={source.type} agent={source.name}/><Text type="secondary">{t('提出了 {0} 项修改。要你点保存才会写入。',[rows.length])}</Text></Paragraph>
  {source.type==='agent'&&<Paragraph type="secondary" className="change-agent-note">{t('智能体的名称和文字由它自己提供，没有经过核实。')}</Paragraph>}
  {none&&<Alert className="change-none" type="warning" showIcon title={t('这批修改里没有可以保存的。')}/>}
  {note&&<Alert className="change-note" type="info" showIcon style={{marginBottom:8}} title={note}/>}
  <div className="change-rows">{rows.map(r=><ChangeRow key={r.index} row={r} change={set.changes[r.index]} cards={cards} language={language} checked={selected.has(r.index)} onCheck={on=>onCheck(r.index,on)} pick={picks[r.index]} onPick={p=>onPick(r.index,p)}/>)}</div>
 </>;
}
const ioDefault=async()=>{const [a,b]=await Promise.all([import('./personalStore.js'),import('./costStore.js')]);return {readBenefitEvents:a.readBenefitEvents,appendBenefitEvents:a.appendBenefitEvents,readCostEvents:b.readCostEvents};};
/**
 * The one place a proposed change set is looked at before anything is written (#1394). `set` is a read change set
 * (walletChanges.js readChangeSet); closing, or Cancel, writes nothing. After saving, it says what was written and offers Undo.
 */
export default function ChangeReview({open,set,cards,onClose,onChanged,storage=globalThis.localStorage,io:ioProp,options={},language='zh-CN'}){
 useI18n();
 const [rows,setRows]=useState(null),[selected,setSelected]=useState(new Set()),[picks,setPicks]=useState({}),[phase,setPhase]=useState('review'),[busy,setBusy]=useState(false);
 const [note,setNote]=useState(''),[saved,setSaved]=useState(null),[failed,setFailed]=useState(false),ioRef=useRef(ioProp||null),seq=useRef(0);
 useBackLayer(!!open,onClose);
 const io=async()=>ioRef.current||(ioRef.current=await ioDefault());
 const rowsRef=useRef(null);rowsRef.current=rows;
 // After an answer: the rows that were ticked stay ticked, and a row the answer made clear is ticked if it is new.
 const refresh=async nextPicks=>{
  const my=++seq.current,next=await previewSet(set,{storage,io:await io(),cards,picks:nextPicks,...options}),old=rowsRef.current;
  if(my!==seq.current)return;
  setRows(next);setSelected(was=>new Set(next.filter(r=>canSelect(r)&&(was.has(r.index)||r.status==='new'&&!canSelect(old?.[r.index]))).map(r=>r.index)));
 };
 useEffect(()=>{if(!open||!set)return;setPhase('review');setPicks({});setNote('');setSaved(null);setFailed(false);setRows(null);setSelected(new Set());
  (async()=>{const next=await previewSet(set,{storage,io:await io(),cards,picks:{},...options});setRows(next);setSelected(initialSelection(next));})().catch(()=>setFailed(true));},[open,set]);// eslint-disable-line react-hooks/exhaustive-deps
 const count=useMemo(()=>rows?chosenRows(rows,selected).length:0,[rows,selected]);
 const answer=async(index,pick)=>{const next={...picks,[index]:pick};setPicks(next);try{await refresh(next);}catch{setFailed(true);}};
 const confirm=async()=>{
  setBusy(true);setNote('');
  try{
   const r=await confirmChanges(set,{rows,selected,picks,storage,io:await io(),cards,...options});
   if(r.ok){setSaved({setId:r.setId,at:Date.now()});setPhase('done');onChanged?.({added:r.addedCards});}
   else if(r.code==='wallet_changed'){setRows(r.rows);setSelected(old=>new Set([...old].filter(i=>canSelect(r.rows[i]))));setNote(t('钱包在你查看时有了变化，下面是现在的情况；请再看一遍。'));}
   else setNote(t(r.code==='not_saved'?'保存失败，什么都没有改。':'这些修改现在不能保存。'));
  }catch{setNote(t('保存失败，什么都没有改。'));}finally{setBusy(false);}
 };
 const undo=async()=>{
  setBusy(true);
  try{
   const r=await undoChanges(saved.setId,{storage,io:await io(),cards,...(options.today?{today:options.today}:{})});
   if(r.ok){setPhase('undone');setNote(r.refused.length?t('撤销了一部分；{0} 项之后又改过，保持原样。',[r.refused.length]):'');onChanged?.({added:[]});}
   else setNote(t('没能撤销：这些值之后又改过。'));
  }catch{setNote(t('没能撤销，什么都没有改。'));}finally{setBusy(false);}
 };
 const title=phase==='review'?t('核对这些修改'):phase==='done'?t('已保存'):t('已撤销');
 const written=saved?loggedSet(storage,saved.setId):null;
 let footer,body;
 if(failed)body=<Alert type="error" showIcon title={t('读不出这批修改，什么都没有改。')}/>;
 else if(!rows)body=<Paragraph type="secondary">{t('正在核对…')}</Paragraph>;
 else if(phase==='review'){
  const none=nothingToApply(rows);
  body=<ReviewBody rows={rows} set={set} cards={cards} language={language} selected={selected} picks={picks} note={note} onCheck={(i,on)=>setSelected(s=>toggleRow(rows,s,i,on))} onPick={answer}/>;
  footer=<Space><Button className="change-cancel" onClick={onClose}>{t('取消')}</Button>{!none&&<Button className="change-confirm" type="primary" loading={busy} disabled={!count} onClick={confirm}>{t('保存 {0} 项修改',[count])}</Button>}</Space>;
 }else{
  body=<>
   <Alert className="change-done" type={phase==='done'?'success':'info'} showIcon title={phase==='done'?t('已保存 {0} 项修改。',[written?.changes.length||0]):t('已撤销这批修改。')}/>
   {note&&<Paragraph type="secondary" style={{marginTop:8}}>{note}</Paragraph>}
   <div className="change-rows">{(written?.changes||[]).map(c=><ChangeLine key={c.n} change={c} cards={cards} language={language}/>)}</div>
  </>;
  footer=<Space>{phase==='done'&&<Button className="change-undo" loading={busy} onClick={undo}>{t('撤销')}</Button>}<Button className="change-close" type={phase==='done'?'default':'primary'} onClick={onClose}>{t('完成')}</Button></Space>;
 }
 if(!rows&&!failed)footer=<Button onClick={onClose}>{t('取消')}</Button>;
 if(failed)footer=<Button onClick={onClose}>{t('关闭')}</Button>;
 return <Modal open={!!open} className="change-review" title={title} onCancel={onClose} footer={footer} width={640} destroyOnHidden>{body}</Modal>;
}
export const REVIEW_EVENT='cardybara:review-changes';
/**
 * Opens the sheet when something dispatches `cardybara:review-changes` with `detail.set`: the assistant, a connected agent or a
 * pasted list. The set is read strictly first; one that does not read shows nothing and writes nothing.
 */
export function ChangeReviewHost({cards,language,onChanged}){
 const [set,setSet]=useState(null),{message}=App.useApp();
 useEffect(()=>{
  const on=async e=>{
   try{const {readChangeSet}=await import('./walletChanges.js');setSet(readChangeSet(e.detail?.set));}
   catch{message.error(t('这批修改的格式不对，什么都没有改。'));}
  };
  window.addEventListener(REVIEW_EVENT,on);return()=>window.removeEventListener(REVIEW_EVENT,on);
 },[message]);
 return set?<ChangeReview open set={set} cards={cards} language={language} onClose={()=>setSet(null)} onChanged={onChanged}/>:null;
}
