'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createContext } = require('../src/context');
const { doctorLines, gainLines } = require('../src/report');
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
  assert.strictEqual(lines.length, 16);
  assert.match(lines[1], /^git .*NOT FOUND$/);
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
