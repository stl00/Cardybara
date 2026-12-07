// #966: every number field in src/ must tell phones which keyboard to open. Ant Design's InputNumber renders no inputmode,
// so src/ uses the NumberInput wrapper (numeric for precision 0, decimal otherwise) and never antd's InputNumber directly.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const src = resolve(fileURLToPath(new URL('../src', import.meta.url)));
const files = readdirSync(src, {recursive: true}).filter(f => /\.jsx?$/.test(f)).map(f => [f, readFileSync(join(src, f), 'utf8')]);

test('no file in src/ uses antd InputNumber directly (use NumberInput)', () => {
  const bad = files.filter(([f, s]) => f !== 'NumberInput.jsx' && /\bInputNumber\b/.test(s)).map(([f]) => f);
  assert.deepEqual(bad, [], 'import NumberInput from ./NumberInput.jsx instead of InputNumber from antd');
});

test('NumberInput defaults: numeric for whole numbers, decimal otherwise, explicit override wins', () => {
  const s = files.find(([f]) => f === 'NumberInput.jsx')[1];
  assert.match(s, /precision === 0 \? 'numeric' : 'decimal'/);
  assert.match(s, /inputMode \|\| /);
});

test('the card-editor tail input is numeric', () => {
  const s = files.find(([f]) => f === 'CardEditor.jsx')[1];
  assert.match(s, /name="tail"[\s\S]*?<Input inputMode="numeric"/);
});
