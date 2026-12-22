// Bilt Card 2.0 (#1183): an account keeps the earlier Bilt Cash and the half-year hotel credit until its first card
// anniversary on or after 2027-01-01, then gets the new Bilt Cash and loses what is left of the hotel credit; an account opened on or after 2027-01-01 has the new
// one from opening and no hotel credit. Synthetic cards with made-up fee dates only; every expected value is worked by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import {cardProducts} from '../src/productCatalog.js';
import {creditTasks,feeDateNeededRows,offCycleRows,taskStatus} from '../src/personalBenefits.js';
import {creditLedger} from '../src/creditLedger.js';
import {walletLedgerSummary} from '../src/walletLedger.js';
import {queryCreditLedger,queryCredits} from '../src/creditQuery.js';
import {currentCreditCalendar} from '../src/creditCalendar.js';
import {creditReminders,DEFAULT_SETTINGS} from '../src/reminders.js';
import {validateKnowledge,getKnowledgeRule} from '../src/knowledge.js';
import knowledgeRules from '../src/data/knowledge/rules.json' with {type:'json'};
import {switchPeriod,switchAnniversary,validSwitch,cycleAfterSwitch,switchInfo} from '../src/feeDate.js';
import {cycleFacts} from '../src/creditCycle.js';
import {profileForCard} from '../src/benefitRules.js';
import {renderCreditAnswer} from '../src/creditAnswer.js';
import {switchText} from '../src/anniversarySwitchText.js';
import {translations} from '../src/i18n/index.js';

const P='bilt-us-bilt-palladium-card',O='bilt-us-bilt-obsidian-card',R='rule.bilt-us-bilt-';
const card=(productId,id,feeDate)=>{const p=cardProducts.find(x=>x.id===productId);return {id,productId,name:p.name,bank:p.bank,region:p.region,currency:'USD',...(feeDate?{feeDate}:{})};};
const pal=card(P,'pal',{month:6,day:15,year:2026}),obs=card(O,'obs',{month:6,day:15,year:2026}),pal27=card(P,'pal27',{month:3,day:10,year:2027}),obs27=card(O,'obs27',{month:3,day:10,year:2027});
const short=t=>t.ruleId.slice(R.length).split('.')[1];
const biltTasks=(c,day)=>creditTasks([c],day).map(t=>`${short(t)} ${t.period.start}..${t.period.end}`).sort();

test('Palladium opened in 2026: one Bilt Cash per card year, the hotel credit ends the day before the switch anniversary',()=>{
 // Fee date 06-15, so the first anniversary on or after 2027-01-01 is 2027-06-15, inside the half-year 2027-01-01..2027-06-30.
 assert.deepEqual(biltTasks(pal,'2026-12-31'),['bilt-cash 2026-06-15..2027-06-14','hotel-credit 2026-07-01..2026-12-31']);
 assert.deepEqual(biltTasks(pal,'2027-01-02'),['bilt-cash 2026-06-15..2027-06-14','hotel-credit 2027-01-01..2027-06-14']); // the 2027 rule is not added to the 2026 card year
 assert.deepEqual(biltTasks(pal,'2027-06-14'),['bilt-cash 2026-06-15..2027-06-14','hotel-credit 2027-01-01..2027-06-14'],'the last usable day');
 assert.deepEqual(biltTasks(pal,'2027-06-15'),['bilt-cash-2027 2027-06-15..2028-06-14'],'gone on the anniversary itself');
 assert.deepEqual(biltTasks(pal,'2027-06-30'),['bilt-cash-2027 2027-06-15..2028-06-14']);
 assert.deepEqual(biltTasks(pal,'2027-07-01'),['bilt-cash-2027 2027-06-15..2028-06-14']); // no hotel credit after the switch
 assert.deepEqual(biltTasks(pal,'2027-12-01'),['bilt-cash-2027 2027-06-15..2028-06-14']);
 assert.deepEqual(biltTasks(pal,'2028-01-02'),['bilt-cash-2027 2027-06-15..2028-06-14'],'no hotel credit in any later half-year');
});

