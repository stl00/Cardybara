// scripts/run-tests.mjs repeats the failing tests at the end of the run, so the tail of a long
// log (all the acceptance watcher keeps) still names what failed (#794).
import test from 'node:test';
import assert from 'node:assert/strict';
import {failingTests, failureSummary} from '../scripts/run-tests.mjs';

const base = '/repo/';
const tap = `TAP version 13
# Subtest: passes
ok 1 - passes
  ---
  duration_ms: 0.4
  type: 'test'
  ...
# Subtest: outer
    # Subtest: inner fails
    not ok 1 - inner fails
      ---
      duration_ms: 0.7
      type: 'test'
      location: '/repo/tests/a.test.mjs:3:38'
      failureType: 'testCodeFailure'
      error: |-
        Expected values to be strictly equal:

        1 !== 2
      ...
    1..1
not ok 2 - outer
  ---
  duration_ms: 1.1
  type: 'test'
  location: '/repo/tests/a.test.mjs:3:1'
  failureType: 'subtestsFailed'
  ...
# Subtest: top fails
not ok 3 - top fails
  ---
  duration_ms: 0.2
  type: 'test'
  location: '/elsewhere/b.test.mjs:4:1'
  failureType: 'testCodeFailure'
  error: "cannot tap .x: still moving after 20 s"
  ...
# Subtest: has no location
not ok 4 - has no location
  ---
  duration_ms: 0.2
  ...
ok 5 - later test
  ---
  location: '/repo/tests/c.test.mjs:1:1'
  ...
1..5
# tests 5
# pass 2
# fail 3
`;

test('every not ok line is listed with its file and first error line, nested ones marked', () => {
  assert.deepEqual(failingTests(tap, base), [
    {name: 'inner fails', location: 'tests/a.test.mjs', nested: true, error: 'Expected values to be strictly equal:'},
    {name: 'outer', location: 'tests/a.test.mjs', nested: false, error: ''},
    {name: 'top fails', location: '/elsewhere/b.test.mjs', nested: false, error: 'cannot tap .x: still moving after 20 s'},
    {name: 'has no location', location: '', nested: false, error: ''},
  ]);
});

test('the summary names each failure and is empty when nothing failed', () => {
  assert.equal(failureSummary(failingTests(tap, base)), [
    '# failing tests:',
    '#     inner fails (tests/a.test.mjs)',
    '#       Expected values to be strictly equal:',
    '#   outer (tests/a.test.mjs)',
    '#   top fails (/elsewhere/b.test.mjs)',
    '#     cannot tap .x: still moving after 20 s',
    '#   has no location',
  ].join('\n'));
  assert.equal(failingTests(tap.replace(/not ok/g, 'ok'), base).length, 0);
  assert.equal(failureSummary([]), '');
});
