// stl00/Cardybara#1376: a rule in rules.json is worth nothing if the app never resolves it. These checks go through the
// functions the wallet uses. Synthetic cards only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {knowledgeManifest,benefitProfileView} from '../src/knowledge.js';
import {creditTasks} from '../src/personalBenefits.js';
const rules=JSON.parse(readFileSync(new URL('../src/data/knowledge/rules.json',import.meta.url),'utf8'));
test('no revision is newer than the snapshot date, or the app would ignore it',()=>{
 assert.deepEqual(rules.filter(r=>r.evidence.checkedAt>knowledgeManifest.asOf).map(r=>r.revisionId),[],'move manifest.asOf (and snapshotId) in the same change');
});
test('every published benefit rule reaches the profile of its product',()=>{
 const superseded=new Set(rules.map(r=>r.supersedes)),profiles=new Map(benefitProfileView().map(p=>[p.productId,new Set(p.benefits.map(b=>b.knowledgeRuleId))]));
 const missing=rules.filter(r=>r.kind==='benefit'&&r.status==='published'&&!superseded.has(r.revisionId)).flatMap(r=>r.productIds.filter(p=>!profiles.get(p)?.has(r.id)).map(p=>p+' '+r.id));
 assert.deepEqual(missing,[],'add the product to manifest.profileProductIds and profileMetadata');
});
for(const [productId,name] of [['amex-hk-hk-the-platinum-card','The Platinum Card'],['amex-hk-hk-american-express-peninsula-platinum-card','American Express Peninsula Platinum Card']]){
 test(name+' (HK): dining credits are half-year tasks, with the 2027 terms from January 4',()=>{
  const card={id:'synthetic',productId,bank:'Amex HK',region:'HK',name,currency:'HKD'};
  const dining=day=>creditTasks([card],day).filter(t=>t.ruleId.includes('.dining-credit-'));
  const now=dining('2026-12-22');assert.equal(now.length,2);
  for(const t of now){assert.equal(t.limit,500);assert.equal(t.currency,'HKD');assert.equal(t.period.end,'2026-12-31');assert.equal(t.unlock,'enrollment');assert.equal(t.requiresEnrollment,true);}
  // Japan is prepaid only: paying at the restaurant there earns nothing, so the abroad rules must say so.
  for(const t of [...now,...dining('2027-01-04')])assert.equal(/Pocket Concierge/.test(t.condition)&&/Pocket Concierge/.test(t.original.howToUse.join(' ')),!t.ruleId.includes('-local'),t.ruleId);
  assert.equal(dining('2027-01-03').length,0,'the 2027 benefit has not started');
  const next=dining('2027-01-04');assert.equal(next.length,2);
  for(const t of next){assert.ok(t.ruleId.endsWith('-2027'));assert.equal(t.limit,500);assert.equal(t.period.end,'2027-06-30');}
  if(productId==='amex-hk-hk-the-platinum-card')assert.equal(creditTasks([card],'2026-12-22').filter(t=>t.ruleId.includes('.vacation-')).reduce((n,t)=>n+t.limit,0),4500,'the three vacation credits are tasks too (#1247)');
  else assert.ok(creditTasks([card],'2026-12-22').some(t=>t.ruleId.includes('vacation')&&t.limit===4500),'the vacation credit is a task too');
 });
}
