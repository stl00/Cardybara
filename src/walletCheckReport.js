// The one line the wallet check may send (stl00/Cardybara#1618, owner 2026-12-29). Content-free: the product version, whether the
// check finished, and a count per rule code. No card, issuer, name, digits, amount, bill date, account id or device id.
// Pure, no imports: the PWA builds the body here and the gateway holds it to the same allow-list (checkProblems; an
// unknown key refuses it). A rule added here needs the gateway deployed before the web build that sends it.
export const CHECK_PATH='/v1/wallet-check';
export const CHECK_KEYS=['version','finished','counts'];
// The rules, in the order of docs/WALLET_CHECK.md.
export const RULES=['duplicate_card','row_count_changed','bill_mixed','plaid_unplaced','partial_unnamed','handled_returned','bad_value'];
// A count above this is sent as this: enough to see the size of a problem.
export const MAX_COUNT=99;
export const MAX_CHECK_BYTES=512;
export const VERSION=/^\d{1,5}\.\d{1,5}\.\d{1,7}$/;

/** Reasons a body breaks the allow-list; empty when it may be sent (PWA) or counted (gateway). Never quotes a value. */
export function checkProblems(body){
 if(!body||typeof body!=='object'||Array.isArray(body))return ['not_an_object'];
 const problems=[];
 if(Object.keys(body).some(k=>!CHECK_KEYS.includes(k)))problems.push('unknown_key');
 if(typeof body.version!=='string'||!VERSION.test(body.version))problems.push('version');
 if(typeof body.finished!=='boolean')problems.push('finished');
 const c=body.counts;
 if(!c||typeof c!=='object'||Array.isArray(c))return [...problems,'counts'];
 const codes=Object.keys(c);
 if(codes.some(k=>!RULES.includes(k)))problems.push('unknown_rule');
 if(codes.some(k=>!Number.isInteger(c[k])||c[k]<0||c[k]>MAX_COUNT))problems.push('count');
 // An unfinished check has no result, and a finished one has some.
 if(body.finished===!codes.length)problems.push('counts');
 return problems;
}

/** The body for one check, or null when it would not pass the allow-list. `counts` null: the check did not finish. */
export function checkReport(version,counts){
 const body={version,finished:!!counts,counts:counts?Object.fromEntries(RULES.map(r=>[r,Math.min(MAX_COUNT,counts[r])])):{}};
 return checkProblems(body).length?null:body;
}

/** The blob of counts in a data point: `duplicate_card=1,bad_value=0`. Fixed words and whole numbers only. */
export const countsText=counts=>RULES.filter(r=>r in counts).map(r=>r+'='+counts[r]).join(',');
export function countsOf(text){
 const out={};
 for(const part of String(text||'').split(',')){const [code,n]=part.split('=');if(RULES.includes(code)&&/^\d{1,2}$/.test(n||'')&&Number(n)<=MAX_COUNT)out[code]=Number(n);}
 return out;
}
