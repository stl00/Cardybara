// #1614: a full run left behind on a server over SSH got a Chrome that draws no frame, and tests that need one failed.
import test from 'node:test';
import assert from 'node:assert/strict';
import {startFrames} from './helpers/mobile-chrome.mjs';

// A page whose frames start by themselves, after a screenshot, or never.
const fake = starts => {
  const calls = [];
  let running = starts === 'alone';
  return {calls,
    evaluate: async expression => { assert.match(expression, /requestAnimationFrame/); calls.push('frame?'); return running; },
    page: async method => { calls.push(method); if (starts === 'after a screenshot') running = true; }};
};

test('a Chrome that draws by itself is left alone', async () => {
  const p = fake('alone');
  await startFrames(p.evaluate, p.page);
  assert.deepEqual(p.calls, ['frame?']);
});

test('a Chrome that draws nothing gets one screenshot, and the frames are checked again', async () => {
  const p = fake('after a screenshot');
  await startFrames(p.evaluate, p.page);
  assert.deepEqual(p.calls, ['frame?', 'Page.captureScreenshot', 'frame?']);
});

test('a Chrome that still draws nothing stops the test with the reason', async () => {
  const p = fake('never');
  await assert.rejects(startFrames(p.evaluate, p.page), /renders no frames/);
});
