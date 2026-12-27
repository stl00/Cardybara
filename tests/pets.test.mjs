// The companion pets: older saved state keeps working, every pet speaks three languages and draws every mood, and only the
// capybara is the brand.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {PET_FOOD, PET_KINDS, feedPet, petWords, readPet, writePet} from '../src/pets.js';

const root = new URL('..', import.meta.url).pathname;
const file = path => readFileSync(root + path, 'utf8');

test('state saved before the companions is still a capybara with its cucumbers', () => {
  assert.deepEqual(readPet('{"hidden":true,"feeds":7,"pos":{"x":3,"y":90}}'), {hidden: true, kind: 'capybara', fed: {capybara: 7, otter: 0, axolotl: 0}, pos: {x: 3, y: 90}});
  for (const bad of [null, '', '{', 'null', '{"kind":"dog","fed":"x","feeds":-4,"pos":{"x":"a"}}']) assert.deepEqual(readPet(bad), {hidden: false, kind: 'capybara', fed: {capybara: 0, otter: 0, axolotl: 0}, pos: null}, String(bad));
});

test('the chosen pet and each pet\'s own count survive a save, and an older build still finds the cucumbers', () => {
  let fed = readPet('{"feeds":2}').fed;
  fed = feedPet(feedPet(fed, 'otter'), 'otter');
  const saved = writePet({hidden: false, kind: 'otter', fed, pos: null});
  assert.deepEqual(readPet(saved), {hidden: false, kind: 'otter', fed: {capybara: 2, otter: 2, axolotl: 0}, pos: null});
  assert.equal(JSON.parse(saved).feeds, 2);
  assert.equal(feedPet({capybara: 9999}, 'capybara').capybara, 9999);
});

test('every pet has the same words in three languages, and only the capybara eats cucumber', () => {
  const keys = Object.keys(petWords('zh-CN', 'capybara')).sort();
  for (const language of ['zh-CN', 'zh-TW', 'en-US']) for (const kind of PET_KINDS) {
    const words = petWords(language, kind);
    assert.deepEqual(Object.keys(words).sort(), keys);
    for (const [key, text] of Object.entries(words)) assert.ok(text, `${language} ${kind} ${key}`);
    assert.match(words.fed, /\{0\}/);
    assert.equal(/黄瓜|黃瓜|cucumber/i.test(words.feed), kind === 'capybara');
    assert.ok(PET_FOOD[kind]);
  }
  assert.equal(petWords('fr', 'otter').label, '海獭');
});

test('each pet draws a different picture for resting, happy, eating and asleep', async () => {
  const {outputFiles: [bundle]} = await build({stdin: {contents: `import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import P from './src/PetDrawing.jsx';export const draw=(kind,mood)=>renderToStaticMarkup(React.createElement(P,{kind,mood}));`, resolveDir: root, loader: 'jsx'}, bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic', logLevel: 'silent'});
  const module = {exports: {}};
  new Function('module', 'exports', 'require', bundle.text)(module, module.exports, createRequire(root + 'package.json'));
  const {draw} = module.exports, all = PET_KINDS.flatMap(kind => ['idle', 'happy', 'eating', 'sleep'].map(mood => draw(kind, mood)));
  assert.equal(new Set(all).size, 12);
  for (const kind of PET_KINDS) {
    assert.match(draw(kind, 'eating'), /capy-food/);
    assert.match(draw(kind, 'sleep'), /capy-zzz/);
    assert.equal(draw(kind, 'wander'), draw(kind, 'idle'));
  }
});

test('the logo and the assistant are always the capybara, and every SVG copy of the logo is the same drawing', () => {
  const logo = file('public/cardybara.svg'), mark = file('public/brand/zen.svg');
  assert.equal(file('site/assets/cardybara.svg'), logo);
  assert.equal(file('extension-next/icons/mark.svg'), logo);
  assert.equal(file('site/assets/zen.svg'), mark);
  for (const art of [logo, mark]) assert.match(art, /#D3AE7F/);
  for (const [path, art] of [['src/main.jsx', '/cardybara.svg'], ['src/InstallCoach.jsx', '/cardybara.svg'], ['src/PlaidSafariSheet.jsx', '/cardybara.svg'], ['src/NavIcon.jsx', '/brand/zen.svg'], ['src/ChatAdvisor.jsx', '/brand/zen.svg']]) {
    assert.ok(file(path).includes(`src="${art}"`), `${path} shows ${art}`);
    assert.doesNotMatch(file(path), /PetDrawing|pets\.js/, path);
  }
});
