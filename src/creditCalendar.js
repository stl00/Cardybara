// The credits page's .ics export. Events are written in the wallet's language (#772): the fixed text through the
// i18n catalog (src/i18n/benefits.json), the rule title and condition through ruleField like the credits page, the
// cycle through cycleLabel. Each event names its card (never a card number or tail), so the same credit on two cards
// gives two distinguishable events. UIDs, alarm time and folding are unchanged, so a re-import updates in place.
import {activeTasks,isLocked,taskStatus,walletDayOf,fourYearReuse,creditTasks,offCycleRows} from './personalBenefits.js';
import {translate,ruleField,currentLanguage} from './i18n-core.js';
import {switchText} from './anniversarySwitchText.js';
import {cycleLabel} from './creditCycle.js';
import {cleanPageName} from './cardName.js';
import {EARLY_CREDIT_CYCLES,EARLY_CREDIT_DAYS} from './reminders.js';

const esc=s=>String(s).replace(/\\/g,'\\\\').replace(/\r/g,'').replace(/\n/g,'\\n').replace(/,/g,'\\,').replace(/;/g,'\\;');
const escapeRegExp=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
/** A card's name with any last digits removed; the bank when nothing else is left. */
function plainCardName(card){
 let name=cleanPageName(card?.name||'');
 const tail=String(card?.tail??'').trim();
 if(tail)name=name.replace(new RegExp(`(?<!\\p{N})${escapeRegExp(tail)}(?!\\p{N})`,'gu'),' ').replace(/\s+/g,' ').trim();
 return name||String(card?.bank||'').trim();
}
/** Card id → the name an event shows. Two held cards with the same name are numbered in wallet order. */
export function calendarCardNames(cards=[]){
 const names=new Map(),seen=new Map(),total=new Map();
 for(const card of cards){const n=plainCardName(card);total.set(n,(total.get(n)||0)+1);}
 for(const card of cards){const n=plainCardName(card),i=(seen.get(n)||0)+1;seen.set(n,i);names.set(card.id,total.get(n)>1?`${n} (${i})`:n);}
 return names;
}
const longDate=(day,language)=>new Intl.DateTimeFormat(language,{timeZone:'UTC',year:'numeric',month:'long',day:'numeric'}).format(new Date(day+'T00:00:00Z'));
const fold=line=>{let parts=[],segment='',size=0;for(const char of line){const bytes=new TextEncoder().encode(char).length;if(size+bytes>73){parts.push(segment);segment=' ';size=1;}segment+=char;size+=bytes;}parts.push(segment);return parts.join('\r\n');};

export function creditCalendar(tasks,events,days=3,{now=new Date(),offCycle=[],cards=[],language=currentLanguage()}={}){
 const t=(key,params=[])=>translate(key,params,language),names=calendarCardNames(cards);
 const cardOf=id=>names.get(id)||'';
 const summary=(title,card)=>'Cardybara · '+(card?`${title} · ${card}`:title);
 const rows=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Cardybara//Credits//EN','CALSCALE:GREGORIAN'];
 for(const task of activeTasks(tasks,events).filter(x=>x.period.end>=walletDayOf(now)).filter(x=>!isLocked(x,events)&&['unknown','unused','partial'].includes(taskStatus(x,events,walletDayOf(now))))){
  const day=new Date(Date.parse(task.period.end+'T00:00:00Z')-days*86400000).toISOString().slice(0,10).replaceAll('-','');
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(now),part=k=>parts.find(p=>p.type===k).value,localNow=part('year')+part('month')+part('day')+'T'+part('hour')+part('minute')+part('second');
  const starts=day+'T090000'<localNow?new Date(now.getTime()+600000).toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,''):day+'T090000';
  // Long cycles also alarm EARLY_CREDIT_DAYS before the end at 09:00 wallet time, like creditReminders (#1060): a
  // second VALARM on the same event, relative to DTSTART (also 09:00), only while that moment is still ahead.
  const earlyDay=new Date(Date.parse(task.period.end+'T00:00:00Z')-EARLY_CREDIT_DAYS*86400000).toISOString().slice(0,10).replaceAll('-','');
  const early=EARLY_CREDIT_CYCLES.has(task.cycle)&&days<EARLY_CREDIT_DAYS&&earlyDay+'T090000'>localNow;
  const title=ruleField(task.title,task,'title',language),card=cardOf(task.cardId),cycle=cycleLabel(task.cycle);
  const description=[card&&t('卡片：{0}',[card]),cycle&&t('周期：{0}',[t(cycle)]),t('请在 {0} 前核对这笔 Credit。',[longDate(task.period.end,language)]),t('公开上限不是剩余额度。'),ruleField(task.condition,task,'summary',language),switchText(task.switch,t)].filter(Boolean).join('\n');
  rows.push('BEGIN:VEVENT','UID:'+encodeURIComponent(task.key)+'@cardybara','DTSTAMP:'+new Date().toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,''),'DTSTART:'+starts,'SUMMARY:'+esc(summary(title,card)),'DESCRIPTION:'+esc(description),'BEGIN:VALARM','TRIGGER:PT0M','ACTION:DISPLAY','DESCRIPTION:'+esc(card?`${title} · ${card}`:title),'END:VALARM',...(early?['BEGIN:VALARM','TRIGGER:-P'+(EARLY_CREDIT_DAYS-days)+'D','ACTION:DISPLAY','DESCRIPTION:'+esc(card?`${title} · ${card}`:title),'END:VALARM']:[]),'END:VEVENT');
 }
 const today=walletDayOf(now),stamp=new Date().toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,'');
 for(const {row,nextEligible} of fourYearReuse(offCycle,events)){
  if(nextEligible<today)continue; // a past date has nothing left to remind
  const next=new Date(Date.parse(nextEligible+'T00:00:00Z')+86400000).toISOString().slice(0,10).replaceAll('-','');
  const title=ruleField(row.title,row,'title',language),card=cardOf(row.cardId);
  const description=[card&&t('卡片：{0}',[card]),t('距你记录的上次使用已满四年。再次申请前请核对计划条款。')].filter(Boolean).join('\n');
  rows.push('BEGIN:VEVENT','UID:'+encodeURIComponent(row.key)+'-'+nextEligible+'@cardybara','DTSTAMP:'+stamp,'DTSTART;VALUE=DATE:'+nextEligible.replaceAll('-',''),'DTEND;VALUE=DATE:'+next,'SUMMARY:'+esc('Cardybara · '+(card?t('{0}（{1}）可再次使用',[title,card]):t('{0} 可再次使用',[title]))),'DESCRIPTION:'+esc(description),'END:VEVENT');
 }
 return rows.concat('END:VCALENDAR','').map(fold).join('\r\n');
}

/** The export behind the credits page menu (#1059): always the cycles of the wallet's current day, whichever month
 * the page is showing, so looking back at a past month never turns its ended cycles into events. */
export function currentCreditCalendar(cards,events,days=3,{now=new Date(),language}={}){
 const day=walletDayOf(now);
 return creditCalendar(creditTasks(cards,day),events,days,{now,offCycle:offCycleRows(cards,day),cards,...(language?{language}:{})});
}