test('Obsidian opened in 2026 has no Bilt Cash for the card year that began in 2026',()=>{
 assert.deepEqual(biltTasks(obs,'2026-12-31'),['hotel-credit 2026-07-01..2026-12-31']);
 assert.deepEqual(biltTasks(obs,'2027-01-02'),['hotel-credit 2027-01-01..2027-06-14']);
 assert.deepEqual(biltTasks(obs,'2027-06-15'),['bilt-cash-2027 2027-06-15..2028-06-14']);
 assert.deepEqual(biltTasks(obs,'2027-07-01'),['bilt-cash-2027 2027-06-15..2028-06-14']);
});

test('an anniversary early in a half-year cuts the second half-year; one on 01-01 leaves no 2027 hotel credit',()=>{
 const jul=card(P,'jul',{month:7,day:10,year:2026}),jan=card(P,'jan',{month:1,day:1,year:2026}),h2=card(P,'h2',{month:7,day:1});
 assert.deepEqual(biltTasks(jul,'2027-06-30'),['bilt-cash 2026-07-10..2027-07-09','hotel-credit 2027-01-01..2027-06-30']);
 assert.deepEqual(biltTasks(jul,'2027-07-01'),['bilt-cash 2026-07-10..2027-07-09','hotel-credit 2027-07-01..2027-07-09']);
 assert.deepEqual(biltTasks(jul,'2027-07-10'),['bilt-cash-2027 2027-07-10..2028-07-09']);
 assert.deepEqual(biltTasks(jan,'2026-12-31'),['bilt-cash 2026-01-01..2026-12-31','hotel-credit 2026-07-01..2026-12-31']);
 assert.deepEqual(biltTasks(jan,'2027-01-02'),['bilt-cash-2027 2027-01-01..2027-12-31']);
 // Without the opening year the switch works the same; an anniversary on 07-01 leaves the first half whole and nothing after it.
 assert.deepEqual(biltTasks(h2,'2027-06-30'),['bilt-cash 2026-07-01..2027-06-30','hotel-credit 2027-01-01..2027-06-30']);
 assert.deepEqual(biltTasks(h2,'2027-07-01'),['bilt-cash-2027 2027-07-01..2028-06-30']);
});

test('the row names no next cycle after the last one, and a mark survives a fee date set later',()=>{
 const hotel=(c,day)=>creditTasks([c],day).find(t=>short(t)==='hotel-credit');
 assert.equal(cycleFacts(hotel(pal,'2026-12-31')).next,'2027-01-01');
 assert.equal(cycleFacts(hotel(pal,'2027-01-02')).next,null);
 // The user marks the half-year used before setting the fee date; the cut cycle still reads that mark.
 const bare=card(P,'pal'),before=hotel(bare,'2027-01-02'),after=hotel(pal,'2027-01-02');
 assert.equal(before.period.end,'2027-06-30');assert.equal(after.period.end,'2027-06-14');
 const mark={schema:1,id:'m1',key:before.key,status:'used',at:'2027-01-02T18:00:00.000Z',revisionId:before.revisionId};
 assert.equal(taskStatus(after,[mark],'2027-01-02'),'used');
 const [l]=creditLedger([pal],[mark],'2027-07-01',{previous:true});
 assert.deepEqual([l.used,l.notCaptured],[200,400],'the ledger reads the same mark');
 const r=queryCredits({when:'2027-02-10 to 2027-02-15',use:'hotel'},{cards:[pal],events:[mark],day:'2027-01-02'});
 assert.ok(r.groups.markedUsed.some(i=>i.cycle.start==='2027-01-01'&&i.cycle.end==='2027-06-14'),'query_credits reads the same mark');
});

test('the current ledger closes the hotel credit on the anniversary',()=>{
 const at=day=>creditLedger([pal],[],day,{basis:'calendar-year'})[0].credits.find(c=>/hotel/.test(c.ruleId));
 assert.deepEqual([at('2027-06-14').open,at('2027-06-14').notCaptured],[200,0]);
 assert.deepEqual([at('2027-06-15').open,at('2027-06-15').notCaptured],[0,200]);
});

