// Plaid-linked credit cards in the wallet (PLAID_PLAN.md). A Plaid card fills a wallet card's billing-cycle fields when it
// is the same card: either the user said so in the Plaid panel (a manual link, kept in PLAID_LINKS_KEY and synced with the wallet,
// #803), or, failing
// that, the same issuer (from the institution's name) and the same last four digits. The bill is taken whole or not at
// all, by billing cycle (billSource.js, docs/BILLS.md); a live amount is taken only when Plaid's read is newer than what
// the card already holds. What is taken is marked with the source {method:'plaid'} so the card details say where it came from. A Plaid card that matches no wallet card is added to the wallet as a manual card on its
// own (#535, plaidCardsToAdd) when plaidWalletCard can place it: an institution name, USD and four or five digits, named
// with Plaid's own account name, never a guessed product. An institution the wallet does not know becomes the card's
// bank as it is (a generic US issuer, #676). One the user removed after that is not added again
// (PLAID_DISMISSED_KEY, plus the wallet's synced removal list for other devices). A card Plaid cannot place stays in
// the Plaid panel (PlaidCards.jsx), where the user can link it to a wallet card by hand.
//
// Field mapping: balance <- current balance, creditLimit <- limit, available <- available, statement <- last statement
// balance, minimum <- minimum payment, due <- next payment due date (YYYY-MM-DD as Plaid gives it, no year guessing).
// statementDate <- last statement issue date. A null Plaid field never overwrites a live amount (Liabilities fields are
// nullable per institution).

import {PLAID_CHANGE_EVENT} from './plaidClient.js';
import {genericBankName,BARCLAYS_US,HSBC_US} from './manualBanks.js';
import {matchCardProduct} from './productCatalog.js';
import {cleanPageName} from './cardName.js';
import {withOneBill} from './billSource.js';

// Issuer from the institution name: the US issuers the catalogue knows. Anything else matches none of them. The names that
// are also common words are matched only at the start. A Citi name that says Hong Kong is not Citi US (#1357).
const ISSUERS=[[/american express|\bamex\b/i,'Amex US'],[/\bchase\b/i,'Chase'],[/bank of america/i,'BOA'],[/^(?!.*(?:\bhk\b|hong\s*kong|香港)).*\bciti(bank)?\b/i,'Citi US'],
 [/\bcapital one\b/i,'Capital One'],[/^discover\b/i,'Discover'],[/^u\.? ?s\.? ?bank\b/i,'U.S. Bank'],[/\bwells fargo\b/i,'Wells Fargo'],[/^bilt\b/i,'Bilt'],[BARCLAYS_US,'Barclays'],[HSBC_US,'HSBC US']];
// The four whose Plaid cards kept Plaid's account name first before #676.
const NAME_FIRST=new Set(['Amex US','Chase','BOA','Citi US']);
export function issuerOf(institution){
 if(typeof institution!=='string')return null;
 return ISSUERS.find(([re])=>re.test(institution))?.[1]||null;
}
/** The wallet bank for a Plaid card: its issuer, else the institution's own name; null without a usable name. */
export const plaidBank=p=>issuerOf(p?.institution)||genericBankName(p?.institution);
const tail=v=>typeof v==='string'?v.replace(/\D/g,'').slice(-4):'';
// A wallet card's last four: its own tail, or the bank's reading when the user's edit has not set one.
const walletTail=c=>tail(c.tail)||tail(c.detected?.tail);
/**
 * Whether a wallet card can take this Plaid card's amounts: the same currency (a wallet card without one counts as USD
 * when it is a US card). Plaid's figures are written as they are, so a USD card must never fill an HKD or CAD card.
 */
export function canTakePlaid(card,p){
 const own=card?.currency||(card?.region==='US'?'USD':null);
 return !!own&&own===(p?.currency||'USD');
}

export const PLAID_LINKS_KEY='cardybara-plaid-links-v1';
/**
 * A key for a Plaid card that survives a re-link: account_id can change (TXN-012), so persistent_account_id where Plaid
 * gives one, else institution + mask + subtype. Null when there is not enough to tell the card apart.
 */
