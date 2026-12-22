import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const doc=fs.readFileSync(new URL('../docs/OFFER-ADDS-RISK.md',import.meta.url),'utf8');

test('risk note cites both issuers with links and a dated check',()=>{
 assert.match(doc,/\*\*2026-12-18\*\*/);
 assert.ok(doc.includes('https://www.americanexpress.com/us/legal-disclosures/website-rules-and-regulations.html'));
 assert.ok(doc.includes('https://www.chase.com/digital/resources/terms-of-use'));
});

test('risk note keeps its never-do list and marks unknowns',()=>{
 for(const w of ['## Connector never-do list','CAPTCHA','`paused`','add_offer','**unknown**','#1226'])assert.ok(doc.includes(w),w);
});

test('risk note holds no card numbers or dollar amounts',()=>{
 assert.doesNotMatch(doc,/\$\d/);
 assert.doesNotMatch(doc,/\b\d{4}[ -]?\d{4}[ -]?\d{4}\b/);
});
