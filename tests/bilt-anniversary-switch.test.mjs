// Bilt Card 2.0 (#1183): an account keeps the earlier Bilt Cash and the half-year hotel credit until its first card
// anniversary on or after 2027-01-01, then gets the new Bilt Cash; an account opened on or after 2027-01-01 has the new
// one from opening and no hotel credit. Synthetic cards with made-up fee dates only; every expected value is worked by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import {cardProducts} from '../src/productCatalog.js';
import {creditTasks,feeDateNeededRows,offCycleRows} from '../src/personalBenefits.js';
import {creditLedger} from '../src/creditLedger.js';
import {walletLedgerSummary} from '../src/walletLedger.js';
import {queryCreditLedger,queryCredits} from '../src/creditQuery.js';
import {currentCreditCalendar} from '../src/creditCalendar.js';
import {creditReminders,DEFAULT_SETTINGS} from '../src/reminders.js';
import {validateKnowledge,getKnowledgeRule} from '../src/knowledge.js';
import knowledgeRules from '../src/data/knowledge/rules.json' with {type:'json'};
import {switchApplies,switchAnniversary,validSwitch} from '../src/feeDate.js';
import {switchText} from '../src/anniversarySwitchText.js';
import {translations} from '../src/i18n/index.js';

const P='bilt-us-bilt-palladium-card',O='bilt-us-bilt-obsidian-card',R='rule.bilt-us-bilt-';
const card=(productId,id,feeDate)=>{const p=cardProducts.find(x=>x.id===productId);return {id,productId,name:p.name,bank:p.bank,region:p.region,currency:'USD',...(feeDate?{feeDate}:{})};};
const pal=card(P,'pal',{month:6,day:15,year:2026}),obs=card(O,'obs',{month:6,day:15,year:2026}),pal27=card(P,'pal27',{month:3,day:10,year:2027}),obs27=card(O,'obs27',{month:3,day:10,year:2027});
const short=t=>t.ruleId.slice(R.length).split('.')[1];
const biltTasks=(c,day)=>creditTasks([c],day).map(t=>`${short(t)} ${t.period.start}..${t.period.end}`).sort();

test('Palladium opened in 2026: one Bilt Cash per card year, the hotel credit through the half-year of the switch anniversary',()=>{
 // Fee date 06-15, so the first anniversary on or after 2027-01-01 is 2027-06-15, inside the half-year 2027-01-01..2027-06-30.
 assert.deepEqual(biltTasks(pal,'2026-12-31'),['bilt-cash 2026-06-15..2027-06-14','hotel-credit 2026-07-01..2026-12-31']);
 assert.deepEqual(biltTasks(pal,'2027-01-02'),['bilt-cash 2026-06-15..2027-06-14','hotel-credit 2027-01-01..2027-06-30']); // the 2027 rule is not added to the 2026 card year
 assert.deepEqual(biltTasks(pal,'2027-06-15'),['bilt-cash-2027 2027-06-15..2028-06-14','hotel-credit 2027-01-01..2027-06-30']);
 assert.deepEqual(biltTasks(pal,'2027-07-01'),['bilt-cash-2027 2027-06-15..2028-06-14']); // no hotel credit after the switch
 assert.deepEqual(biltTasks(pal,'2027-12-01'),['bilt-cash-2027 2027-06-15..2028-06-14']);
 assert.deepEqual(biltTasks(pal,'2028-01-02'),['bilt-cash-2027 2027-06-15..2028-06-14'],'no hotel credit in any later half-year');
});

test('Obsidian opened in 2026 has no Bilt Cash for the card year that began in 2026',()=>{
 assert.deepEqual(biltTasks(obs,'2026-12-31'),['hotel-credit 2026-07-01..2026-12-31']);
 assert.deepEqual(biltTasks(obs,'2027-01-02'),['hotel-credit 2027-01-01..2027-06-30']);
 assert.deepEqual(biltTasks(obs,'2027-06-15'),['bilt-cash-2027 2027-06-15..2028-06-14','hotel-credit 2027-01-01..2027-06-30']);
 assert.deepEqual(biltTasks(obs,'2027-07-01'),['bilt-cash-2027 2027-06-15..2028-06-14']);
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
 // Calendar-year basis on a card with a fee date: the hotel credit stops with H1 2027, and the 2027 rule counts only its 2027 cycle.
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
});

test('without a fee date nothing is guessed: card-year Bilt Cash asks for it, the hotel credit says it ends at the anniversary',()=>{
 const bare=card(P,'bare');
 const need=feeDateNeededRows([bare],'2027-01-02').map(r=>[short(r),r.switch.side]).sort();
 assert.deepEqual(need,[['bilt-cash','before'],['bilt-cash-2027','after']]);
 const [hotel]=creditTasks([bare],'2027-01-02').filter(t=>short(t)==='hotel-credit');
 assert.deepEqual(hotel.switch,{side:'before',date:'2027-01-01',anniversary:null});
 const text=switchText(hotel.switch,k=>translations['en-US'][k]?.replace(/\{(\d)\}/g,(_,i)=>[hotel.switch.date][i])||k);
 assert.match(text,/Set the annual fee date/);assert.match(text,/no Legacy Election/);
 // With the fee date the same row names the day.
 const [dated]=creditTasks([pal],'2027-01-02').filter(t=>short(t)==='hotel-credit');
 assert.equal(dated.switch.anniversary,'2027-06-15');
 assert.match(switchText(dated.switch,(k,p=[])=>k.replace(/\{(\d)\}/g,(_,i)=>p[i])),/2027-06-15/);
});

