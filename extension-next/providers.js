// Cardybara registry. Design reference: nextcard-sync, see THIRD_PARTY_NOTICES.md.
import {BUILD_BANKS,BUILD_SCOPE} from './build-scope.js';
export {BUILD_SCOPE};
export const VERSION='1.1.0';
export const ORIGIN='http://127.0.0.1:8776';
import {PACKAGED_RECIPES} from './recipes-packaged.js';
import {navigation} from './recipe-core.js';
// Hosts, entry URL, region path and the details-page step come from the bank reading recipes (#1125,
// recipes/recipes.json): the packaged recipe here, a newer signed one once the connector accepts it (recipes.js).
const nav=bank=>navigation(PACKAGED_RECIPES.recipes[bank]);
// evidence: what the wallet may claim was checked for this bank; labels live in src/bankEvidence.js (#891).
export const PROVIDERS={
 'Amex US':{issuer:'Amex',region:'US',locales:['en-US'],currency:'USD',...nav('Amex US'),evidence:'unverified'},
 'Amex UK':{issuer:'Amex',region:'UK',locales:['en-GB'],currency:'GBP',...nav('Amex UK'),evidence:'unverified'},
 'Amex HK':{issuer:'Amex',region:'HK',locales:['zh-HK','zh-CN','en-HK'],currency:'HKD',...nav('Amex HK'),evidence:'unverified'},
 // Archived: code and fixtures stay, off by default. A wallet already holding these cards keeps its records.
 'Amex CA':{archived:true,issuer:'Amex',region:'CA',locales:['en-CA','fr-CA'],currency:'CAD',...nav('Amex CA'),evidence:'unverified'},
 'Chase':{issuer:'Chase',region:'US',locales:['en-US'],currency:'USD',...nav('Chase'),evidence:'one-account'},
 'BOA':{issuer:'Bank of America',region:'US',locales:['en-US'],currency:'USD',...nav('BOA'),evidence:'unverified'},
 'HSBC HK':{issuer:'HSBC',region:'HK',locales:['zh-HK','zh-CN','en-HK'],currency:'HKD',cardCurrencies:['HKD','CNY'],...nav('HSBC HK'),evidence:'fixture-only'},
 'Citi US':{issuer:'Citi',region:'US',locales:['en-US'],currency:'USD',...nav('Citi US'),evidence:'synthetic-e2e'},
 // SC's post-login pages hold no billing fields; its account details page does, and opens directly (the recipe's openDetailsPage step).
 'SC HK':{issuer:'Standard Chartered',region:'HK',locales:['zh-HK','zh-CN','en-HK'],currency:'HKD',...nav('SC HK'),evidence:'unverified'}
};
export const ACTIVE_BANKS=Object.keys(PROVIDERS).filter(bank=>!PROVIDERS[bank].archived);
// Banks a card can be added for by hand (#1405). Bank reading and adding a card are separate: an archived bank keeps its
// reading off (not in ACTIVE_BANKS, so never in a refresh-all, the empty-wallet seed or connection prompts) but may still
// be named here. Amex CA: manual add only. Amex UK is read like the other Amex regions (#1382), in pounds, on en-GB pages only.
export const ADDABLE_BANKS=['Amex US','Amex UK','Amex HK','Amex CA','Chase','BOA','HSBC HK','Citi US','SC HK'];
// A scoped build (the friends beta) connects only its listed banks; the rest stay in the code but are never offered
// or started, and records already stored for them are kept. scope=null is every bank, archived ones only for a holder.
export const scopedBanks=(scope=BUILD_BANKS)=>Array.isArray(scope)?scope.filter(bank=>Object.hasOwn(PROVIDERS,bank)):null;
export const SCOPED=!!scopedBanks();
export const CONNECTABLE_BANKS=scopedBanks()||ACTIVE_BANKS;
export const connectable=(bank,scope=BUILD_BANKS)=>{const banks=scopedBanks(scope);return banks?banks.includes(bank):Object.hasOwn(PROVIDERS,bank);};
// New users see these first: the banks with the most real-page evidence.
export const FIRST_BANKS=['Chase','Amex US'];
export const bankOrder=banks=>[...banks].sort((a,b)=>(FIRST_BANKS.includes(a)?FIRST_BANKS.indexOf(a):FIRST_BANKS.length)-(FIRST_BANKS.includes(b)?FIRST_BANKS.indexOf(b):FIRST_BANKS.length));
export function allowed(bank,href){
 try{const p=PROVIDERS[bank],u=new URL(href);return !!p&&u.protocol==='https:'&&!u.username&&!u.password&&(!u.port||u.port==='443')&&p.hosts.includes(u.hostname)&&!/(?:log.?out|log.?off|signout|signoff)/i.test(u.pathname)&&(!p.regionPath||p.regionPath.test(u.pathname));}catch{return false;}
}
export const FIELDS=['balance','available','statement','statementClosing','minimum','creditLimit'];

// A region-selected Amex login may redirect to its shared overview. Read only
// registered, globally unique card tails there; reader locale/currency checks remain.
// The shared paths are the recipe's page data (#1175); without them none is shared. The refusal of money and
// enrolment paths below stays in code, so no recipe can open one.
export function guidedPage(bank,href){
 if(allowed(bank,href))return true;
 try{const u=new URL(href);return bank.startsWith('Amex ')&&u.protocol==='https:'&&!u.username&&!u.password&&(!u.port||u.port==='443')&&u.hostname==='global.americanexpress.com'&&!!PROVIDERS[bank]?.page?.paths?.sharedOverview?.some(path=>u.pathname===path||u.pathname.startsWith(path+'/'))&&(!/(?:redeem|enroll|activate|transfer|payment|logout|signout)/i.test(u.pathname)||/^\/offers\/(?:enrolled|eligible|redeemed)$/.test(u.pathname));}catch{return false;}
}
