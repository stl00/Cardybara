// #942: with no saved language, the first launch follows the browser's language list; a saved choice always wins.
import test from 'node:test';
import assert from 'node:assert/strict';
import {detectLanguage, initialLanguage} from '../src/i18n-core.js';

test('the browser language list maps to a shipped language', () => {
  for (const [list, want] of [
    [['en-GB'], 'en-US'], [['en'], 'en-US'],
    [['zh-HK'], 'zh-TW'], [['zh-TW'], 'zh-TW'], [['zh-MO'], 'zh-TW'], [['zh-Hant-TW'], 'zh-TW'], [['zh-Hant'], 'zh-TW'],
    [['zh'], 'zh-CN'], [['zh-CN'], 'zh-CN'], [['zh-Hans-CN'], 'zh-CN'], [['zh-SG'], 'zh-CN'],
    [['fr-FR', 'en-US'], 'en-US'], [['fr-FR'], 'zh-CN'], [[], 'zh-CN'], [undefined, 'zh-CN'],
    [['fr-FR', 'zh-HK', 'en'], 'zh-TW'],
  ]) assert.equal(detectLanguage(list), want, JSON.stringify(list));
});

test('a saved language wins over detection; an unknown saved value is ignored', () => {
  assert.equal(initialLanguage('zh-CN', ['en-US']), 'zh-CN');
  assert.equal(initialLanguage('en-US', ['zh-TW']), 'en-US');
  assert.equal(initialLanguage(null, ['en-US']), 'en-US');
  assert.equal(initialLanguage('xx', ['zh-HK']), 'zh-TW');
});
