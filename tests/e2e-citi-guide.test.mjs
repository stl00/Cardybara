// The Citi US E2E step checks the reading guide on both Citi hosts and stops a Citi reading from it
// (stl00/Cardybara#867). These tests cover the pieces that run without a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import vm from 'node:vm';
import {BROKEN_CITI,CITI_LOGIN_PHASES,findGuide,stubGuideOn} from '../scripts/e2e-extension.mjs';

const guideFile = new URL('../extension-next/guide.js', import.meta.url);
const node = (attrs, extra = {}) => ({attributes: attrs, children: [], ...extra});

test('the guide is found through its shadow root by its stop button and phase line', () => {
  const phase = node(['class', 'phase', 'data-phase', '']), stop = node(['data-stop', '']);
  const shadow = node([], {children: [node(['class', 'panel'], {children: [phase, node([], {children: [stop]})]})]});
  const root = node([], {children: [node(['id', 'cardybara-bank-guide'], {shadowRoots: [shadow]})]});
  assert.deepEqual(findGuide(root), {stop, phase});
  // An attribute value equal to the name does not count; only attribute names do.
  assert.equal(findGuide(node([], {children: [node(['title', 'data-stop'], {children: [phase]})]})), null);
  assert.equal(findGuide(node([], {children: [phase]})), null, 'no stop button');
  assert.equal(findGuide(node([], {children: [stop]})), null, 'no phase line');
});

test('the needs-login phases are the guide\'s own wording', async () => {
  const guide = await readFile(guideFile, 'utf8');
  const context = {}; context.self = context; vm.createContext(context);
  vm.runInContext(guide + '\n;self.phases=Object.values(CARDY_GUIDE_WORDS).map(t=>cardyGuideView({status:"needs_login",bank:"Citi US"},t).title);', context);
  assert.deepEqual([...context.phases], CITI_LOGIN_PHASES);
});

// Runs the packaged guide script in a bare context on the given host and returns its CardyGuide.
const load = (source, hostname) => {
  const context = {location: {hostname}};
  context.self = context;
  vm.runInNewContext(source, context);
  return context.CardyGuide;
};

test('the negative control stubs the guide on online.citi.com only, in the extracted copy', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cardybara-guide-'));
  try {
    const original = await readFile(guideFile, 'utf8');
    await writeFile(join(dir, 'guide.js'), original);
    await stubGuideOn(dir, 'online.citi.com');
    const stubbed = await readFile(join(dir, 'guide.js'), 'utf8');
    assert.ok(stubbed.endsWith(original), 'the guide itself is left as it was');
    assert.doesNotMatch(load(stubbed, 'online.citi.com').mount.toString(), /attachShadow/, 'no guide on online.citi.com');
    assert.match(load(stubbed, 'www.citi.com').mount.toString(), /attachShadow/, 'the guide still mounts on www.citi.com');
    assert.match(load(original, 'online.citi.com').mount.toString(), /attachShadow/, 'the shipped guide mounts on online.citi.com');
    await writeFile(join(dir, 'guide.js'), 'self.CardyGuide={mount(){}};');
    await assert.rejects(stubGuideOn(dir, 'online.citi.com'), /build marker/, 'a guide that changed its marker is not stubbed silently');
  } finally { await rm(dir, {recursive: true, force: true}); }
});

test('the Citi negative controls cover a missing online.citi.com guide and a guide stop that is never sent', () => {
  const [missing, broken] = BROKEN_CITI['no reading guide on online.citi.com'];
  assert.match('timed out waiting for the reading guide on online.citi.com', missing);
  assert.doesNotMatch('timed out waiting for the reading guide on www.citi.com', missing);
  assert.equal(typeof broken.mutate, 'function');
  const [never, stop] = BROKEN_CITI['a Citi guide stop that is never sent'];
  assert.match('timed out waiting for the Citi job to be cancelled from the guide', never);
  assert.equal(typeof stop.citiStopGuide, 'function');
});