test('a card whose fee date carries the opening year 2027 gets the 2027 rule from opening and never the earlier ones',()=>{
 for(const c of [pal27,obs27]){
  for(const day of ['2026-12-31','2027-01-02'])assert.deepEqual(biltTasks(c,day),[],c.id+' '+day+': not opened yet');
  for(const day of ['2027-06-15','2027-07-01'])assert.deepEqual(biltTasks(c,day),['bilt-cash-2027 2027-03-10..2028-03-09'],c.id+' '+day);
  // Nothing falls through to an "ongoing" row for the rules that never apply to it.
  for(const day of ['2026-12-31','2027-01-02','2027-06-15','2027-07-01'])assert.ok(!offCycleRows([c],day).some(r=>/hotel-credit|\.bilt-cash$/.test(r.ruleId)),c.id+' '+day);
 }
});

test('previous-period ledger read on 2027-07-01 counts the 2026 card year at the earlier rule only',()=>{
 const [l]=creditLedger([pal],[],'2027-07-01',{previous:true});
 assert.deepEqual([l.period.start,l.period.end],['2026-06-15','2027-06-14']);
 // Bilt Cash 200 (one cycle) + hotel 2 half-years starting 2026-07-01 and 2027-01-01 at 200 each.
 assert.deepEqual(l.credits.map(c=>[c.ruleId.slice(R.length),c.cycles,c.available]).sort(),[['palladium-card.bilt-cash',1,200],['palladium-card.hotel-credit',2,400]]);
 assert.equal(l.available,600);
 const [now]=creditLedger([pal],[],'2027-07-01');
 assert.deepEqual([now.period.start,now.credits.map(c=>[c.ruleId.slice(R.length),c.cycles,c.available])],['2027-06-15',[['palladium-card.bilt-cash-2027',1,600]]]);
 const [o]=creditLedger([obs],[],'2027-07-01',{previous:true});
 assert.deepEqual(o.credits.map(c=>[c.ruleId.slice(R.length),c.cycles,c.available]),[['obsidian-card.hotel-credit',2,100]]);
 const [o27]=creditLedger([obs27],[],'2027-07-01');
 assert.deepEqual(o27.credits.map(c=>[c.ruleId.slice(R.length),c.cycles,c.available]),[['obsidian-card.bilt-cash-2027',1,100]]);
 // Calendar-year basis on a card with a fee date: the hotel credit stops inside H1 2027, and the 2027 rule counts only its 2027 cycle.
 const [cal]=creditLedger([pal],[],'2027-07-01',{basis:'calendar-year'});
 assert.deepEqual(cal.credits.map(c=>[c.ruleId.slice(R.length),c.cycles,c.available]).sort(),[['palladium-card.bilt-cash-2027',1,600],['palladium-card.hotel-credit',1,200]]);
});

test('the wallet summary and query_credits give the same rows and totals',()=>{
 // The summary falls back to the calendar year for a card with no card year yet (not opened), the assistant leaves it out; so that card joins only once it is open.
 for(const day of ['2027-01-02','2027-06-15','2027-07-01'])for(const previous of [false,true]){
  const cards=day==='2027-01-02'?[pal,obs]:[pal,obs,pal27];
  const summary=walletLedgerSummary(cards,[],day,{previous}),answer=queryCreditLedger({basis:'card-year',yearPeriod:previous?'previous':'current'},{cards,events:[],day});
  // Both lists follow the order of the cards, so rows pair up by position (two cards share a product name).
  assert.equal(answer.cards.length,summary.rows.length);
  summary.rows.forEach((row,i)=>{
   const a=answer.cards[i];
   if(row.available==null){assert.ok(!a.returned,cards[i].id);return;}
   assert.deepEqual([a.returned.available,a.returned.used,a.returned.notCaptured],[row.available,row.used,row.notCaptured],`${cards[i].id} ${day} ${previous}`);
  });
  assert.deepEqual(answer.walletTotals.map(t=>[t.currency,t.available,t.used,t.notCaptured,t.cards]),summary.totals.map(t=>[t.currency,t.available,t.used,t.notCaptured,t.cards]),`${day} ${previous}`);
 }
 // Hand-worked on 2027-07-01 for the previous card year: Palladium 2026 card 600, Obsidian 2026 card 100; the 2027-opened card has no previous year.
 const prev=queryCreditLedger({basis:'card-year',yearPeriod:'previous'},{cards:[pal,obs,pal27],events:[],day:'2027-07-01'});
 assert.deepEqual(prev.walletTotals.map(t=>[t.currency,t.available,t.cards]),[['USD',700,2]]);
});

