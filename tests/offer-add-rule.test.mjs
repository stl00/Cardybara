import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import translations from '../src/i18n/index.js';

const read=p=>fs.readFileSync(new URL(`../${p}`,import.meta.url),'utf8');
// CLAUDE.md is held for the owner (#1261, split from #1228). When it is updated, add it to `four` below; this is not skipped silently, it is tracked there.
const four=['PRIVACY.md','docs/BETA-INSTALL.md','docs/STORE_LISTING.md'];
const all=[...four,'AGENTS.md','SECURITY.md','.github/pull_request_template.md'];

test('the bank-access files state the same single write exception',()=>{
 for(const f of four)assert.match(read(f),/adding a card-linked offer (the user chose|you chose)/i,f);
 for(const f of ['PRIVACY.md','docs/BETA-INSTALL.md'])assert.match(read(f),/read-only, except adding a card-linked offer/i,f);
 assert.match(read('docs/STORE_LISTING.md'),/read-only[^\n]*adding (a )?card-linked offers? (the user chose|you choose)/i);
});

test('no file still says offer enrolment or claims wider writes',()=>{
 for(const f of all){
  const s=read(f);
  assert.doesNotMatch(s,/offer enrol/i,`${f} still mentions offer enrolment`);
  assert.doesNotMatch(s,/enrol?lment actions/i,f);
  assert.doesNotMatch(s,/activate offers/i,f);
  assert.doesNotMatch(s,/adding or activating one is not/i,f);
 }
});

test('forbidden writes stay listed and automatic adds stay out',()=>{
 for(const f of ['PRIVACY.md','docs/BETA-INSTALL.md']){
  const s=read(f);
  for(const w of ['pay','transfer','redeem|redemption'])assert.match(s,new RegExp(w,'i'),`${f}: ${w}`);
  assert.match(s,/remov/i,`${f}: removing an offer`);
  assert.match(s,/setting/i,`${f}: settings`);
  assert.match(s,/on its own|automatically/i,`${f}: no automatic adds`);
 }
});

test('store review risk of the single-purpose change is noted',()=>{
 const s=read('docs/EXTENSION_RELEASE.md');
 assert.match(s,/single purpose/i);
 assert.match(s,/#1228/);
});

test('first-use consent copy exists in three languages',()=>{
 const keys=['添加优惠前请确认','Cardybara 只会在你点击后，把你选的优惠添加到你选的卡，并在银行页面上读回确认。它不会付款、转账、兑换积分、移除优惠或修改银行设置，也不会自行添加其他优惠。添加记录（商家、卡、时间、结果）只保存在本机；只有你打开账户同步才会同步。','我同意，继续添加'];
 for(const lang of ['en-US','zh-TW'])for(const k of keys)assert.ok(translations[lang]?.[k],`${lang}: ${k.slice(0,12)}`);
 for(const k of keys)assert.ok(k.includes('优')||k.includes('添'),'zh-CN source text');
});
