'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { reportLines, signTest } = require('../bench/ab');

test('sign test', () => {
  assert.strictEqual(signTest(5, 5), 1);
  assert.strictEqual(signTest(0, 0), 1);
  assert.strictEqual(signTest(9, 1).toFixed(4), '0.0215');
  assert.strictEqual(signTest(8, 2).toFixed(4), '0.1094');
});

test('the A/B report compares the same tasks', () => {
  const r = (id, mode, credits, success = true, fetchedAgain = 0) => ({ id, mode, credits, success, ktkRuns: 10, fetchedAgain });
  assert.deepStrictEqual(reportLines([r('java-1', 'filter', 1)]), ['no task was run in both modes yet']);
  const text = reportLines([r('java-1', 'filter', 0.8), r('java-1', 'mask-only', 1), r('java-2', 'filter', 1.5, false, 2), r('java-2', 'mask-only', 1), r('java-3', 'filter', 9)]).join('\n');
  assert.match(text, /java-1 \| 0\.80 \| 1\.00 \| -20%/);
  assert.match(text, /Median change of credits: \+15% \(1 tasks cheaper, 1 more expensive/);
  assert.match(text, /Credits not higher: +NOT reached/);
  assert.match(text, /Success not lower: +NOT reached \(50% and 100%\)/);
  assert.match(text, /below 5%: +NOT reached \(10%\)/);
  assert.match(text, /Only 2 of 10 tasks/);
  assert.doesNotMatch(text, /java-3/);
});
