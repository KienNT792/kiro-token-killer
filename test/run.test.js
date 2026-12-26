'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { compose } = require('../src/run');

const cases = [
  ['  \n', 1, 'generic', [], ''],
  ['[INFO] x\n', 0, 'maven', ['test'], 'ok'],
  ['[INFO] x\n', 1, 'maven', ['test'], '[INFO] x'],
  ['boom\n', 1, 'generic', [], 'boom'],
  ['PASS a\nboom\n', 1, 'jsTest', [], 'boom\n[ktk full output: C:/x.log]'],
];
for (const [raw, code, filter, args, expected] of cases) {
  test(`compose ${JSON.stringify(raw)} exit ${code}`, () => assert.strictEqual(compose(raw, code, filter, args, () => 'C:/x.log'), expected));
}
test('compose reports an unsaved log', () => {
  assert.strictEqual(compose('PASS a\nboom\n', 1, 'jsTest', [], () => null), 'boom\n[ktk: full output could not be saved]');
});
