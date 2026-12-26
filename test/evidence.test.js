'use strict';
// What an agent needs to fix a problem must survive every filter, also in the middle of a long log.
const test = require('node:test');
const assert = require('node:assert');
const { compose } = require('../src/run');

const noise = (n, line) => Array.from({ length: n }, (_, i) => line.replace(/#/g, i + 1));
const logs = {
  'maven compile error': ['maven', ['compile'], [
    ...noise(300, '[INFO] Downloading from central: https://repo/a#.pom'),
    '[ERROR] COMPILATION ERROR : ', '[ERROR] /C:/api/src/A.java:[10,5] cannot find symbol', '  symbol:   variable totl', '  location: class com.acme.A',
    ...noise(50, '[INFO] something else #'), '[INFO] BUILD FAILURE',
  ], ['A.java:[10,5] cannot find symbol', 'variable totl', 'class com.acme.A', 'BUILD FAILURE']],
  'maven assertion with a multi-line message': ['maven', ['test'], [
    ...noise(300, '[INFO] Running com.acme.Ok#Test'),
    '[ERROR] com.acme.ATest.sum -- Time elapsed: 0.1 s <<< FAILURE!', 'org.opentest4j.AssertionFailedError: ', '', 'expected: "a', 'b"', ' but was: "a', 'c"',
    '\tat com.acme.ATest.sum(ATest.java:12)', '\tat java.base/java.lang.reflect.Method.invoke(Method.java:580)',
    '[INFO] ', '[ERROR] Tests run: 9, Failures: 1, Errors: 0, Skipped: 0',
  ], ['com.acme.ATest.sum', 'expected: "a', 'b"', 'but was: "a', 'c"', 'ATest.java:12', 'Failures: 1']],
  'maven root cause below other causes': ['maven', ['test'], [
    ...noise(300, '[INFO] Running com.acme.Ok#Test'),
    '[ERROR] com.acme.CtxTest.loads <<< ERROR!', 'java.lang.IllegalStateException: Failed to load ApplicationContext',
    ...noise(80, '\tat com.acme.Layer#.run(Layer.java:1)'), "Caused by: java.lang.IllegalArgumentException: No property 'nick' found",
    '\t... 40 more', '[INFO] ', '[INFO] BUILD FAILURE',
  ], ['Failed to load ApplicationContext', "No property 'nick' found"]],
  'gradle compile error': ['gradle', ['build'], [
    ...noise(300, '> Task :m#:classes UP-TO-DATE'), '> Task :api:compileJava FAILED', 'C:\\api\\A.java:10: error: cannot find symbol', '        return totl;', '               ^',
    '  symbol:   variable totl', '  location: class A', '1 error', '', 'FAILURE: Build failed with an exception.', '* What went wrong:', "Execution failed for task ':api:compileJava'.", 'BUILD FAILED in 3s',
  ], ['A.java:10: error: cannot find symbol', 'return totl;', 'variable totl', ':api:compileJava']],
  'jest diff': ['jsTest', [], [
    ...noise(300, 'PASS src/a#.test.js'), 'FAIL src/b.test.js', '  ● adds', '    expect(received).toEqual(expected) // deep equality', '    - Expected  - 1', '    + Received  + 1',
    '      Object {', '    -   "total": 3,', '    +   "total": 4,', '      }', '      at Object.<anonymous> (src/b.test.js:7:19)', 'Tests: 1 failed, 300 passed, 301 total',
  ], ['src/b.test.js', '● adds', '-   "total": 3,', '+   "total": 4,', 'b.test.js:7:19', '1 failed']],
  'pytest assertion': ['pytest', [], [
    ...noise(300, 'tests/test_a#.py ....    [ 10%]'), '____ test_sum ____', '    def test_sum():', '>       assert add(1, 2) == 4', 'E       assert 3 == 4', 'E        +  where 3 = add(1, 2)', 'tests/test_b.py:7: AssertionError',
    'FAILED tests/test_b.py::test_sum - assert 3 == 4', '1 failed, 1200 passed in 3.10s',
  ], ['assert add(1, 2) == 4', 'where 3 = add(1, 2)', 'tests/test_b.py:7', '1 failed']],
  'angular template error': ['ngBuild', [], [
    ...noise(300, 'chunk-#.js  | component-# | 12.00 kB |'), "✘ [ERROR] NG8002: Can't bind to 'valu' since it isn't a known property of 'input'. [plugin angular-compiler]", '', '    src/app/a.html:4:9:', '      4 │ <input [valu]="x">', '        ╵        ~~~~~~~~~~',
  ], ["NG8002: Can't bind to 'valu'", 'src/app/a.html:4:9', '<input [valu]="x">']],
  'typescript': ['lint', [], [...noise(60, 'src/a#.ts(1,1): error TS2304: Cannot find name x#.'), 'src/b.ts(9,3): error TS2322: Type A is not assignable to type B.', '  Property c is missing.'],
    ['src/b.ts(9,3): error TS2322', 'Property c is missing', 'src/a30.ts']],
};
for (const [name, [filter, args, raw, facts]] of Object.entries(logs)) {
  test(`evidence survives: ${name}`, () => {
    const out = compose(raw.join('\n'), 1, filter, args, () => 'k7f3');
    for (const fact of facts) assert.ok(out.includes(fact), `missing: ${fact}\n${out}`);
    if (raw.length > 200) assert.ok(out.length < raw.join('\n').length / 3);
  });
}

test('source code and search results are complete', () => {
  const diff = ['diff --git a/A.java b/A.java', 'index 1..2 100644', '--- a/A.java', '+++ b/A.java', '@@ -1 +1,390 @@', ...noise(390, '+line # with trailing space ')];
  assert.strictEqual(compose(diff.join('\n'), 0, 'gitDiff', [], () => 'k7f3'), diff.join('\n').trim());
  const matches = noise(350, 'src/main/java/com/acme/order/OrderService.java:#:  order.call#();');
  const out = compose(matches.join('\n'), 0, 'search', [], () => 'k7f3');
  for (let i = 1; i <= 350; i++) assert.ok(out.includes(` ${i}:  order.call${i}();`));
  assert.ok(out.length < matches.join('\n').length * 0.6);
});

test('a long diff names the files on later pages', () => {
  const file = (n, lines) => [`diff --git a/${n} b/${n}`, `--- a/${n}`, `+++ b/${n}`, ...noise(lines, `+${n} #`)];
  const out = compose([...file('a.java', 600), ...file('b.java', 5), ...file('c.java', 5)].join('\n'), 0, 'gitDiff', [], () => 'k7f3');
  assert.match(out, /\n… lines 501-619 hidden …\n\[ktk: 2 more files in the hidden lines: b\.java, c\.java\]\n\[ktk: lines 501-619 of 619 hidden; show them: ktk show k7f3 501-619\]$/);
});

test('failures with the same cause are printed once and all tests are named', () => {
  const block = (cls, name, line) => [`[ERROR] com.acme.${cls}.${name} -- Time elapsed: 0.1 s <<< ERROR!`, 'java.lang.IllegalStateException: no connection', '\tat com.acme.Db.open(Db.java:9)', `\tat com.acme.${cls}.${name}(${cls}.java:${line})`, ''];
  const raw = [
    '[ERROR] Tests run: 60, Failures: 0, Errors: 60, Skipped: 0, Time elapsed: 1 s <<< FAILURE! -- in com.acme.ATest',
    ...Array.from({ length: 40 }, (_, i) => block('ATest', `a${i}`, i)).flat(), ...Array.from({ length: 20 }, (_, i) => block('BTest', `b${i}`, i)).flat(),
    '[ERROR] com.acme.CTest.other -- Time elapsed: 0.1 s <<< FAILURE!', 'org.opentest4j.AssertionFailedError: expected: <1> but was: <2>', '\tat com.acme.CTest.other(CTest.java:7)', '',
    '[INFO] Results:', '[ERROR] Failures: ', '[ERROR]   CTest.other:7 expected: <1> but was: <2>', '[ERROR] Errors: ', ...noise(60, '[ERROR]   ATest.a# » IllegalState no connection'), '[ERROR] Tests run: 61, Failures: 1, Errors: 60, Skipped: 0', '[INFO] BUILD FAILURE',
  ];
  const out = compose(raw.join('\n'), 1, 'maven', ['test'], () => 'k7f3');
  assert.strictEqual(out.split('IllegalStateException: no connection').length, 2);
  assert.match(out, /Db\.java:9\)/);
  assert.match(out, /\[ktk: the same error in 59 more tests:\]\n {2}com\.acme\.ATest: a1, a2, /);
  assert.match(out, /com\.acme\.BTest: b0, .*b19/);
  assert.match(out, /expected: <1> but was: <2>\n\tat com\.acme\.CTest\.other\(CTest\.java:7\)/);
  assert.match(out, /Tests run: 61, Failures: 1, Errors: 60/);
  assert.ok(out.split('\n').length < 25, out);
});

test('frames of the project stay, also when its package looks like a framework', () => {
  const raw = [...noise(100, '[INFO] Running org.hibernate.search.Ok#Test'), '[ERROR] org.hibernate.search.IndexTest.adds -- Time elapsed: 0.1 s <<< FAILURE!', 'org.opentest4j.AssertionFailedError: expected: <1> but was: <2>',
    '\tat org.junit.jupiter.api.Assertions.assertEquals(Assertions.java:1)', '\tat org.hibernate.Session.flush(Session.java:5)', '\tat org.hibernate.search.IndexTest.adds(IndexTest.java:21)', '[INFO] BUILD FAILURE'];
  const out = compose(raw.join('\n'), 1, 'maven', ['test'], () => 'k7f3');
  assert.match(out, /IndexTest\.java:21/);
  assert.doesNotMatch(out, /Assertions\.java|Session\.java/);
});

test('failures at different places stay separate, the rest is listed', () => {
  const raw = [];
  for (let i = 0; i < 40; i++) raw.push(`[ERROR] com.acme.ATest.a${i} -- Time elapsed: 0.1 s <<< FAILURE!`, 'org.opentest4j.AssertionFailedError: expected: <1> but was: <2>', `\tat com.acme.ATest.a${i}(ATest.java:${i})`, '');
  raw.push('[INFO] Results:', '[ERROR] Failures: ', ...noise(40, '[ERROR]   ATest.a#:# expected: <1> but was: <2>'), '[ERROR] Tests run: 40, Failures: 40, Errors: 0, Skipped: 0');
  const out = compose(raw.join('\n'), 1, 'maven', ['test'], () => 'k7f3');
  assert.match(out, /ATest\.java:9\)\n\[ktk: 30 more failures with other errors:\]\n\[ERROR\] {3}ATest\.a10:10 expected/);
  assert.match(out, /ATest\.a39:39 expected/);
});

