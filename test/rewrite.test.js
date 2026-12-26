'use strict';
const test = require('node:test');
const assert = require('node:assert');
const vectors = require('./vectors.json');
const { rewrite } = require('../src/rewrite');

for (const v of vectors.rewrite) {
  test(`rewrite ${JSON.stringify(v.in)}`, () => assert.strictEqual(rewrite(v.in), v.out));
}
test('rewrite ignores non-strings', () => assert.strictEqual(rewrite(undefined), null));
