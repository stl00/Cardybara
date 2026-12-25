// Closed cards (stl00/Cardybara#1216): the closed status and opened / closed / bonus dates in card edits, and a closed
// card counting as not held. No UI here. Every card, id and date below is synthetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import {heldCards,hiddenCards,closedCards,heldWallet,isClosedCard,isHiddenCard} from '../src/heldCards.js';
import {CARD_EDITS_KEY,readCardEdits,withCardEdit,applyCardEdits,mergeCardEdits} from '../src/cardEdits.js';
import {applyCardMerge} from '../src/cardMerge.js';
import {rewardAccounts} from '../src/rewardAccounts.js';
import {transferOptions} from '../src/transferRoutes.js';
import {portfolioMetrics} from '../src/costTracking.js';
import {paymentView} from '../src/paymentStates.js';
import {pendingNotifications,buildSchedule,DEFAULT_SETTINGS} from '../src/reminders.js';
import {creditTasks} from '../src/personalBenefits.js';
import {chooseCard} from '../src/cardDecision.js';
import {runWalletTool,agentTools} from '../src/walletAgent.js';
import {readWalletDocument,replaceWalletDocument} from '../src/walletDocument.js';
import {mergeWalletDocuments} from '../src/walletSync.js';
import {runAgentTurn} from './helpers/agent-target.mjs';

const asOf='2026-11-04',read='2026-11-03T15:00:00Z',today='2026-11-04';
const CLOSED={id:'c-plat',name:'Closed Synthetic Platinum',productId:'amex-us-us-the-platinum-card'};
const card=(id,name,productId,bank,fields)=>({id,name,productId,bank,region:'US',currency:'USD',updated:'2026-11-03',fieldDates:Object.fromEntries(Object.keys(fields).map(k=>[k,read])),...fields});
const bankCards=[
 card(CLOSED.id,CLOSED.name,CLOSED.productId,'Amex US',{balance:400,statement:400,minimum:40,due:'2026-11-06'}),
 card('k-csr','Kept Synthetic Reserve','chase-us-sapphire-reserve','Chase',{balance:250,statement:250,minimum:25,due:'2026-11-06'}),
];
const snapshot={cards:bankCards,
 rewards:[{id:'us-mr',bank:'Amex US',label:'Membership Rewards',amount:50000,date:'2026-10-01'},{id:'ur',bank:'Chase',label:'Ultimate Rewards',amount:20000,date:'2026-10-01'}],
 rewardObservations:[{card:CLOSED.id,bank:'Amex US',label:'Membership Rewards',amount:12345,capturedAt:read},{card:'k-csr',bank:'Chase',label:'Ultimate Rewards',amount:2468,capturedAt:read}],
 transactions:[{card:CLOSED.id,date:'2026-11-01',description:'Synthetic store',amount:10},{card:'k-csr',date:'2026-11-01',description:'Synthetic cafe',amount:5}],
 offers:[{card:CLOSED.id,name:'Synthetic offer',status:'added'}],
 benefits:[{card:CLOSED.id,name:'Synthetic credit',used:5,limit:10}],
 spendingGoals:[{card:CLOSED.id,name:'Synthetic goal',spent:1,target:2,currency:'USD'}],
 connections:[]};
const closeEdits=withCardEdit([],bankCards[0],{closed:{on:'2026-10-01'}},{today});
const shown=applyCardEdits(bankCards,closeEdits),held=heldWallet({...snapshot,cards:shown});
const leaks=(value,label)=>{const text=JSON.stringify(value);for(const mark of [CLOSED.id,CLOSED.name,CLOSED.productId])assert.ok(!text.includes(mark),`${label} mentions the closed card (${mark}): ${text.slice(0,300)}`);};

