'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createContext } = require('../src/context');
const { doctorLines, gainLines, recoveryLines } = require('../src/report');
const { recordStats } = require('../src/store');

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ktk-')));
const put = (file, text = '') => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
};

const ctx = createContext({ env: {}, home: tmp(), cwd: tmp() });

test('doctor reports missing items', () => {
  const lines = doctorLines(ctx);
  assert.strictEqual(lines.length, 18);
  assert.match(lines[1], /^git .*NOT FOUND$/);
});

test('recovery counts output that was fetched again', () => {
  const own = createContext({ env: {}, home: tmp(), cwd: tmp() });
  assert.deepStrictEqual(recoveryLines(own), ['no data yet']);
  const add = (t, cmd, key, cut) => recordStats(own, { t: t * 1000, cmd, key, cut, rawBytes: 1, outBytes: 1 });
  add(0, 'mvn', 'a', true); // shortened
  add(60, 'mvn', 'a', false); // the same command one minute later
  add(70, 'mvn', 'a', false); // the run before was complete
  add(80, 'git', 'b', true);
  add(90, 'show');
  add(300, 'git', 'b', true); // too late to be a repetition
  add(310, 'raw', 'b');
  assert.deepStrictEqual(recoveryLines(own).map((l) => l.slice(23)), ['5', '3', '3 (ktk show 1, ktk raw 1, same command within 2 minutes 1)', '60% of all tool commands']);
});

test('gain sums per command and in total', () => {
  assert.deepStrictEqual(gainLines(ctx), ['no data yet']);
  recordStats(ctx, { cmd: 'mvn', rawBytes: 4000, outBytes: 400 });
  recordStats(ctx, { cmd: 'git', rawBytes: 400, outBytes: 400 });
  const lines = gainLines(ctx);
  assert.deepStrictEqual(lines.map((l) => l.split(' ')[0]), ['command', 'git', 'mvn', 'TOTAL']);
  assert.match(lines[2], /90%$/);
  assert.match(lines[3], /82%$/);
});
