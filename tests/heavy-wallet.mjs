// A synthetic "heavy use" wallet for measuring the synced document against the server's cap (stl00/Cardybara#1063).
// Every id, name, date, amount and rule here is made up. Nothing is random and nothing reads the clock, so two runs
// give the same bytes. The only real values are the app's own bank names, point programme ids and storage keys.
// The assumptions are listed in docs/GATEWAY.md; keep them in step.
import {readWalletDocument,FAVORITES_KEY} from '../src/walletDocument.js';
import {newWalletCard,WALLET_CARDS_KEY,WALLET_REMOVED_KEY} from '../src/walletRegistry.js';
import {CARD_EDITS_KEY} from '../src/cardEdits.js';
import {CARD_PRODUCT_KEY} from '../src/cardProductChoice.js';
import {PAYMENT_MARKS_KEY} from '../src/paymentStates.js';
import {POINT_VALUES_KEY,valuationTable} from '../src/pointValues.js';
import {REMINDER_SETTINGS_KEY} from '../src/reminders.js';
import {MERGE_DECLINED_KEY} from '../src/cardMergeFlow.js';
import {PLAID_LINKS_KEY} from '../src/plaidCards.js';
import {LIVE_KEY} from '../src/live.js';
import {REWARD_READINGS_KEY,MAX_REWARD_READINGS} from '../src/rewardReadings.js';
import {MANUAL_BALANCES_KEY,MANUAL_BALANCE_PROGRAMMES} from '../src/manualBalances.js';
import {validatePersonalEvent} from '../src/personalBenefits.js';
import {OFFER_READINGS_KEY,MAX_OFFER_ROWS,MAX_OFFERS_PER_CARD} from '../src/offerReadings.js';
import {CHANGE_LOG_KEY,MAX_LOGGED} from '../src/changeLog.js';
import {validateCostEvent,annualEnd} from '../src/costTracking.js';

const BANKS=['Chase','Amex US','BOA','Citi US','Amex HK','HSBC HK','SC HK'];
const US_BANKS=new Set(['Chase','Amex US','BOA','Citi US']);
export const HEAVY={cards:30,months:36,feeYears:3,manualBalanceRows:200,removedCards:10};

const pad=(n,width=2)=>String(n).padStart(width,'0');
/** A made-up id shaped like the random UUIDs the app gives cards and events. */
const uuid=(kind,n)=>`00000000-${pad(kind,4)}-4000-8000-${pad(n,12)}`;
/** The `i`th month of the three years: 2023-12 to 2026-11. */
const month=i=>{const m=11+i;return `${2023+Math.floor(m/12)}-${pad(m%12+1)}`;};
const lastDay=ym=>new Date(Date.UTC(Number(ym.slice(0,4)),Number(ym.slice(5)),0)).toISOString().slice(0,10);
const READ_AT='2026-12-01T12:00:00.000Z';
// 50 characters, the average length of a rule id in the knowledge data; a revision adds the date it was made.
const ruleId=n=>`rule.synthetic.card-${pad(n)}.monthly-statement-credit`.padEnd(50,'x');

function memory(init){
 const m=new Map(Object.entries(init).map(([k,v])=>[k,JSON.stringify(v)]));
 return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v))};
}

function cards(){
 return Array.from({length:HEAVY.cards},(_,i)=>{
  const bank=BANKS[i%BANKS.length];
  return {...newWalletCard({bank,name:`Synthetic ${bank} Rewards Card ${pad(i+1)}`,tail:pad(i+1,4)},uuid(1,i+1)),identitySource:'bank-page'};
 });
}

function benefitEvents(wallet){
 const events=[];
 for(let m=0;m<HEAVY.months;m++)wallet.forEach((card,i)=>{
  const ym=month(m),n=events.length+1,rule=ruleId(i+1);
  // Most marks are one click; every fourth also records the amount used.
  const usage=n%4===0?{amount:15,value:12.5,limit:15,currency:card.currency,title:'Synthetic monthly statement credit',date:`${ym}-15`}:undefined;
  events.push(validatePersonalEvent({schema:1,id:uuid(2,n),key:JSON.stringify([card.id,rule,`${ym}-01`,lastDay(ym)]),status:'used',at:`${ym}-15T12:00:00.000Z`,revisionId:`${rule}@2026-01-01`,...(usage?{usage}:{})}));
 });
 return events;
}

// One fee record per card per card year, and one credit limit record per card.
function costEvents(wallet){
 const events=[];
 const add=(kind,cardId,key,at,value)=>events.push(validateCostEvent({schema:1,id:uuid(3,events.length+1),kind,cardId,key:JSON.stringify(key),at,value}));
 for(const card of wallet){
  for(let y=0;y<HEAVY.feeYears;y++){
   const start=`${2023+y}-03-01`;
   add('fee',card.id,['fee',card.id,start],`${2023+y}-03-10T12:00:00.000Z`,{start,end:annualEnd(start),currency:card.currency,listedFee:95,charged:95,refund:0,waiver:'none',note:'Synthetic note about this annual fee'});
  }
  add('account',card.id,['account',card.id],'2026-03-10T12:00:00.000Z',{creditLimit:10000,noPresetLimit:false,limitGroup:'Synthetic shared limit'});
 }
 return events;
}

function bankReadings(wallet){
 const live={};
 for(const card of wallet){
  const fields={balance:1234.56,available:8765.44,statement:1000.25,statementClosing:1000.25,minimum:35,creditLimit:10000,bankRawBalance:1234.56,offers:12,due:'2026-12-25',autopay:'on',statementDate:'2026-11-28'};
  const each=value=>Object.fromEntries(Object.keys(fields).map(k=>[k,value]));
  const entry=live[card.bank]??={attemptedAt:READ_AT,status:'updated',patches:[]};
  entry.patches.push({id:card.id,capturedAt:READ_AT,fields,fieldCapturedAt:each(READ_AT),fieldSources:each('rules.synthetic.card-summary')});
 }
 return live;
}