export function plaidCardKey(p){
 if(typeof p?.persistentAccountId==='string'&&p.persistentAccountId)return 'p:'+p.persistentAccountId;
 const inst=p?.institutionId||p?.institution;
 return typeof inst==='string'&&inst&&typeof p?.mask==='string'&&p.mask?['m',inst,p.mask,p.subtype||''].join('|'):null;
}
// A link holds the Plaid card's key and the wallet card's id, nothing else: it follows the wallet to other devices
// (document section plaidLinks, #803), so no amount, token or other Plaid id is ever kept with it.
const MAX_LINKS=100;
const validLink=l=>!!l&&typeof l.key==='string'&&l.key.length>0&&l.key.length<=300&&typeof l.cardId==='string'&&/^[a-zA-Z0-9-]{1,64}$/.test(l.cardId);
const cleanLinks=v=>(Array.isArray(v)?v:[]).filter(validLink).map(({key,cardId})=>({key,cardId})).slice(-MAX_LINKS);
/** Fired after this device's links change, so sync pushes them (walletSync.js CHANGE_EVENTS). */
export const PLAID_LINKS_CHANGE_EVENT='cardybara-plaid-links-change';
export function readPlaidLinks(storage){try{return cleanLinks(JSON.parse(storage.getItem(PLAID_LINKS_KEY)));}catch{return [];}}
export function savePlaidLinks(storage,links,win=globalThis.window){
 try{storage.setItem(PLAID_LINKS_KEY,JSON.stringify(cleanLinks(links)));}catch{}
 for(const ev of [PLAID_CHANGE_EVENT,PLAID_LINKS_CHANGE_EVENT])try{win?.dispatchEvent?.(new Event(ev));}catch{}
}
/** One link per Plaid card and per wallet card; a later row wins over an earlier one for either. */
export function normalizePlaidLinks(links){
 const out=[];
 for(const l of cleanLinks(links)){const i=out.findIndex(o=>o.key===l.key||o.cardId===l.cardId);if(i>=0)out.splice(i,1);out.push(l);}
 return out;
}
/** The document section's rows, checked whole: a malformed section is refused before anything is written. */
export function plaidLinksSection(section){
 if(section?.schema!==1||!Array.isArray(section.links)||section.links.length>MAX_LINKS||!section.links.every(validLink))throw Error('invalid_plaid_links_backup');
 return cleanLinks(section.links);
}
/** Import: this device's links with the backup's added; the backup's link wins for a Plaid card or wallet card both link. */
export const mergePlaidLinks=(links,section)=>normalizePlaidLinks([...cleanLinks(links),...plaidLinksSection(section)]);
/** The links with this Plaid card linked to `cardId` (null removes its link). A wallet card takes one Plaid card at most. */
export function withPlaidLink(links,plaidCard,cardId){
 const key=plaidCardKey(plaidCard);if(!key)throw Error('invalid_plaid_card');
 const rest=cleanLinks(links).filter(l=>l.key!==key&&l.cardId!==cardId);
 return cardId?[...rest,{key,cardId}]:rest;
}
/** Whether this Plaid card's pairing came from the user's manual link. */
export const isManualLink=(links,plaidCard,cardId)=>{const key=plaidCardKey(plaidCard);return !!key&&cleanLinks(links).some(l=>l.key===key&&l.cardId===cardId);};

/**
 * The wallet card each Plaid card fills, as [walletCardId, plaidCard] pairs; one Plaid card per wallet card at most.
 * Manual links come first; the rest match on issuer and last four, and an ambiguous match fills nothing.
 */
export function matchPlaidCards(walletCards,plaidCards,links=[]){
 const pairs=[],used=new Set(),done=new Set(),cards=walletCards||[],plaid=plaidCards||[];
 const linked=new Map(cleanLinks(links).map(l=>[l.key,l.cardId]));
 for(const p of plaid){
  const id=linked.get(plaidCardKey(p));
  if(!id||used.has(id)||!cards.some(c=>c.id===id&&canTakePlaid(c,p)))continue;
  used.add(id);done.add(p);pairs.push([id,p]);
 }
 for(const p of plaid){
  if(done.has(p))continue;
  const bank=plaidBank(p),last=tail(p.mask);
  if(!bank||last.length!==4)continue;
  const hits=cards.filter(c=>c.bank===bank&&walletTail(c)===last&&!used.has(c.id)&&canTakePlaid(c,p));
  // Two wallet cards with the same issuer and last four: ambiguous, fill neither.
  if(hits.length!==1)continue;
  used.add(hits[0].id);pairs.push([hits[0].id,p]);
 }
 return pairs;
}

