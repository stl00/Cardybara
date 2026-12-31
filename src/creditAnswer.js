import {queryKnowledge} from './knowledge.js';
import {ruleIdOf} from './benefitCatalogue.js';
// The last resort when a model answer about credits fails its checks twice: code writes the answer from the tool's groups.
// Plainer than a model answer, but it can only say what the tool returned.
const WORDS={
 'zh-CN':{dates:'按 {0} 至 {1} 查询',assumed:'（日期是推定的）',status:'状态只来自你的手动标记；公开额度不代表剩余额度。',limit:'公开额度',until:'周期至',reason:'原因',
  markedUnused:'你标记为未用或部分已用',unknownStatus:'没有标记，不确定是否用过',markedUsed:'你标记为已用或本期不用',noFixedCycle:'没有固定周期，状态未确认',cycleUnknown:'周期无法确定，状态未确认',outsideDates:'不适用于这些日期',dismissedByUser:'你标记为不再提醒',more:'结果较多，只列出一部分。',none:'没有找到相关 Credit。',unmatched:'这些卡未能识别，没有包含在内：',partial:'你问题的其他部分这次没能回答，请再问一次。',note:'这是根据查询结果自动整理的摘要。'},
 'zh-TW':{dates:'依 {0} 至 {1} 查詢',assumed:'（日期是推定的）',status:'狀態只來自你的手動標記；公開額度不代表剩餘額度。',limit:'公開額度',until:'週期至',reason:'原因',
  markedUnused:'你標記為未用或部分已用',unknownStatus:'沒有標記，不確定是否用過',markedUsed:'你標記為已用或本期不用',noFixedCycle:'沒有固定週期，狀態未確認',cycleUnknown:'週期無法確定，狀態未確認',outsideDates:'不適用於這些日期',dismissedByUser:'你標記為不再提醒',more:'結果較多，只列出一部分。',none:'沒有找到相關 Credit。',unmatched:'這些卡未能識別，沒有包含在內：',partial:'你問題的其他部分這次未能回答，請再問一次。',note:'這是根據查詢結果自動整理的摘要。'},
 en:{dates:'Checked {0} to {1}',assumed:' (assumed dates)',status:'Status comes only from your manual marks. A public limit is not a remaining balance.',limit:'public limit',until:'cycle ends',reason:'reason',
  markedUnused:'You marked these unused or partly used',unknownStatus:'No mark, so not confirmed either way',markedUsed:'You marked these used or skipped',noFixedCycle:'No fixed cycle, status not confirmed',cycleUnknown:'Cycle cannot be determined, status not confirmed',outsideDates:'Do not apply to these dates',dismissedByUser:'You chose to stop reminders for these',more:'Showing part of a longer list.',none:'No matching credits found.',unmatched:'These cards could not be matched and are not included: ',partial:'I could not answer the rest of your question this time. Please ask it again.',note:'This is an automatic summary of the lookup.'}
};
const REASONS={
 'anniversary-date-unknown':{'zh-CN':'未设置年费日','zh-TW':'未設定年費日',en:'annual fee date not set'},
 'account-version-unverified':{'zh-CN':'账户版本未核实','zh-TW':'帳戶版本未核實',en:'account version unverified'},
 'product-variant-unconfirmed':{'zh-CN':'卡片版本未确认','zh-TW':'卡片版本未確認',en:'card version unconfirmed'},
 'current-cycle-ends-before-dates':{'zh-CN':'当前周期在这些日期前结束','zh-TW':'目前週期在這些日期前結束',en:'current cycle ends before these dates'},
 'rule-expired':{'zh-CN':'规则已到期','zh-TW':'規則已到期',en:'rule has ended'},
 'rule-not-started':{'zh-CN':'规则尚未生效','zh-TW':'規則尚未生效',en:'rule has not started'},
 'activation-date-unknown':{'zh-CN':'生效日未知','zh-TW':'生效日未知',en:'start date unknown'},
 'last-use-date-unknown':{'zh-CN':'上次使用日期未知','zh-TW':'上次使用日期未知',en:'last use date unknown'},
 'earning-year-unknown':{'zh-CN':'达标年份未知','zh-TW':'達標年份未知',en:'qualifying year unknown'},
 'promotion-dates-unverified':{'zh-CN':'活动日期未核实','zh-TW':'活動日期未核實',en:'promotion dates unverified'},
 'cycle-not-stated':{'zh-CN':'发卡行没有公布周期','zh-TW':'發卡行沒有公布週期',en:'issuer does not state the cycle'},
 'cycle-dates-unknown':{'zh-CN':'周期日期未知','zh-TW':'週期日期未知',en:'cycle dates unknown'},
};
export function answerLanguage(question){
 if(!/[㐀-鿿]/.test(question))return 'en';
 return /[還沒飯聖誕麼額週裡這個訂帳餘標確認請幫們東國開買費點會樣嗎啟應當從對於時間過]/.test(question)?'zh-TW':'zh-CN';
}
const NEXT_ELIGIBLE={'zh-CN':'下次可用','zh-TW':'下次可用',en:'next eligible'},RESETS={'zh-CN':'下个周期开始','zh-TW':'下個週期開始',en:'resets'},ENDS={'zh-CN':'之后不再按这项规则发放（日期按年费日估算）','zh-TW':'之後不再按這項規則發放（日期按年費日估算）',en:'not offered under these terms after that; day estimated from the fee date'},ENDS_AT={'zh-CN':'在 {0} 或之后的第一个开卡周年日结束','zh-TW':'在 {0} 或之後的第一個開卡週年日結束',en:'ends at the first card anniversary on or after {0}'},SET_FEE_DATE={'zh-CN':'请先在卡片上设置年费日','zh-TW':'請先在卡片上設定年費日',en:'set the fee date on the card to track it'};
const USES={'zh-CN':(u,n)=>`本周期已用 ${u} / ${n} 次`,'zh-TW':(u,n)=>`本週期已用 ${u} / ${n} 次`,en:(u,n)=>`${u} of ${n} uses recorded`};
const USES_UNKNOWN={'zh-CN':n=>`每周期 ${n} 次，已用次数未记录`,'zh-TW':n=>`每週期 ${n} 次，已用次數未記錄`,en:n=>`${n} uses per cycle, none recorded`};
const LOCKED={'zh-CN':'未解锁（消费达标后才可用）','zh-TW':'未解鎖（消費達標後才可用）',en:'locked until the spend threshold is met'};
const GROUPS=['markedUnused','unknownStatus','markedUsed','noFixedCycle','cycleUnknown','outsideDates','dismissedByUser'];
export function renderCreditAnswer(result,question){
 const lang=answerLanguage(question),w=WORDS[lang],lines=[];
 const assumed=result.window.assumptions.length?w.assumed:'';
 lines.push(w.dates.replace('{0}',result.window.start).replace('{1}',result.window.end)+assumed+(lang==='en'?'. ':'。')+w.status);
 const titleOf=i=>lang==='en'?i.titles?.en||i.title:lang==='zh-TW'?i.titles?.['zh-TW']||i.title:i.title;
 for(const group of GROUPS){
  if(!result.groups[group]?.length)continue;
  lines.push('','**'+w[group]+'**');
  for(const i of result.groups[group]){
   const reason=i.reason?REASONS[i.reason]?.[lang]||i.reason:null;
   const parts=[i.publicLimit==null?null:`${w.limit} ${i.currency} ${i.publicLimit}`,i.cycle?`${w.until} ${i.cycle.end}`:null,i.resetsOn?`${RESETS[lang]} ${i.resetsOn}`:null,i.endsForGood?ENDS[lang]:null,i.endsAtFirstAnniversaryFrom?ENDS_AT[lang].replace('{0}',i.endsAtFirstAnniversaryFrom):null,i.fourYear?.nextEligible?`${NEXT_ELIGIBLE[lang]} ${i.fourYear.nextEligible}`:null,i.usesRecorded!=null?USES[lang](i.usesRecorded,i.uses):i.uses&&i.usesRecorded===null?USES_UNKNOWN[lang](i.uses):null,i.lockedUntilSpend?LOCKED[lang]:null,reason?`${w.reason}: ${reason}`:null,i.needsFeeDate?SET_FEE_DATE[lang]:null].filter(Boolean);
   lines.push(`- ${i.card} · ${titleOf(i)}${parts.length?' ('+parts.join('; ')+')':''}`);
  }
 }
 if(!GROUPS.some(g=>result.groups[g]?.length))lines.push('',w.none);
 if(result.truncated)lines.push('',w.more);
 if(result.unmatchedCards?.length)lines.push('',w.unmatched+result.unmatchedCards.join(', '));
 return lines.join('\n');
}
const LEDGER={
 'zh-CN':{card:'卡年',calendar:'日历年',prevCard:'上一个卡年',prevCalendar:'上一个日历年',head:'{0}内 Credit 返还（来自你自己的标记）',beforeCard:'上一个卡年在这张卡开卡之前，没有可统计的记录',beforeCardCalendar:'那个日历年结束时这张卡还没开，没有可统计的记录',available:'可用',used:'已标记已用',notCaptured:'未记录（周期已结束但没有标记，不代表用过）',open:'周期未结束',unused:'标记未用',skipped:'本期不用',fee:'公布年费',needsFee:'请先在卡片上设置年费日，卡年无法确定',earlier:'其中 {0} 是换卡前在原卡种下标记已用的（这些 Credit 现在的卡已经没有）',offCycle:'四年期 / 一次性 Credit 本期另计已用（不含在上面的已标记已用里）',totals:'全部卡合计（按币种，不跨币种相加）',cardsWord:'张卡',none:'没有可统计的卡。'},
 'zh-TW':{card:'卡年',calendar:'日曆年',prevCard:'上一個卡年',prevCalendar:'上一個日曆年',head:'{0}內 Credit 返還（來自你自己的標記）',beforeCard:'上一個卡年在這張卡開卡之前，沒有可統計的記錄',beforeCardCalendar:'那個日曆年結束時這張卡還沒開，沒有可統計的記錄',available:'可用',used:'已標記已用',notCaptured:'未記錄（週期已結束但沒有標記，不代表用過）',open:'週期未結束',unused:'標記未用',skipped:'本期不用',fee:'公布年費',needsFee:'請先在卡片上設定年費日，卡年無法確定',earlier:'其中 {0} 是換卡前在原卡種下標記已用的（這些 Credit 現在的卡已經沒有）',offCycle:'四年期 / 一次性 Credit 本期另計已用（不含在上面的已標記已用裡）',totals:'全部卡合計（按幣種，不跨幣種相加）',cardsWord:'張卡',none:'沒有可統計的卡。'},
 en:{card:'card year',calendar:'calendar year',prevCard:'previous card year',prevCalendar:'previous calendar year',head:'Credits returned in the {0} (from your own marks)',beforeCard:'the previous card year began before this card was opened, so there is nothing to total',beforeCardCalendar:'that calendar year ended before this card was opened, so there is nothing to total',available:'available',used:'marked used',notCaptured:'not captured (cycle ended with no mark; not the same as used)',open:'cycle still open',unused:'marked unused',skipped:'skipped',fee:'published annual fee',needsFee:'set the annual fee date on the card; its card year is unknown',earlier:'includes {0} used under an earlier card type (this card no longer has these credits)',offCycle:'four-year / one-off credits used in the period, counted separately (not in marked used above)',totals:'All cards, per currency (currencies are never added together)',cardsWord:'cards',none:'No cards to total.'}
};
/** The code-written answer for a ledger result: only totals the tool returned, with "not captured" kept apart from "used". */
export function renderLedgerAnswer(result,question){
 const lang=answerLanguage(question),w=LEDGER[lang],prev=result.yearPeriod==='previous';
 const lines=[w.head.replace('{0}',result.basis==='card-year'?(prev?w.prevCard:w.card):(prev?w.prevCalendar:w.calendar))];
 for(const c of result.cards){
  if(!c.returned){lines.push('',`- ${c.card}: ${c.beforeCard?(result.basis==='card-year'?w.beforeCard:w.beforeCardCalendar):w.needsFee}`);continue;}
  const r=c.returned,cur=c.currency||'';
  lines.push('',`- ${c.card} (${c.period.start} – ${c.period.end})`,`  ${w.used}: ${cur} ${r.used} / ${w.available}: ${cur} ${r.available}`,`  ${w.notCaptured}: ${cur} ${r.notCaptured}`);
  if(c.earlierProduct?.count){const e=c.earlierProduct,names=[...new Set(e.credits.map(x=>x.title))].join(', ');lines.push(`  ${w.earlier.replace('{0}',`${cur} ${e.used}`)}${names?`: ${names}`:''}`);}
  if(c.offCycle?.count)lines.push(`  ${w.offCycle}: ${cur} ${c.offCycle.used}: ${c.offCycle.credits.map(x=>x.title).join(', ')}`);
  if(r.open)lines.push(`  ${w.open}: ${cur} ${r.open}`);
  if(r.unused)lines.push(`  ${w.unused}: ${cur} ${r.unused}`);
  if(r.skipped)lines.push(`  ${w.skipped}: ${cur} ${r.skipped}`);
  if(c.annualFee!=null)lines.push(`  ${w.fee}: ${cur} ${c.annualFee}`);
  if(c.needsFeeDate)lines.push(`  ${w.needsFee}`);
 }
 if(!result.cards.length)lines.push('',w.none);
 if(result.cards.length>1&&result.walletTotals?.length){
  lines.push('',`${w.totals}:`);
  for(const t of result.walletTotals){lines.push(`- ${t.currency}: ${w.used} ${t.used} / ${w.available} ${t.available}; ${w.notCaptured} ${t.notCaptured}${t.offCycleUsed?`; ${w.offCycle}: ${t.offCycleUsed}`:''} (${t.cards} ${w.cardsWord})`);}
 }
 return lines.join('\n');
}
export function renderCreditAnswers(results,question,{partial=false}={}){
 const w=WORDS[answerLanguage(question)];
 return [...results.map(r=>r.mode==='ledger'?renderLedgerAnswer(r,question):renderCreditAnswer(r,question)),...(partial?[w.partial]:[]),w.note].join('\n\n');
}

