// When the wallet offers the sanitized structure report (#1307). Same rule as the extension popup (needsReport: a partial or
// failed read, or a card missing a field), plus: after a finished read (status `updated`) for a bank whose providers.js
// evidence is not backed by a real account (evidenceLevel(bank).live === false, src/bankEvidence.js). A complete read of such a
// bank can still hide wording nobody has seen on a real page (for example Citi's no-payment or AutoPay line), and the tester
// could not otherwise bring it back from the everyday browser. No bank name decides it.
import {needsReport} from '../extension-next/problem-report.js';
import {evidenceLevel} from './bankEvidence.js';

const finishedUnverified=(bank,job,providers)=>job?.status==='updated'&&!(providers?evidenceLevel(bank,providers):evidenceLevel(bank)).live;

// Returns null (no report), 'problem' (the read needs a report) or 'unverified' (complete read, bank not verified live).
// `items`: the bank's assistant records (problem-report.js bankItems), where most bill fields are kept.
export function reportOffer(bank,job,records,providers,items=[]){
 if(needsReport(job,records,items))return 'problem';
 return finishedUnverified(bank,job,providers)?'unverified':null;
}
// The short hint beside the button: a finished read of a bank not verified on a real account, whether or not a card
// also misses a field (a connector may hand the wallet no legacy readings at all, so the two can coincide).
export const unverifiedHint=(bank,job,providers)=>finishedUnverified(bank,job,providers);
