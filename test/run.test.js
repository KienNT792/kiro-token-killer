'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { compose } = require('../src/run');

const many = (line) => Array.from({ length: 200 }, () => line).join('\n');

const cases = [
  ['  \n', 1, 'generic', [], ''],
  [many('[INFO] xxxx'), 0, 'maven', ['test'], 'ok'],
  ['[INFO] x\n', 0, 'maven', ['test'], '[INFO] x'],
  ['boom\n', 1, 'generic', [], 'boom'],
  [`${many('PASS aaaa')}\nboom\n`, 1, 'jsTest', [], 'boom\n[ktk: full log: ktk show k7f3 raw]'],
];
for (const [raw, code, filter, args, expected] of cases) {
  test(`compose ${JSON.stringify(raw.slice(-20))} ${filter} exit ${code}`, () => assert.strictEqual(compose(raw, code, filter, args, () => 'k7f3'), expected));
}
test('compose reports an unsaved log', () => {
  assert.strictEqual(compose(`${many('PASS aaaa')}\nboom\n`, 1, 'jsTest', [], () => null), 'boom\n[ktk: full output could not be saved]');
});

test('compose names the hidden range', () => {
  const raw = Array.from({ length: 700 }, (_, i) => `line ${i + 1}`).join('\n');
  const saved = [];
  const out = compose(raw, 0, 'generic', [], (lines, isTree, wantsRaw) => { saved.push([lines.length, Boolean(isTree), wantsRaw]); return 'k7f3'; });
  assert.match(out, /line 120\n… lines 121-620 hidden …\nline 621\n/);
  assert.ok(out.endsWith('\n[ktk: lines 121-620 of 700 hidden; show them: ktk show k7f3 121-620]'));
  assert.deepStrictEqual(saved, [[700, false, false]]);
});
test('compose keeps the start of a long tree', () => {
  const raw = Array.from({ length: 600 }, (_, i) => `src/main/java/com/acme/p${i % 3}/Class${i}.java`).join('\n');
  const out = compose(raw, 0, 'paths', [], () => 'k7f3');
  assert.match(out, /^src\/main\/java\/com\/acme\/\n p0\/\n {2}Class0\.java\n/);
  assert.match(out, /\n… lines 401-604 hidden …\n\[ktk: 600 paths as a tree\]\n\[ktk: lines 401-604 of 604 hidden; show them: ktk show k7f3 401-604\]$/);
});

test('compose saves only what the last line names', () => {
  const calls = [];
  const save = (lines, isTree, wantsRaw) => { calls.push([lines && lines.length, wantsRaw]); return 'k7f3'; };
  compose(`${many('PASS aaaa')}\nboom\n`, 1, 'jsTest', [], save);
  compose(`${many('PASS aaaa')}\nboom\n`, 0, 'jsTest', [], save);
  compose('PASS a\nboom\n', 1, 'jsTest', [], save);
  assert.deepStrictEqual(calls, [[null, true]]);
});
