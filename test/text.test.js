'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { clean, finish: finishAll } = require('../src/text');

// Compares text and truncated only.
const finish = (...args) => { const { text, truncated } = finishAll(...args); return { text, truncated }; };

test('clean removes ANSI codes, CRLF and progress redraws', () => {
  assert.strictEqual(clean('\x1b[31ma\x1b[0m\r\nb'), 'a\nb');
  assert.strictEqual(clean('10%\r20%\rdone'), 'done');
});

test('finish trims and collapses blank lines', () => {
  const input = ['a ', '', '', 'b', ''];
  assert.deepStrictEqual(finish(input, 10), { text: 'a\n\nb', truncated: false });
  assert.deepStrictEqual(finish(input, 10, 300, true), { text: 'a \n\n\nb', truncated: false });
});

test('finish limits lines and width', () => {
  const lines = Array.from({ length: 10 }, (_, i) => `l${i}`);
  assert.deepStrictEqual(finish(lines, 5), { text: 'l0\nl1\nl2\n… lines 4-8 hidden …\nl8\nl9', truncated: true });
  assert.deepStrictEqual(finish(['abcdef'], 5, 3), { text: 'abc…', truncated: true });
});

test('finish reports the hidden range and keeps all lines', () => {
  const res = finishAll(Array.from({ length: 10 }, (_, i) => `l${i}`), 5);
  assert.deepStrictEqual(res.hidden, [[4, 8]]);
  assert.strictEqual(res.full.length, 10);
});
