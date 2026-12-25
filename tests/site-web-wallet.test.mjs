// The product site links the hosted web wallet for phone users (stl00/Cardybara#818).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {renderSiteHtml,APP_ORIGIN_PLACEHOLDER} from '../scripts/site-html.mjs';
import {APP_ORIGIN} from '../src/extensionSignIn.js';

const source=await readFile(new URL('../site/index.html',import.meta.url),'utf8');
const html=renderSiteHtml(source);
const beta=html.slice(html.indexOf('<section id="beta">'),html.indexOf('</section>',html.indexOf('<section id="beta">')));
const anchors=s=>[...s.matchAll(/<a\b([^>]*)>/g)].map(m=>({cls:(m[1].match(/class="([^"]*)"/)||[,''])[1].split(/\s+/),href:(m[1].match(/href="([^"]*)"/)||[,''])[1]}));
// What a reader of one language sees: drop elements carrying the other language's class.
const view=(s,hide)=>s.replace(new RegExp(`<(span|a)\\b[^>]*class="[^"]*\\b${hide}\\b[^"]*"[^>]*>[\\s\\S]*?</\\1>`,'g'),'');

test('the beta section links the web wallet origin exactly once per language',()=>{
  for(const[lang,hide]of[['zh','en'],['en','zh']]){
    const links=anchors(view(beta,hide)).filter(a=>a.href.startsWith(APP_ORIGIN));
    assert.equal(links.length,1,lang+' view should link the web wallet once');
    assert.equal(links[0].href,APP_ORIGIN+'/');
    assert.ok(links[0].cls.includes(lang)&&links[0].cls.includes('primary'),lang+' link is the primary button of that language');
  }
  assert.equal(anchors(html).filter(a=>a.href.startsWith(APP_ORIGIN)).length,2,'no other web wallet link on the page');
});

test('the web wallet origin is typed only in src/extensionSignIn.js',()=>{
  assert.ok(source.includes(APP_ORIGIN_PLACEHOLDER));
  assert.ok(!source.includes(APP_ORIGIN),'site/index.html must use the placeholder, not the literal origin');
  assert.ok(!html.includes(APP_ORIGIN_PLACEHOLDER));
  assert.equal(renderSiteHtml(source,{appOrigin:'https://example.test'}).includes('href="https://example.test/"'),true);
  assert.throws(()=>renderSiteHtml('<p>no link</p>'),/no longer links the web wallet/);
  assert.throws(()=>renderSiteHtml(source,{appOrigin:'https://evil.test/path'}),/bare https origin/);
});

test('the site no longer says it was tested on desktop Chrome only',()=>{
  assert.doesNotMatch(html,/Tested on desktop Chrome only|只在桌面版 Chrome 上测试过/i);
});

test('the beta section says which channel to pick in both languages and keeps the extension steps',()=>{
  assert.match(beta,/<span class="zh">[^<]*<b>怎么选：<\/b>[^<]*手机[^<]*网页版[^<]*扩展/);
  assert.match(beta,/<span class="en">[^<]*<b>Which to pick:<\/b>[^<]*phone[^<]*web wallet[^<]*extension/);
  assert.match(beta,/chrome:\/\/extensions/);
  assert.match(beta,/Plaid/);
  assert.match(beta,/添加到主屏幕/);
  assert.match(beta,/Add it to your Home Screen/);
  assert.doesNotMatch(beta,/invite code[^.]*(required|needed to join)/i);
});

// The "no analytics" claim names the read-health report exception (stl00/Cardybara#1150, PRIVACY.md "Read-health reports").
test('site and share templates name the read-health exception beside the no-analytics claim',async()=>{
  for(const[lang,hide,needle]of[['zh','en','读取健康报告'],['en','zh','read-health report']]){
    const v=view(source,hide);
    const i=v.indexOf(needle);
    assert.ok(i>=0,lang+' site line names the read-health report');
    const line=v.slice(Math.max(0,i-200),i+300);
    assert.match(line,lang==='zh'?/关闭/:/turn (it )?off/,lang+' says it can be switched off');
    assert.match(line,lang==='zh'?/不含卡号和金额/:/no card numbers or amounts/,lang+' says what is not sent');
  }
  assert.match(source,/This website itself uses no cookies, analytics or forms/);
  assert.match(source,/这个网站本身也不用 cookie、统计或表单/);
  for(const f of['carousel-4','square']){
    const t=await readFile(new URL(`../site/share/templates/${f}.html`,import.meta.url),'utf8');
    assert.match(t,/读取健康报告/,f+' names the exception');
    assert.match(t,/可关闭/,f+' says it can be switched off');
  }
});
