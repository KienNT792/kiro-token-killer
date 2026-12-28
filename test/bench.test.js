'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { reportLines, signTest } = require('../bench/ab');
const { parseTasks, edit, isTest } = require('../bench/local');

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

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ktk-ab-'));

test('tasks from local repositories', () => {
  const folder = tmp();
  fs.mkdirSync(path.join(folder, '.git'));
  const task = { id: 'order-1', folder, setup: ['mvn -q test-compile'], check: 'mvn test -Dtest=ATest', edits: [{ file: 'src/A.java', from: 'a > b', to: 'a >= b' }] };
  const parse = (...list) => parseTasks(`\uFEFF${JSON.stringify(list)}`, 'tasks.json');
  const [a, b, c] = parse(task, { ...task, id: 'order-2' }, { ...task, id: 'order-3', setup: [], prompt: 'Fix it.' });
  assert.deepStrictEqual(a.edits, [['src/A.java', 'a > b', 'a >= b']]);
  assert.match(a.prompt, /^"mvn test -Dtest=ATest" fails\. Find the cause/);
  assert.strictEqual(a.repo, b.repo);
  assert.notStrictEqual(a.repo, c.repo);
  assert.strictEqual(c.prompt, 'Fix it.');
  const bad = [
    [{ ...task, id: 'a b' }, /"id" must/], [{ ...task, folder: tmp() }, /root folder of a git repository/], [{ ...task, check: '' }, /"check"/],
    [{ ...task, edits: [] }, /at least one edit/], [{ ...task, edits: [{ file: '../x', from: 'a', to: 'b' }] }, /inside the repository/],
    [{ ...task, edits: [{ file: 'x', from: 'a', to: 'a' }] }, /different "to"/], [{ ...task, setup: 'mvn' }, /"setup"/],
  ];
  for (const [t, message] of bad) assert.throws(() => parse(t), message);
  assert.throws(() => parse(task, task), /used twice/);
  assert.throws(() => parseTasks('[{"folder":"D:\\projects"}]', 'tasks.json'), /not valid JSON[\s\S]*Write paths with \//);
});

test('an edit changes exactly one place and keeps line ends', () => {
  const file = path.join(tmp(), 'A.java');
  fs.writeFileSync(file, 'if (a > b)\r\n  x = 1;\r\ny = 1;\r\n');
  edit(file, 'A.java', 'b)\n  x = 1', 'b)\n  x = $&2');
  assert.strictEqual(fs.readFileSync(file, 'utf8'), 'if (a > b)\r\n  x = $&2;\r\ny = 1;\r\n');
  assert.throws(() => edit(file, 'A.java', ';', ''), /but occurs 2 times/);
  assert.throws(() => edit(file, 'A.java', 'zzz', ''), /but occurs 0 times/);
  fs.writeFileSync(file, Buffer.from([0x61, 0xe9, 0x62]));
  assert.throws(() => edit(file, 'A.java', 'a', 'b'), /not a UTF-8 file/);
});

test('test files are recognized', () => {
  for (const f of ['src/test/java/A.java', 'api/src/test/java/A.java', 'src/app/a.spec.ts', 'src/a.test.jsx', 'tests/x.py', 'app/test_a.py', 'app/a_test.py']) assert.ok(isTest(f), f);
  for (const f of ['src/main/java/TestData.java', 'src/app/a.ts', 'app/latest.py', 'contest/a.py']) assert.ok(!isTest(f), f);
});