const BENEFITS={
 'zh-CN':{head:'这些是你的卡公开资料里列出的相关福利，不一定完整。是否已登记、是否用过，这里不能确认。',more:'另有 {0} 项没有列出，可以指定一张卡再问。',count:'{0} 项',cover:'还查到一些保险保障类的记录，没有列在这里。没有列出不等于没有保障，请以发卡行的保障指南为准。'},
 'zh-TW':{head:'這些是你的卡公開資料裡列出的相關福利，不一定完整。是否已登記、是否用過，這裡不能確認。',more:'另有 {0} 項沒有列出，可以指定一張卡再問。',count:'{0} 項',cover:'還查到一些保險保障類的記錄，沒有列在這裡。沒有列出不等於沒有保障，請以發卡行的保障指南為準。'},
 en:{head:'These are the related benefits in your cards\' public terms, and may not be all of them. Enrollment and use are not confirmed here.',more:'{0} more are not listed; ask about one card to see them.',count:'{0} benefits',cover:'Some insurance and protection records were also found and are not listed here. Not listed does not mean not covered; check the issuer\'s guide to benefits.'},
};
const COVER_WORDS=/保险|保險|保障|承保|理赔|理賠|赔|賠|insur|coverage|\bcover(?:s|ed)?\b|protection|\bclaim/i;
const MAX_LISTED=40,MAX_WITH_SUMMARY=12;
/**
 * The code-written answer when a benefits answer fails its checks twice (#1642): the titles find_benefits returned, by card.
 * Null when no lookup matched the words asked: results kept only by a filter (they carry `suggestions`) may be off the subject.
 */
