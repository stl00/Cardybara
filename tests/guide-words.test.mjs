// What the reading guide says for each engine status (#1596), without a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../extension-next/guide.js',import.meta.url),'utf8');
const c={};c.self=c;vm.createContext(c);vm.runInContext(source+'\n;self.words=CARDY_GUIDE_WORDS;self.view=cardyGuideView;self.language=cardyGuideLanguage;',c);
const LANGS=['zh-CN','zh-TW','en-US'],view=(o,lang='zh-CN')=>c.view({bank:'Amex US',...o},c.words[lang]);

test('every status the engine can end in or pass through lands in one of four states, in three languages',()=>{
 const expected={queued:'reading',opening:'reading',navigating:'reading',capturing:'reading',needs_login:'signin',needs_confirmation:'signin',updated:'done',partial:'done',no_data:'problem',ambiguous:'problem',load_error:'problem',timeout:'problem',navigation_changed:'problem',cancelled:'problem',interrupted:'problem',tab_closed:'problem'};
 for(const lang of LANGS){
  assert.deepEqual(Object.keys(c.words[lang]).sort(),Object.keys(c.words['zh-CN']).sort(),lang);
  for(const [status,state] of Object.entries(expected)){const v=view({status},lang);assert.equal(v.state,state,status);assert.ok(v.title&&v.hint&&!/[{}]|undefined/.test(v.title+v.hint),lang+' '+status);assert.notEqual(v.title,v.hint);}
  for(const ended of ['stopped','expired','lost'])assert.ok(view({status:'capturing',ended},lang).title);
 }
});
test('a password field on the page makes it the user\'s turn, and a card count shows only when it is known',()=>{
 assert.equal(view({status:'navigating',login:true}).title,'请在这里登录 Amex');
 assert.equal(view({status:'updated',login:true}).state,'done');
 assert.equal(view({status:'updated',received:5}).title,'读完啦，5 张卡已更新');assert.equal(view({status:'updated',received:0}).title,'读完啦');
 assert.match(view({status:'capturing',cards:5}).hint,/^共 5 张卡/);assert.doesNotMatch(view({status:'capturing',cards:0}).hint,/\d/);
});
test('the guide follows the popup\'s language, then the browser\'s',()=>{
 assert.equal(c.language('en-US',['zh-CN']),'en-US');assert.equal(c.language(null,['en-US','zh-HK']),'zh-TW');assert.equal(c.language('constructor',['fr']),'en-US');assert.equal(c.language(null,['zh-Hans-CN']),'zh-CN');
});