// Point readings at their cap: several programmes on every card.
const rewardRows=wallet=>Array.from({length:MAX_REWARD_READINGS},(_,n)=>{
 const card=wallet[n%wallet.length];
 return {card:card.id,bank:card.bank,label:`Synthetic Rewards Programme ${String.fromCharCode(65+Math.floor(n/wallet.length))}`,amount:123456,unit:'points',capturedAt:READ_AT,method:'rules'};
});

// Manual balances at their cap: two programmes for the held cards and for cards no longer in the wallet.
const manualRows=wallet=>Array.from({length:HEAVY.manualBalanceRows},(_,n)=>{
 const i=Math.floor(n/MANUAL_BALANCE_PROGRAMMES.length);
 return {card:wallet[i]?.id??uuid(4,i+1),programmeId:MANUAL_BALANCE_PROGRAMMES[n%MANUAL_BALANCE_PROGRAMMES.length],amount:123456,at:READ_AT};
});

// Offers at their cap: the wallet-wide row total, spread over cards at the per-card limit. Text is of ordinary length.
export const heavyOffers=wallet=>({schema:1,cards:wallet.slice(0,Math.ceil(MAX_OFFER_ROWS/MAX_OFFERS_PER_CARD)).map((card,c)=>({bank:card.bank,card:card.id,readAt:READ_AT,
 offers:Array.from({length:Math.min(MAX_OFFERS_PER_CARD,MAX_OFFER_ROWS-c*MAX_OFFERS_PER_CARD)},(_,n)=>({merchant:`Synthetic Merchant ${pad(c)}-${pad(n)}`,valueText:'5% back',endDate:'2027-01-31',status:n%2?'added':'available',readAt:READ_AT,source:'account-offers'}))}))});

// The change log at its cap: ten sets of ten, one change in ten a credit mark, one an added card, the rest dates.
const changeLog=wallet=>({schema:1,sets:Array.from({length:MAX_LOGGED/10},(_,s)=>({id:uuid(7,s+1),source:'agent',agent:'Synthetic Agent',at:`2026-11-${pad(s+1)}T12:00:00.000Z`,
 changes:Array.from({length:10},(_,n)=>{
  const card=wallet[(s*10+n)%wallet.length],base={n,card:card.id};
  if(n===8)return {...base,kind:'credit_used',rule:ruleId(n+1),cycle:'2026-11-01 2026-11-30',from:'partial',to:'used',was:{amount:12.34,currency:'USD'}};
  if(n===9)return {...base,kind:'add_card',from:null,to:{bank:card.bank,name:card.name,tail:card.tail,productId:'synthetic-card-product-10',openedOn:'2026-01-15'}};
  return n%2?{...base,kind:'fee_date',from:null,to:{month:3,day:1}}:{...base,kind:'opened_on',from:null,to:'2024-01-15'};
 })}))});

/** The document `walletSync` would upload for this wallet, built by the app's own `readWalletDocument`. */
export async function heavyWalletDocument(){
 const wallet=cards(),benefits=benefitEvents(wallet),costs=costEvents(wallet);
 const marks=[];
 for(let m=0;m<HEAVY.months;m++)for(const card of wallet)marks.push({key:JSON.stringify([card.id,'date',`${month(m)}-25`]),at:`${month(m)}-20T12:00:00.000Z`});
 const storage=memory({
  [WALLET_CARDS_KEY]:wallet,
  [WALLET_REMOVED_KEY]:Array.from({length:HEAVY.removedCards},(_,i)=>({id:uuid(5,i+1),bank:BANKS[i%BANKS.length],tail:pad(9000+i,4)})),
  [CARD_EDITS_KEY]:wallet.map((c,i)=>({cardId:c.id,name:`Synthetic nickname ${pad(i+1)}`,feeDate:'03-01',bill:{at:READ_AT,statement:1000.25,minimum:35,due:'2026-12-25'}})),
  [CARD_PRODUCT_KEY]:wallet.map((c,i)=>({cardId:c.id,productId:`synthetic-card-product-${pad(i+1)}`})),
  [MERGE_DECLINED_KEY]:{schema:1,declined:Array.from({length:5},(_,i)=>({manualId:uuid(6,i+1),bankId:wallet[i].id}))},
  [PAYMENT_MARKS_KEY]:marks,
  [POINT_VALUES_KEY]:{schema:1,values:valuationTable.programmes.map(p=>({id:p.id,cents:1.2345,at:READ_AT}))},
  [REMINDER_SETTINGS_KEY]:{enabled:true,bills:true,credits:true,fees:true,billDays:7,creditDays:7,feeDays:7,showAmounts:true},
  [FAVORITES_KEY]:wallet.map(c=>c.id),
  [PLAID_LINKS_KEY]:wallet.filter(c=>US_BANKS.has(c.bank)).map((c,i)=>({key:`p:${pad(i+1,64)}`,cardId:c.id})),
  [LIVE_KEY]:bankReadings(wallet),
  [REWARD_READINGS_KEY]:{schema:1,rows:rewardRows(wallet)},
  [MANUAL_BALANCES_KEY]:{schema:1,rows:manualRows(wallet)},
  [OFFER_READINGS_KEY]:heavyOffers(wallet),
  [CHANGE_LOG_KEY]:changeLog(wallet),
 });
 return readWalletDocument({storage,readBenefitEvents:async()=>benefits,readCostEvents:async()=>costs});
}
