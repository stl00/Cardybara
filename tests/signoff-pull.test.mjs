// The Settings sign-off only shows after a deliberate pull past the end of the page.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DEAD_ZONE, revealFor} from '../src/signoffPull.js';

test('an ordinary fling that lands on the bottom reveals nothing', () => {
  assert.equal(revealFor(0, 80), 0);
  assert.equal(revealFor(DEAD_ZONE, 80), 0);
});

test('the pull is tight: it opens less per pixel the further it goes and never past full height', () => {
  const full = 80, steps = [60, 120, 240, 480, 960].map(raw => revealFor(raw, full));
  for (let i = 1; i < steps.length; i++) assert.ok(steps[i] > steps[i - 1]);
  assert.ok(steps[1] - steps[0] > steps[4] - steps[3]);
  assert.ok(steps[4] < full);
  assert.ok(revealFor(DEAD_ZONE + 40, full) < full / 2, 'a short pull shows less than half');
});
