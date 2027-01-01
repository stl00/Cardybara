import {ACTIVE_BANKS,PROVIDERS,bankOrder,scopedBanks} from '../extension-next/providers.js';
import {cleanPageName} from './cardName.js';
import {bankProfile,manualOnly,rematchCard,rematchCards} from './manualBanks.js';
import {cardMatcher,hasDigits,isBankPage,productOf,sameDigits} from './sameCard.js';
// An archived bank shows only for a wallet already holding its cards, and never joins a refresh-all. A scoped build
// (the beta) shows only its own banks: a manual card of another bank stays in the wallet, but its bank can't be connected.
// Chase and Amex US come first. `scope` defaults to this build's (extension-next/build-scope.js).
export const visibleConnections=(data,scope)=>{const banks=scopedBanks(scope);return bankOrder(data.connections.map(c=>c.bank)).map(b=>data.connections.find(c=>c.bank===b)).filter(c=>!manualOnly(c.bank)&&(banks?banks.includes(c.bank):!PROVIDERS[c.bank]?.archived||data.cards.some(card=>card.bank===c.bank)));};
export const selectableBanks=(banks,cards,scope)=>{const offered=scopedBanks(scope);return banks.filter(b=>(offered?offered.includes(b):!PROVIDERS[b]?.archived)||cards.some(c=>c.bank===b));};
// Regions for the wallet filter: a region with a bank this build offers, or one the wallet holds a card in.
export const selectableRegions=(regions,cards,scope)=>{const offered=scopedBanks(scope)||ACTIVE_BANKS;return regions.filter(r=>offered.some(b=>PROVIDERS[b].region===r)||cards.some(c=>c.region===r));};
export const defaultRefreshBanks=(cards,scope)=>{const offered=scopedBanks(scope)||ACTIVE_BANKS;return [...new Set(cards.map(c=>c.bank))].filter(b=>offered.includes(b));};
export const WALLET_CARDS_KEY='cardybara-wallet-cards-v1';
export function newWalletCard(value,id=crypto.randomUUID()){
 const {bank,name,tail,currency,genericBank}=rematchCard(value);
 const p=bankProfile(bank,{genericBank});const label=String(name||'').trim();
 if(!p||!label||label.length>100||/[<>\u0000-\u001f]/.test(label)||/(?:\d[ -]?){9,}/.test(label)||typeof tail!=='string'||!/^\d{4,5}$/.test(tail)||typeof id!=='string'||!/^[a-zA-Z0-9-]{1,64}$/.test(id))throw Error('invalid_card');
 return {id,bank,name:label,tail,region:p.region,currency:p.cardCurrencies?.includes(currency)?currency:p.currency,identitySource:'manual',...(p.generic?{genericBank:true}:{})};
}
/** `opts` is {choices, declined}: the card types the user chose and the pairs they said are two cards (sameCard.js). */
export function mergeWalletCards(base,extra=[],opts={}){
 if(!Array.isArray(extra)||extra.length>40)throw Error('invalid_registry');
 const cards=rematchCards(base.cards).map(c=>c.identitySource==='bank-page'&&typeof c.name==='string'?{...c,name:cleanPageName(c.name)||c.name}:c);
 const same=cardMatcher([...cards,...extra],opts);
 for(const c of extra){
  // A bank page's name keeps no last digits, currency side or trademark signs once it is stored.
  const clean=newWalletCard(c.identitySource==='bank-page'?{...c,name:cleanPageName(c.name)||c.name}:c,c.id);
  // The bank page is the authority on a card it listed, so a stored currency follows it rather than failing every reading.
  const held=cards.findIndex(old=>old.id===clean.id&&old.identitySource==='bank-page'&&c.identitySource==='bank-page'&&c.currency&&old.currency!==clean.currency);
  if(held>=0){cards[held]={...cards[held],currency:clean.currency};continue;}
  // The registry is where a manual card is edited, so its row wins over an older copy of the same card (a snapshot or import).
  const own=c.identitySource==='bank-page'?-1:cards.findIndex(old=>old.id===clean.id&&old.identitySource!=='bank-page');
  if(own>=0){const {name,tail,bank,region,currency,genericBank}=clean;cards[own]={...cards[own],name,tail,bank,region,currency,...(genericBank?{genericBank}:{})};continue;}
  if(cards.some(old=>old.id===clean.id||same(old,clean)))continue;
  if(cards.length>=40)throw Error('card_limit');
  cards.push({...clean,identitySource:c.identitySource==='bank-page'?'bank-page':'manual',...(c.identitySource==='bank-page'&&/^\d{5}$/.test(c.tailEvidence||'')&&sameDigits(c.tailEvidence,clean.tail)?{tailEvidence:c.tailEvidence}:{})});
 }
 // A saved seed can be older than the product, and an upgrade can drop a held bank: every active or held bank needs its row.
 const connections=Array.isArray(base.connections)?[...base.connections,...[...new Set([...ACTIVE_BANKS,...cards.map(c=>c.bank)])].filter(b=>!manualOnly(b)&&!base.connections.some(c=>c.bank===b)).map(bank=>({bank,note:''}))]:base.connections;
 return {...base,cards,connections};
}
/**
 * Edits a manual card in the registry, where the collector, discovery and duplicate checks read it. Bank-page
 * cards are never edited here: their corrections are an overlay (cardEdits.js) so the bank stays the source.
 * `others` are the wallet's other cards as shown; a new bank or tail that another card already has is refused.
 */
