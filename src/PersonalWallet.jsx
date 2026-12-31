import FilterOutlined from '@ant-design/icons/es/icons/FilterOutlined';
import {PortfolioMetrics,FeeTracker,CreditAmountModal} from './CostTrackingUI';
import {saveFile} from './saveFile.js';
import ChatAdvisor from './ChatAdvisor';
import React,{createContext,useContext,useEffect,useState} from 'react';
import {Alert,Button,Card,Checkbox,Collapse,Empty,Flex,Input,Select,Space,Tag,Typography,App} from 'antd';
import SearchOutlined from '@ant-design/icons/es/icons/SearchOutlined';
import {t,ruleField,useI18n} from './i18n';
import {profileForCard,benefitPeriod,benefitSources} from './benefitRules';
import {currentCreditCalendar} from './creditCalendar';
import {readSettings} from './reminders';
import {switchText} from './anniversarySwitchText.js';
import {creditTasks,taskStatus,taskMark,reminderTasks,walletDay,activeTasks,feeDateNeededRows,offCycleRows,offCycleStatus,dismissKey,dismissedCredits,isLocked} from './personalBenefits';
import {factText,lockedText,usesUsed,groupByScenario,formsOf,scenarioLabel,FORM_LABELS} from './creditFacts.js';
import {facetFields} from './knowledge.js';
import {readBenefitEvents,appendBenefitEvent} from './personalStore';
import {creditView,offCycleBuckets,isDone,ENDING_SOON_DAYS,SHORT_LIST,COMPACT_LIST} from './creditView';
import {creditCategoryLabel} from './creditCategories';
import {cycleLabel,cycleFacts} from './creditCycle';
import {CardIdentity} from './Identity';
import LedgerCard from './LedgerCard';
import WalletLedgerSummary from './WalletLedgerSummary';
import ItemLogo from './ItemLogo';
import MoreMenu from './MoreMenu';
import InfoTip from './InfoTip';
import NudgeSlot from './NudgeSlot';
import {usePhone} from './usePhone.js';
import {currencySymbol} from './currency.js';
const {Text,Paragraph,}=Typography;
const Personal=createContext(null);
function broadcast(){if(typeof BroadcastChannel!=='undefined'){const c=new BroadcastChannel('cardybara-personal');c.postMessage('changed');c.close();}}
export function PersonalProvider({children}){
 const [events,setEvents]=useState([]),[ready,setReady]=useState(false),[error,setError]=useState(''),[day,setDay]=useState(walletDay());
 useEffect(()=>{let alive=true;const load=()=>readBenefitEvents().then(rows=>{if(alive){setEvents(rows);setReady(true);setError('')}}).catch(()=>{if(alive)setError(t('无法保存福利标记，请先导出备份并检查浏览器存储。'))});load();window.addEventListener('cardybara-personal-change',load);const channel=typeof BroadcastChannel!=='undefined'?new BroadcastChannel('cardybara-personal'):null;if(channel)channel.onmessage=load;const timer=setInterval(()=>setDay(walletDay()),60000);return()=>{alive=false;window.removeEventListener('cardybara-personal-change',load);channel?.close();clearInterval(timer)}},[]);
 const mark=async(key,status,revisionId,details={})=>{try{await appendBenefitEvent(key,status,revisionId,details);setEvents(await readBenefitEvents());broadcast()}catch{setError(t('保存失败，刚才的标记没有生效。'));throw Error('save_failed')}};
 return <Personal.Provider value={{events,ready,error,mark,day}}>{children}</Personal.Provider>;
}
const cash=(n,c)=>`${currencySymbol(c)} ${n.toLocaleString()}`;
function Sources({ids=[]}){return <Space wrap>{ids.filter(id=>benefitSources[id]).map(id=><a key={id} href={benefitSources[id].url} target="_blank" rel="noopener noreferrer">{t('查看官方条款')}</a>)}</Space>;}
/** One-line summaries for the card drawer's collapsed Credit and benefit sections. */
export function useCardBenefitSummary(card){
 useI18n();const {day,events}=useContext(Personal),p=profileForCard(card);if(!p)return null;
 if(p.coverage==='variant-unconfirmed')return {profile:p,credits:t('权益待确认'),benefits:t('权益待确认')};
 const tasks=activeTasks(creditTasks([card],day),events),pending=tasks.filter(task=>!isLocked(task,events)&&!['used','skipped'].includes(taskStatus(task,events,day))).length;
 const b=p.benefits.find(x=>!x.applicability&&(!x.validFrom||x.validFrom<=day)&&(!x.validThrough||x.validThrough>=day)&&(['lounge','hotel-service'].includes(x.category)||x.category==='membership'&&x.partner));
 return {profile:p,credits:!tasks.length?t('没有本期可跟踪的 Credit'):pending?t('待处理 {0} 项 Credit',[pending]):t('本期 Credit 已清理'),
  benefits:b?<><ItemLogo ruleId={b.knowledgeRuleId} size={12}/>{ruleField(b.title,b,'title')}</>:t('{0} 项福利',[p.benefits.length])};
}
function endText(days){
 if(days===0)return t('今天截止');
 if(days===1)return t('明天截止');
 return t('还有 {0} 天',[days]);
}
/** `onPage` (#1374): the card detail's own block. Soonest deadline first, 3 rows then "all N"; nothing when there is nothing to track, one line when all are used. */
export function CreditManager({cards,compact=false,hidden=false,onSetFeeDate,onPage=false}){
 const {language}=useI18n()||{};const phone=usePhone();const {events,ready,error,mark,day}=useContext(Personal),{message}=App.useApp();const [filter,setFilter]=useState('todo'),[busy,setBusy]=useState(''),[expanded,setExpanded]=useState(false),[editingUsage,setEditingUsage]=useState(null),[month,setMonth]=useState(''),[category,setCategory]=useState('all'),[cycle,setCycle]=useState('all'),[query,setQuery]=useState(''),[showCategories,setShowCategories]=useState(false),[form,setForm]=useState('all'),[dating,setDating]=useState(null),[dateValue,setDateValue]=useState('');
 const chosen=month&&month!==day.slice(0,7)?new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),0)).toISOString().slice(0,10):day;
 const nameOf=id=>cards.find(c=>c.id===id)?.name||'';
 const textOf=task=>[task.title,ruleField(task.title,task,'title'),task.condition,ruleField(task.condition,task,'summary'),nameOf(task.cardId),...(task.categories||[]).flatMap(id=>[creditCategoryLabel(id),t(creditCategoryLabel(id))])].join(' ');
 const allTasks=creditTasks(cards,chosen),byForm=x=>compact||form==='all'||x.form===form,tasks=allTasks.filter(byForm),due=chosen===day?reminderTasks(tasks,events,day):[];
 const view=creditView(tasks,events,chosen,{state:filter,category:compact?'all':category,cycle:compact?'all':cycle,query:compact?'':query,textOf,live:chosen===day});
 const needFee=chosen===day&&filter!=='done'?activeTasks(feeDateNeededRows(cards,day),events).filter(byForm).filter(r=>!query.trim()||textOf(r).toLowerCase().includes(query.trim().toLowerCase())):[],needFeeCount=needFee.length;
 const matchQuery=r=>!query.trim()||textOf(r).toLowerCase().includes(query.trim().toLowerCase());
 const offAll=chosen===day&&!compact?activeTasks(offCycleRows(cards,day),events).filter(byForm).filter(matchQuery):[];
 const buckets=offCycleBuckets(offAll,events,filter),{perks,unstated}=buckets,offLocked=buckets.open.filter(({r})=>isLocked(r,events)),offOpen=buckets.open.filter(({r})=>!isLocked(r,events));
 const lockedAll=compact&&cards.length>1?[]:[...view.locked,...offLocked.map(({r})=>r)];
 const forms=compact?[]:formsOf([...allTasks,...feeDateNeededRows(cards,day),...offCycleRows(cards,day)]);
 // Quiet UI (#764): at desktop width the Overview's one primary is in the page heading and View all is behind the title's ⓘ.
 // At desktop width several credit rows show at once, so their Mark used buttons are not primary either (one primary a screen, #749).
 // The Overview's list: "View all" is behind the ⓘ, because the navigation (the phone's tab bar) already goes to the same page.
 const overviewList=compact&&cards.length>1,desktopOverview=overviewList&&!phone;
 const singleCard=cards.length===1,limit=expanded||view.filtered||form!=='all'?Infinity:compact?COMPACT_LIST:SHORT_LIST,shownRows=onPage?[...view.rows].sort((a,b)=>a.days-b.days):view.rows,rows=shownRows.slice(0,limit),more=view.rows.length-rows.length,feeRows=needFee.slice(0,compact&&!singleCard||onPage?Math.max(0,limit-rows.length):limit),feeMore=needFee.length-feeRows.length;
 const lockedRows=onPage?lockedAll.slice(0,Math.max(0,limit-rows.length-feeRows.length)):lockedAll,onPageTotal=view.rows.length+needFee.length+lockedAll.length;
 const latest=task=>events.filter(e=>e.key===task.key).sort((a,b)=>b.at.localeCompare(a.at)||b.id.localeCompare(a.id))[0];
 const change=async(task,status,details={})=>{const previous=taskStatus(task,events,day),previousEvent=latest(task);setBusy(task.key);try{await mark(task.key,status,task.revisionId,{...(task.spendUnlock?{unlocked:true}:{}),...details});message.open({key:'credit-change',type:'success',duration:6,content:<Space><span><ItemLogo ruleId={task.ruleId}/>{ruleField(task.title,task,'title')}</span> · {t('已更新')}<Button type="link" size="small" onClick={()=>mark(task.key,previous,task.revisionId,{...(previousEvent?.usage?{usage:previousEvent.usage}:{}),...(previousEvent?.uses!=null&&['unused','partial','used'].includes(previous)?{uses:previousEvent.uses}:{}),...(previousEvent?.unlocked?{unlocked:true}:{})}).then(()=>message.destroy('credit-change')).catch(()=>message.error(t('保存失败，刚才的标记没有生效。')))}>{t('撤销')}</Button></Space>})}catch{message.error(t('保存失败，刚才的标记没有生效。'))}finally{setBusy('')}};
 const dismissedList=dismissedCredits(cards,events),showDismissed=!onPage&&(!compact||singleCard);
 // Stop reminding lasts across cycles until restored; restoring leaves the per-cycle marks as they were.
 // A use-counted row records how many of its uses are gone; it never carries an amount.
 const setUses=(task,n)=>change(task,n>=task.uses?'used':n>0?'partial':'unused',{uses:n});
 const factsOf=(r,extra)=>{const text=factText(r,t,extra);return text?<div className="credit-row-facets"><Text type="secondary" style={{fontSize:12}}>{text}</Text></div>:null;};
 const setDismissed=async({cardId,ruleId,title},status)=>{const key=dismissKey(cardId,ruleId),undo=status==='dismissed'?'restored':'dismissed';setBusy(key);try{await mark(key,status,null);message.open({key:'credit-change',type:'success',duration:6,content:<Space><span><ItemLogo ruleId={ruleId}/>{t(title)}</span> · {status==='dismissed'?(showDismissed?t('不再提醒，可在「不再提醒的 Credit」里恢复'):t('不再提醒，可在 Credit 页面恢复')):t('已恢复提醒')}<Button type="link" size="small" onClick={()=>mark(key,undo,null).then(()=>message.destroy('credit-change')).catch(()=>message.error(t('保存失败，刚才的标记没有生效。')))}>{t('撤销')}</Button></Space>})}catch{message.error(t('保存失败，刚才的标记没有生效。'))}finally{setBusy('')}};
 const calendar=()=>saveFile('cardybara-credit-reminders.ics',new Blob([currentCreditCalendar(cards,events,readSettings(localStorage).creditDays,{language})],{type:'text/calendar;charset=utf-8'}));
 const STATUS_LABEL={unknown:'待确认',unused:'尚未使用',partial:'已用一部分',used:'已用完',skipped:'本期不适用'};
 // A mark made before the amount, currency, quantity or period changed (#771): shown, but it needs confirming again.
 const earlierText=(m,label)=>m.usage?t('条款变更前标记为「{0}」（已用 {1}），请按现在的条款重新确认。',[t(label),hidden?'••••':cash(m.usage.amount,m.usage.currency)]):t('条款变更前标记为「{0}」，请按现在的条款重新确认。',[t(label)]);
 const row=({task,status,days,endingSoon})=>{
  const marked=taskMark(task,events,day),currentUsage=marked.changed?null:marked.mark?.usage||null,card=cards.find(c=>c.id===task.cardId),done=isDone(status),past=chosen!==day,facts=cycleFacts(task);
  // One tag per row (#682): enrollment when it blocks use, else days left; a finished or past row shows its state.
  const statusLabel=t(STATUS_LABEL[status]),blocked=!done&&!past&&task.requiresEnrollment===true&&!['used','partial'].includes(status);
  const tag=marked.changed?<Tag color="warning">{t('条款变更前的标记')}</Tag>:done||past?<Tag>{statusLabel}</Tag>:blocked?<Tag color="warning">{t('需核对登记')}</Tag>:<Tag color={endingSoon?'warning':'default'}>{endText(days)}</Tag>;
  const used=task.uses?usesUsed(task,status,marked.changed?null:marked.mark):0;
  const others=[...(task.uses?[...(used>0?[{key:'less',label:t('撤销一次')}]:[]),...(used<task.uses?[{key:'used',label:t('全部用完')}]:[])]:[{key:'amount',label:t(currentUsage?'修改金额':'记金额')}]),...(task.spendUnlock?[{key:'relock',label:t('改回未解锁')}]:[]),...(status!=='skipped'?[{key:'skipped',label:t('本期不用')}]:[]),...(!['unused','used','partial'].includes(status)?[{key:'unused',label:t('确认未用')}]:[]),{type:'divider'},{key:'dismiss',label:t('不再提醒')}];
  return <div key={task.key} className="credit-row"><Flex justify="space-between" align="start" gap={12} wrap>
   <div className="credit-row-main"><Flex wrap align="center" gap={6}><ItemLogo ruleId={task.ruleId}/><Text strong>{ruleField(task.title,task,'title')}</Text>{tag}</Flex>
    {!singleCard&&<div className="credit-row-card"><CardIdentity card={card}/></div>}
    <Text type="secondary" className="credit-row-facts">{task.uses?t('本周期已用 {0} / {1} 次 · 本期至 {2}',[used,task.uses,task.period.end]):facts.next?t('公开上限 {0} · 本期至 {1} · {2} 开始下一周期',[cash(task.limit,task.currency),task.period.end,facts.next]):t('公开上限 {0} · 本期至 {1}',[cash(task.limit,task.currency),task.period.end])}</Text>
    {factsOf(task)}
    {marked.changed&&<Paragraph type="secondary" className="credit-row-earlier" style={{fontSize:12,margin:'6px 0 0'}}>{earlierText(marked.mark,STATUS_LABEL[marked.mark.status]||'待确认')}</Paragraph>}
    {currentUsage&&<Paragraph type="secondary" style={{fontSize:12,margin:'6px 0 0'}}>{t('累计已用 {0} · 实际价值 {1}',[hidden?'••••':cash(currentUsage.amount,currentUsage.currency),hidden?'••••':currentUsage.value==null?t('尚未估值'):cash(currentUsage.value,currentUsage.currency)])}</Paragraph>}
   </div>
   <Space wrap size={8} className="credit-row-actions"><Button size="small" loading={busy===task.key} disabled={!ready||busy===dismissKey(task.cardId,task.ruleId)} type={done||desktopOverview||onPage||!phone?'default':'primary'} onClick={()=>task.uses&&!done?setUses(task,used+1):currentUsage&&!done?setEditingUsage({...task,fillFull:true}):change(task,done?'unknown':'used')}>{done?t('撤销'):task.uses?t('记一次'):t('已用完')}</Button>
    <MoreMenu items={others} disabled={!ready||!!busy} onClick={key=>key==='amount'?setEditingUsage(task):key==='dismiss'?setDismissed(task,'dismissed'):key==='less'?setUses(task,used-1):key==='relock'?change(task,'unknown',{unlocked:false}):task.uses&&key==='used'?setUses(task,task.uses):change(task,key)}/></Space>
  </Flex><Collapse ghost size="small" items={[{key:'terms',label:t('详情'),children:<><Flex wrap gap={6} style={{marginBottom:8}}>{facts.label&&<Tag>{t(facts.label)}</Tag>}<Tag>{statusLabel}</Tag>{!done&&!past&&blocked&&<Tag color={endingSoon?'warning':'default'}>{endText(days)}</Tag>}{task.requiresEnrollment!==false&&!blocked&&<Tag color="warning">{t('需核对登记')}</Tag>}</Flex><Paragraph>{ruleField(task.condition,task,'summary')}</Paragraph>{task.switch&&<Paragraph type="secondary" className="credit-row-switch">{switchText(task.switch,t)}</Paragraph>}<Sources ids={task.sourceIds}/></>}]}/></div>;
 };
 const feeRow=r=>{const card=cards.find(c=>c.id===r.cardId);return <div key={r.key} className="credit-row credit-row-needs-fee"><Flex justify="space-between" align="start" gap={12} wrap><div className="credit-row-main"><Flex wrap align="center" gap={6}><ItemLogo ruleId={r.ruleId}/><Text strong>{ruleField(r.title,r,'title')}</Text><Tag color="processing">{t('需要设置年费日期')}</Tag></Flex>{!singleCard&&<div className="credit-row-card"><CardIdentity card={card}/></div>}<Text type="secondary" className="credit-row-facts">{r.limit!=null&&!r.uses?t('公开上限 {0} · 按持卡年度计算，还没有周期',[cash(r.limit,r.currency)]):r.uses?t('每周期 {0} 次 · 按持卡年度计算，还没有周期',[r.uses]):t('按持卡年度计算，还没有周期')}</Text>{factsOf(r)}{r.switch&&<Paragraph type="secondary" className="credit-row-switch" style={{fontSize:12,margin:'6px 0 0'}}>{switchText(r.switch,t)}</Paragraph>}</div><Button size="small" type={desktopOverview?'default':'primary'} className="fee-date-row-set" disabled={!card||!onSetFeeDate} onClick={()=>onSetFeeDate(card)}>{t('设置年费日期')}</Button></Flex></div>;};

 const PERIOD_LABEL={'per-trip':'按次使用','per-stay':'按住宿次数','activation-based':'需要先激活','fixed-date':'限定日期','promotion-period':'促销期内'};
 const offMark=async(r,status,extra={})=>{setBusy(r.key);try{await mark(r.key,status,r.revisionId,{...(r.spendUnlock?{unlocked:true}:{}),...extra});setDating(null)}catch{message.error(t('保存失败，刚才的标记没有生效。'))}finally{setBusy('')}};
 // Four-year and one-off rows stop reminding like cycle rows: one card-and-rule dismissal, restored from the same list.
 const offRow=({r,st})=>{const card=cards.find(c=>c.id===r.cardId),four=r.state==='four-year',used=st.status==='used';return <div key={r.key} className="credit-row credit-row-off-cycle"><Flex justify="space-between" align="start" gap={12} wrap><div className="credit-row-main"><Flex wrap align="center" gap={6}><ItemLogo ruleId={r.ruleId}/><Text strong>{ruleField(r.title,r,'title')}</Text>{st.changed?<Tag color="warning">{t('条款变更前的标记')}</Tag>:four?<Tag color={used?'default':'success'}>{used?t('已使用'):t('可再次申请')}</Tag>:<Tag>{st.status==='skipped'?t('不相关'):used?t('已使用'):t(PERIOD_LABEL[r.period])}</Tag>}</Flex>{!singleCard&&<div className="credit-row-card"><CardIdentity card={card}/></div>}
  <Text type="secondary" className="credit-row-facts">{four?(used?t('下次可申请 {0}（上次 {1}）',[st.nextEligible,st.usedOn]):t('每四年一次，没有固定截止日')):t('一次性权益：{0}。用过或与你无关就标记一下。',[t(PERIOD_LABEL[r.period])])}{four&&` · ${t(cycleLabel('rolling-four-years'))}`}{!four&&(used||st.status==='skipped')&&` · ${t(PERIOD_LABEL[r.period])}`}{r.limit!=null&&` · ${t('公开上限 {0}',[cash(r.limit,r.currency)])}`}{r.uses?` · ${t('共 {0} 次',[r.uses])}`:''}</Text>
  {factsOf(r,{cycle:null})}
  {st.changed&&<Paragraph type="secondary" className="credit-row-earlier" style={{fontSize:12,margin:'6px 0 0'}}>{four?t('条款变更前记录的上次使用日期是 {0}，请按现在的条款重新确认。',[st.mark.usedOn]):earlierText(st.mark,({used:'已使用',skipped:'不相关'})[st.mark.status]||'待确认')}</Paragraph>}
  {dating===r.key&&<Flex gap={8} wrap align="center" style={{marginTop:8}}><label>{t('上次使用日期')} <Input type="date" size="small" style={{width:150}} max={day} value={dateValue} onChange={e=>setDateValue(e.target.value)}/></label><Button size="small" type="primary" disabled={!dateValue||dateValue>day} loading={busy===r.key} onClick={()=>offMark(r,'used',{usedOn:dateValue})}>{t('保存')}</Button><Button size="small" onClick={()=>setDating(null)}>{t('取消')}</Button></Flex>}</div>
  <Space wrap size={8}>{four?<Button size="small" type={used?'default':'primary'} disabled={!ready||!!busy} onClick={()=>{setDating(r.key);setDateValue(st.usedOn||st.mark?.usedOn||'')}}>{t('记录使用日期')}</Button>:<Button size="small" type={st.status==='used'?'default':'primary'} loading={busy===r.key} disabled={!ready} onClick={()=>offMark(r,st.status==='used'?'unknown':'used')}>{st.status==='used'?t('撤销'):t('已用完')}</Button>}
   <MoreMenu disabled={!ready||!!busy} items={[four?used&&{key:'undo',label:t('撤销')}:{key:'skip',label:st.status==='skipped'?t('撤销'):t('不相关')},{key:'dismiss',label:t('不再提醒')}]} onClick={key=>key==='dismiss'?setDismissed(r,'dismissed'):offMark(r,key==='undo'||st.status==='skipped'?'unknown':'skipped')}/></Space></Flex></div>;};
 // Money behind a spend threshold: shown with what unlocks it, never counted or reminded until the user says it is unlocked.
 const lockedRow=r=>{const card=cards.find(c=>c.id===r.cardId),cycle=typeof r.cycle==='string'?r.cycle:typeof r.period==='string'?r.period:null;return <div key={r.key} className="credit-row credit-row-locked"><Flex justify="space-between" align="start" gap={12} wrap><div className="credit-row-main"><Flex wrap align="center" gap={6}><ItemLogo ruleId={r.ruleId}/><Text strong>{ruleField(r.title,r,'title')}</Text><Tag>{t('未解锁')}</Tag></Flex>{!singleCard&&<div className="credit-row-card"><CardIdentity card={card}/></div>}<Text type="secondary" className="credit-row-facts">{lockedText(r,t,{cycle})}{r.limit!=null&&!r.uses&&` · ${t('公开上限 {0}',[cash(r.limit,r.currency)])}`}</Text>{factsOf(r,{cycle})}</div><Space wrap size={8}><Button size="small" loading={busy===r.key} disabled={!ready||!!busy||chosen!==day} onClick={()=>offMark(r,'unknown',{unlocked:true})}>{t('标记已解锁')}</Button><MoreMenu disabled={!ready||!!busy} items={[{key:'dismiss',label:t('不再提醒')}]} onClick={()=>setDismissed(r,'dismissed')}/></Space></Flex></div>;};
 // Scenario first (owner decision on #1242), groups in order of their most urgent row; the compact Overview stays in deadline order.
 const items=[...rows.map(x=>({scenario:x.task.scenario,node:row(x)})),...feeRows.map(r=>({scenario:r.scenario,node:feeRow(r)})),...offOpen.map(x=>({scenario:x.r.scenario,node:offRow(x)})),...lockedRows.map(r=>({scenario:r.scenario,node:lockedRow(r)}))];
 const listed=compact?items.map(x=>x.node):groupByScenario(items,{firstSeen:true}).map(g=><section key={g.id} className="credit-scenario" aria-label={t(g.label)}><Typography.Title level={5} style={{margin:'16px 0 4px'}}>{t(g.label)}</Typography.Title>{g.items.map(x=>x.node)}</section>);
 const headline=view.open.length?(view.ending.length?t('{0} 项 {1} 天内截止，共 {2} 项待处理',[view.ending.length,ENDING_SOON_DAYS,view.open.length]):t('{0} 项待处理',[view.open.length])):null;
 const about=(headline||!compact||overviewList)?<>{overviewList&&<div><a href="#credits">{t('查看全部')}</a></div>}{headline&&<div>{headline} · {t('用完点一下；默认是待确认，不会替你猜已用或未用。')}</div>}{!compact&&<div>{t('标记由你记录，可撤销；新周期重新确认。')} {t('这里是公开周期清单，不代表已登记或仍有余额。周年不明和版本未确认的福利在卡片详情中查看。钱包打开时显示临期提示；钱包关闭时，可以在设置里开启提醒，或用导出的本期日历提醒，日历的后续周期需重新添加。')}</div>}</>:null;
 const nudges=[error&&{kind:'error',node:<Alert type="error" showIcon title={error} style={{marginBottom:16}}/>},
  !!due.length&&{kind:'overdue',node:<Alert type="warning" showIcon title={t('{0} 项临近本期截止，仍待你确认',[due.length])} style={{marginBottom:16}}/>},
  // #1170: on the desktop Overview the page's own banner is the one; a credit still needing a fee date shows its tag in its row, or is counted in "View the other N".
  needFeeCount>0&&!desktopOverview&&{kind:'unjudged',key:'fee-date',node:<Alert className="fee-date-hint" type="info" showIcon style={{marginBottom:16}} title={t('{0} 项年度福利需要年费日期',[needFeeCount])} description={compact?null:t('没有年费日期就不会猜周期：设置后，这些福利会按持卡年度显示本期和截止日。')}/>}].filter(Boolean);
 // Nothing to track renders nothing; everything used says so in one line (#1374).
 if(onPage&&!onPageTotal)return view.done.length?<Text type="secondary" className="credit-all-used" style={{display:'block',marginBottom:20}}>{t('本期 Credit 已全部用完')}</Text>:null;
 // Phone (docs/UI.md): the form filter waits behind Filter, so search and Filter share one row, status and month the next.
 const filtering=view.category!=='all'||(phone&&form!=='all'),moreFilters=showCategories||filtering;
 const formSelect=forms.length>1&&<Select aria-label={t('按形式筛选')} value={form} onChange={setForm} popupMatchSelectWidth={false} options={[{value:'all',label:t('全部形式')},...forms.map(f=>({value:f,label:t(FORM_LABELS[f])}))]}/>;
 const filterButton=(view.categories.length>0||(phone&&forms.length>1))&&<Button size="small" aria-label={t('筛选')} aria-expanded={moreFilters} icon={phone?<FilterOutlined/>:undefined} onClick={()=>{if(filtering){setCategory('all');if(phone)setForm('all');setShowCategories(false)}else setShowCategories(!showCategories)}}>{phone?null:t('筛选')}</Button>;
 return <><Card className="credit-manager" title={<Space size={4}>{t(compact&&!singleCard&&view.ending.length?'快到期的福利':'本期 Credit')}<InfoTip title={about} hover={overviewList?false:undefined}/></Space>} style={{marginBottom:20}} extra={compact?(singleCard?((onPage?onPageTotal:view.rows.length+needFee.length)>COMPACT_LIST&&<Button type="link" onClick={()=>setExpanded(!expanded)}>{expanded?t('收起'):onPage?t('查看全部 {0} 项',[onPageTotal]):t('查看本卡全部')}</Button>):!overviewList&&<Button type="link" onClick={()=>location.hash='credits'}>{t('查看全部')}</Button>):<Space size={8}>{cards.length>1&&<WalletLedgerSummary cards={cards} events={events} day={day} hidden={hidden} onSetFeeDate={onSetFeeDate}/>}<MoreMenu size="middle" items={[{key:'calendar',label:t('添加本期日历提醒')}]} onClick={calendar}/></Space>}>
 <NudgeSlot nudges={nudges}/>
 {!compact&&<div className="credit-filters">
  <Input size="middle" className="credit-search" allowClear prefix={<SearchOutlined/>} placeholder={t('搜索福利、商户或卡片')} aria-label={t('搜索福利')} value={query} onChange={e=>setQuery(e.target.value)}/>
  {phone&&filterButton}
  <Select aria-label={t('筛选 Credit')} value={filter} onChange={setFilter} options={[{value:'todo',label:t('待处理 {0}',[view.open.length])},{value:'done',label:t('已处理')},{value:'all',label:t('全部')}]}/>
  <Input type="month" aria-label={t('查看福利月份')} value={month||day.slice(0,7)} max={day.slice(0,7)} className="credit-month" onChange={e=>{if(!e.target.value||e.target.value<=day.slice(0,7))setMonth(e.target.value)}}/>
  {phone&&moreFilters&&formSelect}
  {view.cycles.length>1&&<Flex wrap={!phone} gap={6} className="credit-cycles" role="group" aria-label={t('按周期筛选')}><Tag.CheckableTag checked={view.cycle==='all'} onChange={()=>setCycle('all')}>{t('全部周期')} {view.pool.length}</Tag.CheckableTag>{view.cycles.map(c=><Tag.CheckableTag key={c.id} checked={view.cycle===c.id} onChange={()=>setCycle(view.cycle===c.id?'all':c.id)}>{t(c.label)} {c.count}</Tag.CheckableTag>)}</Flex>}
  {!phone&&formSelect}
  {!phone&&filterButton}
  {view.categories.length>0&&moreFilters&&<Flex wrap={!phone} gap={6} className="credit-categories" role="group" aria-label={t('按用途筛选')}><Tag.CheckableTag checked={view.category==='all'} onChange={()=>setCategory('all')}>{t('全部用途')} {view.pool.length}</Tag.CheckableTag>{view.categories.map(c=><Tag.CheckableTag key={c.id} checked={view.category===c.id} onChange={()=>setCategory(view.category===c.id?'all':c.id)}><ItemLogo category={c.id} size={13}/>{t(c.label)} {c.count}</Tag.CheckableTag>)}</Flex>}
 </div>}
 {listed}
 {unstated.length>0&&<Collapse ghost size="small" className="credit-perks" items={[{key:'unstated',label:t('未公布周期（{0}）',[unstated.length]),children:<>{groupByScenario(unstated).flatMap(g=>g.items).map(r=><div key={r.key} className="credit-row"><Flex wrap align="center" gap={6}><ItemLogo ruleId={r.ruleId}/><Text>{ruleField(r.title,r,'title')}</Text>{!singleCard&&<CardIdentity card={cards.find(c=>c.id===r.cardId)}/>}</Flex><Text type="secondary" className="credit-row-facts">{t('发卡行没有公布这笔 Credit 何时重置，请以卡片条款为准；不显示重置日期，也不提醒。')}</Text>{factsOf(r,{cycle:null})}<Sources ids={r.sourceIds}/><MoreMenu disabled={!ready||!!busy} items={[{key:'dismiss',label:t('不再提醒')}]} onClick={()=>setDismissed(r,'dismissed')}/></div>)}</>}]}/>}
 {perks.length>0&&<Collapse ghost size="small" className="credit-perks" items={[{key:'perks',label:t('长期权益（{0}）',[perks.length]),children:<>{groupByScenario(perks).flatMap(g=>g.items).map(r=><div key={r.key} className="credit-row"><Flex wrap align="center" gap={6}><Tag>{t(scenarioLabel(r.scenario))}</Tag><ItemLogo ruleId={r.ruleId}/><Text>{ruleField(r.title,r,'title')}</Text>{!singleCard&&<CardIdentity card={cards.find(c=>c.id===r.cardId)}/>}</Flex><Text type="secondary" className="credit-row-facts">{r.period==='per-stay'||r.period==='per-trip'?t(cycleLabel(r.period)):t('没有固定周期，作为长期权益查看')}</Text>{factsOf(r,{cycle:null})}<Sources ids={r.sourceIds}/></div>)}</>}]}/>}
 {more+feeMore>0&&!(compact&&singleCard)&&<Flex justify="center"><Button type="link" onClick={()=>compact&&!singleCard?location.hash='credits':setExpanded(true)}>{t('查看其余 {0} 项',[more+feeMore])}</Button></Flex>}
 {!compact&&expanded&&!view.filtered&&view.rows.length>SHORT_LIST&&<Flex justify="center"><Button type="link" onClick={()=>setExpanded(false)}>{t('收起')}</Button></Flex>}
 {!rows.length&&!feeRows.length&&!offOpen.length&&!lockedRows.length&&!perks.length&&!unstated.length&&<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={!ready?t('正在读取你的福利标记…'):view.filtered||form!=='all'?t('没有匹配的福利，请调整筛选条件'):t('本期已处理，或没有可确定周期的 Credit')}/>}
 {showDismissed&&dismissedList.length>0&&<Collapse ghost size="small" className="credit-dismissed" items={[{key:'dismissed',label:t('不再提醒的 Credit（{0}）',[dismissedList.length]),children:<>
  <Paragraph type="secondary">{t('这些 Credit 不会出现在钱包提醒、待处理和清单里；已经加进日历的提醒需要在日历里自己删除。恢复后回到原来的状态，之前的标记都还在。')}</Paragraph>
  {dismissedList.map(d=><Flex key={d.key} justify="space-between" align="center" gap={12} wrap className="credit-dismissed-row"><Flex wrap align="center" gap={6}><ItemLogo ruleId={d.ruleId}/><Text>{ruleField(d.title,d,'title')}</Text>{!singleCard&&<CardIdentity card={cards.find(c=>c.id===d.cardId)}/>}</Flex><Button size="small" loading={busy===d.key} disabled={!ready||!!busy} onClick={()=>setDismissed(d,'restored')}>{t('恢复')}</Button></Flex>)}
 </>}]}/>}
 <CreditAmountModal task={editingUsage} previous={editingUsage?latest(editingUsage):null} onClose={()=>setEditingUsage(null)} onSave={async v=>{const task=editingUsage;await mark(task.key,v.amount>=task.limit?'used':v.amount>0?'partial':'unused',task.revisionId,{...(v.amount>0?{usage:{amount:v.amount,value:v.value??null,date:v.date,currency:task.currency,limit:task.limit,title:task.title}}:{}),...(task.spendUnlock?{unlocked:true}:{})});}}/>
 </Card></>;
}
export const usePersonalMarks=()=>useContext(Personal);
export function PortfolioSummary({cards,hidden}){const {events}=useContext(Personal);return <PortfolioMetrics cards={cards} benefitEvents={events} hidden={hidden}/>;}
export function CardFeeSection({card,hidden=false}){const {events}=useContext(Personal);return <FeeTracker card={card} benefitEvents={events} hidden={hidden}/>;}
export function CardLedgerSection({card,hidden=false,onSetFeeDate}){const {events,day}=useContext(Personal);return <LedgerCard card={card} events={events} day={day} hidden={hidden} onSetFeeDate={onSetFeeDate?()=>onSetFeeDate(card):undefined}/>;}
// Benefit names sit on the card page (#1374): a flat list grouped by scenario, 5 then "all N". A tap opens one row's conditions and official source.
const BENEFIT_LIST=5;
export function CardBenefitList({profile:p}){
 useI18n();const [form,setForm]=useState('all'),[expanded,setExpanded]=useState(false);
 const all=p.benefits.map(b=>({b,...facetFields(b)}));
 if(!all.length)return null;
 const forms=formsOf(all),shown=expanded?all.filter(x=>form==='all'||x.form===form):all.slice(0,BENEFIT_LIST);
 return <section className="card-benefits" aria-label={t('这张卡能用什么')}>
  <Typography.Title level={5} style={{margin:'0 0 8px'}}>{t('这张卡能用什么')}</Typography.Title>
  {expanded&&forms.length>1&&<Select aria-label={t('按形式筛选')} value={form} onChange={setForm} popupMatchSelectWidth={false} options={[{value:'all',label:t('全部形式')},...forms.map(f=>({value:f,label:t(FORM_LABELS[f])}))]}/>}
  {groupByScenario(shown).map(g=><div key={g.id} role="group" aria-label={t(g.label)} className="card-benefit-group"><Text type="secondary" style={{fontSize:12}}>{t(g.label)}</Text>{g.items.map(x=>{const {b}=x,facts=factText(x,t,{cycle:b.period});return <details key={b.id} className="card-benefit-row"><summary><ItemLogo ruleId={b.knowledgeRuleId}/><Text strong>{ruleField(b.title,b,'title')}</Text></summary><div className="card-benefit-terms">{facts&&<div><Text type="secondary" style={{fontSize:12}}>{facts}</Text></div>}<Paragraph type="secondary" style={{marginTop:5}}>{ruleField(b.condition,b,'summary')}</Paragraph><Sources ids={b.sourceIds}/></div></details>;})}</div>)}
  {all.length>BENEFIT_LIST&&<Button type="link" onClick={()=>setExpanded(!expanded)}>{expanded?t('收起'):t('查看全部 {0} 项',[all.length])}</Button>}
 </section>;
}
/** What used to sit in Benefits as "Fees and reference notes": knowledge gaps, change notes and the fee's sources now belong to Data source (#1374). The fee itself is in the card's basic facts. */
export function CardReferenceNotes({profile:p}){
 useI18n();if(!p)return null;
 const gaps=p.knowledgeGaps||[],notes=p.changeNotes||[],sources=(p.fees?.sourceIds||[]).filter(id=>benefitSources[id]);
 if(!gaps.length&&!notes.length&&!sources.length)return null;
 return <div className="card-reference-notes">{gaps.map(g=><Paragraph key={g}>{t(g)}</Paragraph>)}{notes.map(n=><Paragraph key={n.text}>{t(n.text)}</Paragraph>)}<Sources ids={p.fees?.sourceIds}/></div>;
}
export function WalletAdvisor({cards,balances,onOpenCard}){
 const {events,day}=useContext(Personal);return <ChatAdvisor cards={cards} events={events} day={day} balances={balances} onOpenCard={onOpenCard}/>;
}