const cleanName=n=>typeof n==='string'?n.replace(/(?:\d[ -]?){5,}/g,'').replace(/\s+/g,' ').trim():'';
const usableName=n=>!!n&&n.length<=100&&!/[<>\u0000-\u001f]/.test(n);
/**
 * Plaid's account name without long digit runs (newWalletCard refuses anything that could be a card number), or ''.
 * Plaid gives two names (`name`, `officialName`); the order is the issuer's usual one, except that when exactly one of the
 * two is a catalogue match for the card's bank (matchCardProduct, as today) that one is used (#923). Both matching, or
 * neither, keeps the usual order.
 */
export function plaidAccountName(p){
 const issuer=issuerOf(p?.institution),usual=(NAME_FIRST.has(issuer)?[p?.name,p?.officialName]:[p?.officialName,p?.name]).map(cleanName).filter(usableName);
 if(usual.length>1&&usual[0]!==usual[1]){
  const bank=issuer||genericBankName(p?.institution);
  if(bank){
   const hit=n=>matchCardProduct({bank,region:'US',name:cleanPageName(n)||n,...(issuer?{}:{genericBank:true})}).status==='matched';
   const [a,b]=usual.map(hit);
   if(a!==b)return a?usual[0]:usual[1];
  }
 }
 return usual[0]||'';
}
/** Both of Plaid's cleaned names: a wallet card still carrying either one was named by Plaid, not by the user. */
export const plaidNames=p=>[p?.name,p?.officialName].map(cleanName).filter(usableName);

/**
 * The new manual wallet card for an unmatched Plaid card ({bank,name,tail} for newWalletCard, with genericBank for an
 * issuer the wallet does not know), or null when it cannot be placed. The wallet shows the mask (`tail`) beside the name,
 * so the name itself carries no card digits.
 */
export function plaidWalletCard(p){
 const issuer=issuerOf(p?.institution),bank=issuer||genericBankName(p?.institution),digits=typeof p?.mask==='string'?p.mask.replace(/\D/g,''):'';
 if(!bank||digits.length<4||(p.currency&&p.currency!=='USD'))return null;
 // The mask as Plaid gives it when it is 4 or 5 digits (an Amex US page shows five), so the bank page's own reading of the
 // same card later merges with this row instead of becoming a second card.
 const last=digits.length<=5?digits:digits.slice(-4);
 const name=plaidAccountName(p);
 return {bank,tail:last,name:name||(bank+' '+last).slice(-100),...(issuer?{}:{genericBank:true})};
}

export const PLAID_DISMISSED_KEY='cardybara-plaid-dismissed-v1';
const cleanKeys=v=>[...new Set((Array.isArray(v)?v:[]).filter(k=>typeof k==='string'&&k&&k.length<=300))].slice(-200);
/** Plaid card keys (plaidCardKey) whose auto-added wallet card the user removed: they are not added again on their own. */
export function readPlaidDismissed(storage){try{return cleanKeys(JSON.parse(storage.getItem(PLAID_DISMISSED_KEY)));}catch{return [];}}
/** Records (dismissed=true) or forgets a dismissal for this Plaid card. A card without a key is ignored. */
export function setPlaidDismissed(storage,plaidCard,dismissed){
 const key=plaidCardKey(plaidCard);if(!key)return;
 const rest=readPlaidDismissed(storage).filter(k=>k!==key);
 try{storage.setItem(PLAID_DISMISSED_KEY,JSON.stringify(cleanKeys(dismissed?[...rest,key]:rest)));}catch{}
}

