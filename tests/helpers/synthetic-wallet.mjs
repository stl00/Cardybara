// One synthetic device run through the wallet's own steps, in the order a test asks for (stl00/Cardybara#1618): the connector's
// cards and readings, Plaid's cards, and the account sync against an in-memory server. facts() is what the page would hand
// to the wallet check. Every card, digit and amount is made up.
import assert from 'node:assert/strict';
import {cardProducts} from '../../src/productCatalog.js';
import {joinCards} from '../../src/cardMerge.js';
import {readDeclined,readMergeState,runCardMerges} from '../../src/cardMergeFlow.js';
import {WALLET_CARDS_KEY,WALLET_REMOVED_KEY,mergeWalletCards,newWalletCard,withoutRemovedCards} from '../../src/walletRegistry.js';
import {CARD_EDITS_KEY,applyCardEdits,readCardEdits} from '../../src/cardEdits.js';
import {CARD_PRODUCT_KEY} from '../../src/cardProductChoice.js';
import {applyLive} from '../../src/live.js';
import {applyPlaid,matchPlaidCards,readPlaidDismissed,readPlaidLinks} from '../../src/plaidCards.js';
import {plaidAdds} from '../../src/plaidAutoAdd.js';
import {readPaymentMarks} from '../../src/paymentStates.js';
import {readWalletDocument,replaceWalletDocument} from '../../src/walletDocument.js';
import {createWalletSync,setSyncOn} from '../../src/walletSync.js';

// The first products of a few issuers, from the catalogue; no test may depend on which they are.
export const ISSUERS=[['Amex US','American Express'],['Chase','Chase'],['BOA','Bank of America'],['Citi US','Citibank']].map(([bank,institution])=>({bank,institution,products:cardProducts.filter(p=>p.bank===bank&&p.region==='US').slice(0,3)})).filter(i=>i.products.length);
export const TODAY='2026-06-20';
const at=day=>day+'T15:00:00.000Z';
export const memory=()=>{const m=new Map();return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)};};
export const manualRow=(issuer,product,tail,id)=>newWalletCard({bank:issuer.bank,name:product.name,tail,currency:'USD'},id);
export const pageRow=(issuer,product,tail)=>({...manualRow(issuer,product,tail,`found-${issuer.bank.toLowerCase().replaceAll(' ','-')}-${tail}`),identitySource:'bank-page'});
export const plaidCard=(issuer,product,mask,bill={},readOn=TODAY)=>({itemId:'item-'+issuer.bank,accountId:`acc-${issuer.bank}-${mask}`,institution:issuer.institution,name:product.name,officialName:null,mask,subtype:'credit card',currency:'USD',
 balance:410.5,available:null,limit:null,statementBalance:null,minimumPayment:null,dueDate:null,statementDate:null,aprs:[],readAt:Date.parse(at(readOn))/1000,...bill});
