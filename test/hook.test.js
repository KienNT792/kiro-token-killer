'use strict';
const test = require('node:test');
const assert = require('node:assert');
const vectors = require('./vectors.json');
const { handleHook } = require('../src/hook');

for (const v of vectors.hook) {
  test(`hook ${v.name}`, () => {
    const logs = [];
    assert.deepStrictEqual(handleHook(v.in, { deny: v.deny, disabled: false, log: (t) => logs.push(t) }), v.out);
    assert.strictEqual(logs.length, v.logs);
    assert.ok(!logs.join().includes('SECRET'));
  });
}
test('hook does nothing when disabled', () => {
  const res = handleHook('{"tool_input":{"command":"git status"}}', { deny: false, disabled: true, log() {} });
  assert.deepStrictEqual(res, { code: 0, stdout: '', stderr: '' });
});
