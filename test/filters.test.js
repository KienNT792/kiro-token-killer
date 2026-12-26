'use strict';
const test = require('node:test');
const assert = require('node:assert');
const vectors = require('./vectors.json');
const { FILTERS } = require('../src/filters');

for (const v of vectors.filters) {
  test(`filter ${v.name}`, () => {
    const { text, truncated } = FILTERS[v.filter](v.raw.join('\n'), v.args);
    assert.deepStrictEqual({ text, truncated }, { text: v.text.join('\n'), truncated: v.truncated });
  });
}