test('query_credits for a trip window reads the same cycles as the tasks',()=>{
 const ids=(c,when,day)=>{const r=queryCredits({when,use:'hotel'},{cards:[c],events:[],day});return Object.values(r.groups).flat().filter(i=>/Bilt Travel|酒店/.test(i.title)).map(i=>i.cycle?.start).sort();};
 // Palladium 2026 card, a stay in late 2027: the hotel credit has no cycle left to report.
 assert.deepEqual(ids(pal,'2027-12-10 to 2027-12-15','2027-07-01'),[]);
 assert.deepEqual(ids(pal,'2027-02-10 to 2027-02-15','2027-01-02'),['2027-01-01']);
 // A stay across the anniversary has the credit only through the day before; a stay from the anniversary on has none.
 const across=queryCredits({when:'2027-06-12 to 2027-06-18',use:'hotel'},{cards:[pal],events:[],day:'2027-06-01'});
 const [row]=across.groups.unknownStatus.filter(i=>/Bilt Travel/.test(i.title));
 assert.deepEqual([row.cycle,row.datesInCycle,row.endsForGood,row.resetsOn,row.nextCycleStarts],[{start:'2027-01-01',end:'2027-06-14'},{start:'2027-06-12',end:'2027-06-14'},true,undefined,undefined]);
 assert.ok(across.endsForGoodMeaning);
 assert.match(renderCreditAnswer(across,'Which hotel credits can I use?'),/2027-06-14; not offered under these terms after that; day estimated/);
 assert.deepEqual(ids(pal,'2027-06-15 to 2027-06-18','2027-06-01'),[]);
 assert.deepEqual(ids(pal,'2027-06-20 to 2027-06-22','2027-06-16'),[]);
 assert.deepEqual(ids(pal27,'2027-06-20 to 2027-06-22','2027-06-16'),[]);
});

test('without a fee date nothing is guessed: card-year Bilt Cash asks for it, the hotel credit says it ends at the anniversary',()=>{
 const bare=card(P,'bare');
 const need=feeDateNeededRows([bare],'2027-01-02').map(r=>[short(r),r.switch.side]).sort();
 assert.deepEqual(need,[['bilt-cash','before'],['bilt-cash-2027','after']]);
 const [hotel]=creditTasks([bare],'2027-01-02').filter(t=>short(t)==='hotel-credit');
 assert.deepEqual(hotel.switch,{side:'before',date:'2027-01-01',anniversary:null});
 const text=switchText(hotel.switch,k=>translations['en-US'][k]?.replace(/\{(\d)\}/g,(_,i)=>[hotel.switch.date][i])||k);
 assert.match(text,/Set the annual fee date/);assert.match(text,/no Legacy Election/);
 // Every account has passed that anniversary a year after the date, so the earlier terms are gone even with no fee date.
 assert.ok(creditTasks([bare],'2027-12-31').some(t=>short(t)==='hotel-credit'));
 assert.deepEqual(creditTasks([bare],'2028-01-02').filter(t=>short(t)==='hotel-credit'),[]);
 assert.deepEqual(feeDateNeededRows([bare],'2028-01-02').map(short),['bilt-cash-2027']);
 assert.ok(!offCycleRows([bare],'2028-01-02').some(r=>/hotel-credit|\.bilt-cash$/.test(r.ruleId)));
 // With the fee date the same row names the day.
 const [dated]=creditTasks([pal],'2027-01-02').filter(t=>short(t)==='hotel-credit');
 assert.equal(dated.switch.anniversary,'2027-06-15');
 assert.match(switchText(dated.switch,(k,p=[])=>k.replace(/\{(\d)\}/g,(_,i)=>p[i])),/2027-06-15/);
});

