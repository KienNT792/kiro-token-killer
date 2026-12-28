'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { compose, outcome } = require('../src/run');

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

test('outcome names the end of a command without output', () => {
  assert.strictEqual(outcome('mvn', ['-q', '-DskipTests', 'compile'], 0, ''), '[ktk: ok, exit code 0, no output]');
  assert.strictEqual(outcome('git', ['diff', '--quiet'], 1, ''), '[ktk: exit code 1, no output]');
  for (const name of ['grep', 'findstr', 'rg']) assert.strictEqual(outcome(name, ['x'], 1, ''), '[ktk: no matches]');
  assert.strictEqual(outcome('grep', ['x'], 2, ''), '[ktk: exit code 2, no output]');
});
test('outcome of a quiet Maven build that prints something else', () => {
  const warning = 'WARNING: A terminally deprecated method in sun.misc.Unsafe has been called';
  assert.strictEqual(outcome('mvn', ['-q', 'compile'], 0, warning), '[ktk: exit code 0]');
  assert.strictEqual(outcome('mvn', ['compile'], 0, '[INFO] BUILD SUCCESS'), '');
  assert.strictEqual(outcome('mvn', ['-q', 'compile'], 1, '[ERROR] x'), '');
  assert.strictEqual(outcome('mvn', ['-q', 'help:evaluate', '-Dexpression=x'], 0, '1.0'), '');
  assert.strictEqual(outcome('git', ['log', '-q'], 0, 'x'), '');
});