export function editManualCard(registry,card,patch,others=[]){
 const i=registry.findIndex(c=>c.id===card.id&&c.identitySource!=='bank-page');
 const old=i>=0?registry[i]:card;if(old.identitySource==='bank-page')throw Error('invalid_card');
 const next=newWalletCard({bank:patch.bank??old.bank,name:patch.name??old.name,tail:patch.tail??old.tail,currency:old.currency,genericBank:old.genericBank},old.id);
 if((next.bank!==old.bank||next.tail!==old.tail)&&[...registry,...others].some(c=>c.id!==card.id&&c.bank===next.bank&&hasDigits(c,next.tail)))throw Error('duplicate_card');
 return i>=0?registry.map((c,k)=>k===i?{...c,...next}:c):[...registry,next];
}
// A removal outlives the seed, an imported snapshot and a discovery record that has not been cleared yet.
export const WALLET_REMOVED_KEY='cardybara-wallet-removed-v1';
// `cards` is the list the card is in and `held` the registry: a bank-page row the wallet still holds is another card with
// these digits (the user kept it, or said so), so only its own removal hides it.
// A removal keeps the product it was, when known, so it never hides another product whose digits end the same.
const removedRules=removed=>({choices:removed.filter(r=>r.productId).map(r=>({cardId:r.id,productId:r.productId}))});
const removedRow=(cards,removed,held=[])=>{
 const same=cardMatcher(cards,removedRules(removed)),kept=new Set(held.map(c=>c.id));
 return card=>removed.some(r=>r.id===card.id||(isBankPage(card)&&!kept.has(card.id)&&same(r,card)));
};
// Snapshot rows that name a card go with it. They are hidden, not deleted: the stored snapshot keeps them, so adding the
// card back by import brings them back. Rows without a card id are the legacy 'gold' card's, as the pages show them.
// Reward accounts are pools, not cards, and stay; user-entered ledgers live outside the snapshot and are never touched.
const CARD_ROWS={transactions:'gold',benefits:'gold',offers:null,spendingGoals:null,rewardObservations:null,benefitProgress:null};
export function withoutRemoved(base,removed=[],held=[]){
 return withoutCardRows(base,new Set(base.cards.filter(removedRow(base.cards,removed,held)).map(c=>c.id)));
}
/**
 * A stored snapshot keeps the manual row of a card the registry has since folded into its bank-page row. Where the two
 * show different numbers of digits, the snapshot's row and the rows that name it take the registry card's identity, so
 * the connector's readings reach the one card shown.
 */
export function withFoldedRows(base,registry=[],opts={}){
 const held=new Set(registry.map(c=>c.id)),same=cardMatcher([...base.cards,...registry],opts),to=new Map();
 for(const c of base.cards){
  if(isBankPage(c)||held.has(c.id))continue;
  const page=registry.find(r=>isBankPage(r)&&r.tail!==c.tail&&same(c,r));
  if(page&&![...to.values()].includes(page))to.set(c.id,page);
 }
 if(!to.size)return base;
 const listed=new Set(base.cards.map(c=>c.id)),cards=base.cards.flatMap(c=>!to.has(c.id)?[c]:listed.has(to.get(c.id).id)?[]:[{...c,...to.get(c.id)}]);
 const rows=Object.fromEntries(Object.entries(CARD_ROWS).filter(([k])=>Array.isArray(base[k])).map(([k,legacy])=>[k,base[k].map(r=>{const page=to.get(r?.card??legacy);return page?{...r,card:page.id}:r;})]));
 return {...base,...rows,cards};
}
/** The snapshot without these card ids and the rows that name them. Shared by removal and hiding (heldCards.js). */
export function withoutCardRows(base,gone){
 const cards=base.cards.filter(c=>!gone.has(c.id));
 if(!gone.size)return {...base,cards};
 const rows=Object.fromEntries(Object.entries(CARD_ROWS).filter(([k])=>Array.isArray(base[k])).map(([k,legacy])=>[k,base[k].filter(r=>!gone.has(r?.card??legacy))]));
 return {...base,...rows,cards};
}
export const withoutRemovedCards=(cards,removed=[],held=[])=>{const gone=removedRow(cards,removed,held);return cards.filter(c=>!gone(c));};
export function removeWalletCard(registry,removed,card,opts={}){
 const same=cardMatcher([...registry,card],opts),product=productOf(card,opts.choices);
 // A registry row with this tail is this card, or was hidden by it when the wallet merged duplicates.
 return {registry:registry.filter(c=>c.id!==card.id&&!same(c,card)),removed:[...removed.filter(r=>r.id!==card.id),{id:card.id,bank:card.bank,tail:card.tail,...(product?{productId:product}:{})}]};
}
// Importing a card is the user asking for it back. A manual add needs no lift: its new id is not hidden, and lifting would bring back the removed row in its place.
export const liftRemoval=(removed,cards)=>removed.filter(r=>!cards.some(c=>c.id===r.id||(c.bank===r.bank&&sameDigits(c.tail,r.tail))));
// Removals the collector has not applied, for example because the extension was away when the card was removed.
// The collector finds a card by the exact digits it stored, so each request names those, not the removed row's.
export function pendingRemovals(state,removed,held=[]){
 if(state?.run?.status==='running')return [];
 const found=state?.discoveredCards||[],same=cardMatcher(found,removedRules(removed)),kept=new Set(held.map(c=>c.id));
 return removed.flatMap(r=>{
  const own=!!state?.records?.[r.bank]?.[r.id];
  const hits=found.filter(c=>c.id===r.id||(!kept.has(c.id)&&same(r,c))).filter(c=>!own||c.tail!==r.tail);
  return [...(own?[r]:[]),...hits.map(c=>({...r,id:c.id??r.id,tail:c.tail}))];
 });
}
export function withoutLiveCard(live,card){
 const entry=live[card.bank];if(!entry?.patches?.some(p=>p.id===card.id))return live;
 return {...live,[card.bank]:{...entry,patches:entry.patches.filter(p=>p.id!==card.id)}};
}