test('pytest shows the failing line below long decorators', () => {
  const section = (id, n) => [`____ test_style[${id}] ____`, '', `text = '${id}'`, '', '    @pytest.mark.parametrize(', ...noise(80, '        ("case #", #),'), '    )', '    def test_style(text):', '        styled = style(text)', `>       assert unstyle(styled) == text`, `E       AssertionError: assert 'm${id}' == '${id}'`, '', `tests/test_style.py:${n}: AssertionError`];
  const raw = ['==== FAILURES ====', ...Array.from({ length: 30 }, (_, i) => section(`s${i}`, 109)).flat(), ...section('z', 130), '==== short test summary info ====', ...noise(31, 'FAILED tests/test_style.py::test_style[s#] - Asser...'), '==== 31 failed, 2 passed in 1s ===='];
  const out = compose(raw.join('\n'), 1, 'pytest', [], () => 'k7f3');
  for (const fact of ["> *assert unstyle", "assert 'ms0' == 's0'", 'test_style\\.py:109', 'same error in 29 more tests:\\]\n {2}test_style x29', 'test_style\\.py:130', '28 more parameter sets', '31 failed']) assert.match(out, new RegExp(fact.replace(/\\\\/g, '\\')));
  assert.ok(out.split('\n').length < 45, out);
});

test('short output and small savings are not filtered', () => {
  const short = '[INFO] Scanning for projects...\n[INFO] BUILD SUCCESS';
  assert.strictEqual(compose(short, 0, 'maven', ['test'], null), short);
  const dense = [...noise(100, '[ERROR] /C:/api/src/A.java:[#,5] cannot find symbol'), '[INFO] one'].join('\n');
  assert.strictEqual(compose(dense, 1, 'maven', ['compile'], null), dense);
});
