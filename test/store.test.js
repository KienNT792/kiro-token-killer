'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createContext } = require('../src/context');
const { saveLog, recordStats, readStats } = require('../src/store');

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ktk-')));
const put = (file, text = '') => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
};

test('saveLog keeps the newest 20 files', () => {
  const ctx = createContext({ env: {}, dataDir: tmp() });
  let file;
  for (let i = 1; i <= 25; i++) file = saveLog(ctx, `a${String(i).padStart(2, '0')}`, Buffer.from('x'));
  assert.ok(!file.includes('\\'));
  assert.strictEqual(fs.readdirSync(path.join(ctx.dataDir, 'logs')).length, 20);
});

test('storage errors never throw', () => {
  const ctx = createContext({ env: {}, dataDir: put(path.join(tmp(), 'file')) });
  assert.strictEqual(saveLog(ctx, 'x', Buffer.from('x')), null);
  recordStats(ctx, {});
});

test('readStats skips invalid lines', () => {
  const ctx = createContext({ env: {}, dataDir: tmp() });
  recordStats(ctx, { cmd: 'a' });
  fs.appendFileSync(path.join(ctx.dataDir, 'stats.jsonl'), '{bad\n');
  assert.deepStrictEqual(readStats(ctx), [{ cmd: 'a' }]);
});