export function renderBenefitAnswer(evidence,question){
 const lang=answerLanguage(question),w=BENEFITS[lang],cards=new Map();
 const add=(name,region,item,count)=>{const key=JSON.stringify([name,region]);if(!cards.has(key))cards.set(key,{name,region,items:new Map(),count:0});const c=cards.get(key);if(item)c.items.set(item.title,item);c.count=Math.max(c.count,count||0);};
 // The evidence holds each result followed by its arguments. A lookup for one use (hotel stay) or for picked rules is closer to
 // the question than a wide one (every membership), so when there is one the wide ones are left out.
 const found=evidence.flatMap((r,i)=>r&&typeof r==='object'&&!r.suggestions&&!r.unknownSubject&&!r.unheldProduct&&(r.catalogue?.cards?.length||r.rules?.some?.(x=>x?.kind==='benefit'))?[{r,args:evidence[i+1]||{}}]:[]);
 const close=found.filter(({args})=>args.scenarioId||args.ruleIds?.length),used=close.length?close:found;
 // A coverage answer must say that no record is not "not covered", which a list of titles does not. So a question about cover, or
 // lookups that found mostly cover, get no list, and a stray protection beside other benefits is left out of it, which the answer says.
 const protections=new Set(used.flatMap(({r})=>queryKnowledge({kind:'benefit',asOf:r.asOf}).rules.filter(x=>x.facets?.form==='protection').map(x=>x.id)));
 const isProtection=id=>protections.has(ruleIdOf(id)),ids=[...new Set(used.flatMap(({r})=>[...(r.catalogue?.cards||[]).flatMap(c=>(c.items||[]).map(i=>i.id)),...(r.rules||[]).map(x=>x.revision)]).map(ruleIdOf))];
 if(COVER_WORDS.test(question)||ids.filter(isProtection).length*4>ids.length)return null;
 for(const {r} of used){
  if(Array.isArray(r.catalogue?.cards))for(const c of r.catalogue.cards){
   if(c.items){for(const i of c.items)if(!isProtection(i.id))add(c.card,c.region,i);}
   else add(c.card,c.region,null,c.count);
  }
  if(Array.isArray(r.rules))for(const rule of r.rules)if(rule?.kind==='benefit'&&rule.title&&!isProtection(rule.revision))for(const c of rule.cards||[])add(c.name,c.region,rule);
 }
 if(!cards.size)return null;
 const names=[...cards.values()].map(c=>c.name),total=[...cards.values()].reduce((n,c)=>n+c.items.size,0),lines=[w.head];let listed=0;
 for(const c of cards.values()){
  // Two regions can issue a card of one name.
  const label='**'+c.name+(names.filter(n=>n===c.name).length>1&&c.region?' ('+c.region+')':'')+'**';
  if(!c.items.size){lines.push('',label+' · '+w.count.replace('{0}',c.count));continue;}
  const shown=[...c.items.values()].slice(0,Math.max(0,MAX_LISTED-listed));if(!shown.length)continue;
  listed+=shown.length;lines.push('',label);
  for(const i of shown)lines.push('- '+i.title+(total<=MAX_WITH_SUMMARY&&i.summary?(lang==='en'?': ':'：')+i.summary:''));
 }
 if(total>listed)lines.push('',w.more.replace('{0}',total-listed));
 if(ids.some(isProtection))lines.push('',w.cover);
 return lines.join('\n');
}
