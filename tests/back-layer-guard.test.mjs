// #1257: every antd Drawer or Modal in src/ needs a back layer (useBackLayer / <BackLayer>), so Back on a phone closes it
// instead of leaving the page (#967). A new Drawer or Modal added without one fails here. Per file, the number of
// back layers must reach the number of Drawers and Modals; EXCEPTIONS lists the documented extra ones.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync, statSync} from 'node:fs';
import {join, relative} from 'node:path';

const SRC = new URL('../src/', import.meta.url).pathname;
// Files whose Drawers and Modals outnumber their back layers, and by how many.
export const EXCEPTIONS = {
  // The account panel is a bottom Drawer on a phone and a Modal on a desktop-width window: one layer covers the phone one.
  'AccountEntry.jsx': 1,
};
const walk = dir => readdirSync(dir).flatMap(name => {
  const p = join(dir, name);
  return statSync(p).isDirectory() ? walk(p) : /\.jsx$/.test(name) ? [p] : [];
});
// Comments are not rendered; remove them before counting.
const strip = src => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
export const count = source => {
  const code = strip(source);
  // Imperative confirms (#1290) count as surfaces and must go through confirmWithBack(modal, options).
  const surfaces = (code.match(/<(Drawer|Modal)[\s>/]/g) || []).length
    + (code.match(/\b[mM]odal\.(confirm|info|warning|error|success)\(/g) || []).length;
  const layers = (code.match(/\buseBackLayer\(/g) || []).length + (code.match(/<BackLayer[\s/>]/g) || []).length
    + (code.match(/\bconfirmWithBack\(/g) || []).length;
  return {surfaces, layers};
};

test('every Drawer and Modal in src/ has a back layer', () => {
  const missing = [];
  for (const file of walk(SRC)) {
    const name = relative(SRC, file), {surfaces, layers} = count(readFileSync(file, 'utf8'));
    if (surfaces > layers + (EXCEPTIONS[name] || 0)) missing.push(`${name}: ${surfaces} Drawer/Modal, ${layers} back layer(s)`);
  }
  assert.deepEqual(missing, [], 'add useBackLayer(open, close) or <BackLayer open onClose/> for each (src/backLayer.js), or list the file in EXCEPTIONS with the reason');
});

test('the guard fails on a Modal added without a back layer', () => {
  const ok = `useBackLayer(open,close);return <Modal open={open}/>;`;
  assert.ok(count(ok).surfaces <= count(ok).layers);
  const bad = `useBackLayer(open,close);return <><Modal open={open}/><Modal open={other}/></>;`;
  assert.ok(count(bad).surfaces > count(bad).layers);
  assert.deepEqual(count(`// <Modal open/>\n/* <Drawer/> */ const a=1;`), {surfaces: 0, layers: 0});
});

test('the guard fails on a raw modal.confirm without the helper', () => {
  const raw = `const go=()=>modal.confirm({title:'x'});`;
  assert.ok(count(raw).surfaces > count(raw).layers);
  const ok = `const go=()=>confirmWithBack(modal,{title:'x'});`;
  assert.ok(count(ok).surfaces <= count(ok).layers);
  assert.ok(count(`Modal.warning({});`).surfaces > 0);
});

test('exceptions name files that still exist and still need them', () => {
  for (const [name, extra] of Object.entries(EXCEPTIONS)) {
    const {surfaces, layers} = count(readFileSync(join(SRC, name), 'utf8'));
    assert.equal(surfaces - layers, extra, `${name} no longer needs this exception`);
  }
});
