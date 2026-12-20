// #1303: the daily live set must keep at least three English, three Traditional Chinese and three Simplified Chinese
// questions, so a regression that only hits one language still shows up in the nightly run. No model, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {liveCases} from '../evals/fixtures.mjs';

const MIN_PER_LANGUAGE = 3;
// Characters that differ between the two scripts and are common in the questions; one hit on the Traditional side decides.
const TRADITIONAL = /[個們來這為說點會價錢賣買開關間門車東飛機場該還鐵國體實時學習產動從無與對變應麼麽幾條樣歲歷號報稅話請謝貨費證續額團數處據擇擬權濟爲]|[萬達積續別隻嗎發電網頭點裡裏飯專醫陽陰億優傷儲兒內兩準凱悅單擔灣獎鬥圖團圓壞壓婦寫將帶廳廢張強從復態戰擊據換擇敗斷無晝暫書楊檔營爺爾牆賬貝負貼貴貿資賓趙跡輛轉輕載輪農邊遠連選遞達違郵鄉針釣鑰長門閃閉開閒間閱闆關陣隊際隨險雖雙難雲電項順預領頻題顯風飛飲餘館馬驗驚體髮鬆鬱鱷鳥鹽麥黃點齊齡]/;
const SIMPLIFIED = /[个们来这为说点会价钱卖买开关间门车东飞机场该还铁国体实时学习产动从无与对变应么几条样岁历号报税话请谢货费证续额团数处据择权济万达积别只吗发电网头饭专医阳阴亿优伤储儿内两准凯悦单担湾奖斗图团圆坏压妇写将带厅废张强复态战击换败断昼书杨档营爷尔墙账贝负贴贵贸资宾赵迹辆转轻载轮农边远连选递违邮乡针钓钥长闪闭闲阅板阵队际随险虽双难云项顺预领频题显风饮余馆马验惊发松郁鸟盐麦黄齐龄]/;

// Language of a question from its text: no Chinese characters is English; Chinese with a Traditional-only character is
// Traditional; any other Chinese text is Simplified.
export function questionLanguage(text) {
  if (!/[㐀-鿿]/.test(text)) return 'en';
  if (TRADITIONAL.test(text) && !SIMPLIFIED.test(text)) return 'hant';
  if (TRADITIONAL.test(text) && SIMPLIFIED.test(text)) return 'mixed';
  return 'hans';
}

// Count the daily cases per language for a config and a case list. A case with set-up questions counts by its last question.
export function languageCounts(config, cases) {
  const byId = new Map(cases.map(c => [c.id, c]));
  const counts = {en: 0, hant: 0, hans: 0, mixed: 0};
  for (const id of config.cases) {
    const c = byId.get(id);
    assert.ok(c, `unknown live case ${id}`);
    counts[questionLanguage(c.question)]++;
  }
  return counts;
}

export function languageProblems(counts) {
  return ['en', 'hant', 'hans'].filter(l => counts[l] < MIN_PER_LANGUAGE).map(l => `${l}: ${counts[l]} of at least ${MIN_PER_LANGUAGE}`)
    .concat(counts.mixed ? [`mixed: ${counts.mixed} question(s) mix Simplified and Traditional characters`] : []);
}

test('questionLanguage tells English, Traditional and Simplified questions apart', () => {
  assert.equal(questionLanguage('Which card should I use for a 100 USD dinner in the US?'), 'en');
  assert.equal(questionLanguage('在美國超市買100美元，刷哪張卡？'), 'hant');
  assert.equal(questionLanguage('在美国超市买100美元，刷哪张卡？'), 'hans');
  assert.equal(questionLanguage('我有 50000 點 Ultimate Rewards，換現金返還和轉點哪個划算？'), 'hant');
  assert.equal(questionLanguage('我有 50000 点 Ultimate Rewards，换现金返还和转点哪个划算？'), 'hans');
  assert.equal(questionLanguage('我的 Sapphire Reserve 卡年度 credit 还剩多少？'), 'hans');
  assert.equal(questionLanguage('我的卡有哪些福利？只说我的卡，这个問題'), 'mixed');
});

test('the guard counts a config and reports each language below the minimum', () => {
  const cases = [
    {id: 'a', question: 'Which card?'}, {id: 'b', question: 'Which card for dinner?'}, {id: 'c', question: 'Which card for travel?'},
    {id: 'd', question: '用哪張卡？'}, {id: 'e', question: '刷哪張卡買東西？'}, {id: 'f', question: '這個月該用哪張卡？'},
    {id: 'g', question: '用哪张卡？'}, {id: 'h', question: '刷哪张卡买东西？'}, {id: 'i', question: '这个月该用哪张卡？'},
  ];
  const ids = (...x) => ({cases: x});
  assert.deepEqual(languageProblems(languageCounts(ids('a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'), cases)), []);
  assert.deepEqual(languageProblems(languageCounts(ids('a', 'b', 'd', 'e', 'f', 'g', 'h', 'i'), cases)), ['en: 2 of at least 3']);
  assert.deepEqual(languageProblems(languageCounts(ids('a', 'b', 'c', 'd', 'g', 'h', 'i'), cases)), ['hant: 1 of at least 3']);
  assert.equal(languageProblems(languageCounts(ids('a', 'b', 'c', 'd', 'e', 'f', 'g'), cases)).length, 1);
  assert.throws(() => languageCounts(ids('zzz'), cases), /unknown live case/);
});

test('the daily live set has at least three English, three Traditional and three Simplified questions', () => {
  const config = JSON.parse(readFileSync(new URL('../evals/live/config.json', import.meta.url), 'utf8'));
  assert.deepEqual(languageProblems(languageCounts(config, liveCases)), []);
});
