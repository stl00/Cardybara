// Issuers whose cards can be in the wallet but are never read from a bank page (#231, #676). They are not collector
// providers: no connection row, no refresh, no adapter. A card of one keeps its product's benefits, credits,
// rewards and transfer partners like any other card.
import {PROVIDERS} from '../extension-next/providers.js';

const us=(issuer,url)=>({issuer,region:'US',currency:'USD',url});
const hk=(issuer,url)=>({issuer,region:'HK',currency:'HKD',url});
const ca=(issuer,url)=>({issuer,region:'CA',currency:'CAD',url});
const uk=(issuer,url)=>({issuer,region:'UK',currency:'GBP',url});
// US and Hong Kong issuers the catalogue knows that have no bank adapter. The url is the bank's public sign-in page, or one that leads to it (checked 2026-12-03, #758; HSBC US 2026-12-17). The Hong Kong urls
// are public card pages of each bank (checked 2026-12-22, #1357).
export const MANUAL_BANKS={
 'Capital One':us('Capital One','https://verified.capitalone.com/auth/signin'),
 Discover:us('Discover','https://www.discover.com/login/'),
 'U.S. Bank':us('U.S. Bank','https://onlinebanking.usbank.com/auth/login/'),
 'Wells Fargo':us('Wells Fargo','https://connect.secure.wellsfargo.com/auth/login/present'),
 Bilt:us('Bilt','https://www.bilt.com/login'),
 Barclays:us('Barclays','https://cards.barclaycardus.com/'),
 'HSBC US':us('HSBC','https://www.us.hsbc.com/online/dashboard/'),
 'BOC HK':hk('BOC','https://www.bochk.com/en/creditcard.html'),
 CNCBI:hk('CNCBI','https://www.cncbinternational.com/personal/credit-cards/en/index.jsp'),
 'Hang Seng':hk('Hang Seng','https://www.hangseng.com/en-hk/personal/cards/overview/'),
 Mox:hk('Mox','https://mox.com/features/mox-credit/'),
 // Its own bank, never "Citi US": another issuer company, region and currency.
 'Citi HK':hk('Citi','https://www.citibank.com.hk/en/credit-cards/index.html'),
 // The UK sign-in page is public and leads to the account; the bank is never read (#1378, checked 2026-12-25).
 'Amex UK':uk('Amex','https://www.americanexpress.com/en-gb/account/login'),
 // Canadian TD, never TD Bank US (another bank, region and currency). The sign-in page is public; the bank is never read (#1406, checked 2026-12-29).
 TD:ca('TD','https://easyweb.td.com/'),
};
export const MANUAL_BANK_NAMES=Object.keys(MANUAL_BANKS);
// Plaid's institution names for Barclays US ("Barclays - Cards", "Barclaycard US"). Link offers US institutions only.
export const BARCLAYS_US=/^\s*barclay(?:s|card)\b(?!.*\buk\b)/i;
// And for HSBC US: "HSBC", "HSBC Bank", "HSBC - Cards", or a name that goes on with US or USA ("HSBC Bank USA, N.A."). Any other
// HSBC name, such as "HSBC HK" or "HSBC UK", is another bank and stays as it is.
export const HSBC_US=/^\s*hsbc(?:\s+bank)?(?:\W+(?:usa?\b|u\.s\.|united states\b).*|\W+(?:credit )?cards?)?\s*$/i;
const NOW_KNOWN=[[BARCLAYS_US,'Barclays'],[HSBC_US,'HSBC US']];
const knownNow=name=>NOW_KNOWN.find(([re])=>re.test(name))?.[1]||null;
/**
 * A card stored as a generic issuer before its bank was mapped (Barclays #694, HSBC US #1188), moved to that bank so it
 * matches the catalogue. Any other card is returned as it is.
 */
export function rematchCard(card){
 const bank=card?.genericBank===true?knownNow(card.bank):null;if(!bank)return card;
 const {genericBank,...rest}=card;return {...rest,bank};
}
// A removal row has no genericBank mark; it follows its card so the removed card is still recognised.
const rematchRemoved=row=>{
 const bank=typeof row?.bank==='string'&&!Object.hasOwn(PROVIDERS,row.bank)&&!Object.hasOwn(MANUAL_BANKS,row.bank)?knownNow(row.bank):null;
 return bank?{...row,bank}:row;
};
export const rematchCards=rows=>Array.isArray(rows)?rows.map(rematchCard):rows;
export const rematchRemovals=rows=>Array.isArray(rows)?rows.map(rematchRemoved):rows;
export const manualOnly=bank=>typeof bank==='string'&&!Object.hasOwn(PROVIDERS,bank);
/**
 * The bank name stored for a card of an issuer the wallet does not know (a Plaid institution name, #676): trimmed, or
 * null when it cannot be stored (empty, too long, markup, control characters, a long number, or a known bank's key).
 */
export function genericBankName(value){
 const name=typeof value==='string'?value.replace(/\s+/g,' ').trim():'';
 if(!name||name.length>100||/[<>\u0000-\u001f\u007f]/.test(name)||/(?:\d[ -]?){5,}/.test(name))return null;
 return Object.hasOwn(PROVIDERS,name)||Object.hasOwn(MANUAL_BANKS,name)||name in {}?null:name;
}
/**
 * Region, currency and issuer of a bank a card can belong to: a collector provider or a manual-only issuer. With
 * `genericBank` (a stored card carries it), any other storable name is a US issuer in USD with no catalogue products.
 */
export function bankProfile(bank,{genericBank}={}){
 if(Object.hasOwn(PROVIDERS,bank))return PROVIDERS[bank];
 if(Object.hasOwn(MANUAL_BANKS,bank))return MANUAL_BANKS[bank];
 return genericBank===true&&genericBankName(bank)===bank?{issuer:bank,region:'US',currency:'USD',generic:true}:null;
}