/**
 * The manual wallet cards (newWalletCard specs) to add for Plaid cards that fill no wallet card (#535). `pairs` are
 * matchPlaidCards' answer for `walletCards`. A Plaid card is left out when plaidWalletCard cannot place it, when the
 * user dismissed it, when any wallet card or registry row already has its issuer and last four (an ambiguous or
 * other-currency card is the user's to sort out in the panel), or when a removed card had them (removed on another
 * device and synced here; any earlier removal of those digits counts). `bankPages`: the wallet also reads bank pages,
 * so an Amex US card with a four-digit mask is left out. Adding the result and running this again adds nothing.
 */
export function plaidCardsToAdd({walletCards=[],plaidCards=[],pairs=[],dismissed=[],removed=[],bankPages=false}){
 const filled=new Set(pairs.map(([,p])=>p?.accountId)),skip=new Set(dismissed),out=[];
 const taken=[...walletCards.map(c=>[c.bank,walletTail(c)]),...(Array.isArray(removed)?removed:[]).map(r=>[r?.bank,tail(r?.tail)])];
 for(const p of plaidCards||[]){
  if(filled.has(p?.accountId))continue;
  const spec=plaidWalletCard(p),key=plaidCardKey(p);
  if(!spec||!key||skip.has(key))continue;
  // Where the wallet also reads bank pages (the extension), an Amex US page gives five digits; a four-digit Plaid mask
  // would become a second card beside it, so that one is left to the panel.
  if(bankPages&&spec.bank==='Amex US'&&spec.tail.length<5)continue;
  const last=tail(spec.tail);
  if(taken.some(([bank,t])=>bank===spec.bank&&t===last))continue;
  taken.push([spec.bank,last]);out.push({spec,plaid:p});
 }
 return out;
}

// The live amounts: the newest read wins, each on its own.
const FIELDS=[['balance','balance'],['creditLimit','limit'],['available','available']];
const fieldDate=(card,k)=>card.fieldDates?.[k]||(card.updated?card.updated+'T00:00:00Z':'');

/** The wallet with each matched card's live amounts filled from Plaid where Plaid's read is newer, and its bill from one source. `pairs` (from matchPlaidCards) skips matching. */
export function applyPlaid(wallet,plaidCards,{links=[],pairs}={}){
 if(!wallet?.cards?.length||!plaidCards?.length)return wallet;
 const byId=new Map(pairs||matchPlaidCards(wallet.cards,plaidCards,links));
 if(!byId.size)return wallet;
 return {...wallet,cards:wallet.cards.map(card=>{
  const p=byId.get(card.id);
  if(!p||!Number.isFinite(p.readAt))return card;
  const readAt=new Date(p.readAt*1000).toISOString();
  // A card added under Plaid's other name (#923) and never renamed by the user takes the chosen name, so it reads like a new one.
  const accountName=plaidAccountName(p),renamed=card.identitySource!=='bank-page'&&!card.userSet?.includes('name')&&accountName&&card.name!==accountName&&plaidNames(p).includes(card.name);
  const next={...card,...(renamed?{name:accountName}:{}),fieldDates:{...card.fieldDates},fieldSources:{...card.fieldSources},plaid:{itemId:p.itemId,accountId:p.accountId,accountName,aprs:p.aprs||[],statementDate:p.statementDate,isOverdue:p.isOverdue}};
  for(const [k,from] of FIELDS){
   const v=p[from];
   if(v==null)continue;
   // Only a value the card holds can be newer than Plaid's: a bank reading moves `updated` (live.js) without holding
   // every field, so that date must not hide Plaid's for a field the card has nothing in (#585).
   const old=card[k]!=null?fieldDate(card,k):null;
   if(old&&Date.parse(old)>Date.parse(readAt))continue;
   next[k]=v;next.fieldDates[k]=readAt;next.fieldSources[k]={method:'plaid'};
  }
  return withOneBill(next,p,readAt);
 })};
}

/** The purchase APR of a Plaid card, or null (APRs are a list by type and may be empty). */
export const purchaseApr=card=>(card?.aprs||[]).find(a=>a.type==='purchase_apr')?.percentage??null;
