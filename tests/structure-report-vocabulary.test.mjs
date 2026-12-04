import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {redactStructureText} from '../extension-next/structure-report.js';

// #789: the redacted structure report from a real Citi run must keep the generic billing words, so the
// no-payment and autopay wording can become a synthetic fixture. Names and digits stay masked.

const citi=['citi-card-details','citi-holdout','citi-no-payment'].map(id=>JSON.parse(fs.readFileSync(new URL(`./fixtures/banks/${id}.json`,import.meta.url),'utf8')));
const digitsMasked=line=>line.replace(/\p{N}/gu,'#');

test('every English no-payment wording the wallet accepts passes through unchanged',()=>{
 const wordings=['No payment required','No payment is required','No payment due','No payment is due','Payment not required at this time',"You don't have a payment due right now",'You don’t have a payment due right now','You do not have a payment due right now'];
 for(const w of wordings)for(const end of ['','.','!'])assert.equal(redactStructureText(w+end),w+end);
});

test('autopay wording passes through unchanged',()=>{
 for(const w of ['AutoPay is on','AutoPay is off','Set up AutoPay','Enrolled in AutoPay','AutoPay scheduled'])assert.equal(redactStructureText(w),w);
});

test('month names and abbreviations survive; digits do not',()=>{
 assert.equal(redactStructureText('Statement closing Nov 25, 2030'),'Statement closing Nov ##, ####');
 for(const m of ['January','Feb','March','Apr','May','June','Jul','August','Sep','Sept','October','Nov','December'])assert.equal(redactStructureText(`Payment due on ${m} 7, 2031`),`Payment due on ${m} #, ####`);
});

test('every label line of the Citi fixtures passes unchanged except digits',()=>{
 for(const f of citi){
  const [,...labels]=f.text.split('\n');
  for(const line of labels)assert.equal(redactStructureText(line),digitsMasked(line),`${f.id}: ${line}`);
 }
});

test('the Citi card-name lines still lose their invented names and digits',()=>{
 const expected={
  'citi-card-details':'[word] [word] Card - ####',
  'citi-holdout':'[word] [word] [word] Card - #####',
  'citi-no-payment':'[word] Card ending in ####',
 };
 for(const f of citi){
  const out=redactStructureText(f.text.split('\n')[0]);
  assert.equal(out,expected[f.id],f.id);
  assert.ok(!/\p{N}/u.test(out),f.id);
  for(const name of ['Wallaby','Traveler','Okapi','Authorized','User','Dingo'])assert.ok(!out.includes(name),`${f.id} leaks ${name}`);
 }
});

test('the identifier mode keeps month words but still masks names',()=>{
 assert.equal(redactStructureText('statementClosingNov',true),'statementClosingNov');
 assert.equal(redactStructureText('wallabyCard',true),'#');
});
