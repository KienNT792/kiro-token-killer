'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { finish } = require('../src/text');
const { FILTERS } = require('../src/filters');
const { rewrite } = require('../src/rewrite');
const { compose } = require('../src/run');
const { handleHook } = require('../src/hook');

let seed = 1;
const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const pick = (list) => list[Math.floor(random() * list.length)];
const many = (min, max, list) => Array.from({ length: min + Math.floor(random() * (max - min + 1)) }, () => pick(list));

const WORDS = ['mvn', 'test', 'git', 'status', 'cd', 'api', '&&', '&', '||', '|', '"a b"', '2>&1', '2>nul', '| tail -5', '| more', '>', 'x.log', 'dir', 'npm', '%A%', '^', '"', 'tree', '/f'];
const commands = Array.from({ length: 5000 }, () => many(1, 8, WORDS).join(' '));

test('property 1: rewriting is stable', () => {
  const results = commands.map(rewrite).filter((r) => r !== null);
  assert.ok(results.length > 50);
  for (const r of results) assert.strictEqual(rewrite(r), null, r);
});

test('property 2: unsafe syntax is never rewritten', () => {
  for (const r of commands.map(rewrite)) {
    if (r !== null) assert.doesNotMatch(r.replace(/\|\||2>&1|2>nul|\| (tail -5|more)/g, ''), /[|<>^]/);
  }
});

test('property 3: output stays within limits', () => {
  for (let i = 0; i < 500; i++) {
    const lines = finish(many(0, 59, ['', 'a', '  b  ', 'z'.repeat(30)]), 20, 10).text.split('\n');
    assert.ok(lines.length <= 21);
    assert.ok(lines.every((l) => l.length <= 30));
  }
});

test('property 4: a failure is never silent', () => {
  const pieces = ['[ERROR] x', '[INFO] BUILD FAILURE', 'junk', '', '> Task :a', '\tat org.junit.X'];
  for (const key of Object.keys(FILTERS)) {
    for (let i = 0; i < 200; i++) assert.ok(compose([...many(0, 29, pieces), 'z'].join('\n'), 1, key, ['test'], () => 'f'), key);
  }
});

test('property 5: the hook never blocks by accident', () => {
  const pieces = ['{', '}', '"tool_input"', ':', '"command"', '"git status"', 'null', '[', ']', ',', '1'];
  for (let i = 0; i < 500; i++) {
    assert.strictEqual(handleHook(many(1, 10, pieces).join(''), { deny: false, disabled: false, log() {} }).code, 0);
  }
});