test('no fee date: neither the row nor the answer promises a next cycle, and the answer asks for the date',()=>{
 const bare=card(P,'bare');
 for(const day of ['2027-01-02','2027-07-01'])assert.equal(cycleFacts(creditTasks([bare],day).find(t=>short(t)==='hotel-credit')).next,null,day);
 const r=queryCredits({when:'2027-08-10 to 2027-08-12',use:'hotel'},{cards:[bare],events:[],day:'2027-08-01'}),row=r.groups.unknownStatus.find(i=>/Bilt Travel/.test(i.title));
 assert.deepEqual([row.resetsOn,row.endsForGood,row.needsFeeDate,row.endsAtFirstAnniversaryFrom],[undefined,undefined,true,'2027-01-01']);
 assert.match(renderCreditAnswer(r,'Which hotel credits can I use?'),/ends at the first card anniversary on or after 2027-01-01; set the fee date/);
});

test('the guide says the earlier terms do not apply to a card opened in 2027',()=>{
 const rule=profileForCard(pal27).benefits.find(b=>/hotel-credit$/.test(b.knowledgeRuleId)),info=switchInfo(rule,pal27.feeDate);
 assert.deepEqual(info,{side:'before',date:'2027-01-01',anniversary:null,never:true});
 assert.match(switchText(info,(k,p=[])=>k.replace(/\{(\d)\}/g,(_,i)=>p[i])),/不适用于这张卡/);
});

test('reminders and the calendar export use the earlier end date',()=>{
 const settings={...DEFAULT_SETTINGS,enabled:true,credits:true,creditDays:3};
 const hotel=(c,day)=>creditReminders([c],[],settings,day).filter(r=>/hotel-credit/.test(r.id)).map(r=>[r.id.split(':')[0],r.days]);
 // 2027-06-14 is the last day: the 30-day reminder from 05-15, the 3-day one from 06-11, nothing from the anniversary on.
 assert.deepEqual(hotel(pal,'2027-05-14'),[]);
 assert.deepEqual(hotel(pal,'2027-05-15'),[['credit-early',30]]);
 assert.deepEqual(hotel(pal,'2027-06-11'),[['credit',3]]);
 assert.deepEqual(hotel(pal,'2027-06-14'),[['credit',0]]);
 for(const day of ['2027-06-15','2027-06-27','2027-06-30','2027-12-20'])assert.deepEqual(hotel(pal,day),[],day);
 const events=day=>String(currentCreditCalendar([pal],[],3,{now:new Date(day+'T18:00:00Z'),language:'en-US'})).replace(/\r?\n /g,'').split('BEGIN:VEVENT').slice(1).filter(e=>/hotel-credit/.test(decodeURIComponent(e.match(/UID:(\S+)/)[1])));
 const [event,...rest]=events('2027-05-01');
 assert.equal(rest.length,0);assert.match(event,/DTSTART:20270611T/);assert.match(event,/2027-06-15/);
 assert.deepEqual(events('2027-06-15'),[]);assert.deepEqual(events('2027-12-20'),[]);
});

test('knowledge: the field is set on the five rules and the validator rejects a malformed value',()=>{
 const set={[R+'palladium-card.bilt-cash']:'before',[R+'palladium-card.hotel-credit']:'before',[R+'obsidian-card.hotel-credit']:'before',[R+'palladium-card.bilt-cash-2027']:'after',[R+'obsidian-card.bilt-cash-2027']:'after'};
 for(const [id,side] of Object.entries(set))assert.deepEqual(getKnowledgeRule(id).validity.anniversarySwitch,{date:'2027-01-01',side},id);
 assert.equal(getKnowledgeRule(R+'palladium-card.bilt-cash-2027').validity.effectiveFrom,'2027-01-01','effectiveFrom stays what the terms say');
 assert.deepEqual(validateKnowledge().errors,[]);
 // What the app resolves, not only what the file holds: a later revision without the field would switch it off again.
 for(const p of [P,O])for(const b of profileForCard(card(p,'x')).benefits)if(set[b.knowledgeRuleId])assert.equal(b.anniversarySwitch?.side,set[b.knowledgeRuleId],b.revisionId);
 const base=knowledgeRules.findLast(r=>r.id===R+'palladium-card.hotel-credit');
 const withSwitch=value=>knowledgeRules.map(r=>r===base?{...r,validity:{...r.validity,anniversarySwitch:value}}:r);
 for(const bad of [{date:'2027-02-30',side:'before'},{date:'2027-13-01',side:'before'},{date:'2027-01-32',side:'after'},{date:'2027-01-01',side:'during'},{date:'2027-01-01'},{side:'after'},'2027-01-01',null,[],{date:'2027-01-01',side:'before',extra:1}])
  assert.ok(validateKnowledge(withSwitch(bad)).errors.some(e=>/anniversarySwitch/.test(e)),JSON.stringify(bad));
 assert.ok(validateKnowledge(withSwitch({date:'2027-01-01',side:'after'})).errors.some(e=>/card-year/.test(e)),'side after needs a card-year cycle');
 assert.deepEqual(validateKnowledge(withSwitch({date:'2027-01-01',side:'before'})).errors,[]);
 assert.ok(validSwitch({date:'2027-01-01',side:'after'})&&!validSwitch({date:'2027-1-1',side:'after'}));
});