test('card edits take closed, openedOn and bonusOn, validated like bill.due',()=>{
 const c=bankCards[0],set=p=>withCardEdit([],c,p,{today});
 assert.deepEqual(set({closed:{on:'2026-10-01'}}),[{cardId:c.id,closed:{on:'2026-10-01'}}]);
 assert.deepEqual(set({closed:{on:null}}),[{cardId:c.id,closed:{on:null}}],'closed on an unknown day');
 assert.deepEqual(set({openedOn:'2020-01-31',bonusOn:'2020-04-15'}),[{cardId:c.id,openedOn:'2020-01-31',bonusOn:'2020-04-15'}]);
 for(const bad of ['2026-02-30','2026-1-1','tomorrow',20260101,{}])assert.throws(()=>set({openedOn:bad}),/invalid_card_opened/);
 assert.throws(()=>set({bonusOn:'2026-02-30'}),/invalid_card_bonus/);
 for(const bad of [{on:'2026-13-01'},{on:'x'},{},{on:undefined},true,'2026-10-01',[]])assert.throws(()=>set({closed:bad}),/invalid_card_closed/);
 // No future dates.
 assert.throws(()=>set({closed:{on:'2026-11-05'}}),/invalid_card_closed/);
 assert.throws(()=>set({openedOn:'2026-11-05'}),/invalid_card_opened/);
 assert.throws(()=>set({bonusOn:'2026-11-05'}),/invalid_card_bonus/);
 assert.equal(set({openedOn:'2026-11-04'}).length,1,'today is allowed');
 // The closing day is not before the opening day, in one patch or across two.
 assert.throws(()=>set({openedOn:'2020-06-01',closed:{on:'2020-05-31'}}),/invalid_card_closed/);
 assert.equal(set({openedOn:'2020-06-01',closed:{on:'2020-06-01'}}).length,1);
 const opened=set({openedOn:'2020-06-01'});
 assert.throws(()=>withCardEdit(opened,c,{closed:{on:'2019-01-01'}},{today}),/invalid_card_closed/);
 assert.deepEqual(withCardEdit(opened,c,{closed:{on:null}},{today}),[{cardId:c.id,openedOn:'2020-06-01',closed:{on:null}}],'an unknown closing day never conflicts');
 const closed=set({closed:{on:'2019-01-01'}});
 assert.throws(()=>withCardEdit(closed,c,{openedOn:'2020-06-01'},{today}),/invalid_card_closed/);
 // A failed patch saves nothing.
 assert.deepEqual(closed,[{cardId:c.id,closed:{on:'2019-01-01'}}]);
 // Without an injected clock the real one is used: far-future dates are refused.
 assert.throws(()=>withCardEdit([],c,{openedOn:'2999-01-01'}),/invalid_card_opened/);
});

test('stored rows keep only valid dates and a closing day never before the opening day',()=>{
 const rows=[{cardId:'a',closed:{on:'2026-10-01'},openedOn:'2020-02-30',bonusOn:'2020-04-01'},{cardId:'b',closed:{on:'2019-01-01'},openedOn:'2020-01-01'},{cardId:'c',closed:true},{cardId:'d',closed:{}},{cardId:'e',closed:{on:null,extra:1}}];
 const out=readCardEdits({getItem:k=>k===CARD_EDITS_KEY?JSON.stringify(rows):null});
 assert.deepEqual(out,[{cardId:'a',closed:{on:'2026-10-01'},bonusOn:'2020-04-01'},{cardId:'b',closed:{on:null},openedOn:'2020-01-01'},{cardId:'e',closed:{on:null}}]);
});

test('closed is not held, wins over hidden, and reopening brings the card back',()=>{
 assert.deepEqual(closeEdits,[{cardId:CLOSED.id,closed:{on:'2026-10-01'}}]);
 assert.equal(isClosedCard(shown[0]),true);assert.equal(isClosedCard(shown[1]),false);
 assert.deepEqual(heldCards(shown).map(c=>c.id),['k-csr']);
 assert.deepEqual(closedCards(shown).map(c=>c.id),[CLOSED.id]);
 assert.deepEqual(hiddenCards(shown),[]);
 assert.deepEqual(closedCards(undefined),[]);
 // Hidden and closed counts as closed.
 const both=applyCardEdits(bankCards,withCardEdit(closeEdits,bankCards[0],{hidden:true},{today}));
 assert.equal(both[0].hidden,true);assert.equal(isHiddenCard(both[0]),false);
 assert.deepEqual(closedCards(both).map(c=>c.id),[CLOSED.id]);assert.deepEqual(hiddenCards(both),[]);assert.deepEqual(heldCards(both).map(c=>c.id),['k-csr']);
 // Hidden alone stays hidden.
 const hid=applyCardEdits(bankCards,withCardEdit([],bankCards[0],{hidden:true}));
 assert.deepEqual(hiddenCards(hid).map(c=>c.id),[CLOSED.id]);assert.deepEqual(closedCards(hid),[]);
 // Reopening clears the flag and the day; the other edits stay.
 const withName=withCardEdit(closeEdits,bankCards[0],{openedOn:'2020-01-01'},{today});
 assert.deepEqual(withCardEdit(withName,bankCards[0],{closed:null},{today}),[{cardId:CLOSED.id,openedOn:'2020-01-01'}]);
 assert.deepEqual(withCardEdit(closeEdits,bankCards[0],{closed:null},{today}),[]);
 assert.deepEqual(heldCards(applyCardEdits(bankCards,withCardEdit(closeEdits,bankCards[0],{closed:null},{today}))).map(c=>c.id),[CLOSED.id,'k-csr']);
});

