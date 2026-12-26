'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tree, dir: list, cat } = require('../src/native');

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ktk-')));
const put = (file, text = '') => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
};

const dir = tmp();
put(path.join(dir, 'src', 'a.js'), 'a\n\n\nb\n');
put(path.join(dir, 'node_modules', 'x', 'y.js'));
put(path.join(dir, 'z.bin'), 'a\0b');

test('tree', () => {
  assert.strictEqual(tree(dir, []).text, '.\n  src/\n    a.js\n  z.bin\n[ktk: hidden folders: node_modules]');
  assert.strictEqual(tree(dir, ['-L', '1', 'src']).text, 'src\n  a.js');
  assert.throws(() => tree(dir, ['missing']));
});

test('cat reads UTF-16 and removes a byte order mark', () => {
  const root = tmp();
  const text = 'đơn hàng\r\n';
  fs.writeFileSync(path.join(root, 'le'), Buffer.from(`\uFEFF${text}`, 'utf16le'));
  fs.writeFileSync(path.join(root, 'be'), Buffer.from(`\uFEFF${text}`, 'utf16le').swap16());
  fs.writeFileSync(path.join(root, 'u8'), `\uFEFF${text}`);
  for (const name of ['le', 'be', 'u8']) assert.strictEqual(cat(root, [name]).text, 'đơn hàng', name);
});

test('cat', () => {
  assert.strictEqual(cat(dir, ['src/a.js']).text, 'a\n\n\nb');
  assert.strictEqual(cat(dir, ['z.bin']).text, '[binary file, 3 bytes]');
  assert.throws(() => cat(dir, ['missing']), /ENOENT/);
  const long = tmp();
  put(path.join(long, 'f'), `${Array.from({ length: 450 }, (_, i) => i).join('\n')}\n`);
  assert.match(cat(long, ['f']).text.split('\n').pop(), /^\[ktk: lines 241-290 of 450 hidden; show them: ktk cat f 241-290\]$/);
});

test('cat prints a range', () => {
  const root = tmp();
  put(path.join(root, 'a b'), Array.from({ length: 900 }, (_, i) => `l${i + 1}`).join('\n'));
  assert.strictEqual(cat(root, ['a b', '3-4']).text, 'l3\nl4\n[ktk: lines 3-4 of 900]');
  assert.match(cat(root, ['a b', '100-800']).text, /\nl499\n\[ktk: lines 100-499 of 900; next: ktk cat "a b" 500-800\]$/);
  assert.throws(() => cat(root, ['a b', '901']), /there are 900 lines/);
  assert.throws(() => cat(root, ['a b', 'x']), /usage/);
});

test('dir lists files like "dir /s /b"', () => {
  const root = tmp();
  const base = 'src/main/java/com/acme';
  for (const f of ['constant/AppContext.java', 'constant/AppMessage.java', 'constant/Application.java', 'order/Order.java', 'order/Order.xml', 'order/OrderKey.java']) put(path.join(root, base, f));
  put(path.join(root, 'target', 'Gen.java'));
  const all = list(root, ['/s', '/b', '*.java']);
  assert.strictEqual(all.code, 0);
  assert.strictEqual(all.text, `${base}/\n constant/\n  AppContext.java\n  AppMessage.java\n  Application.java\n order/\n  Order.java\n  OrderKey.java\n[ktk: 5 paths as a tree]\n[ktk: skipped folders: target]`);
  assert.strictEqual(list(root, ['/S/B', 'SRC\\*order?.xml'.toLowerCase().replace('order?', 'orde?')]).text, `${base}/order/Order.xml`);
  assert.strictEqual(list(root, ['/s', '/b', '/a-d', 'src']).text.split('\n').pop(), '[ktk: 6 paths as a tree]');
  assert.strictEqual(list(root, ['/s', '/b', 'target\\*.java']).text, 'target/Gen.java');
  assert.deepStrictEqual([list(root, ['/s', '/b', 'nope*']).code, list(root, ['/s', '/b', 'nope*', ]).text.split('\n')[0]], [1, 'File Not Found']);
});

test('tree joins folders with a single child', () => {
  const root = tmp();
  put(path.join(root, 'src/main/java/com/acme/A.java'));
  put(path.join(root, 'src/main/java/com/acme/web/B.java'));
  assert.strictEqual(tree(root, []).text, '.\n  src/main/java/com/acme/\n    A.java\n    web/\n      B.java');
});
