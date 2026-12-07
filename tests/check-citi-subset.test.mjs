// `npm run check:citi` is the Citi US slice of the node tests for the dev loop, like check:chase (stl00/Cardybara#868).
// These tests fail when a Citi test file is added but left out of it, or when it picks up a Chrome suite.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';

const scripts = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).scripts;
const testFiles = readdirSync(new URL('.', import.meta.url)).filter(name => name.endsWith('.test.mjs'));

function listed(script) {
  const match = /^node --test ((?:tests\/[\w.-]+\.test\.mjs ?)+)$/.exec(script ?? '');
  assert.ok(match, `check:citi is a single node --test over named files: ${script}`);
  return match[1].trim().split(' ').map(path => path.slice('tests/'.length));
}

test('check:citi runs every citi-* and e2e-citi* test file', () => {
  const files = listed(scripts['check:citi']);
  const citi = testFiles.filter(name => /^(?:citi-|e2e-citi)/.test(name));
  assert.ok(citi.length >= 5, 'the Citi test files are found');
  for (const name of citi) assert.ok(files.includes(name), `${name} is missing from check:citi`);
});

test('check:citi keeps the shared bank tests check:chase runs', () => {
  const files = listed(scripts['check:citi']);
  for (const name of ['bank-fixtures.test.mjs', 'card-navigation.test.mjs', 'refresh.test.mjs']) {
    assert.ok(files.includes(name), `${name} is missing from check:citi`);
  }
});

test('check:citi names only existing files and no Chrome suite', () => {
  const files = listed(scripts['check:citi']);
  const chrome = [scripts['test:collector-chrome'], scripts['test:web']].join(' ');
  for (const name of files) {
    assert.ok(testFiles.includes(name), `${name} does not exist`);
    assert.ok(!chrome.includes(`tests/${name}`), `${name} needs Chrome`);
  }
  assert.equal(new Set(files).size, files.length, 'no file twice');
});