test('a bank refresh that still shows the card never clears closed, and only the user closes a card',()=>{
 const refreshed=applyCardEdits([{...bankCards[0],balance:999,fieldDates:{balance:'2026-11-04T09:00:00Z'}},bankCards[1]],closeEdits);
 assert.deepEqual(refreshed[0].closed,{on:'2026-10-01'});assert.equal(refreshed[0].balance,999);
 assert.deepEqual(heldCards(refreshed).map(c=>c.id),['k-csr']);
 // The same after a restart reading the stored edits.
 const stored=readCardEdits({getItem:()=>JSON.stringify(closeEdits)});
 assert.deepEqual(applyCardEdits(bankCards,stored)[0].closed,{on:'2026-10-01'});
 // Closing is not a correction of a bank value.
 assert.ok(!refreshed[0].userSet);
 // Dates are applied on the card too.
 const dated=applyCardEdits(bankCards,withCardEdit([],bankCards[0],{openedOn:'2020-01-01',bonusOn:'2020-03-01'},{today}));
 assert.equal(dated[0].openedOn,'2020-01-01');assert.equal(dated[0].bonusOn,'2020-03-01');assert.equal(isClosedCard(dated[0]),false);
 // Fields arriving with snapshot or imported card data are not the user's and are dropped.
 const imported=applyCardEdits([{...bankCards[1],closed:{on:null},openedOn:'2020-01-01',bonusOn:'2020-02-01'}],[]);
 assert.equal(imported[0].closed,undefined);assert.equal(imported[0].openedOn,undefined);assert.equal(imported[0].bonusOn,undefined);
 assert.equal(isClosedCard(imported[0]),false);
 // openedOn does not fill the fee date.
 assert.equal(dated[0].feeDate,undefined);
 assert.deepEqual(withCardEdit([],bankCards[0],{openedOn:'2020-01-31'},{today})[0].feeDate,undefined);
});

test('the held wallet drops a closed card and every row that names it, as hidden does',()=>{
 for(const key of ['cards','transactions','offers','benefits','spendingGoals','rewardObservations'])leaks(held[key],key);
 assert.equal(held.transactions.length,1);
 assert.deepEqual(held.rewards.map(r=>r.id),['ur']);
 const plain={...snapshot};assert.equal(heldWallet(plain),plain);
 const legacy={...snapshot,cards:shown,rewards:[{id:'us-mr',label:'Membership Rewards',amount:50000,date:'2026-10-01'},{id:'ur',label:'Ultimate Rewards',amount:20000,date:'2026-10-01'}]};
 assert.deepEqual(heldWallet(legacy).rewards.map(r=>r.id),['ur']);
});

test('every held-wallet consumer leaves out a closed card',()=>{
 const all=portfolioMetrics(shown,[],[],asOf).find(r=>r.currency==='USD'),kept=portfolioMetrics(held.cards,[],[],asOf).find(r=>r.currency==='USD');
 assert.equal(all.debt,650);assert.equal(kept.debt,250);
 leaks(paymentView(held.cards,[],asOf),'payment alerts');
 const after=rewardAccounts(held);leaks(after.current,'reward accounts');
 assert.ok(!after.current.some(r=>/Membership Rewards/.test(r.label)));
 leaks(transferOptions(held.cards,{},{asOf}),'transfer options');
 assert.ok(creditTasks(shown,asOf).some(t=>t.cardId===CLOSED.id),'the fixture card has credits when held');
 leaks(creditTasks(held.cards,asOf),'credit tasks');
 const settings={...DEFAULT_SETTINGS,enabled:true};
 leaks(pendingNotifications({cards:held.cards,marks:[],events:[],settings,sent:[],asOf}),'reminders');
 leaks(buildSchedule({cards:held.cards,marks:[],events:[],settings,sent:[],asOf,phrases:{}}),'reminder calendar');
 leaks(chooseCard({category:'dining',amount:100,currency:'USD'},{cards:shown,day:asOf}),'chooseCard');
});

