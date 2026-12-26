'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createContext } = require('../src/context');
const { saveOutput, readOutput, recordStats, readStats } = require('../src/store');

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ktk-')));
const put = (file, text = '') => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
};

test('saveOutput keeps the newest 20 outputs and reads them back', () => {
  const ctx = createContext({ env: {}, dataDir: tmp() });
  const ids = [];
  for (let i = 1; i <= 25; i++) ids.push(saveOutput(ctx, Buffer.from(`raw ${i}`), [`line ${i}`, 'b'], i === 25));
  assert.strictEqual(new Set(ids).size, 25);
  for (const id of ids) assert.match(id, /^[a-z][a-z0-9]{3}$/);
  assert.strictEqual(fs.readdirSync(path.join(ctx.dataDir, 'logs')).length, 40);
  assert.deepStrictEqual(readOutput(ctx, ids[24], false), { text: 'line 25\nb', isTree: true });
  assert.strictEqual(readOutput(ctx, ids[24], true).text, 'raw 25');
  assert.strictEqual(readOutput(ctx, '..', false), null);
});

test('storage errors never throw', () => {
  const ctx = createContext({ env: {}, dataDir: put(path.join(tmp(), 'file')) });
  assert.strictEqual(saveOutput(ctx, Buffer.from('x'), ['x'], false), null);
  recordStats(ctx, {});
});

test('readStats skips invalid lines', () => {
  const ctx = createContext({ env: {}, dataDir: tmp() });
  recordStats(ctx, { cmd: 'a' });
  fs.appendFileSync(path.join(ctx.dataDir, 'stats.jsonl'), '{bad\n');
  assert.deepStrictEqual(readStats(ctx), [{ cmd: 'a' }]);
});