/** Bank readings of page rows: {[id]: {fields, day}}, as the live store keeps them. */
export function liveOf(rows,readings){
 const live={};
 for(const c of rows){
  const r=readings[c.id];if(!r)continue;
  const entry=live[c.bank]??={attemptedAt:at(r.day),status:'updated',patches:[]};
  entry.patches.push({id:c.id,capturedAt:at(r.day),fields:r.fields,fieldCapturedAt:Object.fromEntries(Object.keys(r.fields).map(k=>[k,at(r.day)])),fieldSources:{}});
 }
 return live;
}
export function server(){
 const s={revision:0,document:null,updatedAt:null,clock:1_700_000_000};
 s.transport={
  get:async()=>structuredClone({revision:s.revision,document:s.document,formatVersion:s.formatVersion,updatedAt:s.updatedAt}),
  put:async b=>{if(b.baseRevision!==s.revision)return {ok:false,status:409};s.revision++;s.document=structuredClone(b.document);s.formatVersion=b.formatVersion;s.updatedAt=++s.clock;return {ok:true,revision:s.revision};},
 };
 return s;
}
export function device({srv=server(),own=[],found=[],readings={},plaid=[],jobs=[]}={}){
 const storage=memory(),nothing=async()=>{},none=async()=>[];
 const io={readCostEvents:none,readBenefitEvents:none,rewriteCostEvents:nothing,rewriteBenefitEvents:nothing};
 const get=(k,f=[])=>JSON.parse(storage.getItem(k))??f,set=(k,v)=>storage.setItem(k,JSON.stringify(v));
 const rules=()=>({choices:get(CARD_PRODUCT_KEY),declined:readDeclined(storage)});
 const state={live:{},plaid:[],connected:false};
 set(WALLET_CARDS_KEY,own);setSyncOn(storage,true);
 const engine=createWalletSync({transport:srv.transport,readLocal:()=>readWalletDocument({storage,readBenefitEvents:none,readCostEvents:none}),storage,isOn:()=>true,timers:{set:()=>0,clear(){}},
  applyLocal:d=>replaceWalletDocument(d,{storage,importBenefitEvents:nothing,importCostEvents:nothing,knownCard:()=>true})});
 const read=()=>applyLive({...mergeWalletCards({cards:[]},get(WALLET_CARDS_KEY),rules()),connections:[]},state.live).cards;
 const edited=()=>applyCardEdits(read(),readCardEdits(storage));
 const pairs=()=>matchPlaidCards(edited(),state.plaid,readPlaidLinks(storage));
 const shown=()=>applyCardEdits(applyPlaid({cards:read()},state.plaid,{pairs:pairs()}).cards,readCardEdits(storage));
 const d={storage,get,set,srv,shown,
  async connector(){
   set(WALLET_CARDS_KEY,joinCards(get(WALLET_CARDS_KEY),withoutRemovedCards(found,get(WALLET_REMOVED_KEY),get(WALLET_CARDS_KEY)),rules()).registry);
   state.live=liveOf(found,readings);state.connected=true;
   await runCardMerges({storage,io});
  },
  async plaid(){state.plaid=plaid;},
  async sync(){assert.equal(await engine.sync(),'synced');},
  // The page adds what Plaid has and the wallet has not, on every change of either (main.jsx).
  addPlaid(){
   const adds=plaidAdds({cards:edited(),registry:get(WALLET_CARDS_KEY),cardEdits:get(CARD_EDITS_KEY),plaidCards:state.plaid,links:readPlaidLinks(storage),dismissed:readPlaidDismissed(storage),removed:get(WALLET_REMOVED_KEY),bankPages:state.connected});
   if(adds.length)set(WALLET_CARDS_KEY,mergeWalletCards({cards:get(WALLET_CARDS_KEY)},adds.map(({spec},n)=>newWalletCard(spec,`added-${n}-${spec.tail}`)),rules()).cards);
  },
  facts:(over={})=>({cards:shown(),read:read(),registry:get(WALLET_CARDS_KEY),rows:[shown().length],declined:readDeclined(storage),choices:get(CARD_PRODUCT_KEY),plaid:state.plaid,pairs:pairs(),dismissed:readPlaidDismissed(storage),removed:get(WALLET_REMOVED_KEY),
   bankPages:state.connected,jobs,since:Date.parse('2026-06-20T00:00:00Z'),marks:readPaymentMarks(storage),folded:readMergeState(storage).undos.map(u=>({from:u.manualId,to:u.bankId})),texts:[],today:TODAY,...over})};
 return d;
}
export const orders=list=>list.length<2?[list]:list.flatMap((x,i)=>orders(list.filter((_,j)=>j!==i)).map(rest=>[x,...rest]));
/** A small seeded generator, so a failing wallet can be made again from its seed. */
export function seeded(seed){let s=seed>>>0;const next=()=>{s=(s+0x6D2B79F5)>>>0;let t=s;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return ((t^t>>>14)>>>0)/4294967296;};return {next,int:n=>Math.floor(next()*n),pick:l=>l[Math.floor(next()*l.length)],chance:p=>next()<p};}