const CALLS={
 choose_card:[{category:'dining',amount:100,currency:'USD'}],find_benefits:[{query:'lounge'},{query:'Platinum',cardName:CLOSED.name}],
 get_card_rules:[{kind:'fee'},{kind:'fee',cardName:CLOSED.name}],convert_points:[{},{cardName:CLOSED.name}],query_credits:[{},{cardName:CLOSED.name}],
 bilt_housing_points:[{housingPayments:[3000],everydaySpend:700},{housingPayments:[1500],everydaySpend:0,cardName:CLOSED.name}],
 find_protections:[{}],plan_flight:[{airline:'Delta'}],plan_stay:[{programme:'Hyatt',nights:3}],plan_trip:[{airline:'Delta',programme:'Marriott',nights:2}],
 points_accounts:[{},{cardName:CLOSED.name}],list_cards:[{}],closed_cards:[{}],
};
test('the assistant never sees a closed card',async()=>{
 assert.deepEqual(Object.keys(CALLS).sort(),agentTools.map(t=>t.function.name).sort(),'every assistant tool is covered');
 for(const [name,list] of Object.entries(CALLS))for(const args of list){
  // closed_cards (#1220) is the one tool that reads closed cards: see the test below.
  if(name==='closed_cards')continue;
  const result=runWalletTool({id:'c1',type:'function',function:{name,arguments:JSON.stringify(args)}},{cards:shown,events:[],day:asOf,language:'en-US'});
  const text=JSON.stringify(result),seen=args.cardName?text.replaceAll(JSON.stringify(args.cardName),'"<asked>"'):text;
  leaks(JSON.parse(seen),`${name} ${JSON.stringify(args)}`);
 }
 const sent=[];let step=0;
 const request=async body=>{sent.push(JSON.stringify(body));step++;return {message:step===1?{role:'assistant',content:'',tool_calls:[{id:'t1',type:'function',function:{name:'list_cards',arguments:'{}'}}]}:{role:'assistant',content:'You hold Kept Synthetic Reserve.'}};};
 const out=await runAgentTurn({history:[],question:'Which cards do I hold?',context:{cards:shown,events:[],day:asOf,language:'en-US'},request});
 for(const body of sent)leaks(body,'model request');leaks(out.messages,'turn messages');
});

test('closed_cards gives the assistant a closed card by name, issuer and dates, never an id, product id or tail (#1220)',async()=>{
 const edits=withCardEdit(closeEdits,bankCards[0],{openedOn:'2020-01-01',bonusOn:'2020-03-01'},{today}),withDates=applyCardEdits(bankCards,edits);
 const run=cards=>runWalletTool({id:'c1',type:'function',function:{name:'closed_cards',arguments:'{}'}},{cards,events:[],day:asOf,language:'en-US'});
 const r=run(withDates);
 assert.equal(r.count,1);
 assert.deepEqual(r.cards,[{name:CLOSED.name,issuer:'Amex US',region:'US',openedOn:'2020-01-01',closedOn:'2026-10-01',bonusOn:'2020-03-01',missing:[]}]);
 assert.equal(r.eligibility.status,'unknown');
 for(const mark of [CLOSED.id,CLOSED.productId,'balance','tail'])assert.ok(!JSON.stringify(r).includes(mark),mark);
 // An unset date is null and named in `missing`, never guessed.
 assert.deepEqual(run(shown).cards[0],{name:CLOSED.name,issuer:'Amex US',region:'US',openedOn:null,closedOn:'2026-10-01',bonusOn:null,missing:['openedOn','bonusOn']});
 const unknown=applyCardEdits(bankCards,withCardEdit([],bankCards[0],{closed:{on:null}},{today}));
 assert.deepEqual(run(unknown).cards[0].missing,['openedOn','closed.on','bonusOn']);
 // A hidden card is not closed, and a held card is neither: nothing comes back for them, and a name filter narrows.
 assert.equal(run(applyCardEdits(bankCards,[{cardId:CLOSED.id,hidden:true}])).count,0);
 assert.equal(run(bankCards).count,0);
 assert.equal(runWalletTool({id:'c1',type:'function',function:{name:'closed_cards',arguments:JSON.stringify({cardName:'nothing like it'})}},{cards:shown,events:[],day:asOf}).count,0);
 // The agent loop still shows the model no closed card as held, and list_cards leaves it out while closed_cards reads it.
 assert.deepEqual(runWalletTool({id:'c1',type:'function',function:{name:'list_cards',arguments:'{}'}},{cards:shown,events:[],day:asOf}).map(c=>c.name),['Kept Synthetic Reserve']);
 const sent=[];let step=0;
 const request=async body=>{sent.push(JSON.stringify(body));step++;return {message:step===1?{role:'assistant',content:'',tool_calls:[{id:'t1',type:'function',function:{name:'closed_cards',arguments:'{}'}}]}:{role:'assistant',content:'Your closed card is '+CLOSED.name+'.'}};};
 await runAgentTurn({history:[],question:'Which cards did I close?',context:{cards:shown,events:[],day:asOf,language:'en-US'},request});
 // The hosted path names a card by its catalogue product (toolCardName), so the marker is the result's kind, not the name.
 assert.ok(sent[1].includes('closed-cards'),'the tool result reaches the model');assert.ok(!sent[1].includes(CLOSED.id)&&!sent[0].includes(CLOSED.name));
});

