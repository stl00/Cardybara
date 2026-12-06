// Guard for stl00/Cardybara#730 (part of #81): an active US product with published rules needs a published
// protection rule, or an entry in NO_PROTECTION_RECORD with a reason in one of three forms (#931): the page was read
// and names no protection, the page was read and names only a type we cannot record or cannot be read signed out,
// or it was never read for protections (a candidate for the next knowledge split). Mirrors the NO_STATED_CYCLE guard
// in knowledge-credit-period.test.mjs. Remove an entry as soon as its card gains a protection rule.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const all=JSON.parse(readFileSync(new URL('../src/data/knowledge/rules.json',import.meta.url),'utf8'));
const latest=new Map();for(const r of all)if(!latest.has(r.id)||latest.get(r.id).revision<r.revision)latest.set(r.id,r);
const rules=[...latest.values()];
const NO_PROTECTION_RECORD={
 'amex-us-us-corporate-card':"never read for protections",
 'chase-us-united-quest':"page read 2026-11-16 in #329: not readable signed out (#316)",
 'chase-us-ihg-premier':"page read 2026-11-16 in #329: not readable signed out (#316)",
 'boa-us-atmos-rewards-summit-visa-infinite':"never read for protections",
 'boa-us-customized-cash-rewards-visa-signature':"page read 2026-11-16 in #358: names no protection (only fraud liability)",
 'amex-us-us-business-gold-card':"page read 2026-11-17 in #440: not readable signed out (#447)",
 'amex-us-us-blue-business-plus-credit-card':"page read 2026-11-17 in #440: not readable signed out (#447)",
 'citi-us-citi-aadvantage-platinum-select-card':"page read 2026-11-16 in #354: names no protection",
 'capital-one-us-venture-x-rewards-credit-card':"page read 2026-11-16 in #354: names only cell phone protection (needs #323)",
 'amex-us-us-hilton-honors-business-card':"page read 2026-11-17 in #440: not readable signed out (#447)",
 'chase-us-united-explorer-card':"page read 2026-11-16 in #329: not readable signed out (#316)",
 'chase-us-ihg-one-rewards-premier-select-credit-card':"never read for protections",
 'chase-us-ihg-one-rewards-business-credit-card':"page read 2026-11-15 in #322: not readable signed out (#323)",
 'discover-us-discover-it-cash-back-credit-card':"page read 2026-11-16 in #358: names no protection (only fraud liability)",
 'us-bank-us-cash-plus-visa-signature-card':"page read 2026-11-16 in #358: names no protection",
 'us-bank-us-altitude-go-visa-signature-card':"page read 2026-11-16 in #358: names no protection",
 'citi-us-citi-custom-cash-card':"page read 2026-11-16 in #354: names no protection",
 'chase-us-prime-visa':"page read 2026-11-16 in #329: not readable signed out (#316)",
 'chase-us-amazon-visa':"page read 2026-11-16 in #329: not readable signed out (#316)",
 'amex-us-us-blue-business-cash-card':"page read 2026-11-17 in #440: not readable signed out (#447)",
 'amex-us-us-marriott-bonvoy-business-card':"page read 2026-11-17 in #440: not readable signed out (#447)",
 'amex-us-us-business-green-rewards-card':"page read 2026-11-17 in #440: not readable signed out (#447)",
 'amex-us-us-graphite-business-cash-unlimited-card':"page read 2026-11-17 in #440: not readable signed out (#447)",
 'chase-us-iberia-visa-signature-credit-card':"page read 2026-11-16 in #329: not readable signed out (#316)",
 'chase-us-disney-inspire-visa-card':"page read 2026-11-16 in #329: not readable signed out (#316)",
 'boa-us-bank-of-america-unlimited-cash-rewards':"page read 2026-11-16 in #358: names no protection (only fraud liability)",
 'boa-us-atmos-rewards-ascent-visa-signature':"page read 2026-11-16 in #358: names no protection (only fraud liability)",
 'citi-us-citi-strata-card':"page read 2026-12-02 in #733: names no protection",
 'citi-us-aadvantage-mileup-card':"page read 2026-12-02 in #733: names no protection",
 'citi-us-citi-simplicity-card':"page read 2026-12-02 in #733: names no protection",
 'citi-us-citi-diamond-preferred-card':"page read 2026-12-02 in #733: names no protection",
 'citi-us-citi-aadvantage-business-card':"page read 2026-12-02 in #733: names no protection",
 'boa-us-bank-of-america-travel-rewards-credit-card':"page read 2026-12-02 in #734: names no protection (only $0 liability or overdraft service)",
 'boa-us-bankamericard-credit-card':"page read 2026-12-02 in #734: names no protection (only $0 liability or overdraft service)",
 'boa-us-air-france-klm-visa-signature-credit-card':"page read 2026-12-02 in #734: names no protection (only $0 liability or overdraft service)",
 'capital-one-us-ventureone-rewards-credit-card':"page read 2026-12-02 in #733: names no protection",
 'discover-us-discover-it-miles-credit-card':"page read 2026-12-02 in #734: names no protection (only $0 fraud liability)",
 'discover-us-discover-it-chrome-gas-restaurants-credit-card':"page read 2026-12-02 in #734: names no protection (only $0 fraud liability)",
 'discover-us-discover-it-balance-transfer-credit-card':"page read 2026-12-02 in #734: names no protection (only $0 fraud liability)",
 'us-bank-us-smartly-visa-signature-card':"page read 2026-12-02 in #734: names no protection",
 'us-bank-us-triple-cash-rewards-visa-business-card':"page read 2026-12-02 in #734: names no protection",
 'capital-one-us-platinum-credit-card':"page read 2026-12-02 in #733: names no protection",
 'us-bank-us-business-essentials-visa-card':"page read 2026-12-02 in #734: names no protection",
 'us-bank-us-business-essentials-plus-visa-signature-card':"page read 2026-12-02 in #734: names no protection",
 'capital-one-us-quicksilverone-rewards-credit-card':"page read 2026-12-02 in #733: names no protection (only $0 fraud liability)",
 'capital-one-us-quicksilver-rewards-for-good-credit':"never read for protections",
 'capital-one-us-ventureone-rewards-for-good-credit':"page read 2026-12-02 in #733: names no protection",
 'capital-one-us-savor-rewards-for-good-credit':"page read 2026-12-02 in #733: names no protection",
 'chase-us-slate-credit-card':"never read for protections",
 'chase-us-slate-edge-credit-card':"never read for protections",
 'chase-us-doordash-rewards-mastercard':"never read for protections",
 'chase-us-instacart-mastercard':"never read for protections",
 'amex-us-us-green-card':"page read 2026-11-17 in #440: not readable signed out (#447)",
 'wells-fargo-us-choice-privileges-mastercard':"page read 2026-12-06 in #945: names only cell phone protection (needs #323)",
 'wells-fargo-us-choice-privileges-select-mastercard':"page read 2026-12-06 in #945: names only cell phone protection (needs #323)",
 'boa-us-royal-one-visa-signature':"never read for protections",
 'boa-us-royal-one-plus-visa-signature':"never read for protections",
 'boa-us-susan-g-komen-customized-cash-rewards-credit-card':"never read for protections",
 'boa-us-norwegian-cruise-line-world-mastercard':"never read for protections",
 'citi-us-at-t-points-plus-card-from-citi':"page read 2026-12-02 in #733: names no protection",
 'capital-one-us-savor-rewards-for-students':"never read for protections",
 'capital-one-us-quicksilver-rewards-for-students':"never read for protections",
 'capital-one-us-quicksilver-secured-rewards-credit-card':"page read 2026-12-06 in #954: names no protection",
 'capital-one-us-platinum-secured-credit-card':"page read 2026-12-06 in #954: names no protection",
 'capital-one-us-t-mobile-visa-card':"page read 2026-12-06 in #954: names no protection",
 'capital-one-us-rei-co-op-mastercard':"never read for protections",
 'capital-one-us-bj-s-one-mastercard':"never read for protections",
 'capital-one-us-bj-s-one-plus-mastercard':"never read for protections",
 'capital-one-us-kohl-s-rewards-visa-card':"page read 2026-12-06 in #954: names no protection",
 'capital-one-us-pottery-barn-key-rewards-visa-card':"never read for protections",
 'capital-one-us-williams-sonoma-key-rewards-visa-card':"never read for protections",
 'capital-one-us-west-elm-key-rewards-visa-card':"never read for protections",
 'capital-one-us-key-rewards-visa-card':"never read for protections",
 'capital-one-us-cabela-s-club-card':"never read for protections",
 'capital-one-us-bass-pro-shops-club-card':"never read for protections",
 'capital-one-us-bass-pro-shops-and-cabela-s-club-business-card':"page read 2026-12-06 in #954: names no protection",
 'barclays-us-holland-america-line-rewards-visa-card':"page read 2026-12-06 in #945: names no protection (only $0 fraud liability)",
 'barclays-us-priceline-vip-rewards-visa-card':"page read 2026-12-06 in #945: names no protection",
 'barclays-us-jetblue-card':"page read 2026-12-02 in #732: names no protection",
 'barclays-us-jetblue-plus-card':"page read 2026-12-02 in #732: names no protection",
 'barclays-us-jetblue-premier-card':"page read 2026-12-02 in #732: names no protection",
 'barclays-us-jetblue-business-card':"page read 2026-12-02 in #732: names no protection",
 'barclays-us-wyndham-rewards-earner-card':"page read 2026-12-02 in #732: names no protection",
 'barclays-us-wyndham-rewards-earner-plus-card':"page read 2026-12-02 in #732: names no protection",
 'barclays-us-wyndham-rewards-earner-premier-card':"page read 2026-12-02 in #732: names no protection",
 'barclays-us-emirates-skywards-premium-world-elite-mastercard':"page read 2026-12-02 in #732: names no protection",
 'barclays-us-emirates-skywards-rewards-world-elite-mastercard':"page read 2026-12-02 in #732: names no protection",
 'barclays-us-miles-more-world-elite-mastercard':"page read 2026-12-02 in #732: names no protection",
 'barclays-us-frontier-airlines-world-mastercard':"page read 2026-12-02 in #732: names no protection",
 'barclays-us-breeze-easy-visa-credit-card':"page read 2026-12-02 in #732: names no protection",
 'barclays-us-aarp-travel-rewards-mastercard':"page read 2026-12-02 in #732: names no protection",
 'barclays-us-aarp-essential-rewards-mastercard':"page read 2026-12-02 in #732: names no protection",
 'barclays-us-upromise-world-mastercard':"page read 2026-12-02 in #732: names no protection",
 'barclays-us-gm-rewards-mastercard':"page read 2026-12-02 in #732: names no protection",
 'barclays-us-gm-business-mastercard':"page read 2026-12-02 in #732: names no protection",
 'barclays-us-carnival-rewards-mastercard':"page read 2026-12-02 in #732: names no protection",
 'barclays-us-barnes-noble-mastercard':"page read 2026-12-02 in #732: names no protection",
 'barclays-us-capital-vacations-world-mastercard':"page read 2026-12-02 in #732: names no protection",
 'barclays-us-rci-elite-rewards-world-mastercard':"page read 2026-12-02 in #732: names no protection",
 'barclays-us-gap-encore-mastercard':"page read 2026-12-02 in #732: names no protection",
 'barclays-us-old-navy-encore-mastercard':"page read 2026-12-02 in #732: names no protection",
 'barclays-us-banana-republic-encore-mastercard':"page read 2026-12-02 in #732: names no protection",
 'barclays-us-athleta-encore-mastercard':"page read 2026-12-02 in #732: names no protection",
 'barclays-us-xbox-mastercard':"page read 2026-12-02 in #732: names no protection",
 'barclays-us-barclays-view-mastercard':"page read 2026-12-02 in #732: names no protection",
};
// product id -> number of published protection rules, for products with any published US rule.
const protectionCounts=list=>{
 const m=new Map();
 for(const r of list)if(r.status==='published'&&r.market?.country==='US')for(const p of r.productIds||[])m.set(p,(m.get(p)||0)+(r.category==='protection'?1:0));
 return m;
};
// Reason forms (#931). Each names the date and the issue or PR whose table settled it, except `never read`.
const REASON_FORMS={
 none:/^page read 20\d\d-\d\d-\d\d in #\d+: names no protection/,
 only:/^page read 20\d\d-\d\d-\d\d in #\d+: (names only .+ \(needs #323\)|not readable signed out \(#\d+\))/,
 never:/^never read for protections$/,
};
const reasonForm=reason=>Object.keys(REASON_FORMS).find(k=>REASON_FORMS[k].test(reason));
const unexplained=(list,allow)=>[...protectionCounts(list)].filter(([p,n])=>!n&&!allow[p]).map(([p])=>p);
const stale=(list,allow)=>{const m=protectionCounts(list);return Object.keys(allow).filter(p=>m.get(p)!==0);};
test('every US product with rules has a protection record or a dated reason',()=>{
 assert.deepEqual(unexplained(rules,NO_PROTECTION_RECORD),[],'record a protection rule from the issuer page, or add the product to NO_PROTECTION_RECORD with a dated reason');
});
test('the allow-list only names products that still lack a protection rule, each with a dated reason',()=>{
 assert.deepEqual(stale(rules,NO_PROTECTION_RECORD),[],'these products now have a protection rule (or no rules): remove them from NO_PROTECTION_RECORD');
 for(const [id,reason] of Object.entries(NO_PROTECTION_RECORD))if(reasonForm(reason)!=='never')assert.match(reason,/20\d\d-\d\d-\d\d/,id+' needs a dated reason');
});
// Synthetic checks: the guard fails on a new product without a rule or reason, and on a stale entry.
const synthetic=(id,category)=>({id:'rule.'+id+'.x',revision:1,status:'published',market:{country:'US'},productIds:[id],category});
test('the guard fails on a synthetic product with no protection rule and no reason',()=>{
 assert.deepEqual(unexplained([synthetic('synthetic-us-card','credit')],{}),['synthetic-us-card']);
 assert.deepEqual(unexplained([synthetic('synthetic-us-card','credit')],{'synthetic-us-card':'x 2026-12-02'}),[]);
 assert.deepEqual(unexplained([synthetic('synthetic-us-card','protection')],{}),[]);
});
test('the guard fails when an allow-listed product gains a protection rule',()=>{
 assert.deepEqual(stale([synthetic('synthetic-us-card','protection')],{'synthetic-us-card':'x 2026-12-02'}),['synthetic-us-card']);
 assert.deepEqual(stale([synthetic('synthetic-us-card','credit')],{'synthetic-us-card':'x 2026-12-02'}),[]);
});
test('every reason uses one of the three forms: read and names none, read and names only / not readable, or never read',()=>{
 for(const [id,reason] of Object.entries(NO_PROTECTION_RECORD))assert.ok(reasonForm(reason),id+' needs a reason starting "page read <date> in #<pr>: names no protection", "page read <date> in #<pr>: names only <type> (needs #323)" or "... not readable signed out (#<tracker>)", or "never read for protections"');
});
test('the form check rejects free-form and undated reasons and accepts the three forms',()=>{
 assert.equal(reasonForm('no protection rule recorded yet for this card; not covered by the #729 pass (listed 2026-12-02)'),undefined);
 assert.equal(reasonForm('page read in #734: names no protection'),undefined);
 assert.equal(reasonForm('page read 2026-12-02: names no protection'),undefined);
 assert.equal(reasonForm('never read for protections (listed 2026-12-02)'),undefined);
 assert.equal(reasonForm('page read 2026-12-02 in #734: names no protection'),'none');
 assert.equal(reasonForm('page read 2026-11-16 in #354: names only cell phone protection (needs #323)'),'only');
 assert.equal(reasonForm('page read 2026-11-16 in #329: not readable signed out (#316)'),'only');
 assert.equal(reasonForm('never read for protections'),'never');
});
