'use strict';
const test = require('node:test');
const assert = require('node:assert');
const vectors = require('./vectors.json');
const { cmdLine, Collector } = require('../src/spawn');

for (const v of vectors.cmdLine) {
  test(`cmdLine ${JSON.stringify(v.args)}`, () => {
    if (v.throws) assert.throws(() => cmdLine(v.exe, v.args));
    else assert.strictEqual(cmdLine(v.exe, v.args), v.out);
  });
}
test('Collector keeps head and tail', () => {
  const c = new Collector(4);
  for (const s of ['aaaa', 'bbbb', 'cccc', 'dddd']) c.add(Buffer.from(s));
  assert.strictEqual(c.toBuffer().toString(), 'aaaa\n[ktk: 8 bytes dropped]\ndddd');
});
