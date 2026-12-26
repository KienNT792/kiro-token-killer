'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createContext } = require('../src/context');
const { saveOutput, readOutput, pruneOutputs, recordStats, readStats } = require('../src/store');

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ktk-')));
const put = (file, text = '') => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
};

const save = (ctx, text, extra = {}) => saveOutput(ctx, { lines: [text, 'b'], isTree: false, raw: null, ...extra });
const files = (ctx) => fs.readdirSync(path.join(ctx.dataDir, 'logs'));

test('saveOutput stores only what is needed and reads it back', () => {
  const ctx = createContext({ env: {}, dataDir: tmp() });
  const both = save(ctx, 'x', { isTree: true, raw: Buffer.from('raw') });
  const linesOnly = save(ctx, 'y');
  const rawOnly = saveOutput(ctx, { lines: null, raw: Buffer.from('raw only') });
  assert.match(both, /^[a-z][a-z0-9]{3}$/);
  assert.strictEqual(files(ctx).length, 4);
  assert.deepStrictEqual(readOutput(ctx, both, false), { text: 'x\nb', isTree: true, isRaw: false });
  assert.strictEqual(readOutput(ctx, both, true).text, 'raw');
  assert.strictEqual(readOutput(ctx, linesOnly, true).text, null);
  assert.deepStrictEqual(readOutput(ctx, rawOnly, false), { text: 'raw only', isTree: false, isRaw: true });
  assert.strictEqual(readOutput(ctx, '..', false), null);
});

test('the same output is stored once and keeps its id', async () => {
  const ctx = createContext({ env: {}, dataDir: tmp() });
  const first = save(ctx, 'x');
  await new Promise((r) => setTimeout(r, 5));
  assert.strictEqual(save(ctx, 'x'), first);
  assert.strictEqual(files(ctx).length, 1);
  assert.notStrictEqual(save(ctx, 'z'), first);
});

test('outputs expire by number, age and size', async () => {
  const ctx = createContext({ env: {}, dataDir: tmp() });
  const old = path.join(ctx.dataDir, 'logs', '1700000000000-7-mvn.log');
  put(old);
  put(path.join(ctx.dataDir, 'logs', 'notes.md'));
  const ids = [];
  for (let i = 0; i < 53; i++) { ids.push(save(ctx, `line ${i}`)); await new Promise((r) => setTimeout(r, 2)); }
  assert.strictEqual(files(ctx).length, 51); // 50 outputs and notes.md
  assert.ok(!fs.existsSync(old));
  assert.strictEqual(readOutput(ctx, ids[0], false), null);
  pruneOutputs(ctx, Date.now(), 25); // each output has 9 bytes
  assert.strictEqual(files(ctx).length, 3);
  pruneOutputs(ctx, Date.now(), 1);
  assert.strictEqual(files(ctx).length, 2);
  assert.ok(readOutput(ctx, ids[52], false));
  pruneOutputs(ctx, Date.now() + 25 * 60 * 60 * 1000);
  assert.deepStrictEqual(files(ctx), ['notes.md']);
});

test('storage errors never throw', () => {
  const ctx = createContext({ env: {}, dataDir: put(path.join(tmp(), 'file')) });
  assert.strictEqual(save(ctx, 'x'), null);
  recordStats(ctx, {});
});

test('readStats skips invalid lines', () => {
  const ctx = createContext({ env: {}, dataDir: tmp() });
  recordStats(ctx, { cmd: 'a' });
  fs.appendFileSync(path.join(ctx.dataDir, 'stats.jsonl'), '{bad\n');
  assert.deepStrictEqual(readStats(ctx), [{ cmd: 'a' }]);
});