test('closed and its dates survive a backup merge, a card merge and a sync round trip between two devices',async()=>{
 const full=[{cardId:CLOSED.id,closed:{on:null},openedOn:'2020-01-01',bonusOn:'2020-03-01'}];
 assert.deepEqual(mergeCardEdits([],{schema:1,edits:full}),full);
 assert.throws(()=>mergeCardEdits([],{schema:1,edits:[{cardId:'x',closed:{on:'bad'}}]}),/invalid_card_edits_backup/);
 // A manual card folded into a bank card carries its closed status and dates.
 const manual={id:'m1',bank:'Amex US',identitySource:'manual',name:bankCards[0].name,tail:'1234'},bank={...bankCards[0],id:'b1',identitySource:'bank-page'};
 const folded=applyCardMerge({registry:[manual],edits:[{cardId:'m1',closed:{on:'2026-10-01'},openedOn:'2020-01-01',bonusOn:'2020-03-01'}],choices:[],costEvents:[],benefitEvents:[]},'m1',bank,1);
 assert.deepEqual(folded.state.edits,[{cardId:'b1',closed:{on:'2026-10-01'},openedOn:'2020-01-01',bonusOn:'2020-03-01'}]);
 // Device A closes the card and the wallet document carries it; device B's storage takes it back through the document.
 const memory=()=>{const m=new Map();return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)};};
 const ledgers={readBenefitEvents:async()=>[],readCostEvents:async()=>[],importBenefitEvents:async()=>{},importCostEvents:async()=>{}};
 const A=memory(),B=memory();
 A.setItem(CARD_EDITS_KEY,JSON.stringify(full));
 const docA=await readWalletDocument({storage:A,...ledgers});
 assert.deepEqual(docA.cardEdits.edits,full);
 await replaceWalletDocument(JSON.parse(JSON.stringify(docA)),{storage:B,...ledgers});
 assert.deepEqual(readCardEdits(B),full);
 // The sync merge keeps the closing made on one device next to another device's edit of the same card, and a reopening wins when it is the newer edit.
 const docB=await readWalletDocument({storage:B,...ledgers});
 const withFee=JSON.parse(JSON.stringify(docB));withFee.cardEdits.edits=[{cardId:CLOSED.id,closed:{on:null},openedOn:'2020-01-01',bonusOn:'2020-03-01',feeDate:{month:3,day:15}}];
 const merged=mergeWalletDocuments({base:docA,local:docA,remote:withFee,localNewer:false});
 assert.deepEqual(merged.cardEdits.edits,withFee.cardEdits.edits);
 const reopened=JSON.parse(JSON.stringify(docA));reopened.cardEdits.edits=[{cardId:CLOSED.id,openedOn:'2020-01-01',bonusOn:'2020-03-01'}];
 const merged2=mergeWalletDocuments({base:docA,local:docA,remote:reopened,localNewer:false});
 assert.deepEqual(merged2.cardEdits.edits,reopened.cardEdits.edits,'reopened on the other device');
});