test('reminders and the calendar export read the same tasks',()=>{
 const settings={...DEFAULT_SETTINGS,enabled:true,credits:true,creditDays:30};
 const at=(c,day)=>creditReminders([c],[],settings,day).map(r=>r.id||r.key||JSON.stringify(r)).join('|');
 assert.ok(!/hotel/.test(at(pal,'2027-12-20')),'no hotel reminder after the switch half-year');
 const ics=currentCreditCalendar([pal],[],30,{now:new Date('2027-12-20T12:00:00Z'),language:'en-US'});
 assert.ok(!/Hotel|hotel|酒店/.test(String(ics.ics||ics)),'no hotel event in the .ics export after the switch');
});

test('knowledge: the field is set on the five rules and the validator rejects a malformed value',()=>{
 const set={[R+'palladium-card.bilt-cash']:'before',[R+'palladium-card.hotel-credit']:'before',[R+'obsidian-card.hotel-credit']:'before',[R+'palladium-card.bilt-cash-2027']:'after',[R+'obsidian-card.bilt-cash-2027']:'after'};
 for(const [id,side] of Object.entries(set))assert.deepEqual(getKnowledgeRule(id).validity.anniversarySwitch,{date:'2027-01-01',side},id);
 assert.equal(getKnowledgeRule(R+'palladium-card.bilt-cash-2027').validity.effectiveFrom,'2027-01-01','effectiveFrom stays what the terms say');
 assert.deepEqual(validateKnowledge().errors,[]);
 const base=knowledgeRules.find(r=>r.id===R+'palladium-card.hotel-credit');
 const withSwitch=value=>knowledgeRules.map(r=>r===base?{...r,validity:{...r.validity,anniversarySwitch:value}}:r);
 for(const bad of [{date:'2027-02-30',side:'before'},{date:'2027-01-01',side:'during'},{date:'2027-01-01'},{side:'after'},'2027-01-01',null,[],{date:'2027-01-01',side:'before',extra:1}])
  assert.ok(validateKnowledge(withSwitch(bad)).errors.some(e=>/anniversarySwitch/.test(e)),JSON.stringify(bad));
 assert.ok(validateKnowledge(withSwitch({date:'2027-01-01',side:'after'})).errors.some(e=>/card-year/.test(e)),'side after needs a card-year cycle');
 assert.deepEqual(validateKnowledge(withSwitch({date:'2027-01-01',side:'before'})).errors,[]);
 assert.ok(validSwitch({date:'2027-01-01',side:'after'})&&!validSwitch({date:'2027-1-1',side:'after'}));
});

test('switch rules in isolation',()=>{
 const before={period:'account-anniversary',anniversarySwitch:{date:'2027-01-01',side:'before'}},after={...before,anniversarySwitch:{date:'2027-01-01',side:'after'}};
 const fd={month:6,day:15};
 assert.equal(switchApplies(before,{start:'2026-06-15',end:'2027-06-14'},fd),true);
 assert.equal(switchApplies(before,{start:'2027-06-15',end:'2028-06-14'},fd),false);
 assert.equal(switchApplies(after,{start:'2026-06-15',end:'2027-06-14'},fd),false);
 assert.equal(switchApplies(after,{start:'2027-06-15',end:'2028-06-14'},fd),true);
 assert.equal(switchAnniversary({month:1,day:1},'2027-01-01'),'2027-01-01','an anniversary on the date itself is on or after it');
 assert.equal(switchApplies({period:'calendar-half-year',anniversarySwitch:{date:'2027-01-01',side:'before'}},{start:'2027-07-01',end:'2027-12-31'},{month:1,day:1}),false);
 assert.equal(switchApplies({period:'calendar-half-year',anniversarySwitch:{date:'2027-01-01',side:'before'}},{start:'2027-01-01',end:'2027-06-30'},{month:1,day:1}),true,'the half-year that contains the anniversary stays');
 assert.equal(switchApplies({period:'calendar-half-year'},{start:'2030-01-01',end:'2030-06-30'},fd),true,'a rule without the field is untouched');
});

test('every new sentence exists in the other two languages',()=>{
 const t=(lang,s)=>translations[lang][s];
 const sentences=['本项从 {0} 或之后的第一个开卡周年日起适用；{0} 或之后开户的账户从开户起适用。按未作 Legacy Election 计算。','本项只适用到 {0} 或之后的第一个开卡周年日（{1}）；此后改用新规则。按未作 Legacy Election 计算。','本项只适用到 {0} 或之后的第一个开卡周年日；设置年费日期后才能知道是哪一天。按未作 Legacy Election 计算。'];
 for(const s of sentences)for(const lang of ['en-US','zh-TW']){assert.ok(t(lang,s),lang+' '+s);assert.equal((t(lang,s).match(/\{\d\}/g)||[]).length,(s.match(/\{\d\}/g)||[]).length,'same placeholders');}
});
