// Guard for stl00/Cardybara#730 (part of #81): an active US product with published rules needs a published
// protection rule, or an entry in NO_PROTECTION_RECORD with a dated reason. Mirrors the NO_STATED_CYCLE guard
// in knowledge-credit-period.test.mjs. Remove an entry as soon as its card gains a protection rule.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const all=JSON.parse(readFileSync(new URL('../src/data/knowledge/rules.json',import.meta.url),'utf8'));
const latest=new Map();for(const r of all)if(!latest.has(r.id)||latest.get(r.id).revision<r.revision)latest.set(r.id,r);
const rules=[...latest.values()];
const NO_PROTECTION_RECORD={
 'amex-us-us-corporate-card':"Amex US page not readable signed out, no protection text recorded (checked 2026-12-02 against the #326 and #447 trackers)",
 'chase-us-united-quest':"no protection rule recorded yet for this Chase card; not covered by the #317 table (listed 2026-12-02)",
 'chase-us-ihg-premier':"no protection rule recorded yet for this Chase card; not covered by the #317 table (listed 2026-12-02)",
 'boa-us-atmos-rewards-summit-visa-infinite':"no protection rule recorded yet for this Bank of America card; not covered by the #729 pass (listed 2026-12-02)",
 'boa-us-customized-cash-rewards-visa-signature':"no protection rule recorded yet for this Bank of America card; not covered by the #729 pass (listed 2026-12-02)",
 'amex-us-us-business-gold-card':"Amex US page not readable signed out, no protection text recorded (checked 2026-12-02 against the #326 and #447 trackers)",
 'amex-us-us-blue-business-plus-credit-card':"Amex US page not readable signed out, no protection text recorded (checked 2026-12-02 against the #326 and #447 trackers)",
 'citi-us-citi-aadvantage-platinum-select-card':"no protection rule recorded yet for this Citi card; not covered by the #354 or #728 passes (listed 2026-12-02)",
 'capital-one-us-venture-x-rewards-credit-card':"no protection rule recorded yet for this Capital One card; not covered by the #354 or #728 passes (listed 2026-12-02)",
 'amex-us-us-hilton-honors-business-card':"Amex US page not readable signed out, no protection text recorded (checked 2026-12-02 against the #326 and #447 trackers)",
 'amex-us-us-delta-skymiles-platinum-business-card':"Amex US page not readable signed out, no protection text recorded (checked 2026-12-02 against the #326 and #447 trackers)",
 'amex-us-us-delta-skymiles-gold-business-card':"Amex US page not readable signed out, no protection text recorded (checked 2026-12-02 against the #326 and #447 trackers)",
 'chase-us-united-explorer-card':"no protection rule recorded yet for this Chase card; not covered by the #317 table (listed 2026-12-02)",
 'chase-us-ihg-one-rewards-premier-select-credit-card':"no protection rule recorded yet for this Chase card; not covered by the #317 table (listed 2026-12-02)",
 'chase-us-ihg-one-rewards-business-credit-card':"no protection rule recorded yet for this Chase card; not covered by the #317 table (listed 2026-12-02)",
 'discover-us-discover-it-cash-back-credit-card':"no protection rule recorded yet for this Discover card; not covered by the #729 pass (listed 2026-12-02)",
 'us-bank-us-cash-plus-visa-signature-card':"no protection rule recorded yet for this U.S. Bank card; not covered by the #729 pass (listed 2026-12-02)",
 'us-bank-us-altitude-go-visa-signature-card':"no protection rule recorded yet for this U.S. Bank card; not covered by the #729 pass (listed 2026-12-02)",
 'citi-us-citi-custom-cash-card':"no protection rule recorded yet for this Citi card; not covered by the #354 or #728 passes (listed 2026-12-02)",
 'chase-us-prime-visa':"no protection rule recorded yet for this Chase card; not covered by the #317 table (listed 2026-12-02)",
 'chase-us-amazon-visa':"no protection rule recorded yet for this Chase card; not covered by the #317 table (listed 2026-12-02)",
 'amex-us-us-blue-business-cash-card':"Amex US page not readable signed out, no protection text recorded (checked 2026-12-02 against the #326 and #447 trackers)",
 'amex-us-us-marriott-bonvoy-business-card':"Amex US page not readable signed out, no protection text recorded (checked 2026-12-02 against the #326 and #447 trackers)",
 'amex-us-us-delta-skymiles-reserve-business-card':"Amex US page not readable signed out, no protection text recorded (checked 2026-12-02 against the #326 and #447 trackers)",
 'amex-us-us-business-green-rewards-card':"Amex US page not readable signed out, no protection text recorded (checked 2026-12-02 against the #326 and #447 trackers)",
 'amex-us-us-graphite-business-cash-unlimited-card':"Amex US page not readable signed out, no protection text recorded (checked 2026-12-02 against the #326 and #447 trackers)",
 'chase-us-iberia-visa-signature-credit-card':"no protection rule recorded yet for this Chase card; not covered by the #317 table (listed 2026-12-02)",
 'chase-us-disney-inspire-visa-card':"no protection rule recorded yet for this Chase card; not covered by the #317 table (listed 2026-12-02)",
 'boa-us-bank-of-america-unlimited-cash-rewards':"no protection rule recorded yet for this Bank of America card; not covered by the #729 pass (listed 2026-12-02)",
 'boa-us-atmos-rewards-ascent-visa-signature':"no protection rule recorded yet for this Bank of America card; not covered by the #729 pass (listed 2026-12-02)",
 'citi-us-citi-strata-card':"no protection rule recorded yet for this Citi card; not covered by the #354 or #728 passes (listed 2026-12-02)",
 'citi-us-aadvantage-mileup-card':"no protection rule recorded yet for this Citi card; not covered by the #354 or #728 passes (listed 2026-12-02)",
 'citi-us-citi-simplicity-card':"no protection rule recorded yet for this Citi card; not covered by the #354 or #728 passes (listed 2026-12-02)",
 'citi-us-citi-diamond-preferred-card':"no protection rule recorded yet for this Citi card; not covered by the #354 or #728 passes (listed 2026-12-02)",
 'citi-us-citi-aadvantage-business-card':"no protection rule recorded yet for this Citi card; not covered by the #354 or #728 passes (listed 2026-12-02)",
 'boa-us-bank-of-america-travel-rewards-credit-card':"no protection rule recorded yet for this Bank of America card; not covered by the #729 pass (listed 2026-12-02)",
 'boa-us-bankamericard-credit-card':"no protection rule recorded yet for this Bank of America card; not covered by the #729 pass (listed 2026-12-02)",
 'boa-us-air-france-klm-visa-signature-credit-card':"no protection rule recorded yet for this Bank of America card; not covered by the #729 pass (listed 2026-12-02)",
 'capital-one-us-ventureone-rewards-credit-card':"no protection rule recorded yet for this Capital One card; not covered by the #354 or #728 passes (listed 2026-12-02)",
 'discover-us-discover-it-miles-credit-card':"no protection rule recorded yet for this Discover card; not covered by the #729 pass (listed 2026-12-02)",
 'discover-us-discover-it-chrome-gas-restaurants-credit-card':"no protection rule recorded yet for this Discover card; not covered by the #729 pass (listed 2026-12-02)",
 'discover-us-discover-it-balance-transfer-credit-card':"no protection rule recorded yet for this Discover card; not covered by the #729 pass (listed 2026-12-02)",
 'us-bank-us-smartly-visa-signature-card':"no protection rule recorded yet for this U.S. Bank card; not covered by the #729 pass (listed 2026-12-02)",
 'us-bank-us-triple-cash-rewards-visa-business-card':"no protection rule recorded yet for this U.S. Bank card; not covered by the #729 pass (listed 2026-12-02)",
 'capital-one-us-platinum-credit-card':"no protection rule recorded yet for this Capital One card; not covered by the #354 or #728 passes (listed 2026-12-02)",
 'us-bank-us-business-essentials-visa-card':"no protection rule recorded yet for this U.S. Bank card; not covered by the #729 pass (listed 2026-12-02)",
 'us-bank-us-business-essentials-plus-visa-signature-card':"no protection rule recorded yet for this U.S. Bank card; not covered by the #729 pass (listed 2026-12-02)",
 'capital-one-us-quicksilverone-rewards-credit-card':"no protection rule recorded yet for this Capital One card; not covered by the #354 or #728 passes (listed 2026-12-02)",
 'capital-one-us-quicksilver-rewards-for-good-credit':"no protection rule recorded yet for this Capital One card; not covered by the #354 or #728 passes (listed 2026-12-02)",
 'capital-one-us-ventureone-rewards-for-good-credit':"no protection rule recorded yet for this Capital One card; not covered by the #354 or #728 passes (listed 2026-12-02)",
 'capital-one-us-savor-rewards-for-good-credit':"no protection rule recorded yet for this Capital One card; not covered by the #354 or #728 passes (listed 2026-12-02)",
 'chase-us-slate-credit-card':"no protection rule recorded yet for this Chase card; not covered by the #317 table (listed 2026-12-02)",
 'chase-us-slate-edge-credit-card':"no protection rule recorded yet for this Chase card; not covered by the #317 table (listed 2026-12-02)",
 'chase-us-doordash-rewards-mastercard':"no protection rule recorded yet for this Chase card; not covered by the #317 table (listed 2026-12-02)",
 'chase-us-instacart-mastercard':"no protection rule recorded yet for this Chase card; not covered by the #317 table (listed 2026-12-02)",
 'amex-us-us-green-card':"Amex US page not readable signed out, no protection text recorded (checked 2026-12-02 against the #326 and #447 trackers)",
 'wells-fargo-us-one-key-card':"no protection rule recorded yet for this Wells Fargo card; not covered by the #358 pass (listed 2026-12-02)",
 'wells-fargo-us-choice-privileges-mastercard':"no protection rule recorded yet for this Wells Fargo card; not covered by the #358 pass (listed 2026-12-02)",
 'wells-fargo-us-choice-privileges-select-mastercard':"no protection rule recorded yet for this Wells Fargo card; not covered by the #358 pass (listed 2026-12-02)",
 'boa-us-royal-one-visa-signature':"no protection rule recorded yet for this Bank of America card; not covered by the #729 pass (listed 2026-12-02)",
 'boa-us-royal-one-plus-visa-signature':"no protection rule recorded yet for this Bank of America card; not covered by the #729 pass (listed 2026-12-02)",
 'boa-us-susan-g-komen-customized-cash-rewards-credit-card':"no protection rule recorded yet for this Bank of America card; not covered by the #729 pass (listed 2026-12-02)",
 'boa-us-norwegian-cruise-line-world-mastercard':"no protection rule recorded yet for this Bank of America card; not covered by the #729 pass (listed 2026-12-02)",
 'citi-us-at-t-points-plus-card-from-citi':"no protection rule recorded yet for this Citi card; not covered by the #354 or #728 passes (listed 2026-12-02)",
 'capital-one-us-savor-rewards-for-students':"no protection rule recorded yet for this Capital One card; not covered by the #354 or #728 passes (listed 2026-12-02)",
 'capital-one-us-quicksilver-rewards-for-students':"no protection rule recorded yet for this Capital One card; not covered by the #354 or #728 passes (listed 2026-12-02)",
 'capital-one-us-quicksilver-secured-rewards-credit-card':"no protection rule recorded yet for this Capital One card; not covered by the #354 or #728 passes (listed 2026-12-02)",
 'capital-one-us-platinum-secured-credit-card':"no protection rule recorded yet for this Capital One card; not covered by the #354 or #728 passes (listed 2026-12-02)",
 'capital-one-us-t-mobile-visa-card':"no protection rule recorded yet for this Capital One card; not covered by the #354 or #728 passes (listed 2026-12-02)",
 'capital-one-us-rei-co-op-mastercard':"no protection rule recorded yet for this Capital One card; not covered by the #354 or #728 passes (listed 2026-12-02)",
 'capital-one-us-bj-s-one-mastercard':"no protection rule recorded yet for this Capital One card; not covered by the #354 or #728 passes (listed 2026-12-02)",
 'capital-one-us-bj-s-one-plus-mastercard':"no protection rule recorded yet for this Capital One card; not covered by the #354 or #728 passes (listed 2026-12-02)",
 'capital-one-us-kohl-s-rewards-visa-card':"no protection rule recorded yet for this Capital One card; not covered by the #354 or #728 passes (listed 2026-12-02)",
 'capital-one-us-pottery-barn-key-rewards-visa-card':"no protection rule recorded yet for this Capital One card; not covered by the #354 or #728 passes (listed 2026-12-02)",
 'capital-one-us-williams-sonoma-key-rewards-visa-card':"no protection rule recorded yet for this Capital One card; not covered by the #354 or #728 passes (listed 2026-12-02)",
 'capital-one-us-west-elm-key-rewards-visa-card':"no protection rule recorded yet for this Capital One card; not covered by the #354 or #728 passes (listed 2026-12-02)",
 'capital-one-us-key-rewards-visa-card':"no protection rule recorded yet for this Capital One card; not covered by the #354 or #728 passes (listed 2026-12-02)",
 'capital-one-us-cabela-s-club-card':"no protection rule recorded yet for this Capital One card; not covered by the #354 or #728 passes (listed 2026-12-02)",
 'capital-one-us-bass-pro-shops-club-card':"no protection rule recorded yet for this Capital One card; not covered by the #354 or #728 passes (listed 2026-12-02)",
 'capital-one-us-bass-pro-shops-and-cabela-s-club-business-card':"no protection rule recorded yet for this Capital One card; not covered by the #354 or #728 passes (listed 2026-12-02)",
 'barclays-us-holland-america-line-rewards-visa-card':"no protection rule recorded yet; the #743 read of the Barclays application page took fees and earning only, protection terms not checked (listed 2026-12-03)",
 'barclays-us-princess-cruises-rewards-visa-card':"no protection rule recorded yet; the #743 read of the Barclays application page took fees and earning only, protection terms not checked (listed 2026-12-03)",
 'barclays-us-priceline-vip-rewards-visa-card':"no protection rule recorded yet; the #743 read of the Barclays application page took fees and earning only, protection terms not checked (listed 2026-12-03)",
 'barclays-us-jetblue-card':"no protection rule recorded yet for this Barclays card; the #727 pass recorded none for it (listed 2026-12-02)",
 'barclays-us-jetblue-plus-card':"no protection rule recorded yet for this Barclays card; the #727 pass recorded none for it (listed 2026-12-02)",
 'barclays-us-jetblue-premier-card':"no protection rule recorded yet for this Barclays card; the #727 pass recorded none for it (listed 2026-12-02)",
 'barclays-us-jetblue-business-card':"no protection rule recorded yet for this Barclays card; the #727 pass recorded none for it (listed 2026-12-02)",
 'barclays-us-wyndham-rewards-earner-card':"no protection rule recorded yet for this Barclays card; the #727 pass recorded none for it (listed 2026-12-02)",
 'barclays-us-wyndham-rewards-earner-plus-card':"no protection rule recorded yet for this Barclays card; the #727 pass recorded none for it (listed 2026-12-02)",
 'barclays-us-wyndham-rewards-earner-premier-card':"no protection rule recorded yet for this Barclays card; the #727 pass recorded none for it (listed 2026-12-02)",
 'barclays-us-emirates-skywards-premium-world-elite-mastercard':"no protection rule recorded yet for this Barclays card; the #727 pass recorded none for it (listed 2026-12-02)",
 'barclays-us-emirates-skywards-rewards-world-elite-mastercard':"no protection rule recorded yet for this Barclays card; the #727 pass recorded none for it (listed 2026-12-02)",
 'barclays-us-miles-more-world-elite-mastercard':"no protection rule recorded yet for this Barclays card; the #727 pass recorded none for it (listed 2026-12-02)",
 'barclays-us-frontier-airlines-world-mastercard':"no protection rule recorded yet for this Barclays card; the #727 pass recorded none for it (listed 2026-12-02)",
 'barclays-us-breeze-easy-visa-credit-card':"no protection rule recorded yet for this Barclays card; the #727 pass recorded none for it (listed 2026-12-02)",
 'barclays-us-aarp-travel-rewards-mastercard':"no protection rule recorded yet for this Barclays card; the #727 pass recorded none for it (listed 2026-12-02)",
 'barclays-us-aarp-essential-rewards-mastercard':"no protection rule recorded yet for this Barclays card; the #727 pass recorded none for it (listed 2026-12-02)",
 'barclays-us-upromise-world-mastercard':"no protection rule recorded yet for this Barclays card; the #727 pass recorded none for it (listed 2026-12-02)",
 'barclays-us-gm-rewards-mastercard':"no protection rule recorded yet for this Barclays card; the #727 pass recorded none for it (listed 2026-12-02)",
 'barclays-us-gm-business-mastercard':"no protection rule recorded yet for this Barclays card; the #727 pass recorded none for it (listed 2026-12-02)",
 'barclays-us-carnival-rewards-mastercard':"no protection rule recorded yet for this Barclays card; the #727 pass recorded none for it (listed 2026-12-02)",
 'barclays-us-barnes-noble-mastercard':"no protection rule recorded yet for this Barclays card; the #727 pass recorded none for it (listed 2026-12-02)",
 'barclays-us-capital-vacations-world-mastercard':"no protection rule recorded yet for this Barclays card; the #727 pass recorded none for it (listed 2026-12-02)",
 'barclays-us-rci-elite-rewards-world-mastercard':"no protection rule recorded yet for this Barclays card; the #727 pass recorded none for it (listed 2026-12-02)",
 'barclays-us-gap-encore-mastercard':"no protection rule recorded yet for this Barclays card; the #727 pass recorded none for it (listed 2026-12-02)",
 'barclays-us-old-navy-encore-mastercard':"no protection rule recorded yet for this Barclays card; the #727 pass recorded none for it (listed 2026-12-02)",
 'barclays-us-banana-republic-encore-mastercard':"no protection rule recorded yet for this Barclays card; the #727 pass recorded none for it (listed 2026-12-02)",
 'barclays-us-athleta-encore-mastercard':"no protection rule recorded yet for this Barclays card; the #727 pass recorded none for it (listed 2026-12-02)",
 'barclays-us-xbox-mastercard':"no protection rule recorded yet for this Barclays card; the #727 pass recorded none for it (listed 2026-12-02)",
 'barclays-us-barclays-view-mastercard':"no protection rule recorded yet for this Barclays card; the #727 pass recorded none for it (listed 2026-12-02)",
};
// product id -> number of published protection rules, for products with any published US rule.
const protectionCounts=list=>{
 const m=new Map();
 for(const r of list)if(r.status==='published'&&r.market?.country==='US')for(const p of r.productIds||[])m.set(p,(m.get(p)||0)+(r.category==='protection'?1:0));
 return m;
};
const unexplained=(list,allow)=>[...protectionCounts(list)].filter(([p,n])=>!n&&!allow[p]).map(([p])=>p);
const stale=(list,allow)=>{const m=protectionCounts(list);return Object.keys(allow).filter(p=>m.get(p)!==0);};
test('every US product with rules has a protection record or a dated reason',()=>{
 assert.deepEqual(unexplained(rules,NO_PROTECTION_RECORD),[],'record a protection rule from the issuer page, or add the product to NO_PROTECTION_RECORD with a dated reason');
});
test('the allow-list only names products that still lack a protection rule, each with a dated reason',()=>{
 assert.deepEqual(stale(rules,NO_PROTECTION_RECORD),[],'these products now have a protection rule (or no rules): remove them from NO_PROTECTION_RECORD');
 for(const [id,reason] of Object.entries(NO_PROTECTION_RECORD))assert.match(reason,/20\d\d-\d\d-\d\d/,id+' needs a dated reason');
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
