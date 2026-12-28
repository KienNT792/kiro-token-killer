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
for (const v of vectors.terminal) {
  test(`hook in a terminal: ${v.name}`, () => {
    const res = handleHook(v.in, { deny: false, disabled: false, log() {}, terminal: () => v.terminal });
    assert.deepStrictEqual(res.stdout ? JSON.parse(res.stdout).hookSpecificOutput.updatedInput : null, v.input);
    // A second hook, for example of the project next to the global one, changes nothing.
    if (v.input) {
      const again = handleHook(JSON.stringify({ cwd: JSON.parse(v.in).cwd, tool_input: v.input }), { deny: false, disabled: false, log() {}, terminal: () => v.terminal });
      assert.strictEqual(again.stdout, '');
    }
  });
}
