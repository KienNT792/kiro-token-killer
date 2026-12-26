'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tree, cat } = require('../src/native');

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
  assert.match(cat(long, ['f']).text.split('\n').pop(), /the file has 450 lines/);
});