test('switch rules in isolation',()=>{
 const at=(period,side)=>({period,anniversarySwitch:{date:'2027-01-01',side}}),fd={month:6,day:15};
 const y26={start:'2026-06-15',end:'2027-06-14'},y27={start:'2027-06-15',end:'2028-06-14'},h1={start:'2027-01-01',end:'2027-06-30'},h2={start:'2027-07-01',end:'2027-12-31'};
 assert.deepEqual(switchPeriod(at('account-anniversary','before'),y26,fd),y26);
 assert.equal(switchPeriod(at('account-anniversary','before'),y27,fd),null);
 assert.equal(switchPeriod(at('account-anniversary','after'),y26,fd),null);
 assert.deepEqual(switchPeriod(at('account-anniversary','after'),y27,fd),y27);
 assert.equal(switchAnniversary({month:1,day:1},'2027-01-01'),'2027-01-01','an anniversary on the date itself is on or after it');
 const half=at('calendar-half-year','before');
 assert.equal(switchPeriod(half,h1,{month:1,day:1}),null,'nothing is left of a cycle that starts on the anniversary');
 assert.deepEqual(switchPeriod(half,h1,fd),{start:'2027-01-01',end:'2027-06-14'});
 assert.equal(switchPeriod(half,h2,fd),null);
 assert.deepEqual(switchPeriod(half,h2,null),h2,'no fee date: nothing is guessed');
 assert.deepEqual(switchPeriod({period:'calendar-half-year'},{start:'2030-01-01',end:'2030-06-30'},fd),{start:'2030-01-01',end:'2030-06-30'},'a rule without the field is untouched');
 assert.equal(switchPeriod(half,null,fd),null);
 assert.equal(cycleAfterSwitch(half,h1,{month:7,day:1}),'none','an uncut cycle that ends the day before the anniversary is the last one too');
 assert.equal(cycleAfterSwitch(half,h1,{month:7,day:2}),null);
 for(const h of [h1,h2])assert.equal(cycleAfterSwitch(half,h,null),'unknown','no fee date: a next cycle is not promised');
 assert.equal(cycleAfterSwitch(half,{start:'2026-01-01',end:'2026-06-30'},null),null);
 assert.equal(cycleAfterSwitch({period:'calendar-half-year'},h1,fd),null);
});

test('every new sentence exists in the other two languages',()=>{
 const t=(lang,s)=>translations[lang][s];
 const sentences=['本项只适用于 {0} 之前开户的账户，不适用于这张卡。','本项从 {0} 或之后的第一个开卡周年日起适用；{0} 或之后开户的账户从开户起适用。周年日按年费日期估算，发卡行从首个账期的第一天算起。按未作 Legacy Election 计算。','本项在 {0} 或之后的第一个开卡周年日（{1}）结束，未用部分当天失效，之后改用新规则。周年日按年费日期估算，发卡行从首个账期的第一天算起。按未作 Legacy Election 计算。','本项在 {0} 或之后的第一个开卡周年日结束，未用部分当天失效。请设置年费日期，才能知道是哪一天。按未作 Legacy Election 计算。'];
 for(const s of sentences)for(const lang of ['en-US','zh-TW']){assert.ok(t(lang,s),lang+' '+s);assert.equal((t(lang,s).match(/\{\d\}/g)||[]).length,(s.match(/\{\d\}/g)||[]).length,'same placeholders');}
});
