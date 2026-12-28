'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { reportLines, signTest } = require('../bench/ab');
const { parseTasks, edit, isTest } = require('../bench/local');
const { mutations, varied, compileFault, javaPairs, angularPairs, angularCheck } = require('../bench/mutate');
const { projectType } = require('../bench/auto');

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

test('faults are placed in code only, and at one place', () => {
  const source = ['package a;', '/* if (a > b) {', ' if (a == b) */', 'class A {', '  static final int LIMIT = 30;', '  // if (a > b) {', '  boolean more(int a, int b) {', '    log.info("a" + (a > b));',
    '    while (a != b) a++;', '    if (a > b) {', '      return true;', '    }', '    if (list.isEmpty()) {', '      return true;', '    }', '    return name;', '  }', '  List<A> x = a ? b : c;', '}'].join('\r\n');
  const list = mutations(source);
  const last = (s) => s.split('\n').pop().trim();
  assert.deepStrictEqual(list.map((m) => [m.kind, last(m.from), last(m.to)]), [
    ['constant', 'static final int LIMIT = 30;', 'static final int LIMIT = 31;'], ['comparison', 'if (a > b) {', 'if (a >= b) {'], ['result', 'return true;', 'return false;'],
    ['negation', 'if (list.isEmpty()) {', 'if (!list.isEmpty()) {'], ['result', 'return true;', 'return false;'], ['result', 'return name;', 'return null;'],
  ]);
  const text = source.replace(/\r\n/g, '\n');
  for (const m of list) assert.strictEqual(text.split(m.from).length, 2, m.from);
  assert.deepStrictEqual(varied(list).map((m) => m.kind), ['constant', 'comparison', 'negation', 'result', 'result', 'result']);
  assert.strictEqual(varied(list, ['constant', 'comparison'])[0].kind, 'negation');
  assert.deepStrictEqual(compileFault('class A {\n  int f() {\n    return this.total;\n  }\n}'), { kind: 'compile error', from: '    return this.total;', to: '    return this.totla;' });
  assert.strictEqual(compileFault('class A {\n  int f() {\n    return orders.findAll();\n  }\n}'), null); // the last letters are equal
  assert.strictEqual(compileFault('class A {\n  int f() {\n    return orders.findById(id);\n  }\n}').to, '    return orders.findBydI(id);');
});

test('Java tests are paired with their class', () => {
  const texts = {
    'api/src/test/java/a/OrderTest.java': 'class OrderTest { @Test void x() {} }', 'api/src/main/java/a/Order.java': '',
    'src/test/java/a/DbTest.java': '@SpringBootTest class DbTest { @Test void x() {} }', 'src/main/java/a/Db.java': '',
    'src/test/java/a/ItTest.java': 'class ItTest extends Base { @Test void x() {} }', 'src/main/java/a/It.java': '',
    'src/test/java/b/SameTest.java': 'class SameTest { @Test void x() {} }', 'src/main/java/b/Same.java': '',
    'src/test/java/c/SameTest.java': 'class SameTest { @Test void x() {} }',
    'src/test/java/a/AloneTest.java': 'class AloneTest { @Test void x() {} }',
  };
  const pairs = (build) => javaPairs(Object.keys(texts), (f) => texts[f], build);
  assert.deepStrictEqual(pairs('maven').map((p) => [p.main, p.check]), [['api/src/main/java/a/Order.java', 'mvn test -pl api -am -DfailIfNoTests=false -Dsurefire.failIfNoSpecifiedTests=false -Dtest=OrderTest']]);
  assert.strictEqual(pairs('gradle')[0].check, 'gradlew :api:test --tests *OrderTest');
});

test('the test runner of an Angular workspace is recognized', () => {
  const spec = 'src/app/a.spec.ts';
  const workspace = (builder, options) => ({ projects: { shop: { root: '', sourceRoot: 'src', architect: { test: { builder, options } } } } });
  const karma = '@angular-devkit/build-angular:karma';
  assert.strictEqual(angularCheck({}, { jest: {} }, false)(spec), `npx jest ${spec}`);
  assert.strictEqual(angularCheck({}, {}, true)(spec), `npx jest ${spec}`);
  assert.strictEqual(angularCheck(workspace(karma), {}, false)(spec), `npx ng test --watch=false --browsers=ChromeHeadless --include=${spec}`);
  assert.strictEqual(angularCheck(workspace('@angular/build:unit-test'), { devDependencies: { vitest: '4' } }, false)(spec), `npx ng test --watch=false --include=${spec}`);
  const two = { projects: { ...workspace(karma).projects, lib: { root: 'libs/lib', architect: { test: { builder: karma } } } } };
  assert.match(angularCheck(two, {}, false)('libs/lib/src/b.spec.ts'), /^npx ng test lib --watch=false/);
  assert.strictEqual(angularCheck({ projects: {} }, {}, false)(spec), null);
  assert.deepStrictEqual(angularPairs([spec, 'src/app/a.ts', 'src/app/b.spec.ts'], () => '', () => 'x').map((p) => p.main), ['src/app/a.ts']);
});

test('the project type decides how a copy is prepared', () => {
  const dir = tmp();
  assert.strictEqual(projectType(dir), null);
  fs.writeFileSync(path.join(dir, 'angular.json'), '{}');
  fs.writeFileSync(path.join(dir, 'package-lock.json'), '{}');
  assert.match(projectType(dir).setups[0][0], /^npm ci/);
  fs.writeFileSync(path.join(dir, 'pom.xml'), '');
  assert.strictEqual(projectType(dir).build, 'maven');
});
